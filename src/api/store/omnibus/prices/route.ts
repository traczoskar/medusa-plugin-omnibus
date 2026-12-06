import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"

import { omnibusForVariant, type VariantOmnibus } from "../../../../lib/read"
import { OMNIBUS_MODULE } from "../../../../modules/omnibus"
import type OmnibusModuleService from "../../../../modules/omnibus/service"
import type { StoreOmnibusPricesQueryType } from "./validators"

export type StoreOmnibusPricesResponse = {
  currency_code: string
  prices: Record<string, VariantOmnibus>
}

/**
 * Omnibus data for up to 100 variants in one currency:
 * the current unit price, the start of the step that set it, and the
 * reference price for that step (or for `as_of`, when given).
 */
export async function GET(
  req: MedusaRequest<unknown, StoreOmnibusPricesQueryType>,
  res: MedusaResponse<StoreOmnibusPricesResponse>
) {
  const { variant_ids, currency_code, as_of } = req.validatedQuery as StoreOmnibusPricesQueryType
  const omnibus = req.scope.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  const options = await omnibus.getOptions()
  const history = await omnibus.listHistory({ variant_ids, currency_code })
  const now = new Date()
  const asOf = as_of ? new Date(as_of) : null

  const prices: Record<string, VariantOmnibus> = {}
  for (const variantId of variant_ids) {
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
