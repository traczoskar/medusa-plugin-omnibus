import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import {
  ContainerRegistrationKeys,
  ProductVariantWorkflowEvents,
  ProductWorkflowEvents,
} from "@medusajs/framework/utils"

import {
  recordPriceHistoryWorkflow,
  type RecordPriceHistoryInput,
} from "../workflows/record-price-history"

type CatalogEvent = { id: string }

function inputFor(name: string, id: string): RecordPriceHistoryInput {
  switch (name) {
    case ProductWorkflowEvents.DELETED:
      return { deleted_product_ids: [id] }
    case ProductVariantWorkflowEvents.DELETED:
      return { deleted_variant_ids: [id] }
    case ProductVariantWorkflowEvents.CREATED:
    case ProductVariantWorkflowEvents.UPDATED:
      return { variant_ids: [id] }
    default:
      return { product_ids: [id] }
  }
}

export default async function omnibusCatalogHandler({
  event,
  container,
}: SubscriberArgs<CatalogEvent>) {
  try {
    await recordPriceHistoryWorkflow(container).run({
      input: inputFor(event.name, event.data.id),
    })
  } catch (error) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`medusa-plugin-omnibus: ${event.name} for ${event.data.id} failed`, error as Error)
    throw error
  }
}

export const config: SubscriberConfig = {
  event: [
    ProductWorkflowEvents.CREATED,
    ProductWorkflowEvents.UPDATED,
    ProductWorkflowEvents.DELETED,
    ProductVariantWorkflowEvents.CREATED,
    ProductVariantWorkflowEvents.UPDATED,
    ProductVariantWorkflowEvents.DELETED,
  ],
  context: { subscriberId: "medusa-plugin-omnibus-catalog" },
}
