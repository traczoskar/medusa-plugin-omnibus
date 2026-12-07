import type { PromotionLoader } from "../lib/read"
import type OmnibusModuleService from "../modules/omnibus/service"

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
