import type { MedusaResponse, MedusaStoreRequest } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"

import { omnibusForVariant, type VariantOmnibus } from "../../../../lib/read"
import { OMNIBUS_MODULE } from "../../../../modules/omnibus"
import type OmnibusModuleService from "../../../../modules/omnibus/service"
import { queryOf } from "../../../../workflows/steps/catalog"
import type { StoreOmnibusPricesQueryType } from "./validators"
import { loadVisibleVariantIds } from "./visibility"

export type StoreOmnibusPricesResponse = {
  currency_code: string
  /** Only variants of published products in the key's sales channels. */
  prices: Record<string, VariantOmnibus>
}

/**
 * Omnibus data for up to 100 variants in one currency: the current unit
 * price, the start of the step that set it, and the reference price for
 * that step (or for `as_of`, when given). Variants the storefront may not
 * see are left out.
 */
export async function GET(
  req: MedusaStoreRequest<unknown, StoreOmnibusPricesQueryType>,
  res: MedusaResponse<StoreOmnibusPricesResponse>
) {
  const { variant_ids, currency_code, as_of } = req.validatedQuery
  const salesChannelIds = req.publishable_key_context.sales_channel_ids ?? []
  if (salesChannelIds.length === 0) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Publishable key needs to have a sales channel configured"
    )
  }

  const visible = await loadVisibleVariantIds(queryOf(req.scope), variant_ids, salesChannelIds)
  const variantIds = variant_ids.filter((id) => visible.has(id))
  const omnibus = req.scope.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const options = await omnibus.getOptions()
  const history = await omnibus.listHistory({ variant_ids: variantIds, currency_code })
  const now = new Date()
  const asOf = as_of ? new Date(as_of) : null

  const prices: Record<string, VariantOmnibus> = {}
  for (const variantId of variantIds) {
    prices[variantId] = omnibusForVariant({
      entries: history[variantId] ?? [],
      currencyCode: currency_code,
      timeZone: options.timeZone,
      windowDays: options.windowDays,
      now,
      asOf,
    })
  }
  res.json({ currency_code, prices })
}
