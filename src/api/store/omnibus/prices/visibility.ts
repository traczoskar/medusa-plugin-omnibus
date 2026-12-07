import { isExcluded, type ProductExclusion } from "../../../../lib/exclusions"
import { EXCLUSION_FIELDS, exclusionFactsOf } from "../../../../utils/exclusions"
import type { Query } from "../../../../utils/query"

type VariantVisibility = {
  id: string
  product?: {
    id: string
    status?: string | null
    sales_channels?: Array<{ id: string } | null> | null
  } | null
}

/**
 * The variants a storefront may see, with their product id: the product is
 * published and sold in one of the publishable key's sales channels, as on
 * Medusa's own store product routes, and the options do not exclude it.
 */
export async function loadVisibleVariants(
  query: Query,
  variantIds: readonly string[],
  salesChannelIds: readonly string[],
  exclusion: ProductExclusion
): Promise<Map<string, string>> {
  const channels = new Set(salesChannelIds)
  const { data } = await query.graph({
    entity: "product_variant",
    fields: [
      "id",
      "product.id",
      "product.status",
      "product.sales_channels.id",
      ...EXCLUSION_FIELDS.map((field) => `product.${field}`),
    ],
    filters: { id: [...variantIds] },
  })
  const visible = new Map<string, string>()
  for (const variant of data as VariantVisibility[]) {
    const product = variant.product
    if (product?.status !== "published") continue
    if (isExcluded(exclusionFactsOf(product), exclusion)) continue
    if (product.sales_channels?.some((channel) => channel && channels.has(channel.id))) {
      visible.set(variant.id, product.id)
    }
  }
  return visible
}
