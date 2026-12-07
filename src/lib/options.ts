import { CronExpressionParser } from "cron-parser"

import { assertTimeZone } from "./calendar"
import { DEFAULT_WINDOW_DAYS, MIN_WINDOW_DAYS, PRICE_LIST_TYPES, type PriceListType } from "./types"

const MAX_WINDOW_DAYS = 365

export type OmnibusPluginOptions = {
  /**
   * IANA time zone of the store's calendar, for example `Europe/Berlin`.
   * Required: the window is made of calendar days in this zone.
   */
  timeZone: string
  /** ISO 4217 codes to track. Default: the supported currencies of the store. */
  currencies?: string[]
  /** Days in the reference window. At least 30. Default: 30. */
  windowDays?: number
  /** Price list types that count as public prices. Default: both. */
  priceListTypes?: PriceListType[]
  /**
   * Syncs that may wait for or hold locks at once in one process. Set it
   * (2 is a good value) with a locking provider that holds a database
   * connection per lock, such as the Postgres provider. Default: no limit.
   */
  maxConcurrentSyncs?: number
  /**
   * Run the daily job that records every price again, to repair what a
   * missed event left behind. Default: true.
   */
  reconcile?: boolean
  /**
   * When the daily job runs: a cron expression with 5 fields (or 6 with
   * seconds), in the server's time zone. Default: `"30 2 * * *"`, every day
   * at 02:30.
   */
  reconcileSchedule?: string
  /**
   * Show the plugin's views in the admin: the price section on the product
   * page and the Omnibus report. With `false` the section is hidden, the
   * report page says it is turned off, and their admin routes answer 404.
   * Default: true.
   */
  admin?: boolean
  /**
   * Record automatic promotions of the Promotions module that lower the
   * price of a product for every customer, and include them in the price
   * history and the current price. Default: false.
   */
  promotions?: boolean
  /**
   * Promotions applied with a code that also count as public price
   * reductions, because the code is announced to everyone: a list of codes,
   * or `"targeted"` for every code promotion that targets products. A code
   * promotion with `omnibus_public: true` in its metadata counts too, so
   * the admin can mark one without a deploy. Only read when `promotions` is
   * true. Default: none.
   */
  promotionCodes?: string[] | "targeted"
  /**
   * Products the plugin leaves out, by the value of a product tag, for
   * example `["no-omnibus"]`: no history, no promotions, and the store route
   * leaves their variants out. Default: none.
   */
  excludeProductTags?: string[]
  /** Leave out gift card products, like `excludeProductTags`. Default: false. */
  excludeGiftCards?: boolean
}

export type ResolvedOmnibusOptions = {
  currencies: string[] | null
  timeZone: string
  windowDays: number
  priceListTypes: PriceListType[]
  maxConcurrentSyncs: number | null
  reconcile: boolean
  reconcileSchedule: string
  admin: boolean
  promotions: boolean
  promotionCodes: string[] | "targeted"
  excludeProductTags: string[]
  excludeGiftCards: boolean
}

