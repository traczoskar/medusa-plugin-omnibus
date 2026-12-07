import type { ILockingModule } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"

import type { PromotionScope } from "../../lib/plan"
import { desiredPromotionRows, type DesiredPromotionRow } from "../../lib/promotions"
import { OMNIBUS_MODULE } from "../../modules/omnibus"
import type OmnibusModuleService from "../../modules/omnibus/service"
import type { HistorySyncResult } from "../../modules/omnibus/service"
import { queryOf } from "../../utils/query"
import {
  listCampaignPromotionIds,
  listCandidatePromotionIds,
  loadAllPromotionProducts,
  loadPromotionProducts,
  loadPromotions,
  loadTaxInclusiveCurrencies,
} from "./promotion-catalog"
import { LOCK_TIMEOUT_SECONDS, syncLimit } from "./record-price-history"

export type RecordPromotionHistoryInput = {
  /** Promotions that were created, changed or deleted. */
  promotion_ids?: string[]
  /** Campaigns whose dates, budget or promotions changed, or that were deleted. */
  campaign_ids?: string[]
  /**
   * Products whose categories, collection, type, tags or discountable flag
   * may have changed, or that were deleted.
   */
  product_ids?: string[]
}

export const recordPromotionHistoryStepId = "omnibus-record-promotion-history"

const NOTHING: HistorySyncResult = { dropped: 0, ended: 0, extended: 0, created: 0 }

function promotionLockKeys(promotionIds: readonly string[]): string[] {
  return [...new Set(promotionIds)].map((id) => `medusa-plugin-omnibus:promotion:${id}`).sort()
}

/**
 * Syncs the promotion history of whatever the input touched, when option
 * `promotions` is on.
 *
 * - A promotion or campaign: every product the promotion applies to now.
 * - A product: that product in every promotion that may apply to it, and in
 *   those with a row for it.
 *
 * Holds Medusa's lock on each promotion while it reads and writes, like
 * `recordPriceHistoryStep`. No compensation, for the same reason.
 */
export const recordPromotionHistoryStep = createStep(
  recordPromotionHistoryStepId,
  async (input: RecordPromotionHistoryInput, { container }) => {
    const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
    const options = await omnibus.getOptions()
    if (!options.promotions) return new StepResponse(NOTHING)
    const locking = container.resolve<ILockingModule>(Modules.LOCKING)
    const query = queryOf(container)

    const wholePromotions = new Set(input.promotion_ids ?? [])
    if (input.campaign_ids?.length) {
      for (const id of await listCampaignPromotionIds(query, input.campaign_ids)) {
        wholePromotions.add(id)
      }
      for (const id of await omnibus.listPromotionIdsOfCampaigns(input.campaign_ids)) {
        wholePromotions.add(id)
      }
    }
    const productIds = [...new Set(input.product_ids ?? [])].sort()
    const productPromotions = productIds.length
      ? new Set([
          ...(await listCandidatePromotionIds(query, options.promotionCodes)),
          ...(await omnibus.listOpenPromotionIds(productIds)),
        ])
      : new Set<string>()
    for (const id of wholePromotions) productPromotions.delete(id)

    const scopes: PromotionScope[] = [
      ...[...wholePromotions].sort().map((id) => ({ promotion_id: id, product_ids: null })),
      ...[...productPromotions].sort().map((id) => ({ promotion_id: id, product_ids: productIds })),
    ]
    if (scopes.length === 0) return new StepResponse(NOTHING)

    const taxInclusive = await loadTaxInclusiveCurrencies(query)
    const settings = {
      promotionCodes: options.promotionCodes,
      taxInclusive: (code: string) => taxInclusive.get(code) ?? false,
    }
    const ids = scopes.map((scope) => scope.promotion_id)
    const result = await syncLimit(options.maxConcurrentSyncs)(() =>
      locking.execute(
        promotionLockKeys(ids),
        async (signal) => {
          const promotions = await loadPromotions(query, ids)
          const someProducts = productPromotions.size
            ? await loadPromotionProducts(query, productIds)
            : []
          const allProducts = wholePromotions.size ? await loadAllPromotionProducts(query) : []
          const desired: DesiredPromotionRow[] = []
          for (const scope of scopes) {
            desired.push(
              ...desiredPromotionRows({
                promotion: promotions.get(scope.promotion_id) ?? null,
                products: scope.product_ids === null ? allProducts : someProducts,
                settings,
              })
            )
          }
          signal?.throwIfAborted()
          return await omnibus.syncPromotionHistory(scopes, desired)
        },
        { timeout: LOCK_TIMEOUT_SECONDS }
      )
    )
    return new StepResponse(result)
  }
)
