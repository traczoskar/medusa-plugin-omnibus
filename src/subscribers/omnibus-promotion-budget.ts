import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { ContainerRegistrationKeys, OrderWorkflowEvents } from "@medusajs/framework/utils"

import { campaignBudgetUsedUp, promotionLimitUsedUp } from "../lib/promotions"
import { OMNIBUS_MODULE } from "../modules/omnibus"
import type OmnibusModuleService from "../modules/omnibus/service"
import { loadPromotions } from "../utils/promotion-catalog"
import { queryOf } from "../utils/query"
import { recordPromotionHistoryWorkflow } from "../workflows/record-promotion-history"

type OrderAdjustments = {
  items?: Array<{ adjustments?: Array<{ promotion_id?: string | null } | null> | null } | null> | null
}

/**
 * An order uses up the limit of a promotion, or its campaign's budget,
 * without a promotion event. Syncs the promotions of the order whose limit
 * is reached and the campaigns whose budget is spent, so the price stops
 * including them at once instead of at the next full sync.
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
    const promotions = [...(await loadPromotions(query, [...used])).values()]
    // Any promotion of a campaign spends its budget, also one the history
    // leaves out (a private code), and a spent budget ends them all.
    const promotionIds = promotions.filter(promotionLimitUsedUp).map((promotion) => promotion.id)
    const campaignIds = [
      ...new Set(
        promotions
          .filter(campaignBudgetUsedUp)
          .flatMap((promotion) => (promotion.campaign ? [promotion.campaign.id] : []))
      ),
    ]
    if (promotionIds.length === 0 && campaignIds.length === 0) return
    await recordPromotionHistoryWorkflow(container).run({
      input: { promotion_ids: promotionIds, campaign_ids: campaignIds },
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
