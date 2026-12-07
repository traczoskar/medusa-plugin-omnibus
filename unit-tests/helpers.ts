import { covers } from "../src/lib/interval"
import type { CatalogPrice } from "../src/lib/prices"
import { variantOmnibus, type ReadSettings, type VariantOmnibus } from "../src/lib/read"
import type { DesiredRow, HistoryKey, HistoryScope, StoredRow } from "../src/lib/scopes"
import { amountOf, effectiveTimeline, type PromotionPoint } from "../src/lib/timeline"
import type { HistoryPoint, HistorySource, OmnibusReference } from "../src/lib/types"
import { referenceFromTimeline, type WindowSettings } from "../src/lib/window"

export const WARSAW: WindowSettings = {
  timeZone: "Europe/Warsaw",
  windowDays: 30,
}

export function at(iso: string): Date {
  return new Date(iso)
}

export function point(
  amount: number,
  from: string,
  to: string | null = null,
  source: HistorySource = "base",
  regionId: string | null = null
): HistoryPoint {
  return { amount, valid_from: at(from), valid_to: to ? at(to) : null, source, region_id: regionId }
}

export function price(overrides: Partial<CatalogPrice> = {}): CatalogPrice {
  return {
    amount: 100,
    currency_code: "eur",
    min_quantity: null,
    price_list_id: null,
    price_set_id: "pset_1",
    rules_count: 0,
    region_id: null,
    ...overrides,
  }
}

/** A stored row of `variant_1` in EUR, base price unless `price_list_id` is set. */
export function stored(
  id: string,
  amount: number,
  from: string,
  to: string | null = null,
  overrides: Partial<StoredRow> = {}
): StoredRow {
  return {
    id,
    variant_id: "variant_1",
    currency_code: "eur",
    price_list_id: null,
    ...point(amount, from, to, overrides.source ?? "base"),
    ...overrides,
  }
}

export function desired(
  amount: number,
  from: string | null = null,
  to: string | null = null,
  overrides: Partial<DesiredRow> = {}
): DesiredRow {
  return {
    variant_id: "variant_1",
    currency_code: "eur",
    price_list_id: null,
    region_id: null,
    product_id: "prod_1",
    source: "base",
    amount,
    valid_from: from ? at(from) : null,
    valid_to: to ? at(to) : null,
    ...overrides,
  }
}

/** Unit price a customer pays at `at`, straight from the rows in effect then. */
export function effectiveAmount(points: readonly HistoryPoint[], at: Date): number | null {
  const time = at.getTime()
  return amountOf(points.filter((point) => covers(point.valid_from, point.valid_to, time)))
}

/** Reference for the reduction that starts at `asOf`, from raw history rows. */
export function resolveOmnibusReference(
  input: WindowSettings & { entries: readonly HistoryPoint[]; asOf: Date; currencyCode: string }
): OmnibusReference | null {
  return referenceFromTimeline(effectiveTimeline(input.entries, input.currencyCode), input.asOf, input)
}

/** Omnibus data for one variant from raw history rows. */
export function omnibusForVariant(
  args: ReadSettings & {
    entries: readonly HistoryPoint[]
    currencyCode: string
    promotions?: readonly PromotionPoint[]
  }
): VariantOmnibus {
  const promotions = args.promotions ?? []
  return variantOmnibus({
    points: args.entries,
    promotions,
    segments: effectiveTimeline(args.entries, args.currencyCode, promotions),
    currencyCode: args.currencyCode,
    settings: args,
  })
}

/** Whether a scope owns a key, written from the definition of `HistoryScope`. */
export function inScope(key: HistoryKey, scope: HistoryScope): boolean {
  switch (scope.kind) {
    case "base":
      return key.variant_id === scope.variant_id && key.price_list_id === null
    case "variant":
      return key.variant_id === scope.variant_id
    case "price_list":
      return (
        key.price_list_id === scope.price_list_id &&
        (scope.variant_ids === null || scope.variant_ids.includes(key.variant_id))
      )
  }
}
