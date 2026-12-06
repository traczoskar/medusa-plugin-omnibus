import { priceListStepStart, toDate } from "./calendar"
import { toAmount } from "./money"
import type { HistorySource } from "./types"

/** A price as the Pricing module returns it. Only the fields this plugin reads. */
export type RawPrice = {
  amount?: unknown
  currency_code?: string | null
  min_quantity?: unknown
  price_list_id?: string | null
  price_set_id?: string | null
  rules_count?: number | null
}

export type PriceListRuleLike =
  | { attribute?: string | null }
  | Record<string, unknown>

/** A price list as the Pricing module or Query returns it. */
export type PriceListLike = {
  id: string
  type?: string | null
  status?: string | null
  starts_at?: string | Date | null
  ends_at?: string | Date | null
  created_at?: string | Date | null
  rules?: PriceListRuleLike[] | Record<string, unknown> | null
  price_list_rules?: Array<{ attribute?: string | null }> | null
  prices?: RawPrice[] | null
}

export type PriceListFilter = {
  priceListTypes: readonly string[]
  excludedRuleAttributes: readonly string[]
}

export type PlannedHistoryWrite = {
  price_set_id: string
  amount: number
  currency_code: string
  source: HistorySource
  price_list_id: string | null
  valid_from: string
  valid_to: string | null
}

export type PriceListPlan =
  | { action: "close" }
  | { action: "sync"; writes: PlannedHistoryWrite[] }

/** No minimum quantity, or a minimum of 1: the price of a single unit. */
export function isUnitQuantity(minQuantity: number | null): boolean {
  return minQuantity === null || minQuantity <= 1
}

function hasPriceRules(price: RawPrice): boolean {
  return typeof price.rules_count === "number" && price.rules_count > 0
}

function normalizeCurrencies(currencies: readonly string[]): Set<string> {
  return new Set(currencies.map((code) => code.toLowerCase()))
}

/** Rule attributes of a price list, whichever shape the caller loaded. */
export function priceListRuleAttributes(list: {
  rules?: PriceListRuleLike[] | Record<string, unknown> | null
  price_list_rules?: Array<{ attribute?: string | null }> | null
}): string[] {
  const attributes: string[] = []
  for (const rule of list.price_list_rules ?? []) {
    if (rule.attribute) attributes.push(rule.attribute)
  }
  const rules = list.rules
  if (Array.isArray(rules)) {
    for (const rule of rules) {
      if (rule && typeof rule === "object" && "attribute" in rule) {
        const attribute = rule.attribute
        if (typeof attribute === "string" && attribute.length > 0) {
          attributes.push(attribute)
        }
      }
    }
  } else if (rules && typeof rules === "object") {
    attributes.push(...Object.keys(rules))
  }
  return attributes
}

/**
 * A list counts as a public price when its type is tracked and it has no
 * rule on an excluded attribute. A customer-group price is not the price
 * every customer sees, so it stays out of the history.
 */
export function isRecordablePriceList(
  list: Pick<PriceListLike, "type" | "rules" | "price_list_rules">,
  filter: PriceListFilter
): boolean {
  if (list.type && !filter.priceListTypes.includes(list.type)) return false
  const excluded = new Set(filter.excludedRuleAttributes)
  return !priceListRuleAttributes(list).some((attribute) =>
    excluded.has(attribute)
  )
}

/** Unit prices in the tracked currencies. Tier prices and rule-scoped prices are skipped. */
export function pickUnitPrices<T extends RawPrice>(
  prices: readonly T[],
  currencies: readonly string[]
): T[] {
  const tracked = normalizeCurrencies(currencies)
  return prices.filter((price) => {
    if (!tracked.has((price.currency_code ?? "").toLowerCase())) return false
    if (hasPriceRules(price)) return false
    return isUnitQuantity(toAmount(price.min_quantity))
  })
}

/**
 * Base unit price per tracked currency: a price outside any price list, with
 * no rules, for a single unit. A price without `min_quantity` wins over an
 * explicit minimum of 1.
 */
export function pickBaseUnitPrices(
  prices: readonly RawPrice[],
  currencies: readonly string[]
): Array<{ amount: number; currency_code: string }> {
  const byCurrency = new Map<string, RawPrice>()
  for (const price of pickUnitPrices(prices, currencies)) {
    if (price.price_list_id) continue
    const code = (price.currency_code ?? "").toLowerCase()
    const current = byCurrency.get(code)
    const withoutMinimum = toAmount(price.min_quantity) === null
    if (!current || (withoutMinimum && toAmount(current.min_quantity) !== null)) {
      byCurrency.set(code, price)
    }
  }
  const picked: Array<{ amount: number; currency_code: string }> = []
  for (const [code, price] of byCurrency) {
    const amount = toAmount(price.amount)
    if (amount !== null) picked.push({ amount, currency_code: code })
  }
  return picked.sort((left, right) =>
    left.currency_code < right.currency_code ? -1 : 1
  )
}

/**
 * Start used when writing the next amount for one history key.
 * The first row may use the list's `starts_at`, including a past one.
 * A later amount must not reuse a start at or behind the open row: that
 * would close the previous price at its own start and drop it from the
 * window of this step.
 */
export function effectiveHistoryStart(args: {
  requestedFrom: Date
  openFrom: Date | null
  now: Date
}): Date {
  if (!args.openFrom) return args.requestedFrom
  if (args.requestedFrom.getTime() <= args.openFrom.getTime()) return args.now
  return args.requestedFrom
}

/**
 * What a price list should do to the history. An inactive or excluded list
 * closes its open rows. A tracked list writes one row per unit price in a
 * tracked currency, from the start of its reduction step to its `ends_at`.
 */
export function planPriceListSync(
  list: PriceListLike,
  args: PriceListFilter & { currencies: readonly string[]; now: Date }
): PriceListPlan {
  if (list.status && list.status !== "active") return { action: "close" }
  if (!isRecordablePriceList(list, args)) return { action: "close" }

  const validFrom = priceListStepStart(list, args.now).toISOString()
  const endsAt = toDate(list.ends_at)
  const validTo = endsAt ? endsAt.toISOString() : null
  const writes: PlannedHistoryWrite[] = []
  for (const price of pickUnitPrices(list.prices ?? [], args.currencies)) {
    const amount = toAmount(price.amount)
    if (amount === null || !price.price_set_id) continue
    writes.push({
      price_set_id: price.price_set_id,
      amount,
      currency_code: (price.currency_code ?? "").toLowerCase(),
      source: "price_list",
      price_list_id: list.id,
      valid_from: validFrom,
      valid_to: validTo,
    })
  }
  return { action: "sync", writes }
}
