import type { IEventBusModuleService, MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"

import type { HistorySyncResult } from "../lib/plan"
import { OmnibusEvents, type OmnibusPricesUpdatedData } from "../modules/omnibus/events"
import { chunks } from "./query"

/**
 * Emits `omnibus.prices.updated` for the products a sync changed, in
 * messages of at most 500 products (a promotion on the whole catalog can
 * change thousands). The history is already written, so a failed emit is
 * logged and the sync still succeeds: running it again would find nothing
 * to change and emit nothing.
 */
export async function emitPricesUpdated(
  container: MedusaContainer,
  result: HistorySyncResult
): Promise<void> {
  if (result.product_ids.length === 0) return
  const messages = chunks(result.product_ids).map((ids) => {
    const data: OmnibusPricesUpdatedData = { product_ids: ids }
    return { name: OmnibusEvents.PRICES_UPDATED, data }
  })
  try {
    await container.resolve<IEventBusModuleService>(Modules.EVENT_BUS).emit(messages)
  } catch (error) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(
        `medusa-plugin-omnibus: could not emit ${OmnibusEvents.PRICES_UPDATED} for ${result.product_ids.length} products: ${(error as Error).message}`
      )
  }
}
