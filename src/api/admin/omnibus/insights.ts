import type { MedusaContainer } from "@medusajs/framework/types"

import { insightFromHistory, type VariantPriceInsight } from "../../../lib/insight"
import { OMNIBUS_MODULE } from "../../../modules/omnibus"
import type OmnibusModuleService from "../../../modules/omnibus/service"

/** Variants whose history is read in one query. */
export const INSIGHT_BATCH_SIZE = 200

export type VariantSummary = {
  id: string
  title: string | null
  sku: string | null
  product_id: string
  product_title: string | null
}

/**
 * Admin view of each variant in one currency, from its whole history of
 * prices of the whole currency (region prices are left out).
 */
export async function loadInsights(
  container: MedusaContainer,
  variantIds: readonly string[],
  currencyCode: string,
  now: Date
): Promise<Record<string, VariantPriceInsight>> {
  const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const { timeZone, windowDays } = await omnibus.getOptions()
  const result: Record<string, VariantPriceInsight> = {}
  const ids = [...new Set(variantIds)]
  for (let start = 0; start < ids.length; start += INSIGHT_BATCH_SIZE) {
    const batch = ids.slice(start, start + INSIGHT_BATCH_SIZE)
    const history = await omnibus.listHistory({ variant_ids: batch, currency_code: currencyCode })
    for (const id of batch) {
      result[id] = insightFromHistory(history[id] ?? [], currencyCode, { timeZone, windowDays, now })
    }
  }
  return result
}
