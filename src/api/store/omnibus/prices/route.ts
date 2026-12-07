import type { MedusaResponse, MedusaStoreRequest } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"

import { exclusionOf } from "../../../../lib/exclusions"
import { readOmnibus, type VariantOmnibus } from "../../../../lib/read"
import { OMNIBUS_MODULE } from "../../../../modules/omnibus"
import type OmnibusModuleService from "../../../../modules/omnibus/service"
import { promotionLoader } from "../../../../utils/promotion-loader"
import { queryOf } from "../../../../utils/query"
import type { StoreOmnibusPricesQueryType } from "./validators"
import { loadVisibleVariants } from "./visibility"

export type StoreOmnibusPricesResponse = {
  currency_code: string
  /**
   * Only variants of published products in the key's sales channels that
   * the options do not exclude.
   */
  prices: Record<string, VariantOmnibus>
}

/**
 * Omnibus data for up to 100 variants in one currency: the current unit
 * price, the start of the step that set it, the reference price for that
 * step (or for `as_of`, when given), and the reduction from the reference.
 * With `promotions` on, recorded promotions count in the current price.
 * With `region_id`, the region's prices count as Medusa prices them for
 * that region. Variants the storefront may not see, and those of excluded
 * products, are left out.
 */
export async function GET(
  req: MedusaStoreRequest<unknown, StoreOmnibusPricesQueryType>,
  res: MedusaResponse<StoreOmnibusPricesResponse>
) {
  const { variant_ids, currency_code, region_id, as_of } = req.validatedQuery
  const salesChannelIds = req.publishable_key_context.sales_channel_ids ?? []
  if (salesChannelIds.length === 0) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Publishable key needs to have a sales channel configured"
    )
  }

  const omnibus = req.scope.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const options = await omnibus.getOptions()
  const visible = await loadVisibleVariants(
    queryOf(req.scope),
    variant_ids,
    salesChannelIds,
    exclusionOf(options)
  )
  const variantIds = variant_ids.filter((id) => visible.has(id))
  const prices = await readOmnibus({
    variantIds,
    currencyCode: currency_code,
    timeZone: options.timeZone,
    windowDays: options.windowDays,
    now: new Date(),
    asOf: as_of ? new Date(as_of) : null,
    load: (ids, since) =>
      omnibus.listHistory({ variant_ids: ids, currency_code, region_id, since }),
    loadPromotions: options.promotions ? promotionLoader(omnibus, visible) : undefined,
  })
  res.json({ currency_code, prices })
}
