import type { MedusaContainer } from "@medusajs/framework/types"

import { OMNIBUS_MODULE } from "../modules/omnibus"
import type OmnibusModuleService from "../modules/omnibus/service"
import { recordAllPrices } from "../utils/record-all-prices"
import { recordAllPromotions } from "../utils/record-all-promotions"

/**
 * Records every price again once a day, so a missed event (a failed sync, a
 * price written outside Medusa's workflows, a deletion without an event)
 * leaves the history behind for one day at most. With option `promotions`
 * it also records every promotion again: no event fires when a campaign
 * starts or ends or a budget runs out. Option `reconcile: false` turns it off.
 */
export default async function omnibusReconcileJob(container: MedusaContainer) {
  const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  if (!(await omnibus.getOptions()).reconcile) return
  await recordAllPrices(container).done
  await recordAllPromotions(container)
}

export const config = {
  name: "medusa-plugin-omnibus-reconcile",
  // Every day at 02:30, in the server's time zone.
  schedule: "30 2 * * *",
}
