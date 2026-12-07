import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { ContainerRegistrationKeys, OrderWorkflowEvents } from "@medusajs/framework/utils"

import { promotionDecision, promotionSettings } from "../lib/promotions"
import { OMNIBUS_MODULE } from "../modules/omnibus"
import type OmnibusModuleService from "../modules/omnibus/service"
import { loadPromotions, loadTaxInclusiveCurrencies } from "../utils/promotion-catalog"
import { queryOf } from "../utils/query"
import { recordPromotionHistoryWorkflow } from "../workflows/record-promotion-history"

type OrderAdjustments = {
  items?: Array<{ adjustments?: Array<{ promotion_id?: string | null } | null> | null } | null> | null
}

/**
 * An order uses up the limit of a promotion, or its campaign's budget,
 * without a promotion event. Ends the rows of the promotions of the order
 * that it used up, and of the other promotions of their campaigns, so the
 * price stops including them at once instead of at the next full sync.
 */
export default async function omnibusPromotionBudgetHandler({
  event,
  container,
}: SubscriberArgs<{ id: string }>) {
  const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const options = await omnibus.getOptions()
  if (!options.promotions) return
  try {
    const query = queryOf(container)
    const { data } = await query.graph({
      entity: "order",
      fields: ["items.adjustments.promotion_id"],
      filters: { id: event.data.id },
    })
    const used = new Set(
      ((data[0] ?? {}) as OrderAdjustments).items?.flatMap((item) =>
        (item?.adjustments ?? []).flatMap((adjustment) =>
          adjustment?.promotion_id ? [adjustment.promotion_id] : []
        )
      ) ?? []
    )
    if (used.size === 0) return
    const [promotions, taxInclusive] = await Promise.all([
      loadPromotions(query, [...used]),
      loadTaxInclusiveCurrencies(query),
    ])
    const settings = promotionSettings(options.promotionCodes, taxInclusive)
    const usedUp = [...promotions.values()].filter((promotion) => {
      const decision = promotionDecision(promotion, settings)
      return !decision.recorded && decision.reason === "used_up"
    })
    if (usedUp.length === 0) return
    // A campaign budget used up ends every promotion of the campaign.
    await recordPromotionHistoryWorkflow(container).run({
      input: {
        promotion_ids: usedUp.map((promotion) => promotion.id),
        campaign_ids: [
          ...new Set(usedUp.flatMap((promotion) => (promotion.campaign ? [promotion.campaign.id] : []))),
        ],
      },
    })
  } catch (error) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`medusa-plugin-omnibus: ${event.name} for ${event.data.id} failed`, error as Error)
    throw error
  }
}

export const config: SubscriberConfig = {
  event: OrderWorkflowEvents.PLACED,
  context: { subscriberId: "medusa-plugin-omnibus-promotion-budget" },
}
