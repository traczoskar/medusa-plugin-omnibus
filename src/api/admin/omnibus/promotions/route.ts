import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"

import {
  promotionDecision,
  promotionSettings,
  type CatalogPromotion,
  type PromotionSkipReason,
} from "../../../../lib/promotions"
import { OMNIBUS_MODULE } from "../../../../modules/omnibus"
import type OmnibusModuleService from "../../../../modules/omnibus/service"
import {
  listCandidatePromotionIds,
  loadPromotions,
  loadTaxInclusiveCurrencies,
} from "../../../../utils/promotion-catalog"
import { queryOf } from "../../../../utils/query"
import { assertAdminViews } from "../insights"
import type { AdminOmnibusPromotion, AdminOmnibusPromotionsResponse } from "../types"

function toAdminPromotion(
  promotion: CatalogPromotion,
  skip: PromotionSkipReason | null,
  recorded: boolean
): AdminOmnibusPromotion {
  return {
    id: promotion.id,
    code: promotion.code,
    is_automatic: promotion.is_automatic,
    campaign_id: promotion.campaign?.id ?? null,
    starts_at: promotion.campaign?.starts_at?.toISOString() ?? null,
    ends_at: promotion.campaign?.ends_at?.toISOString() ?? null,
    recorded,
    skip,
  }
}

/**
 * The active promotions that may lower a public price, each with whether
 * the price history has rows for it now or later and, if it leaves it out,
 * why. Shows the reasons also while `promotions` is off, so a shop can check
 * them before turning it on.
 */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse<AdminOmnibusPromotionsResponse>
) {
  await assertAdminViews(req.scope)
  const omnibus = req.scope.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const options = await omnibus.getOptions()
  const query = queryOf(req.scope)
  const [ids, taxInclusive, open] = await Promise.all([
    listCandidatePromotionIds(query, options.promotionCodes),
    loadTaxInclusiveCurrencies(query),
    omnibus.listOpenPromotionIds(),
  ])
  const settings = promotionSettings(options.promotionCodes, taxInclusive)
  const recorded = new Set(open)
  const active = [...(await loadPromotions(query, ids)).values()].filter(
    (promotion) => promotion.status === "active"
  )
  active.sort(
    (left, right) =>
      (left.code ?? "").localeCompare(right.code ?? "") || left.id.localeCompare(right.id)
  )
  res.json({
    enabled: options.promotions,
    promotion_codes:
      options.promotionCodes === "targeted" ? "targeted" : [...options.promotionCodes],
    promotions: active.map((promotion) => {
      const decision = promotionDecision(promotion, settings)
      return toAdminPromotion(
        promotion,
        decision.recorded ? null : decision.reason,
        recorded.has(promotion.id)
      )
    }),
  })
}
