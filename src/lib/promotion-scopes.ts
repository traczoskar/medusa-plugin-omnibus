import type { PromotionKey } from "./promotions"

/**
 * The promotion rows one sync owns: every row of a promotion
 * (`product_ids: null`), or only its rows of `product_ids`.
 */
export type PromotionScope = { promotion_id: string; product_ids: readonly string[] | null }

/** Products each promotion owns, null for all of them. Scopes of one promotion merge. */
function ownershipOf(scopes: readonly PromotionScope[]): Map<string, Set<string> | null> {
  const owned = new Map<string, Set<string> | null>()
  for (const scope of scopes) {
    const known = owned.get(scope.promotion_id)
    if (known === null) continue
    if (scope.product_ids === null) owned.set(scope.promotion_id, null)
    else owned.set(scope.promotion_id, new Set([...(known ?? []), ...scope.product_ids]))
  }
  return owned
}

export function promotionScopesOwn(scopes: readonly PromotionScope[]): (key: PromotionKey) => boolean {
  const owned = ownershipOf(scopes)
  return (key) => {
    const products = owned.get(key.promotion_id)
    return products === null || (products !== undefined && products.has(key.product_id))
  }
}

export type PromotionRowCondition = { promotion_id: string[]; product_id?: string[] }

/**
 * Filter, in the syntax of Medusa's module services, for every row the
 * scopes own. Promotions that own the same products share one condition.
 */
export function ownedPromotionRowsFilter(scopes: readonly PromotionScope[]): {
  $or: PromotionRowCondition[]
} {
  const byProducts = new Map<string, { promotion_ids: string[]; product_ids: string[] | null }>()
  for (const [promotionId, products] of ownershipOf(scopes)) {
    const productIds = products ? [...products].sort() : null
    const group = productIds ? productIds.join(",") : ""
    const known = byProducts.get(group)
    if (known) known.promotion_ids.push(promotionId)
    else byProducts.set(group, { promotion_ids: [promotionId], product_ids: productIds })
  }
  return {
    $or: [...byProducts.values()].map(({ promotion_ids, product_ids }) => ({
      promotion_id: promotion_ids.sort(),
      ...(product_ids ? { product_id: product_ids } : {}),
    })),
  }
}

/**
 * Lock keys of promotion syncs, one per promotion, sorted, in the
 * namespace of the price locks.
 */
export function promotionLockKeys(promotionIds: readonly string[]): string[] {
  return [...new Set(promotionIds)].map((id) => `medusa-plugin-omnibus:promotion:${id}`).sort()
}
