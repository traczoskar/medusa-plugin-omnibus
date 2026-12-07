import type { MedusaContainer } from "@medusajs/framework/types"

import { OMNIBUS_MODULE } from "../modules/omnibus"
import type OmnibusModuleService from "../modules/omnibus/service"
import { listCandidatePromotionIds } from "../workflows/steps/promotion-catalog"
import { recordPromotionHistoryWorkflow } from "../workflows/record-promotion-history"
import { queryOf } from "./query"

/** Promotions per workflow run: each run reads every product once. */
const BATCH = 50

/**
 * Records every promotion that may lower a public price, and every one with
 * a row in effect now or later, so used-up budgets, started or ended
 * campaigns and missed events reach the history. Does nothing unless option
 * `promotions` is on.
 */
export async function recordAllPromotions(container: MedusaContainer): Promise<number> {
  const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const options = await omnibus.getOptions()
  if (!options.promotions) return 0
  const ids = [
    ...new Set([
      ...(await listCandidatePromotionIds(queryOf(container), options.promotionCodes)),
      ...(await omnibus.listOpenPromotionIds()),
    ]),
  ].sort()
  for (let index = 0; index < ids.length; index += BATCH) {
    await recordPromotionHistoryWorkflow(container).run({
      input: { promotion_ids: ids.slice(index, index + BATCH) },
    })
  }
  return ids.length
}
