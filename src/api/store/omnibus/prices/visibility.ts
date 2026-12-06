import type { Query } from "../../../../workflows/steps/catalog"

type VariantVisibility = {
  id: string
  product?: {
    status?: string | null
    sales_channels?: Array<{ id: string } | null> | null
  } | null
}

/**
 * Ids of the variants a storefront may see: the product is published and
 * sold in one of the publishable key's sales channels, as on Medusa's own
 * store product routes.
 */
export async function loadVisibleVariantIds(
  query: Query,
  variantIds: readonly string[],
  salesChannelIds: readonly string[]
): Promise<Set<string>> {
  const channels = new Set(salesChannelIds)
  const { data } = await query.graph({
    entity: "product_variant",
    fields: ["id", "product.status", "product.sales_channels.id"],
    filters: { id: [...variantIds] },
  })
  const visible = new Set<string>()
  for (const variant of data as VariantVisibility[]) {
    const product = variant.product
    if (product?.status !== "published") continue
    if (product.sales_channels?.some((channel) => channel && channels.has(channel.id))) {
      visible.add(variant.id)
    }
  }
  return visible
}
