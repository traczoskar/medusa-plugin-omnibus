import { asRecord, readString } from "../lib/parse"
import { chunks, type Query } from "./query"

/** The product id of each variant that exists. */
export async function loadVariantProductIds(
  query: Query,
  variantIds: readonly string[]
): Promise<Map<string, string>> {
  const products = new Map<string, string>()
  for (const ids of chunks(variantIds)) {
    const { data } = await query.graph({
      entity: "product_variant",
      fields: ["id", "product_id"],
      filters: { id: ids },
    })
    for (const entry of data) {
      const record = asRecord(entry)
      const id = readString(record, "id")
      const productId = readString(record, "product_id")
      if (id && productId) products.set(id, productId)
    }
  }
  return products
}

/** Ids of the variants of these products, sorted. */
export async function loadProductVariantIds(
  query: Query,
  productIds: readonly string[]
): Promise<string[]> {
  const ids: string[] = []
  for (const chunk of chunks(productIds)) {
    const { data } = await query.graph({
      entity: "product_variant",
      fields: ["id"],
      filters: { product_id: chunk },
    })
    for (const entry of data) {
      const id = readString(asRecord(entry), "id")
      if (id) ids.push(id)
    }
  }
  return ids.sort()
}
