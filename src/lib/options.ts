import { assertTimeZone } from "./calendar"
import { DEFAULT_TIME_ZONE, DEFAULT_WINDOW_DAYS, MIN_WINDOW_DAYS } from "./types"

export const PRICE_LIST_TYPES = ["sale", "override"] as const

export type PriceListType = (typeof PRICE_LIST_TYPES)[number]

const MAX_WINDOW_DAYS = 365

export type OmnibusPluginOptions = {
  /** ISO 4217 codes to track. Default: the currencies of the store's regions. */
  currencies?: string[]
  /** IANA time zone of the store's calendar. Default: `Europe/Warsaw`. */
  timeZone?: string
  /** Days in the reference window. At least 30. Default: 30. */
  windowDays?: number
  /** Price list types that count as public prices. Default: both. */
  priceListTypes?: PriceListType[]
  /** Price lists with a rule on any of these attributes are skipped. */
  excludedRuleAttributes?: string[]
  /** Run the daily reconciliation job. Default: true. */
  reconcile?: boolean
}

export type ResolvedOmnibusOptions = {
  currencies: string[] | null
  timeZone: string
  windowDays: number
  priceListTypes: PriceListType[]
  excludedRuleAttributes: string[]
  reconcile: boolean
}

export const DEFAULT_EXCLUDED_RULE_ATTRIBUTES = [
  "customer_group_id",
  "sales_channel_id",
]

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
  if (value === undefined) return DEFAULT_TIME_ZONE
  if (typeof value !== "string" || value.length === 0) {
    problems.push("timeZone must be an IANA time zone name")
    return DEFAULT_TIME_ZONE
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

function readExcludedRuleAttributes(
  value: unknown,
  problems: string[]
): string[] {
  if (value === undefined) return [...DEFAULT_EXCLUDED_RULE_ATTRIBUTES]
  if (!isStringArray(value)) {
    problems.push("excludedRuleAttributes must be an array of strings")
    return [...DEFAULT_EXCLUDED_RULE_ATTRIBUTES]
  }
  return [...new Set(value)]
}

function readReconcile(value: unknown, problems: string[]): boolean {
  if (value === undefined) return true
  if (typeof value !== "boolean") {
    problems.push("reconcile must be a boolean")
    return true
  }
  return value
}

/** Applies defaults and reports every invalid option at once. */
export function resolveOptions(input: unknown): ResolvedOmnibusOptions {
  if (input !== undefined && (input === null || typeof input !== "object")) {
    throw new OmnibusOptionsError(["options must be an object"])
  }
  const raw = (input ?? {}) as Record<string, unknown>
  const problems: string[] = []
  const resolved: ResolvedOmnibusOptions = {
    currencies: readCurrencies(raw.currencies, problems),
    timeZone: readTimeZone(raw.timeZone, problems),
    windowDays: readWindowDays(raw.windowDays, problems),
    priceListTypes: readPriceListTypes(raw.priceListTypes, problems),
    excludedRuleAttributes: readExcludedRuleAttributes(
      raw.excludedRuleAttributes,
      problems
    ),
    reconcile: readReconcile(raw.reconcile, problems),
  }
  if (problems.length > 0) throw new OmnibusOptionsError(problems)
  return resolved
}
