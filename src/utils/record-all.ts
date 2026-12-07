import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { recordAllPrices } from "./record-all-prices"
import { recordAllPromotions } from "./record-all-promotions"

let running: Promise<void> | null = null

async function run(container: MedusaContainer): Promise<void> {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  try {
    await recordAllPrices(container).done
  } catch (error) {
    logger.error("medusa-plugin-omnibus: full sync of prices failed", error as Error)
  }
  try {
    await recordAllPromotions(container)
  } catch (error) {
    logger.error("medusa-plugin-omnibus: full sync of promotions failed", error as Error)
  }
}

/**
 * The full sync of the daily job and of `POST /admin/omnibus/reconcile`:
 * every price (see `recordAllPrices`), then every promotion (see
 * `recordAllPromotions`). A failure of one part is logged and does not stop
 * the other. One runs per process at a time: a call while one runs returns
 * it with `started: false`.
 */
export function recordAll(container: MedusaContainer): { started: boolean; done: Promise<void> } {
  if (running) return { started: false, done: running }
  const done = run(container).finally(() => {
    running = null
  })
  running = done
  return { started: true, done }
}
