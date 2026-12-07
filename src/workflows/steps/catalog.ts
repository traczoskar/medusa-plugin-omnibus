import { toAmount } from "../../lib/money"
import { toCount, toDate } from "../../lib/parse"
import type { CatalogPrice, CatalogPriceList, CatalogVariant, PriceSetOwner } from "../../lib/prices"
import type { Query } from "../../utils/query"

/**
 * Reads the catalog through Query and normalizes it into the strict types of
 * `src/lib/prices.ts`. Anything the plugin cannot read safely is dropped
 * here, so the pure code never guesses.
 */

const CHUNK = 500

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

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null
}

function readString(record: UnknownRecord | null, key: string): string | null {
  const value = record?.[key]
  return typeof value === "string" && value.length > 0 ? value : null
}

/** The region of a price whose only rule is `region_id = <id>`. */
function regionOf(rules: unknown): string | null {
  if (!Array.isArray(rules) || rules.length !== 1) return null
  const rule = asRecord(rules[0])
  if (readString(rule, "attribute") !== "region_id") return null
  if ((readString(rule, "operator") ?? "eq") !== "eq") return null
  return readString(rule, "value")
}

function chunks(items: readonly string[]): string[][] {
  const unique = [...new Set(items.filter(Boolean))]
  const result: string[][] = []
  for (let index = 0; index < unique.length; index += CHUNK) {
    result.push(unique.slice(index, index + CHUNK))
  }
  return result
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

function toCatalogPriceList(value: unknown): CatalogPriceList | null {
  const record = asRecord(value)
  const id = readString(record, "id")
  const rulesCount = toCount(record?.rules_count)
  if (!record || !id || rulesCount === null) return null
  return {
    id,
    type: readString(record, "type"),
    status: readString(record, "status"),
    starts_at: toDate(record.starts_at),
    ends_at: toDate(record.ends_at),
    rules_count: rulesCount,
    prices: toCatalogPrices(record.prices),
  }
}

/**
 * Splits variants, asked for by id or by product, into live ones and ones
 * that no longer exist (soft-deleted, or unknown ids). Soft-deleted variants
 * of a product count too. A variant that a product update removed is gone
 * for good, so pass its id: the caller finds it in the history.
 */
export async function loadVariantStates(
  query: Query,
  filter: { variantIds: readonly string[]; productIds: readonly string[] }
): Promise<{ live: string[]; removed: string[] }> {
  const isDeleted = new Map<string, boolean>()
  const collect = (data: unknown[]) => {
    for (const entry of data) {
      const record = asRecord(entry)
      const id = readString(record, "id")
      if (id) isDeleted.set(id, Boolean(record?.deleted_at))
    }
  }
  for (const ids of chunks(filter.variantIds)) {
    const { data } = await query.graph({
      entity: "product_variant",
      fields: ["id", "deleted_at"],
      filters: { id: ids },
      withDeleted: true,
    })
    collect(data)
  }
  for (const ids of chunks(filter.productIds)) {
    const { data } = await query.graph({
      entity: "product_variant",
      fields: ["id", "deleted_at"],
      filters: { product_id: ids },
      withDeleted: true,
    })
    collect(data)
  }
  const live: string[] = []
  const removed = filter.variantIds.filter((id) => !isDeleted.has(id))
  for (const [id, deleted] of isDeleted) (deleted ? removed : live).push(id)
  return { live: live.sort(), removed: [...new Set(removed)].sort() }
}

/** Live variants with every price of their price sets. */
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

/** A price list to read: all of its prices, or only those of some price sets. */
export type PriceListRead = {
  price_list_id: string
  price_set_ids: readonly string[] | null
}

/**
 * Price lists with the prices asked for. A list read for some price sets
 * loads only their prices, so one changed price never loads a whole list.
 * Deleted and unknown ids are absent.
 */
export async function loadPriceLists(
  query: Query,
  reads: readonly PriceListRead[]
): Promise<Map<string, CatalogPriceList>> {
  const lists = new Map<string, CatalogPriceList>()
  const collect = (data: unknown[]) => {
    for (const entry of data) {
      const list = toCatalogPriceList(entry)
      if (list) lists.set(list.id, list)
    }
  }
  const whole = reads.flatMap((read) => (read.price_set_ids === null ? [read.price_list_id] : []))
  for (const ids of chunks(whole)) {
    const { data } = await query.graph({
      entity: "price_list",
      fields: [...PRICE_LIST_FIELDS, ...PRICE_FIELDS.map((field) => `prices.${field}`)],
      filters: { id: ids },
    })
    collect(data)
  }

  const partial = reads.flatMap((read) =>
    read.price_set_ids === null ? [] : [{ ...read, price_set_ids: read.price_set_ids }]
  )
  for (const ids of chunks(partial.map((read) => read.price_list_id))) {
    const { data } = await query.graph({
      entity: "price_list",
      fields: PRICE_LIST_FIELDS,
      filters: { id: ids },
    })
    collect(data)
  }
  for (const read of partial) {
    const list = lists.get(read.price_list_id)
    if (!list) continue
    for (const ids of chunks(read.price_set_ids)) {
      const { data } = await query.graph({
        entity: "price",
        fields: PRICE_FIELDS,
        filters: { price_list_id: read.price_list_id, price_set_id: ids },
      })
      list.prices.push(...toCatalogPrices(data))
    }
  }
  return lists
}

/** The price set of each live variant that has one. */
export async function loadVariantPriceSets(
  query: Query,
  variantIds: readonly string[]
): Promise<Map<string, string>> {
  const priceSetByVariant = new Map<string, string>()
  for (const ids of chunks(variantIds)) {
    const { data } = await query.graph({
      entity: "product_variant_price_set",
      fields: ["variant_id", "price_set_id"],
      filters: { variant_id: ids },
    })
    for (const entry of data) {
      const record = asRecord(entry)
      const variantId = readString(record, "variant_id")
      const priceSetId = readString(record, "price_set_id")
      if (variantId && priceSetId) priceSetByVariant.set(variantId, priceSetId)
    }
  }
  return priceSetByVariant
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
