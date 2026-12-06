import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import {
  ContainerRegistrationKeys,
  PriceListWorkflowEvents,
  ProductVariantWorkflowEvents,
  ProductWorkflowEvents,
} from "@medusajs/framework/utils"

import {
  recordPriceHistoryWorkflow,
  type RecordPriceHistoryInput,
} from "../workflows/record-price-history"

/** Product, variant and price list workflow events all carry an id. */
type PriceEvent = { id: string; price_set_ids?: string[] }

const byProduct = (event: PriceEvent): RecordPriceHistoryInput => ({ product_ids: [event.id] })
const byVariant = (event: PriceEvent): RecordPriceHistoryInput => ({ variant_ids: [event.id] })
const byPriceList = (event: PriceEvent): RecordPriceHistoryInput => ({
  price_list_ids: [event.id],
})

/** Price events name the price sets they touched, so only those variants sync. */
const byPriceListPrices = (event: PriceEvent): RecordPriceHistoryInput =>
  event.price_set_ids?.length
    ? { price_list_prices: [{ price_list_id: event.id, price_set_ids: event.price_set_ids }] }
    : byPriceList(event)

const INPUT_BY_EVENT: Record<string, (event: PriceEvent) => RecordPriceHistoryInput> = {
  [ProductWorkflowEvents.CREATED]: byProduct,
  [ProductWorkflowEvents.UPDATED]: byProduct,
  [ProductWorkflowEvents.DELETED]: byProduct,
  [ProductVariantWorkflowEvents.CREATED]: byVariant,
  [ProductVariantWorkflowEvents.UPDATED]: byVariant,
  [ProductVariantWorkflowEvents.DELETED]: byVariant,
  [PriceListWorkflowEvents.CREATED]: byPriceList,
  [PriceListWorkflowEvents.UPDATED]: byPriceList,
  [PriceListWorkflowEvents.DELETED]: byPriceList,
  [PriceListWorkflowEvents.PRICES_ADDED]: byPriceListPrices,
  [PriceListWorkflowEvents.PRICES_UPDATED]: byPriceListPrices,
  [PriceListWorkflowEvents.PRICES_REMOVED]: byPriceListPrices,
}

export default async function omnibusPriceHistoryHandler({
  event,
  container,
}: SubscriberArgs<PriceEvent>) {
  const toInput = INPUT_BY_EVENT[event.name]
  if (!toInput) return
  try {
    await recordPriceHistoryWorkflow(container).run({ input: toInput(event.data) })
  } catch (error) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`medusa-plugin-omnibus: ${event.name} for ${event.data.id} failed`, error as Error)
    throw error
  }
}

export const config: SubscriberConfig = {
  event: Object.keys(INPUT_BY_EVENT),
  context: { subscriberId: "medusa-plugin-omnibus-price-history" },
}
