import { Module } from "@medusajs/framework/utils"

import OmnibusModuleService from "./service"

export const OMNIBUS_MODULE = "omnibus"

export default Module(OMNIBUS_MODULE, {
  service: OmnibusModuleService,
})

export { OmnibusModuleService }
export type {
  HistorySyncResult,
  ListHistoryInput,
  ListPromotionHistoryInput,
  OpenHistoryIds,
} from "./service"
