import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"

import type { OmnibusReference } from "../../../../lib/types"
import { OMNIBUS_MODULE } from "../../../../modules/omnibus"
import type OmnibusModuleService from "../../../../modules/omnibus/service"
import { queryOf } from "../../../../utils/query"
import { loadInsights } from "../insights"
import type { AdminOmnibusReportQueryType } from "./validators"

export type AdminOmnibusReportIssue = {
  variant_id: string
  variant_title: string | null
  sku: string | null
  product_id: string | null
  product_title: string | null
  currency_code: string
  current_amount: number
  regular_amount: number
  reference: OmnibusReference
  as_of: string | null
}

export type AdminOmnibusReportResponse = {
  /** Variant and currency pairs with a sale price in effect now. */
  checked: number
  /** Pairs whose regular price is above the reference, by product and variant title. */
  issues: AdminOmnibusReportIssue[]
}

type VariantRow = {
  id: string
  title: string | null
  sku: string | null
  product?: { id: string; title: string | null } | null
}

/**
 * Every variant on sale now whose regular price, the one storefronts
 * usually cross out, is above the lowest price of the window. Only prices
 * of the whole currency count; region prices are left out.
 */
export async function GET(
  req: AuthenticatedMedusaRequest<unknown, AdminOmnibusReportQueryType>,
  res: MedusaResponse<AdminOmnibusReportResponse>
) {
  const omnibus = req.scope.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const onSale = await omnibus.listSaleVariantIds(req.validatedQuery.currency_code)
  const now = new Date()
  let checked = 0
  const found: Array<Omit<AdminOmnibusReportIssue, "variant_title" | "sku" | "product_id" | "product_title">> = []
  for (const [code, variantIds] of Object.entries(onSale)) {
    const insights = await loadInsights(req.scope, variantIds, code, now)
    for (const id of variantIds) {
      const insight = insights[id]!
      if (!insight.on_sale) continue
      checked += 1
      if (insight.issue !== "regular_above_reference") continue
      found.push({
        variant_id: id,
        currency_code: code,
        current_amount: insight.current_amount!,
        regular_amount: insight.regular_amount!,
        reference: insight.reference!,
        as_of: insight.as_of,
      })
    }
  }

  const ids = [...new Set(found.map((issue) => issue.variant_id))]
  const { data } = ids.length
    ? await queryOf(req.scope).graph({
        entity: "variant",
        fields: ["id", "title", "sku", "product.id", "product.title"],
        filters: { id: ids },
      })
    : { data: [] }
  const variants = new Map((data as VariantRow[]).map((variant) => [variant.id, variant]))
  const issues = found.map((issue) => {
    const variant = variants.get(issue.variant_id)
    return {
      ...issue,
      variant_title: variant?.title ?? null,
      sku: variant?.sku ?? null,
      product_id: variant?.product?.id ?? null,
      product_title: variant?.product?.title ?? null,
    }
  })
  issues.sort(
    (left, right) =>
      (left.product_title ?? "").localeCompare(right.product_title ?? "") ||
      (left.variant_title ?? "").localeCompare(right.variant_title ?? "") ||
      left.currency_code.localeCompare(right.currency_code)
  )
  res.json({ checked, issues })
}
