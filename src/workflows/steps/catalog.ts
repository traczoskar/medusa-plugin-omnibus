import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import type { CatalogVariant } from "../../lib/batch"
import type { PriceListLike, RawPrice } from "../../lib/record"

const CHUNK = 100

const PRICE_FIELDS = [
  "amount",
  "currency_code",
  "min_quantity",
  "price_list_id",
  "price_set_id",
  "rules_count",
]

const VARIANT_FIELDS = [
  "id",
  "price_set.id",
  ...PRICE_FIELDS.map((field) => `prices.${field}`),
]

const PRICE_LIST_FIELDS = [
  "id",
  "type",
  "status",
  "starts_at",
  "ends_at",
  "created_at",
  "price_list_rules.attribute",
  ...PRICE_FIELDS.map((field) => `prices.${field}`),
]

type GraphQuery = {
  graph: (config: {
    entity: string
    fields: string[]
    filters?: Record<string, unknown>
    withDeleted?: boolean
  }) => Promise<{ data: unknown[] }>
}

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

function readNumber(record: UnknownRecord, key: string): number | null {
  const value = record[key]
  return typeof value === "number" ? value : null
}

function chunks<T>(items: readonly T[]): T[][] {
  const result: T[][] = []
  for (let index = 0; index < items.length; index += CHUNK) {
    result.push(items.slice(index, index + CHUNK))
  }
  return result
}

function unique(items: readonly string[] | undefined): string[] {
  return [...new Set((items ?? []).filter(Boolean))]
}

function readPrices(value: unknown): RawPrice[] {
  if (!Array.isArray(value)) return []
  const prices: RawPrice[] = []
  for (const entry of value) {
    const record = asRecord(entry)
    if (!record) continue
    prices.push({
      amount: record.amount,
      currency_code: readString(record, "currency_code"),
      min_quantity: record.min_quantity,
      price_list_id: readString(record, "price_list_id"),
      price_set_id: readString(record, "price_set_id"),
      rules_count: readNumber(record, "rules_count"),
    })
  }
  return prices
}

function toCatalogVariant(value: unknown): CatalogVariant | null {
  const record = asRecord(value)
  const id = readString(record, "id")
  if (!record || !id) return null
  return {
    id,
    price_set_id: readString(asRecord(record.price_set), "id"),
    prices: readPrices(record.prices),
  }
}

function toPriceList(value: unknown): PriceListLike | null {
  const record = asRecord(value)
  const id = readString(record, "id")
  if (!record || !id) return null
  const rules = Array.isArray(record.price_list_rules)
    ? record.price_list_rules
        .map((rule) => ({ attribute: readString(asRecord(rule), "attribute") }))
        .filter((rule) => rule.attribute !== null)
    : []
  return {
    id,
    type: readString(record, "type"),
    status: readString(record, "status"),
    starts_at: (record.starts_at as string | Date | null) ?? null,
    ends_at: (record.ends_at as string | Date | null) ?? null,
    created_at: (record.created_at as string | Date | null) ?? null,
    price_list_rules: rules,
    prices: readPrices(record.prices),
  }
}

export function graphQuery(container: MedusaContainer): GraphQuery {
  return container.resolve(ContainerRegistrationKeys.QUERY) as unknown as GraphQuery
}

/** Variants by id and by product, with every price of their price sets. */
export async function loadVariants(
  query: GraphQuery,
  filter: { variantIds?: string[]; productIds?: string[] }
): Promise<CatalogVariant[]> {
  const byId = new Map<string, CatalogVariant>()
  const collect = (data: unknown[]) => {
    for (const entry of data) {
      const variant = toCatalogVariant(entry)
      if (variant) byId.set(variant.id, variant)
    }
  }
  for (const ids of chunks(unique(filter.variantIds))) {
    const { data } = await query.graph({
      entity: "product_variant",
      fields: VARIANT_FIELDS,
      filters: { id: ids },
    })
    collect(data)
  }
  for (const ids of chunks(unique(filter.productIds))) {
    const { data } = await query.graph({
      entity: "product_variant",
      fields: VARIANT_FIELDS,
      filters: { product_id: ids },
    })
    collect(data)
  }
  return [...byId.values()]
}

/** Ids of the variants of products, including soft-deleted ones. */
export async function loadDeletedProductVariantIds(
  query: GraphQuery,
  productIds: string[]
): Promise<string[]> {
  const ids: string[] = []
  for (const chunk of chunks(unique(productIds))) {
    const { data } = await query.graph({
      entity: "product_variant",
      fields: ["id"],
      filters: { product_id: chunk },
      withDeleted: true,
    })
    for (const entry of data) {
      const id = readString(asRecord(entry), "id")
      if (id) ids.push(id)
    }
  }
  return ids
}

/** Price lists with all their prices. Ids that are not found are returned as missing. */
export async function loadPriceLists(
  query: GraphQuery,
  priceListIds: string[]
): Promise<{ lists: PriceListLike[]; missing: string[] }> {
  const lists: PriceListLike[] = []
  for (const ids of chunks(unique(priceListIds))) {
    const { data } = await query.graph({
      entity: "price_list",
      fields: PRICE_LIST_FIELDS,
      filters: { id: ids },
    })
    for (const entry of data) {
      const list = toPriceList(entry)
      if (list) lists.push(list)
    }
  }
  const found = new Set(lists.map((list) => list.id))
  return {
    lists,
    missing: unique(priceListIds).filter((id) => !found.has(id)),
  }
}

/** Variant id of each price set. */
export async function loadVariantIdsByPriceSet(
  query: GraphQuery,
  priceSetIds: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  for (const ids of chunks(unique(priceSetIds))) {
    const { data } = await query.graph({
      entity: "product_variant_price_set",
      fields: ["variant_id", "price_set_id"],
      filters: { price_set_id: ids },
    })
    for (const entry of data) {
      const record = asRecord(entry)
      const variantId = readString(record, "variant_id")
      const priceSetId = readString(record, "price_set_id")
      if (variantId && priceSetId) map.set(priceSetId, variantId)
    }
  }
  return map
}

/** Currencies of every store, when the plugin options do not list them. */
export async function loadStoreCurrencies(query: GraphQuery): Promise<string[]> {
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
