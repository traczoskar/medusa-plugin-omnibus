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
 * Medusa's own store product routes.
 */
export async function loadVisibleVariants(
  query: Query,
  variantIds: readonly string[],
  salesChannelIds: readonly string[]
): Promise<Map<string, string>> {
  const channels = new Set(salesChannelIds)
  const { data } = await query.graph({
    entity: "product_variant",
    fields: ["id", "product.id", "product.status", "product.sales_channels.id"],
    filters: { id: [...variantIds] },
  })
  const visible = new Map<string, string>()
  for (const variant of data as VariantVisibility[]) {
    const product = variant.product
    if (product?.status !== "published") continue
    if (product.sales_channels?.some((channel) => channel && channels.has(channel.id))) {
      visible.set(variant.id, product.id)
    }
  }
  return visible
}
