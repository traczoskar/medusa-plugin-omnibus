/**
 * Medusa v2 stores amounts in major units (19.99, not 1999) as BigNumber.
 * Reads a number, a numeric string, a bigint, or a BigNumber-like object.
 */
export function toAmount(value: unknown): number | null {
  if (value === null || value === undefined) return null
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (typeof value === "string") {
    if (value.trim() === "") return null
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  if (typeof value === "bigint") return Number(value)
  if (typeof value === "object") {
    const record = value as { numeric?: unknown; value?: unknown }
    if ("numeric" in record) {
      const numeric = toAmount(record.numeric)
      if (numeric !== null) return numeric
    }
    if ("value" in record && record.value !== value) {
      const inner = toAmount(record.value)
      if (inner !== null) return inner
    }
    if ("valueOf" in value && typeof value.valueOf === "function") {
      const raw = value.valueOf()
      if (raw !== value) return toAmount(raw)
    }
  }
  return null
}

const DEFAULT_FRACTION_DIGITS = 2

const fractionDigitsCache = new Map<string, number>()

/** Minor-unit precision of an ISO 4217 currency: 2 for EUR, 0 for JPY, 3 for KWD. */
export function currencyFractionDigits(currencyCode: string): number {
  const code = currencyCode.toUpperCase()
  const cached = fractionDigitsCache.get(code)
  if (cached !== undefined) return cached
  let digits = DEFAULT_FRACTION_DIGITS
  try {
    digits =
      new Intl.NumberFormat("en", {
        style: "currency",
        currency: code,
      }).resolvedOptions().maximumFractionDigits ?? DEFAULT_FRACTION_DIGITS
  } catch {
    digits = DEFAULT_FRACTION_DIGITS
  }
  fractionDigitsCache.set(code, digits)
  return digits
}

/** Equal after rounding both amounts to the currency's minor unit. */
export function sameMoney(
  left: number,
  right: number,
  currencyCode: string
): boolean {
  const scale = 10 ** currencyFractionDigits(currencyCode)
  return Math.round(left * scale) === Math.round(right * scale)
}
