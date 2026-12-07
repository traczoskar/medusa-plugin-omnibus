import { toAmount } from "../../lib/money"
import { asRecord, readString, toCount, toDate } from "../../lib/parse"
import {
  publicPriceListType,
  type CatalogPrice,
  type CatalogPriceList,
  type CatalogVariant,
  type PriceSetOwner,
} from "../../lib/prices"
import type { HistoryScope } from "../../lib/scopes"
import type { PriceListType } from "../../lib/types"
import { chunks, type Query } from "../../utils/query"

/**
 * Reads the catalog through Query and normalizes it into the strict types of
 * `src/lib/prices.ts`. Anything the plugin cannot read safely is dropped
 * here, so the pure code never guesses.
 */

const PRICE_LIST_FIELDS = ["id", "type", "status", "starts_at", "ends_at", "rules_count"]

const PRICE_FIELDS = [
  "amount",
  "currency_code",
  "min_quantity",
  "price_list_id",
  "price_set_id",
  "rules_count",
  "price_rules.attribute",
  "price_rules.operator",
  "price_rules.value",
]

/** The region of a price whose only rule is `region_id = <id>`. */
function regionOf(rules: unknown): string | null {
  if (!Array.isArray(rules) || rules.length !== 1) return null
  const rule = asRecord(rules[0])
  if (readString(rule, "attribute") !== "region_id") return null
  if ((readString(rule, "operator") ?? "eq") !== "eq") return null
  return readString(rule, "value")
}

function toCatalogPrice(value: unknown): CatalogPrice | null {
  const record = asRecord(value)
  if (!record) return null
  const amount = toAmount(record.amount)
  const currencyCode = readString(record, "currency_code")
  const priceSetId = readString(record, "price_set_id")
  const rulesCount = toCount(record.rules_count)
  const hasMinQuantity = record.min_quantity !== null && record.min_quantity !== undefined
  const minQuantity = hasMinQuantity ? toAmount(record.min_quantity) : null
  if (
    amount === null ||
    !currencyCode ||
    !priceSetId ||
    rulesCount === null ||
    (hasMinQuantity && minQuantity === null)
  ) {
    return null
  }
  return {
    amount,
    currency_code: currencyCode.toLowerCase(),
    min_quantity: minQuantity,
    price_list_id: readString(record, "price_list_id"),
    price_set_id: priceSetId,
    rules_count: rulesCount,
    region_id: rulesCount === 1 ? regionOf(record.price_rules) : null,
  }
}

function toCatalogPrices(value: unknown): CatalogPrice[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const price = toCatalogPrice(entry)
    return price ? [price] : []
  })
}

function toCatalogVariant(value: unknown): CatalogVariant | null {
  const record = asRecord(value)
  const id = readString(record, "id")
  const productId = readString(record, "product_id")
  if (!record || !id || !productId) return null
  return {
    id,
    product_id: productId,
    price_set_id: readString(asRecord(record.price_set), "id"),
    prices: toCatalogPrices(record.prices),
  }
}

/** Set, but not a date the plugin can read. */
function isUnreadableDate(value: unknown): boolean {
  return value !== null && value !== undefined && toDate(value) === null
}

/**
 * A list with a date the plugin cannot read is dropped: guessing when it
 * applies could record a price nobody paid, so its rows stop applying.
 */
function toCatalogPriceList(value: unknown): CatalogPriceList | null {
  const record = asRecord(value)
  const id = readString(record, "id")
  const rulesCount = toCount(record?.rules_count)
  if (
    !record ||
    !id ||
    rulesCount === null ||
    isUnreadableDate(record.starts_at) ||
    isUnreadableDate(record.ends_at)
  ) {
    return null
  }
  return {
    id,
    type: readString(record, "type"),
    status: readString(record, "status"),
    starts_at: toDate(record.starts_at),
    ends_at: toDate(record.ends_at),
    rules_count: rulesCount,
    // Prices are read apart from the list (see `loadPriceListScopes`).
    prices: [],
  }
}

/**
 * Splits variants, asked for by id or by product, into live ones, with their
 * product, and ones that no longer exist (soft-deleted, or unknown ids).
 * Soft-deleted variants of a product count too. A variant that a product
 * update removed is gone for good, so pass its id: the caller finds it in
 * the history.
 */
