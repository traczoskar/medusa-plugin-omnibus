import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"

import type { VariantPriceInsight } from "../../../../../lib/insight"
import { OMNIBUS_MODULE } from "../../../../../modules/omnibus"
import type OmnibusModuleService from "../../../../../modules/omnibus/service"
import { queryOf } from "../../../../../utils/query"
import { assertAdminViews, loadInsights, readSettings } from "../../insights"
import type { AdminOmnibusProductResponse } from "../../types"

type ProductRow = {
  id: string
  variants?: Array<{ id: string; title: string | null; sku: string | null }> | null
}

/**
 * Omnibus data of every variant of a product, per currency: the current and
 * regular price, the reference, whether a sale applies, whether the regular
 * price is above the reference, and the price steps of the window.
 */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse<AdminOmnibusProductResponse>
) {
  await assertAdminViews(req.scope)
  const productId = req.params.id!
  const { data } = await queryOf(req.scope).graph({
    entity: "product",
    fields: ["id", "variants.id", "variants.title", "variants.sku"],
    filters: { id: productId },
  })
  const product = data[0] as ProductRow | undefined
  if (!product) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, `Product with id: ${productId} was not found`)
  }

  const variants = product.variants ?? []
  const variantIds = variants.map((variant) => variant.id)
  const omnibus = req.scope.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const settings = await readSettings(req.scope, new Date())
  const currencies = await omnibus.listCurrencyCodes(variantIds)
  const byCurrency = new Map<string, Record<string, VariantPriceInsight>>()
  for (const code of currencies) {
    byCurrency.set(code, await loadInsights(req.scope, variantIds, code, settings))
  }

  res.json({
    product_id: product.id,
    window_days: settings.windowDays,
    variants: variants.map((variant) => ({
      id: variant.id,
      title: variant.title,
      sku: variant.sku,
      prices: currencies.flatMap((code) => {
        const insight = byCurrency.get(code)?.[variant.id]
        return insight && insight.current_amount !== null ? [{ currency_code: code, ...insight }] : []
      }),
    })),
  })
}
