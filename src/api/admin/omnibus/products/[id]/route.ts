import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"

import { exclusionOf, isExcluded } from "../../../../../lib/exclusions"
import type { VariantPriceInsight } from "../../../../../lib/insight"
import { OMNIBUS_MODULE } from "../../../../../modules/omnibus"
import type OmnibusModuleService from "../../../../../modules/omnibus/service"
import { EXCLUSION_FIELDS, exclusionFactsOf } from "../../../../../utils/exclusions"
import { queryOf } from "../../../../../utils/query"
import { assertAdminViews, loadInsights, readSettings } from "../../insights"
import type { AdminOmnibusProductResponse } from "../../types"

type ProductRow = {
  id: string
  is_giftcard?: boolean | null
  tags?: Array<{ value: string } | null> | null
  variants?: Array<{ id: string; title: string | null; sku: string | null }> | null
}

/**
 * Whether the options exclude a product, and the Omnibus data of every
 * variant of it, per currency: the current and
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
    fields: ["id", "variants.id", "variants.title", "variants.sku", ...EXCLUSION_FIELDS],
    filters: { id: productId },
  })
  const product = data[0] as ProductRow | undefined
  if (!product) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, `Product with id: ${productId} was not found`)
  }

  const variants = product.variants ?? []
  const omnibus = req.scope.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const excluded = isExcluded(exclusionFactsOf(product), exclusionOf(await omnibus.getOptions()))
  // An excluded product shows no prices, even rows a sync has not ended yet.
  const variantIds = excluded ? [] : variants.map((variant) => variant.id)
  const settings = await readSettings(req.scope, new Date())
  const currencies = await omnibus.listCurrencyCodes(variantIds)
  const byCurrency = new Map<string, Record<string, VariantPriceInsight>>()
  for (const code of currencies) {
    byCurrency.set(code, await loadInsights(req.scope, variantIds, code, settings))
  }

  res.json({
    product_id: product.id,
    excluded,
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
