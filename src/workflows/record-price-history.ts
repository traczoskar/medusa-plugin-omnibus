import { createWorkflow, WorkflowResponse } from "@medusajs/framework/workflows-sdk"

import {
  recordPriceHistoryStep,
  type RecordPriceHistoryInput,
} from "./steps/record-price-history"

export const recordPriceHistoryWorkflowId = "omnibus-record-price-history"

/**
 * Records the current prices of what changed. Run it from your own code when
 * you write prices outside Medusa's workflows (an import script, for example).
 */
export const recordPriceHistoryWorkflow = createWorkflow(
  recordPriceHistoryWorkflowId,
  (input: RecordPriceHistoryInput) => {
    return new WorkflowResponse(recordPriceHistoryStep(input))
  }
)

export type { RecordPriceHistoryInput }