export async function loadVariantStates(
  query: Query,
  filter: { variantIds: readonly string[]; productIds: readonly string[] }
): Promise<{ live: PriceSetOwner[]; removed: string[] }> {
  const productOf = new Map<string, string | null>()
  const collect = (data: unknown[]) => {
    for (const entry of data) {
      const record = asRecord(entry)
      const id = readString(record, "id")
      const productId = readString(record, "product_id")
      if (id) productOf.set(id, record?.deleted_at || !productId ? null : productId)
    }
  }
  const fields = ["id", "product_id", "deleted_at"]
  for (const ids of chunks(filter.variantIds)) {
    const { data } = await query.graph({
      entity: "product_variant",
      fields,
      filters: { id: ids },
      withDeleted: true,
    })
    collect(data)
  }
  for (const ids of chunks(filter.productIds)) {
    const { data } = await query.graph({
      entity: "product_variant",
      fields,
      filters: { product_id: ids },
      withDeleted: true,
    })
    collect(data)
  }
  const live: PriceSetOwner[] = []
  const removed = filter.variantIds.filter((id) => !productOf.has(id))
  for (const [id, productId] of productOf) {
    if (productId === null) removed.push(id)
    else live.push({ variant_id: id, product_id: productId })
  }
  live.sort((left, right) => (left.variant_id < right.variant_id ? -1 : 1))
  return { live, removed: [...new Set(removed)].sort() }
}

/**
 * Live variants with the base prices of their price sets. Medusa's variant
 * `prices` field leaves out the prices of price lists.
 */
export async function loadVariants(
  query: Query,
  variantIds: readonly string[]
): Promise<CatalogVariant[]> {
  const variants: CatalogVariant[] = []
  for (const ids of chunks(variantIds)) {
    const { data } = await query.graph({
      entity: "product_variant",
      fields: [
        "id",
        "product_id",
        "price_set.id",
        ...PRICE_FIELDS.map((field) => `prices.${field}`),
      ],
      filters: { id: ids },
    })
    for (const entry of data) {
      const variant = toCatalogVariant(entry)
      if (variant) variants.push(variant)
    }
  }
  return variants
}

/** Price lists by id, without prices. Deleted and unknown ids are absent. */
async function readPriceLists(
  query: Query,
  priceListIds: readonly string[]
): Promise<Map<string, CatalogPriceList>> {
  const lists = new Map<string, CatalogPriceList>()
  for (const ids of chunks(priceListIds)) {
    const { data } = await query.graph({
      entity: "price_list",
      fields: PRICE_LIST_FIELDS,
      filters: { id: ids },
    })
    for (const entry of data) {
      const list = toCatalogPriceList(entry)
      if (list) lists.set(list.id, list)
    }
  }
  return lists
}

/** The price set of each live variant, keyed by price set, with its owner. */
async function loadVariantOwners(
  query: Query,
  variantIds: readonly string[]
): Promise<Map<string, PriceSetOwner>> {
  const owners = new Map<string, PriceSetOwner>()
  for (const ids of chunks(variantIds)) {
    const { data } = await query.graph({
      entity: "product_variant",
      fields: ["id", "product_id", "price_set.id"],
      filters: { id: ids },
    })
    for (const entry of data) {
      const record = asRecord(entry)
      const id = readString(record, "id")
      const productId = readString(record, "product_id")
      const priceSetId = readString(asRecord(record?.price_set), "id")
      if (id && productId && priceSetId) {
        owners.set(priceSetId, { variant_id: id, product_id: productId })
      }
    }
  }
  return owners
}

/** The price lists with a price for any of the variants, with those variants, by list. */
export async function loadVariantPriceLists(
  query: Query,
  variantIds: readonly string[]
): Promise<Map<string, string[]>> {
  const owners = await loadVariantOwners(query, variantIds)
  const variantsByList = new Map<string, Set<string>>()
  for (const ids of chunks([...owners.keys()])) {
    const { data } = await query.graph({
      entity: "price",
      fields: ["price_list_id", "price_set_id"],
      filters: { price_set_id: ids, price_list_id: { $ne: null } },
    })
    for (const entry of data) {
      const record = asRecord(entry)
      const listId = readString(record, "price_list_id")
      const owner = owners.get(readString(record, "price_set_id") ?? "")
      if (!listId || !owner) continue
      const variants = variantsByList.get(listId) ?? new Set<string>()
      variants.add(owner.variant_id)
      variantsByList.set(listId, variants)
    }
  }
  return new Map([...variantsByList].map(([listId, ids]) => [listId, [...ids].sort()]))
}

