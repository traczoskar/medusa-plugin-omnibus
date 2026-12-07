import { toAmount } from "./money"

/**
 * Readers for untyped values that come from Medusa. Each returns null for
 * anything it cannot read safely.
 */

/** A valid date from a `Date`, an ISO string or a timestamp. */
export function toDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
  }
  return null
}

/** A non-negative integer, such as a count of rules. */
export function toCount(value: unknown): number | null {
  const count = toAmount(value)
  return count !== null && Number.isInteger(count) && count >= 0 ? count : null
}
