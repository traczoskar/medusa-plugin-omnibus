import {
  pickUnitPrices,
  publicPriceListType,
  type CatalogPriceList,
  type CatalogVariant,
  type PriceSetOwner,
} from "./prices"
import type { HistoryPoint, HistorySource, PriceListType } from "./types"

/**
 * One variant, one currency, the base price (`price_list_id: null`) or one
 * price list, and the whole currency (`region_id: null`) or one region.
 */
export type HistoryKey = {
  variant_id: string
  currency_code: string
  price_list_id: string | null
  region_id: string | null
}

export type StoredRow = HistoryKey & HistoryPoint & { id: string }

/**
 * The price one key should have. `valid_from: null`, or a start in the past,
 * means from the moment of the sync: history is never written backwards.
 */
export type DesiredRow = HistoryKey & {
  /**
   * Product of the variant. Medusa deletes a variant removed through a
   * product update for good, so the history is how a product finds it.
   */
  product_id: string
  source: HistorySource
  amount: number
  valid_from: Date | null
  valid_to: Date | null
}

/**
 * The rows one sync owns. An owned key without a desired row stops applying.
 *
 * - `base`: the base-price rows of a variant.
 * - `price_list`: the rows of a price list, or only of `variant_ids`.
 * - `variant`: every row of a variant that no longer exists.
 */
export type HistoryScope =
  | { kind: "base"; variant_id: string }
  | { kind: "price_list"; price_list_id: string; variant_ids: string[] | null }
  | { kind: "variant"; variant_id: string }

export function keyOf(key: HistoryKey): string {
  return `${key.variant_id}|${key.currency_code}|${key.price_list_id ?? ""}|${key.region_id ?? ""}`
}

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

/**
 * Name of the lock a scope takes. A variant's base rows and its deletion
 * share one name, so they never run at the same time.
 */
export function scopeLockName(scope: HistoryScope): string {
  return scope.kind === "price_list"
    ? `price-list:${scope.price_list_id}`
    : `variant:${scope.variant_id}`
}

/**
 * Lock keys of the scopes, namespaced so they never collide with another
 * app's locks and sorted so every caller takes them in the same order.
 */
export function lockKeys(scopes: readonly HistoryScope[]): string[] {
  return [...new Set(scopes.map(scopeLockName))]
    .map((name) => `medusa-plugin-omnibus:${name}`)
    .sort()
}

/**
 * One scope per variant and per price list. A `variant` scope replaces the
 * `base` scope of the same variant. Price list scopes merge: a full list
 * wins, otherwise the variant ids add up.
 */
export function mergeScopes(scopes: readonly HistoryScope[]): HistoryScope[] {
  const variants = new Map<string, HistoryScope>()
  const lists = new Map<string, Set<string> | null>()
  for (const scope of scopes) {
    if (scope.kind === "price_list") {
      const known = lists.get(scope.price_list_id)
      if (known === null || scope.variant_ids === null) {
        lists.set(scope.price_list_id, null)
      } else {
        lists.set(scope.price_list_id, new Set([...(known ?? []), ...scope.variant_ids]))
      }
      continue
    }
    if (variants.get(scope.variant_id)?.kind !== "variant") {
      variants.set(scope.variant_id, scope)
    }
  }
  const merged: HistoryScope[] = [...variants.values()]
  for (const [id, variantIds] of lists) {
    merged.push({
      kind: "price_list",
      price_list_id: id,
      variant_ids: variantIds === null ? null : [...variantIds].sort(),
    })
  }
  return merged
}

/** The base unit price of a live variant in each tracked currency and region. */
export function desiredBaseRows(
  variant: CatalogVariant,
  currencies: readonly string[]
): DesiredRow[] {
  const priceSetId = variant.price_set_id
  if (!priceSetId) return []
  const own = variant.prices.filter(
    (price) => price.price_list_id === null && price.price_set_id === priceSetId
  )
  return pickUnitPrices(own, currencies).map((price) => ({
    variant_id: variant.id,
    currency_code: price.currency_code,
    price_list_id: null,
    region_id: price.region_id,
    product_id: variant.product_id,
    source: "base",
    amount: price.amount,
    valid_from: null,
    valid_to: null,
  }))
}

/**
 * The unit prices of a public price list (see `publicPriceListType`) for the
 * variants in scope, from the list's `starts_at` to its `ends_at`. A list
 * that is missing or not public wants nothing, so its rows stop applying.
 */
export function desiredPriceListRows(args: {
  list: CatalogPriceList | null
  scope: Extract<HistoryScope, { kind: "price_list" }>
  ownerByPriceSet: ReadonlyMap<string, PriceSetOwner>
  priceListTypes: readonly PriceListType[]
  currencies: readonly string[]
}): DesiredRow[] {
  const { list, scope } = args
  const source = list ? publicPriceListType(list, args.priceListTypes) : null
  if (!list || !source) return []
  const rows: DesiredRow[] = []
  for (const price of pickUnitPrices(list.prices, args.currencies)) {
    const owner = args.ownerByPriceSet.get(price.price_set_id)
    if (!owner) continue
    const key = {
      variant_id: owner.variant_id,
      currency_code: price.currency_code,
      price_list_id: list.id,
      region_id: price.region_id,
    }
    if (!inScope(key, scope)) continue
    rows.push({
      ...key,
      product_id: owner.product_id,
      source,
      amount: price.amount,
      valid_from: list.starts_at,
      valid_to: list.ends_at,
    })
  }
  return rows
}
