import type { MedusaContainer } from "@medusajs/framework/types"

import { DEFAULT_RECONCILE_SCHEDULE, OmnibusOptionsError, resolveOptions } from "../lib/options"
import { OMNIBUS_MODULE } from "../modules/omnibus"
import type OmnibusModuleService from "../modules/omnibus/service"
import { configuredPluginOptions } from "../utils/plugin-options"
import { recordAll } from "../utils/record-all"

/**
 * Records every price again once a day, so a missed event (a failed sync, a
 * price written outside Medusa's workflows, a deletion without an event)
 * leaves the history behind for one day at most. It also records every
 * promotion again: no event fires when a budget runs out. Option
 * `reconcile: false` turns it off.
 */
export default async function omnibusReconcileJob(container: MedusaContainer) {
  const omnibus = container.resolve<OmnibusModuleService>(OMNIBUS_MODULE)
  if (!(await omnibus.getOptions()).reconcile) return
  await recordAll(container).done
}

/** Option `reconcileSchedule`. Invalid options stop the app earlier, in the module. */
function reconcileSchedule(): string {
  try {
    return resolveOptions(configuredPluginOptions()).reconcileSchedule
  } catch (error) {
    if (error instanceof OmnibusOptionsError) return DEFAULT_RECONCILE_SCHEDULE
    throw error
  }
}

export const config = {
  name: "medusa-plugin-omnibus-reconcile",
  /**
   * Option `reconcileSchedule`, every day at 02:30 by default, in the
   * server's time zone. A getter, so it is read when Medusa registers the
   * job, after it loaded `medusa-config`, even if something imported this
   * file before (the integration tests do).
   */
  get schedule(): string {
    return reconcileSchedule()
  },
}
