import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import {
  CampaignWorkflowEvents,
  ContainerRegistrationKeys,
  ProductWorkflowEvents,
  PromotionWorkflowEvents,
} from "@medusajs/framework/utils"

import {
  recordPromotionHistoryWorkflow,
  type RecordPromotionHistoryInput,
} from "../workflows/record-promotion-history"

/**
 * Promotion, campaign and product workflow events carry an id; a change of a
 * campaign's promotions also names the promotions added and removed.
 */
type PromotionEvent = {
  id: string
  added_promotion_ids?: string[]
  removed_promotion_ids?: string[]
}

const byPromotion = (event: PromotionEvent): RecordPromotionHistoryInput => ({
  promotion_ids: [event.id],
})
const byCampaign = (event: PromotionEvent): RecordPromotionHistoryInput => ({
  campaign_ids: [event.id],
  promotion_ids: [...(event.added_promotion_ids ?? []), ...(event.removed_promotion_ids ?? [])],
})
const byProduct = (event: PromotionEvent): RecordPromotionHistoryInput => ({
  product_ids: [event.id],
})

const INPUT_BY_EVENT: Record<string, (event: PromotionEvent) => RecordPromotionHistoryInput> = {
  [PromotionWorkflowEvents.CREATED]: byPromotion,
  [PromotionWorkflowEvents.UPDATED]: byPromotion,
  [PromotionWorkflowEvents.DELETED]: byPromotion,
  [PromotionWorkflowEvents.RULES_UPDATED]: byPromotion,
  [CampaignWorkflowEvents.CREATED]: byCampaign,
  [CampaignWorkflowEvents.UPDATED]: byCampaign,
  [CampaignWorkflowEvents.DELETED]: byCampaign,
  [CampaignWorkflowEvents.PROMOTIONS_UPDATED]: byCampaign,
  [ProductWorkflowEvents.CREATED]: byProduct,
  [ProductWorkflowEvents.UPDATED]: byProduct,
  [ProductWorkflowEvents.DELETED]: byProduct,
}

/** Does nothing unless option `promotions` is on (see `recordPromotionHistoryStep`). */
export default async function omnibusPromotionHistoryHandler({
  event,
  container,
}: SubscriberArgs<PromotionEvent>) {
  const toInput = INPUT_BY_EVENT[event.name]
  if (!toInput) return
  try {
    await recordPromotionHistoryWorkflow(container).run({ input: toInput(event.data) })
  } catch (error) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`medusa-plugin-omnibus: ${event.name} for ${event.data.id} failed`, error as Error)
    throw error
  }
}

export const config: SubscriberConfig = {
  event: Object.keys(INPUT_BY_EVENT),
  context: { subscriberId: "medusa-plugin-omnibus-promotion-history" },
}
