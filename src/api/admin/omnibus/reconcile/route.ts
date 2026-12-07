import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { recordAllPrices } from "../../../../utils/record-all-prices"
import { recordAllPromotions } from "../../../../utils/record-all-promotions"

/**
 * Starts a full sync of every price, then of every promotion when option
 * `promotions` is on, in the background (see `recordAllPrices` and
 * `recordAllPromotions`) and answers at once. When one already runs in this
 * process, it is not started twice.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER)
  const { started, done } = recordAllPrices(req.scope)
  if (started) {
    done
      .then(() => recordAllPromotions(req.scope))
      .catch((error: Error) => logger.error("medusa-plugin-omnibus: full sync failed", error))
  }
  res.status(202).json({ status: started ? "started" : "already_running" })
}
