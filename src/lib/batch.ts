import {
  pickBaseUnitPrices,
  planPriceListSync,
  type PriceListFilter,
  type PriceListLike,
  type RawPrice,
} from "./record"
import type { HistorySource } from "./types"

/** One amount to record for one history key. */
export type HistoryWrite = {
  variant_id: string
  price_set_id: string
  currency_code: string
  amount: number
  source: HistorySource
  price_list_id: string | null
  valid_from: string
  valid_to: string | null
  /** Skip the write when the variant already has history in this currency. */
  only_if_empty?: boolean
}

/**
 * Everything one batch changes, applied by the module in one transaction.
 * Closes run before writes.
 */
export type ApplyHistoryInput = {
  now: string
  writes: HistoryWrite[]
  /** End every row of these variants (the variant was deleted). */
  close_variant_ids: string[]
  /** End every row of these price lists (deleted, inactive or excluded). */
  close_price_list_ids: string[]
  /** End rows of a synced list for every variant and currency it no longer prices. */
  retain_price_lists: Array<{
    price_list_id: string
    keep: Array<{ variant_id: string; currency_code: string }>
  }>
  /** End base rows of a variant in currencies that lost their base price. */
  close_base: Array<{ variant_id: string; currency_codes: string[] }>
}

/** A variant with its price set and every price of that set. */
export type CatalogVariant = {
  id: string
  price_set_id: string | null
  prices: RawPrice[]
}

export function emptyApplyInput(now: Date): ApplyHistoryInput {
  return {
    now: now.toISOString(),
    writes: [],
    close_variant_ids: [],
    close_price_list_ids: [],
    retain_price_lists: [],
    close_base: [],
  }
}

export function isEmptyApplyInput(input: ApplyHistoryInput): boolean {
  return (
    input.writes.length === 0 &&
    input.close_variant_ids.length === 0 &&
    input.close_price_list_ids.length === 0 &&
    input.retain_price_lists.length === 0 &&
    input.close_base.length === 0
  )
}

/** Base price writes for variants whose prices may have changed. */
function planBasePrices(
  variants: readonly CatalogVariant[],
  currencies: readonly string[],
  now: Date,
  plan: ApplyHistoryInput
): void {
  const tracked = [...new Set(currencies.map((code) => code.toLowerCase()))]
  for (const variant of variants) {
    if (!variant.price_set_id) continue
    const picked = pickBaseUnitPrices(variant.prices, tracked)
    for (const price of picked) {
      plan.writes.push({
        variant_id: variant.id,
        price_set_id: variant.price_set_id,
        currency_code: price.currency_code,
        amount: price.amount,
        source: "base",
        price_list_id: null,
        valid_from: now.toISOString(),
        valid_to: null,
      })
    }
    const kept = new Set(picked.map((price) => price.currency_code))
    const lost = tracked.filter((code) => !kept.has(code))
    if (lost.length > 0) {
      plan.close_base.push({ variant_id: variant.id, currency_codes: lost })
    }
  }
}

function planPriceLists(
  lists: readonly PriceListLike[],
  variantIdByPriceSet: ReadonlyMap<string, string>,
  args: PriceListFilter & { currencies: readonly string[]; now: Date },
  plan: ApplyHistoryInput
): void {
  for (const list of lists) {
    const listPlan = planPriceListSync(list, args)
    if (listPlan.action === "close") {
      plan.close_price_list_ids.push(list.id)
      continue
    }
    const keep: Array<{ variant_id: string; currency_code: string }> = []
    for (const write of listPlan.writes) {
      const variantId = variantIdByPriceSet.get(write.price_set_id)
      if (!variantId) continue
      plan.writes.push({ ...write, variant_id: variantId })
      keep.push({ variant_id: variantId, currency_code: write.currency_code })
    }
    plan.retain_price_lists.push({ price_list_id: list.id, keep })
  }
}

/**
 * Turns what an event touched into one batch of history changes.
 *
 * - `baseVariants`: variants whose base prices are synced.
 * - `priceLists`: price lists loaded with all their prices.
 * - `missingPriceListIds`: lists that no longer exist; their rows end.
 * - `deletedVariantIds`: variants that no longer exist; their rows end.
 */
export function planHistoryBatch(args: {
  baseVariants: readonly CatalogVariant[]
  priceLists: readonly PriceListLike[]
  missingPriceListIds: readonly string[]
  deletedVariantIds: readonly string[]
  variantIdByPriceSet: ReadonlyMap<string, string>
  filter: PriceListFilter
  currencies: readonly string[]
  now: Date
}): ApplyHistoryInput {
  const plan = emptyApplyInput(args.now)
  plan.close_variant_ids.push(...new Set(args.deletedVariantIds))
  plan.close_price_list_ids.push(...new Set(args.missingPriceListIds))
  planBasePrices(args.baseVariants, args.currencies, args.now, plan)
  planPriceLists(
    args.priceLists,
    args.variantIdByPriceSet,
    { ...args.filter, currencies: args.currencies, now: args.now },
    plan
  )
  return plan
}
