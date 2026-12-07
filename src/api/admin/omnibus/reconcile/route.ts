import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { recordAllPrices } from "../../../../utils/record-all-prices"

/**
 * Starts a full sync of every price in the background (see
 * `recordAllPrices`) and answers at once. When one already runs in this
 * process, it is not started twice.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER)
  const { started, done } = recordAllPrices(req.scope)
  if (started) {
    done.catch((error: Error) => logger.error("medusa-plugin-omnibus: full sync failed", error))
  }
  res.status(202).json({ status: started ? "started" : "already_running" })
}
