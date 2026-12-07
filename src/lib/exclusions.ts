import type { ResolvedOmnibusOptions } from "./options"

/**
 * Products the plugin leaves out (options `excludeProductTags` and
 * `excludeGiftCards`): they get no price or promotion history, and the
 * store route leaves their variants out.
 */
export type ProductExclusion = {
  /** Values of product tags, as in the options. */
  productTags: readonly string[]
  giftCards: boolean
}

/** What the exclusion reads of a product. */
export type ExclusionFacts = {
  is_giftcard: boolean
  tag_values: readonly string[]
}

export function exclusionOf(
  options: Pick<ResolvedOmnibusOptions, "excludeProductTags" | "excludeGiftCards">
): ProductExclusion {
  return { productTags: options.excludeProductTags, giftCards: options.excludeGiftCards }
}

/** Whether the exclusion can leave out any product, so callers skip reading products. */
export function excludesAny(exclusion: ProductExclusion): boolean {
  return exclusion.giftCards || exclusion.productTags.length > 0
}

export function isExcluded(product: ExclusionFacts, exclusion: ProductExclusion): boolean {
  if (exclusion.giftCards && product.is_giftcard) return true
  return product.tag_values.some((value) => exclusion.productTags.includes(value))
}
