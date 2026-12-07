import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"

import {
  promotionHasBudget,
  promotionVerdict,
  type CatalogPromotion,
  type PromotionSettings,
} from "../../../../lib/promotions"
import { OMNIBUS_MODULE } from "../../../../modules/omnibus"
import type OmnibusModuleService from "../../../../modules/omnibus/service"
import { queryOf } from "../../../../utils/query"
import {
  listCandidatePromotionIds,
  loadPromotions,
  loadTaxInclusiveCurrencies,
} from "../../../../workflows/steps/promotion-catalog"
import { assertAdminViews } from "../insights"
import type {
  AdminOmnibusPromotion,
  AdminOmnibusPromotionSkip,
  AdminOmnibusPromotionsResponse,
} from "../types"

function skipOf(
  promotion: CatalogPromotion,
  settings: PromotionSettings
): AdminOmnibusPromotionSkip | null {
  const verdict = promotionVerdict(promotion, settings)
  if (!verdict.recorded) return verdict.reason
  return promotionHasBudget(promotion) ? null : "used_up"
}

function toAdminPromotion(
  promotion: CatalogPromotion,
  skip: AdminOmnibusPromotionSkip | null,
  enabled: boolean
): AdminOmnibusPromotion {
  return {
    id: promotion.id,
    code: promotion.code,
    is_automatic: promotion.is_automatic,
    campaign_id: promotion.campaign?.id ?? null,
    starts_at: promotion.campaign?.starts_at?.toISOString() ?? null,
    ends_at: promotion.campaign?.ends_at?.toISOString() ?? null,
    recorded: enabled && skip === null,
    skip,
  }
}

/**
 * The active promotions that may lower a public price, each with whether
 * the price history counts it and, if not, why. Shows the verdicts also
 * while `promotions` is off, so a shop can check them before turning it on.
 */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse<AdminOmnibusPromotionsResponse>
) {
  await assertAdminViews(req.scope)
  const omnibus = req.scope.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const options = await omnibus.getOptions()
  const query = queryOf(req.scope)
  const ids = await listCandidatePromotionIds(query, options.promotionCodes)
  const [promotions, taxInclusive] = await Promise.all([
    loadPromotions(query, ids),
    loadTaxInclusiveCurrencies(query),
  ])
  const settings: PromotionSettings = {
    promotionCodes: options.promotionCodes,
    taxInclusive: (code) => taxInclusive.get(code) ?? false,
  }
  const active = [...promotions.values()].filter((promotion) => promotion.status === "active")
  active.sort(
    (left, right) =>
      (left.code ?? "").localeCompare(right.code ?? "") || left.id.localeCompare(right.id)
  )
  res.json({
    enabled: options.promotions,
    promotion_codes:
      options.promotionCodes === "targeted" ? "targeted" : [...options.promotionCodes],
    promotions: active.map((promotion) =>
      toAdminPromotion(promotion, skipOf(promotion, settings), options.promotions)
    ),
  })
}
