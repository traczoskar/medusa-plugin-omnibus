import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"

import { planHistoryBatch, type ApplyHistoryInput } from "../../lib/batch"
import { OMNIBUS_MODULE } from "../../modules/omnibus"
import type OmnibusModuleService from "../../modules/omnibus/service"
import {
  graphQuery,
  loadDeletedProductVariantIds,
  loadPriceLists,
  loadStoreCurrencies,
  loadVariantIdsByPriceSet,
  loadVariants,
} from "./catalog"

export type RecordPriceHistoryInput = {
  /** Variants whose base prices may have changed. */
  variant_ids?: string[]
  /** Products whose variants' base prices may have changed. */
  product_ids?: string[]
  /** Price lists that were created or changed. */
  price_list_ids?: string[]
  /** Price lists that were deleted. */
  deleted_price_list_ids?: string[]
  /** Variants that were deleted. */
  deleted_variant_ids?: string[]
  /** Products that were deleted, with their variants. */
  deleted_product_ids?: string[]
}

export const planPriceHistoryStepId = "omnibus-plan-price-history"

/** Reads the prices an event touched and plans one batch of history changes. */
export const planPriceHistoryStep = createStep(
  planPriceHistoryStepId,
  async (input: RecordPriceHistoryInput, { container }) => {
    const now = new Date()
    const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
    const options = await omnibus.getOptions()
    const query = graphQuery(container)

    const currencies = options.currencies ?? (await loadStoreCurrencies(query))
    const { lists, missing } = await loadPriceLists(query, input.price_list_ids ?? [])
    const priceSetIds = lists.flatMap((list) =>
      (list.prices ?? []).flatMap((price) => (price.price_set_id ? [price.price_set_id] : []))
    )
    const variantIdByPriceSet = await loadVariantIdsByPriceSet(query, priceSetIds)
    const baseVariants = await loadVariants(query, {
      variantIds: input.variant_ids,
      productIds: input.product_ids,
    })
    const deletedVariantIds = [
      ...(input.deleted_variant_ids ?? []),
      ...(await loadDeletedProductVariantIds(query, input.deleted_product_ids ?? [])),
    ]

    const plan: ApplyHistoryInput = planHistoryBatch({
      baseVariants,
      priceLists: lists,
      missingPriceListIds: [...missing, ...(input.deleted_price_list_ids ?? [])],
      deletedVariantIds,
      variantIdByPriceSet,
      filter: options,
      currencies,
      now,
    })
    return new StepResponse(plan)
  }
)
