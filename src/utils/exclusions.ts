import { excludesAny, isExcluded, type ExclusionFacts, type ProductExclusion } from "../lib/exclusions"
import { asRecord, readString, type UnknownRecord } from "../lib/parse"
import { chunks, type Query } from "./query"

/** Product fields `exclusionFactsOf` reads. */
export const EXCLUSION_FIELDS = ["is_giftcard", "tags.value"]

/** The exclusion facts of a product read with `EXCLUSION_FIELDS`. */
export function exclusionFactsOf(product: UnknownRecord | null): ExclusionFacts {
  const tags = Array.isArray(product?.tags) ? product.tags : []
  return {
    is_giftcard: product?.is_giftcard === true,
    tag_values: tags.flatMap((tag) => readString(asRecord(tag), "value") ?? []),
  }
}

/** The products the exclusion leaves out. Reads nothing when it leaves out none. */
export async function loadExcludedProductIds(
  query: Query,
  productIds: readonly string[],
  exclusion: ProductExclusion
): Promise<Set<string>> {
  const excluded = new Set<string>()
  if (!excludesAny(exclusion)) return excluded
  for (const ids of chunks(productIds)) {
    const { data } = await query.graph({
      entity: "product",
      fields: ["id", ...EXCLUSION_FIELDS],
      filters: { id: ids },
    })
    for (const entry of data) {
      const record = asRecord(entry)
      const id = readString(record, "id")
      if (id && isExcluded(exclusionFactsOf(record), exclusion)) excluded.add(id)
    }
  }
  return excluded
}
