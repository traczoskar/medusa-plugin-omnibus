import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"

import type { VariantPriceInsight } from "../../../../lib/insight"
import { OMNIBUS_MODULE } from "../../../../modules/omnibus"
import type OmnibusModuleService from "../../../../modules/omnibus/service"
import { loadProductVariantIds } from "../../../../utils/promotion-catalog"
import { queryOf, type Query } from "../../../../utils/query"
import { assertAdminViews, loadInsights, readSettings } from "../insights"
import type { AdminOmnibusReportIssue, AdminOmnibusReportResponse } from "../types"
import type { AdminOmnibusReportQueryType } from "./validators"

type VariantRow = {
  id: string
  title: string | null
  sku: string | null
  product?: { id: string; title: string | null } | null
}

type Flagged = { variant_id: string; currency_code: string; insight: VariantPriceInsight }

function toIssue({ variant_id, currency_code, insight }: Flagged, variant?: VariantRow): AdminOmnibusReportIssue {
  return {
    variant_id,
    variant_title: variant?.title ?? null,
    sku: variant?.sku ?? null,
    product_id: variant?.product?.id ?? null,
    product_title: variant?.product?.title ?? null,
    currency_code,
    current_amount: insight.current_amount!,
    regular_amount: insight.regular_amount!,
    reference: insight.reference!,
    as_of: insight.as_of,
  }
}

/**
 * Variants to check per currency: those with a sale price now and, with
 * `promotions` on, those of the products a recorded promotion applies to now.
 */
async function loadReducedVariantIds(
  omnibus: OmnibusModuleService,
  query: Query,
  currencyCode: string | undefined
): Promise<Record<string, string[]>> {
  const reduced = await omnibus.listSaleVariantIds(currencyCode)
  const { promotions } = await omnibus.getOptions()
  if (!promotions) return reduced
  const variantIds = await loadProductVariantIds(
    query,
    await omnibus.listPromotedProductIds(currencyCode)
  )
  if (variantIds.length === 0) return reduced
  const currencies = currencyCode ? [currencyCode] : await omnibus.listCurrencyCodes(variantIds)
  for (const code of currencies) {
    reduced[code] = [...new Set([...(reduced[code] ?? []), ...variantIds])].sort()
  }
  return reduced
}

/**
 * Every variant on sale now, through a sale price list or a recorded
 * promotion, whose regular price, the one storefronts usually cross out, is
 * above the lowest price of the window. Only prices of the whole currency
 * count; region prices are left out. The reduced rows are found by the
 * database clock and judged by the application clock; the two differ by far
 * less than any price step.
 */
export async function GET(
  req: AuthenticatedMedusaRequest<unknown, AdminOmnibusReportQueryType>,
  res: MedusaResponse<AdminOmnibusReportResponse>
) {
  await assertAdminViews(req.scope)
  const omnibus = req.scope.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const onSale = await loadReducedVariantIds(
    omnibus,
    queryOf(req.scope),
    req.validatedQuery.currency_code
  )
  const settings = await readSettings(req.scope, new Date())
  let checked = 0
  const flagged: Flagged[] = []
  for (const [currency_code, variantIds] of Object.entries(onSale)) {
    const insights = await loadInsights(req.scope, variantIds, currency_code, settings)
    for (const variant_id of variantIds) {
      const insight = insights[variant_id]!
      if (!insight.on_sale) continue
      checked += 1
      if (insight.issue) flagged.push({ variant_id, currency_code, insight })
    }
  }

  const ids = [...new Set(flagged.map((item) => item.variant_id))]
  const { data } = ids.length
    ? await queryOf(req.scope).graph({
        entity: "variant",
        fields: ["id", "title", "sku", "product.id", "product.title"],
        filters: { id: ids },
      })
    : { data: [] }
  const variants = new Map((data as VariantRow[]).map((variant) => [variant.id, variant]))
  const issues = flagged.map((item) => toIssue(item, variants.get(item.variant_id)))
  issues.sort(
    (left, right) =>
      (left.product_title ?? "").localeCompare(right.product_title ?? "") ||
      (left.variant_title ?? "").localeCompare(right.variant_title ?? "") ||
      left.currency_code.localeCompare(right.currency_code)
  )
  res.json({ checked, issues })
}
