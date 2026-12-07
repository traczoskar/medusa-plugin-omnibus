import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

import { recordAllPrices } from "../utils/record-all-prices"

/**
 * Records the current prices once, on the first `medusa db:migrate` after
 * the plugin is installed, so the history starts with today's prices rather
 * than with the next price change.
 *
 * Failed batches do not fail the migration: the daily job, or
 * `POST /admin/omnibus/reconcile`, records them later.
 */
export default async function recordCurrentPrices({ container }: { container: MedusaContainer }) {
  const result = await recordAllPrices(container).done
  if (result.failed_batches > 0) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(
        "medusa-plugin-omnibus: some current prices were not recorded. The daily job records them, or run POST /admin/omnibus/reconcile."
      )
  }
}
