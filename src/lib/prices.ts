import { PRICE_LIST_TYPES, type PriceListType } from "./types"

/** A price from the Pricing module, normalized when it is read. */
export type CatalogPrice = {
  amount: number
  /** Lower case. */
  currency_code: string
  min_quantity: number | null
  price_list_id: string | null
  price_set_id: string
  rules_count: number
}

/** A variant with every price of its price set. */
export type CatalogVariant = {
  id: string
  product_id: string
  price_set_id: string | null
  prices: CatalogPrice[]
}

/** The variant a price set belongs to. */
export type PriceSetOwner = {
  variant_id: string
  product_id: string
}

export type CatalogPriceList = {
  id: string
  type: string | null
  status: string | null
  starts_at: Date | null
  ends_at: Date | null
  rules_count: number
  prices: CatalogPrice[]
}

/** No minimum quantity, or a minimum of 1: the price of a single unit. */
export function isUnitQuantity(minQuantity: number | null): boolean {
  return minQuantity === null || minQuantity <= 1
}

/**
 * One unit price per price set and tracked currency. Prices with rules (a
 * region, for example) and quantity tiers are skipped. A price without
 * `min_quantity` wins over an explicit minimum of 1.
 */
export function pickUnitPrices(
  prices: readonly CatalogPrice[],
  currencies: readonly string[]
): CatalogPrice[] {
  const tracked = new Set(currencies.map((code) => code.toLowerCase()))
  const picked = new Map<string, CatalogPrice>()
  for (const price of prices) {
    if (!tracked.has(price.currency_code)) continue
    if (price.rules_count > 0 || !isUnitQuantity(price.min_quantity)) continue
    const key = `${price.price_set_id}|${price.currency_code}`
    const current = picked.get(key)
    if (!current || (price.min_quantity === null && current.min_quantity !== null)) {
      picked.set(key, price)
    }
  }
  return [...picked.values()]
}

function isPriceListType(
  type: string | null,
  tracked: readonly PriceListType[]
): type is PriceListType {
  return (
    (PRICE_LIST_TYPES as readonly string[]).includes(type ?? "") &&
    tracked.includes(type as PriceListType)
  )
}

/**
 * The type of a list whose prices every customer sees: active, of a tracked
 * type, and without rules. A rule (a customer group, for example) limits who
 * gets the price, so such a list is not recorded. Null for any other list.
 */
export function publicPriceListType(
  list: Pick<CatalogPriceList, "type" | "status" | "rules_count">,
  tracked: readonly PriceListType[]
): PriceListType | null {
  if (list.status !== "active" || list.rules_count > 0) return null
  return isPriceListType(list.type, tracked) ? list.type : null
}
