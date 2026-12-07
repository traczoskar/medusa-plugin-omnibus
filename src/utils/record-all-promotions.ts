import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { OMNIBUS_MODULE } from "../modules/omnibus"
import type OmnibusModuleService from "../modules/omnibus/service"
import { recordPromotionHistoryWorkflow } from "../workflows/record-promotion-history"
import { listCandidatePromotionIds } from "./promotion-catalog"
import { queryOf } from "./query"

/**
 * Promotions per workflow run. Each run reads every product once while it
 * holds the locks of its promotions, so a product event of one of them waits
 * for it: a small batch keeps that wait short.
 */
const BATCH = 20

export type RecordAllPromotionsResult = {
  promotions: number
  /** Batches that failed. The next full sync retries them. */
  failed_batches: number
}

/**
 * Records every promotion that may lower a public price, and every one with
 * a row in effect now or later, so used-up budgets, started or ended
 * campaigns and missed events reach the history. With option `promotions`
 * off, it ends every open row instead: no promotion applies.
 *
 * A batch that fails is logged and counted, and the rest go on.
 */
export async function recordAllPromotions(
  container: MedusaContainer
): Promise<RecordAllPromotionsResult> {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const options = await omnibus.getOptions()
  const [candidates, open] = await Promise.all([
    options.promotions
      ? listCandidatePromotionIds(queryOf(container), options.promotionCodes)
      : Promise.resolve([]),
    omnibus.listOpenPromotionIds(),
  ])
  const ids = [...new Set([...candidates, ...open])].sort()
  const result: RecordAllPromotionsResult = { promotions: 0, failed_batches: 0 }
  for (let index = 0; index < ids.length; index += BATCH) {
    const batch = ids.slice(index, index + BATCH)
    try {
      await recordPromotionHistoryWorkflow(container).run({ input: { promotion_ids: batch } })
      result.promotions += batch.length
    } catch (error) {
      result.failed_batches += 1
      logger.error(
        `medusa-plugin-omnibus: full sync of ${batch.length} promotions failed`,
        error as Error
      )
    }
  }
  return result
}