/** The prices of one price list: all of them, or those of some price sets. */
async function loadPriceListPrices(
  query: Query,
  priceListId: string,
  priceSetIds: readonly string[] | null
): Promise<CatalogPrice[]> {
  if (priceSetIds === null) {
    const { data } = await query.graph({
      entity: "price",
      fields: PRICE_FIELDS,
      filters: { price_list_id: priceListId },
    })
    return toCatalogPrices(data)
  }
  const prices: CatalogPrice[] = []
  for (const ids of chunks(priceSetIds)) {
    const { data } = await query.graph({
      entity: "price",
      fields: PRICE_FIELDS,
      filters: { price_list_id: priceListId, price_set_id: ids },
    })
    prices.push(...toCatalogPrices(data))
  }
  return prices
}

/** The live variant, and its product, of each price set that belongs to one. */
export async function loadPriceSetOwners(
  query: Query,
  priceSetIds: readonly string[]
): Promise<Map<string, PriceSetOwner>> {
  const variantIdByPriceSet = new Map<string, string>()
  for (const ids of chunks(priceSetIds)) {
    const { data } = await query.graph({
      entity: "product_variant_price_set",
      fields: ["variant_id", "price_set_id"],
      filters: { price_set_id: ids },
    })
    for (const entry of data) {
      const record = asRecord(entry)
      const variantId = readString(record, "variant_id")
      const priceSetId = readString(record, "price_set_id")
      if (variantId && priceSetId) variantIdByPriceSet.set(priceSetId, variantId)
    }
  }

  const productIdByVariant = new Map<string, string>()
  for (const ids of chunks([...variantIdByPriceSet.values()])) {
    const { data } = await query.graph({
      entity: "product_variant",
      fields: ["id", "product_id"],
      filters: { id: ids },
    })
    for (const entry of data) {
      const record = asRecord(entry)
      const id = readString(record, "id")
      const productId = readString(record, "product_id")
      if (id && productId) productIdByVariant.set(id, productId)
    }
  }

  const owners = new Map<string, PriceSetOwner>()
  for (const [priceSetId, variantId] of variantIdByPriceSet) {
    const productId = productIdByVariant.get(variantId)
    if (productId) owners.set(priceSetId, { variant_id: variantId, product_id: productId })
  }
  return owners
}

/**
 * The price lists of the scopes, and the variant that owns each price set
 * of their prices. A list of a type the plugin records publicly (see
 * `publicPriceListType`) comes with the prices the scope asks for: all of
 * them, or those of some variants, so one changed price never loads a whole
 * list. Any other list comes without prices, since it records none.
 * Deleted and unknown lists are absent.
 */
export async function loadPriceListScopes(
  query: Query,
  scopes: ReadonlyArray<Extract<HistoryScope, { kind: "price_list" }>>,
  priceListTypes: readonly PriceListType[]
): Promise<{ lists: Map<string, CatalogPriceList>; ownerByPriceSet: Map<string, PriceSetOwner> }> {
  const headers = await readPriceLists(
    query,
    scopes.map((scope) => scope.price_list_id)
  )
  // Medusa's variant `prices` field leaves out list prices, so a scope of
  // some variants reads them by the variants' price sets.
  const variantOwners = await loadVariantOwners(
    query,
    scopes.flatMap((scope) => scope.variant_ids ?? [])
  )
  const priceSetByVariant = new Map(
    [...variantOwners].map(([priceSetId, owner]) => [owner.variant_id, priceSetId])
  )

  const lists = new Map<string, CatalogPriceList>()
  for (const scope of scopes) {
    const header = headers.get(scope.price_list_id)
    if (!header) continue
    const recorded = publicPriceListType(header, priceListTypes) !== null
    const priceSetIds =
      scope.variant_ids === null
        ? null
        : scope.variant_ids.flatMap((id) => priceSetByVariant.get(id) ?? [])
    const prices = recorded ? await loadPriceListPrices(query, header.id, priceSetIds) : []
    lists.set(header.id, { ...header, prices })
  }

  const ownerByPriceSet = await loadPriceSetOwners(
    query,
    [...lists.values()].flatMap((list) =>
      list.prices.flatMap((price) => (variantOwners.has(price.price_set_id) ? [] : [price.price_set_id]))
    )
  )
  for (const [priceSetId, owner] of variantOwners) ownerByPriceSet.set(priceSetId, owner)
  return { lists, ownerByPriceSet }
}

/** Supported currencies of every store, for when the options list none. */
export async function loadStoreCurrencies(query: Query): Promise<string[]> {
  const { data } = await query.graph({
    entity: "store",
    fields: ["supported_currencies.currency_code"],
  })
  const codes = new Set<string>()
  for (const entry of data) {
    const currencies = asRecord(entry)?.supported_currencies
    if (!Array.isArray(currencies)) continue
    for (const currency of currencies) {
      const code = readString(asRecord(currency), "currency_code")
      if (code) codes.add(code.toLowerCase())
    }
  }
  return [...codes].sort()
}
