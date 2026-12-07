import type { ILockingModule } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"

import { noHistoryChanges } from "../../lib/plan"
import { promotionLockKeys, type PromotionScope } from "../../lib/promotion-scopes"
import {
  desiredPromotionRows,
  productSelection,
  promotionSettings,
  type DesiredPromotionRow,
  type PromotionProduct,
  type PromotionSettings,
} from "../../lib/promotions"
import { OMNIBUS_MODULE } from "../../modules/omnibus"
import type OmnibusModuleService from "../../modules/omnibus/service"
import {
  listCampaignPromotionIds,
  listCandidatePromotionIds,
  loadPromotionProducts,
  loadPromotions,
  loadSelectedProducts,
  loadTaxInclusiveCurrencies,
} from "../../utils/promotion-catalog"
import { emitPricesUpdated } from "../../utils/events"
import { queryOf, type Query } from "../../utils/query"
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

type Context = { omnibus: OmnibusModuleService; query: Query }

/**
 * Promotions of the input that sync as a whole: those named, and those of
 * the campaigns, from the rows and, when promotions are on, the catalog.
 */
async function wholePromotionIds(
  input: RecordPromotionHistoryInput,
  enabled: boolean,
  { omnibus, query }: Context
) {
  const ids = new Set(input.promotion_ids ?? [])
  if (input.campaign_ids?.length) {
    if (enabled) {
      for (const id of await listCampaignPromotionIds(query, input.campaign_ids)) ids.add(id)
    }
    for (const id of await omnibus.listPromotionIdsOfCampaigns(input.campaign_ids)) ids.add(id)
  }
  return ids
}

/**
 * Promotions that may have rows for the products: those with a row for one
 * of them, and, with `settings`, those that apply to one of them now. The
 * check runs before the locks, so a product event locks only these; a
 * promotion that changes meanwhile syncs on its own event.
 */
async function productPromotionIds(
  productIds: readonly string[],
  settings: PromotionSettings | null,
  { omnibus, query }: Context
): Promise<Set<string>> {
  const ids = new Set(await omnibus.listOpenPromotionIds([...productIds]))
  if (!settings) return ids
  const candidates = await listCandidatePromotionIds(query, settings.promotionCodes)
  if (candidates.length === 0) return ids
  const [promotions, products] = await Promise.all([
    loadPromotions(query, candidates),
    loadPromotionProducts(query, productIds),
  ])
  for (const promotion of promotions.values()) {
    if (desiredPromotionRows({ promotion, products, settings }).length > 0) ids.add(promotion.id)
  }
  return ids
}

/**
 * The rows the scopes should have. Reads the promotions and products under
 * the locks. A whole promotion reads only the products its target rules
 * may select (see `productSelection`).
 */
async function desiredRowsOf(
  scopes: readonly PromotionScope[],
  productIds: readonly string[],
  settings: PromotionSettings,
  query: Query
): Promise<DesiredPromotionRow[]> {
  const hasSome = scopes.some((scope) => scope.product_ids !== null)
  const [promotions, someProducts] = await Promise.all([
    loadPromotions(
      query,
      scopes.map((scope) => scope.promotion_id)
    ),
    hasSome ? loadPromotionProducts(query, productIds) : ([] as PromotionProduct[]),
  ])
  const selections = scopes.flatMap((scope) => {
    const promotion = scope.product_ids === null ? promotions.get(scope.promotion_id) : undefined
    const selection = promotion ? productSelection(promotion, settings) : null
    return selection ? [selection] : []
  })
  const wholeProducts = await loadSelectedProducts(query, selections)
  return scopes.flatMap((scope) =>
    desiredPromotionRows({
      promotion: promotions.get(scope.promotion_id) ?? null,
      products: scope.product_ids === null ? wholeProducts : someProducts,
      settings,
    })
  )
}

/**
 * Syncs the promotion history of whatever the input touched.
 *
 * - A promotion or campaign: every product the promotion applies to now.
 * - A product: that product in every promotion with a row for it or that
 *   applies to it now.
 *
 * With option `promotions` off, no promotion applies: the touched rows end
 * and nothing new is read from the catalog.
 *
 * Holds Medusa's lock on each promotion while it reads and writes, and emits
 * `omnibus.prices.updated`, like `recordPriceHistoryStep`. No compensation,
 * for the same reason.
 */
export const recordPromotionHistoryStep = createStep(
  recordPromotionHistoryStepId,
  async (input: RecordPromotionHistoryInput, { container }) => {
    const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
    const options = await omnibus.getOptions()
    const context: Context = { omnibus, query: queryOf(container) }
    const settings = options.promotions
      ? promotionSettings(options, await loadTaxInclusiveCurrencies(context.query))
      : null

    const whole = await wholePromotionIds(input, options.promotions, context)
    const productIds = [...new Set(input.product_ids ?? [])].sort()
    const forProducts = productIds.length
      ? await productPromotionIds(productIds, settings, context)
      : new Set<string>()
    const scopes: PromotionScope[] = [
      ...[...whole].sort().map((id) => ({ promotion_id: id, product_ids: null })),
      ...[...forProducts]
        .filter((id) => !whole.has(id))
        .sort()
        .map((id) => ({ promotion_id: id, product_ids: productIds })),
    ]
    if (scopes.length === 0) return new StepResponse(noHistoryChanges())

    const locking = container.resolve<ILockingModule>(Modules.LOCKING)
    const result = await syncLimit(options.maxConcurrentSyncs)(() =>
      locking.execute(
        promotionLockKeys(scopes.map((scope) => scope.promotion_id)),
        async (signal) => {
          const desired = settings
            ? await desiredRowsOf(scopes, productIds, settings, context.query)
            : []
          signal?.throwIfAborted()
          return await omnibus.syncPromotionHistory(scopes, desired)
        },
        { timeout: LOCK_TIMEOUT_SECONDS }
      )
    )
    await emitPricesUpdated(container, result)
    return new StepResponse(result)
  }
)
