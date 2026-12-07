import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"

import { recordAll } from "../../../../utils/record-all"

/**
 * Starts a full sync of every price and promotion in the background (see
 * `recordAll`) and answers at once. When one already runs in this process,
 * it is not started twice.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { started } = recordAll(req.scope)
  res.status(202).json({ status: started ? "started" : "already_running" })
}
