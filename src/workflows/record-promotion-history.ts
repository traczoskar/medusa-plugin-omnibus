import { createWorkflow, WorkflowResponse } from "@medusajs/framework/workflows-sdk"

import {
  recordPromotionHistoryStep,
  type RecordPromotionHistoryInput,
} from "./steps/record-promotion-history"

export const recordPromotionHistoryWorkflowId = "omnibus-record-promotion-history"

/**
 * Records the promotions of what changed, when option `promotions` is on.
 * Run it from your own code when you change promotions outside Medusa's
 * workflows.
 */
export const recordPromotionHistoryWorkflow = createWorkflow(
  recordPromotionHistoryWorkflowId,
  (input: RecordPromotionHistoryInput) => {
    return new WorkflowResponse(recordPromotionHistoryStep(input))
  }
)

export type { RecordPromotionHistoryInput }
