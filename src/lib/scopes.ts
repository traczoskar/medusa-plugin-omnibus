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

/**
 * The rows a scope owns, as a condition on the row's key: its variants (null
 * for every variant) and its price list (null for base rows, absent for rows
 * of any price list or none).
 */
type Ownership = {
  variant_ids: ReadonlySet<string> | null
  price_list_id?: string | null
}

function ownershipOf(scope: HistoryScope): Ownership {
  switch (scope.kind) {
    case "base":
      return { variant_ids: new Set([scope.variant_id]), price_list_id: null }
    case "variant":
      return { variant_ids: new Set([scope.variant_id]) }
    case "price_list":
      return {
        variant_ids: scope.variant_ids === null ? null : new Set(scope.variant_ids),
        price_list_id: scope.price_list_id,
      }
  }
}

/** Rows of any price list, base rows, or rows of one price list. */
function groupOf(priceListId: string | null | undefined): string {
  if (priceListId === undefined) return "any"
  return priceListId === null ? "base" : `list:${priceListId}`
}

/** The ownership of the scopes, one per group, with the variants of a group merged. */
function ownershipByGroup(scopes: readonly HistoryScope[]): Map<string, Ownership> {
  const merged = new Map<string, { variant_ids: Set<string> | null; price_list_id?: string | null }>()
  for (const scope of scopes) {
    const owned = ownershipOf(scope)
    const group = groupOf(owned.price_list_id)
    const previous = merged.get(group)
    if (!previous) {
      merged.set(group, { ...owned, variant_ids: owned.variant_ids && new Set(owned.variant_ids) })
    } else if (owned.variant_ids === null) {
      previous.variant_ids = null
    } else if (previous.variant_ids !== null) {
      for (const id of owned.variant_ids) previous.variant_ids.add(id)
    }
  }
  return merged
}

/**
 * Whether any of the scopes owns a key. Build it once and call it per row:
 * each call is a few map lookups, however many scopes there are.
 */
export function scopesOwn(scopes: readonly HistoryScope[]): (key: HistoryKey) => boolean {
  const byGroup = ownershipByGroup(scopes)
  const matches = (owned: Ownership | undefined, key: HistoryKey) =>
    owned !== undefined && (owned.variant_ids === null || owned.variant_ids.has(key.variant_id))
  return (key) =>
    matches(byGroup.get("any"), key) || matches(byGroup.get(groupOf(key.price_list_id)), key)
}

/** One condition of `ownedRowsFilter`: every field must match, a list matches any of its values. */
export type RowCondition = {
  variant_id?: string[]
  price_list_id?: string | null
}

/**
 * Filter, in the syntax of Medusa's module services, for every row the
 * scopes own. Conditions with the same price list merge their variants.
 */
export function ownedRowsFilter(scopes: readonly HistoryScope[]): { $or: RowCondition[] } {
  return {
    $or: [...ownershipByGroup(scopes).values()].map((owned) => ({
      ...(owned.variant_ids === null ? {} : { variant_id: [...owned.variant_ids].sort() }),
      ...(owned.price_list_id === undefined ? {} : { price_list_id: owned.price_list_id }),
    })),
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
  const owns = scopesOwn([scope])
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
    if (!owns(key)) continue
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
