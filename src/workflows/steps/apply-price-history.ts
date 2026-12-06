import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"

import { isEmptyApplyInput, type ApplyHistoryInput } from "../../lib/batch"
import { OMNIBUS_MODULE } from "../../modules/omnibus"
import type OmnibusModuleService from "../../modules/omnibus/service"

export const applyPriceHistoryStepId = "omnibus-apply-price-history"

/**
 * Writes one batch. There is no compensation: the history is an append-only
 * record of prices that were shown, and a later sync or the reconciliation
 * job converges it again.
 */
export const applyPriceHistoryStep = createStep(
  applyPriceHistoryStepId,
  async (input: ApplyHistoryInput, { container }) => {
    if (!isEmptyApplyInput(input)) {
      const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
      await omnibus.applyHistory(input)
    }
    return new StepResponse({ writes: input.writes.length })
  }
)
