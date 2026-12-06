import { createWorkflow, WorkflowResponse } from "@medusajs/framework/workflows-sdk"

import { applyPriceHistoryStep } from "./steps/apply-price-history"
import {
  planPriceHistoryStep,
  type RecordPriceHistoryInput,
} from "./steps/plan-price-history"

export const recordPriceHistoryWorkflowId = "omnibus-record-price-history"

/**
 * Records the current prices of what changed. Run it from your own code when
 * you write prices outside Medusa's workflows (an import script, for example).
 */
export const recordPriceHistoryWorkflow = createWorkflow(
  recordPriceHistoryWorkflowId,
  (input: RecordPriceHistoryInput) => {
    const plan = planPriceHistoryStep(input)
    const result = applyPriceHistoryStep(plan)
    return new WorkflowResponse(result)
  }
)

export type { RecordPriceHistoryInput }
