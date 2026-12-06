import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { ContainerRegistrationKeys, PriceListWorkflowEvents } from "@medusajs/framework/utils"

import { recordPriceHistoryWorkflow } from "../workflows/record-price-history"

type PriceListEvent = { id: string; price_set_ids?: string[] }

export default async function omnibusPriceListsHandler({
  event,
  container,
}: SubscriberArgs<PriceListEvent>) {
  const input =
    event.name === PriceListWorkflowEvents.DELETED
      ? { deleted_price_list_ids: [event.data.id] }
      : { price_list_ids: [event.data.id] }
  try {
    await recordPriceHistoryWorkflow(container).run({ input })
  } catch (error) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`medusa-plugin-omnibus: ${event.name} for ${event.data.id} failed`, error as Error)
    throw error
  }
}

export const config: SubscriberConfig = {
  event: [
    PriceListWorkflowEvents.CREATED,
    PriceListWorkflowEvents.UPDATED,
    PriceListWorkflowEvents.DELETED,
    PriceListWorkflowEvents.PRICES_ADDED,
    PriceListWorkflowEvents.PRICES_UPDATED,
    PriceListWorkflowEvents.PRICES_REMOVED,
  ],
  context: { subscriberId: "medusa-plugin-omnibus-price-lists" },
}
