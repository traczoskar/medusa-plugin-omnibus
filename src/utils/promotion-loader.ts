import type { PromotionLoader } from "../lib/read"
import type OmnibusModuleService from "../modules/omnibus/service"
import type { Query } from "./query"

type VariantProduct = { id: string; product_id?: string | null }

/** The product id of each variant that exists. */
export async function loadVariantProductIds(
  query: Query,
  variantIds: readonly string[]
): Promise<Map<string, string>> {
  if (variantIds.length === 0) return new Map()
  const { data } = await query.graph({
    entity: "product_variant",
    fields: ["id", "product_id"],
    filters: { id: [...variantIds] },
  })
  const products = new Map<string, string>()
  for (const variant of data as VariantProduct[]) {
    if (variant.product_id) products.set(variant.id, variant.product_id)
  }
  return products
}

/** Ids of the variants of these products, sorted. */
export async function loadProductVariantIds(
  query: Query,
  productIds: readonly string[]
): Promise<string[]> {
  if (productIds.length === 0) return []
  const { data } = await query.graph({
    entity: "product_variant",
    fields: ["id"],
    filters: { product_id: [...productIds] },
  })
  return (data as Array<{ id: string }>).map((variant) => variant.id).sort()
}

/**
 * Reads the promotion rows of each variant's product. A variant whose
 * product is unknown gets none.
 */
export function promotionLoader(
  omnibus: OmnibusModuleService,
  productOf: ReadonlyMap<string, string>
): PromotionLoader {
  return async (variantIds, since) => {
    const productIds = [...new Set(variantIds.map((id) => productOf.get(id)))].filter(
      (id): id is string => id !== undefined
    )
    const byProduct = await omnibus.listPromotionHistory({ product_ids: productIds, since })
    return Object.fromEntries(
      variantIds.map((id) => {
        const productId = productOf.get(id)
        return [id, productId ? (byProduct[productId] ?? []) : []]
      })
    )
  }
}
