import { currencyFractionDigits } from "./money"

/**
 * A reduction as the storefront may announce it: computed from the
 * reference, the lowest price of the window, never from a regular or
 * crossed-out price (CJEU C-330/23).
 */
export type Reduction = {
  /** The current price is below the reference at the currency's precision. */
  is_reduction: boolean
  /** Percentage off the reference, rounded down to a whole number. Null when not a reduction. */
  discount_percent: number | null
  /** Amount off the reference. Null when not a reduction. */
  savings_amount: number | null
}

const NO_REDUCTION: Reduction = { is_reduction: false, discount_percent: null, savings_amount: null }

/**
 * The reduction from `reference` to `current`. Both are compared in minor
 * units, and the percentage is rounded down so it never claims more than
 * the customer saves.
 */
export function reductionFrom(
  current: number | null,
  reference: number | null,
  currencyCode: string
): Reduction {
  if (current === null || reference === null) return NO_REDUCTION
  const scale = 10 ** currencyFractionDigits(currencyCode)
  const currentMinor = Math.round(current * scale)
  const referenceMinor = Math.round(reference * scale)
  if (referenceMinor <= 0 || currentMinor >= referenceMinor) return NO_REDUCTION
  const savingsMinor = referenceMinor - currentMinor
  return {
    is_reduction: true,
    discount_percent: Math.floor((savingsMinor * 100) / referenceMinor),
    savings_amount: savingsMinor / scale,
  }
}