export class OmnibusOptionsError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid medusa-plugin-omnibus options:\n- ${problems.join("\n- ")}`)
    this.name = "OmnibusOptionsError"
  }
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
}

function readCurrencies(value: unknown, problems: string[]): string[] | null {
  if (value === undefined) return null
  if (!isStringArray(value) || value.length === 0) {
    problems.push("currencies must be a non-empty array of ISO 4217 codes")
    return null
  }
  const codes = [...new Set(value.map((code) => code.trim().toLowerCase()))]
  const invalid = codes.filter((code) => !/^[a-z]{3}$/.test(code))
  if (invalid.length > 0) {
    problems.push(`currencies has invalid codes: ${invalid.join(", ")}`)
  }
  return codes
}

function readTimeZone(value: unknown, problems: string[]): string {
  if (typeof value !== "string" || value.length === 0) {
    problems.push(
      'timeZone is required: the IANA time zone of your store, for example "Europe/Berlin"'
    )
    return "UTC"
  }
  try {
    assertTimeZone(value)
  } catch {
    problems.push(`timeZone "${value}" is not a known IANA time zone`)
  }
  return value
}

function readWindowDays(value: unknown, problems: string[]): number {
  if (value === undefined) return DEFAULT_WINDOW_DAYS
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < MIN_WINDOW_DAYS ||
    value > MAX_WINDOW_DAYS
  ) {
    problems.push(
      `windowDays must be an integer from ${MIN_WINDOW_DAYS} to ${MAX_WINDOW_DAYS}`
    )
    return DEFAULT_WINDOW_DAYS
  }
  return value
}

function readPriceListTypes(
  value: unknown,
  problems: string[]
): PriceListType[] {
  if (value === undefined) return [...PRICE_LIST_TYPES]
  const known = new Set<string>(PRICE_LIST_TYPES)
  if (
    !isStringArray(value) ||
    value.length === 0 ||
    value.some((type) => !known.has(type))
  ) {
    problems.push(
      `priceListTypes must be a non-empty array of: ${PRICE_LIST_TYPES.join(", ")}`
    )
    return [...PRICE_LIST_TYPES]
  }
  return [...new Set(value)] as PriceListType[]
}

function readMaxConcurrentSyncs(value: unknown, problems: string[]): number | null {
  if (value === undefined) return null
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    problems.push("maxConcurrentSyncs must be a positive integer")
    return null
  }
  return value
}

function readPromotionCodes(value: unknown, problems: string[]): string[] | "targeted" {
  if (value === undefined) return []
  if (value === "targeted") return value
  if (!isStringArray(value) || value.some((code) => code.trim().length === 0)) {
    problems.push('promotionCodes must be an array of promotion codes or "targeted"')
    return []
  }
  return [...new Set(value.map((code) => code.trim()))]
}

function readProductTags(value: unknown, problems: string[]): string[] {
  if (value === undefined) return []
  if (!isStringArray(value) || value.some((tag) => tag.trim().length === 0)) {
    problems.push("excludeProductTags must be an array of product tag values")
    return []
  }
  return [...new Set(value.map((tag) => tag.trim()))]
}

function readFlag(
  name: string,
  value: unknown,
  problems: string[],
  fallback = true
): boolean {
  if (value === undefined) return fallback
  if (typeof value !== "boolean") {
    problems.push(`${name} must be true or false`)
    return fallback
  }
  return value
}

export const DEFAULT_RECONCILE_SCHEDULE = "30 2 * * *"

/** A cron expression with 5 or 6 fields that Medusa's scheduler (cron-parser) accepts. */
function readSchedule(value: unknown, problems: string[]): string {
  if (value === undefined) return DEFAULT_RECONCILE_SCHEDULE
  const fields = typeof value === "string" ? value.trim().split(/\s+/) : []
  const schedule = fields.join(" ")
  let valid = fields.length === 5 || fields.length === 6
  if (valid) {
    try {
      CronExpressionParser.parse(schedule)
    } catch {
      valid = false
    }
  }
  if (!valid) {
    problems.push('reconcileSchedule must be a cron expression, for example "30 2 * * *"')
    return DEFAULT_RECONCILE_SCHEDULE
  }
  return schedule
}

/** Applies defaults and reports every invalid option at once. */
export function resolveOptions(input: unknown): ResolvedOmnibusOptions {
  if (input === null || typeof input !== "object") {
    throw new OmnibusOptionsError([
      'options must be an object with at least a timeZone, for example { timeZone: "Europe/Berlin" }',
    ])
  }
  const raw = input as Record<string, unknown>
  const problems: string[] = []
  const resolved: ResolvedOmnibusOptions = {
    currencies: readCurrencies(raw.currencies, problems),
    timeZone: readTimeZone(raw.timeZone, problems),
    windowDays: readWindowDays(raw.windowDays, problems),
    priceListTypes: readPriceListTypes(raw.priceListTypes, problems),
    maxConcurrentSyncs: readMaxConcurrentSyncs(raw.maxConcurrentSyncs, problems),
    reconcile: readFlag("reconcile", raw.reconcile, problems),
    reconcileSchedule: readSchedule(raw.reconcileSchedule, problems),
    admin: readFlag("admin", raw.admin, problems),
    promotions: readFlag("promotions", raw.promotions, problems, false),
    promotionCodes: readPromotionCodes(raw.promotionCodes, problems),
    excludeProductTags: readProductTags(raw.excludeProductTags, problems),
    excludeGiftCards: readFlag("excludeGiftCards", raw.excludeGiftCards, problems, false),
  }
  if (problems.length > 0) throw new OmnibusOptionsError(problems)
  return resolved
}
