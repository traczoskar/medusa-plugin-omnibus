import type { MedusaContainer } from "@medusajs/framework/types"
import { MedusaError } from "@medusajs/framework/utils"

import { insightFromTimeline, type VariantPriceInsight } from "../../../lib/insight"
import { readVariants, type ReadSettings } from "../../../lib/read"
import { OMNIBUS_MODULE } from "../../../modules/omnibus"
import type OmnibusModuleService from "../../../modules/omnibus/service"
import { loadVariantProductIds } from "../../../utils/promotion-catalog"
import { promotionLoader } from "../../../utils/promotion-loader"
import { queryOf } from "../../../utils/query"

/** Variants read in one batch. */
export const INSIGHT_BATCH_SIZE = 200

/**
 * Admin view of each variant in one currency, from bounded reads of its
 * prices of the whole currency (region prices are left out) and, with
 * `promotions` on, of its product's recorded promotions.
 */
export async function loadInsights(
  container: MedusaContainer,
  variantIds: readonly string[],
  currencyCode: string,
  settings: ReadSettings
): Promise<Record<string, VariantPriceInsight>> {
  const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const { promotions } = await omnibus.getOptions()
  const ids = [...new Set(variantIds)]
  const result: Record<string, VariantPriceInsight> = {}
  for (let start = 0; start < ids.length; start += INSIGHT_BATCH_SIZE) {
    const batchIds = ids.slice(start, start + INSIGHT_BATCH_SIZE)
    const loadPromotions = promotions
      ? promotionLoader(omnibus, await loadVariantProductIds(queryOf(container), batchIds))
      : undefined
    const batch = await readVariants(
      {
        ...settings,
        variantIds: batchIds,
        currencyCode,
        load: (variant_ids, since) =>
          omnibus.listHistory({ variant_ids, currency_code: currencyCode, since }),
        loadPromotions,
      },
      (rows) => insightFromTimeline(rows, currencyCode, settings)
    )
    Object.assign(result, batch)
  }
  return result
}

/** Read settings of the plugin's options at `now`. */
export async function readSettings(container: MedusaContainer, now: Date): Promise<ReadSettings> {
  const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const { timeZone, windowDays } = await omnibus.getOptions()
  return { timeZone, windowDays, now }
}

/** Answers 404 when the admin views are turned off (`admin: false`). */
export async function assertAdminViews(container: MedusaContainer): Promise<void> {
  const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const { admin } = await omnibus.getOptions()
  if (!admin) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      "The Omnibus admin views are turned off in the plugin options (admin: false)"
    )
  }
}
