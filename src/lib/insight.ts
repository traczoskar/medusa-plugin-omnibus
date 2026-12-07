import { covers } from "./interval"
import { sameMoney } from "./money"
import { omnibusFromTimeline, type ReadSettings, type VariantOmnibus } from "./read"
import { amountOf, effectiveTimeline, type PriceSegment } from "./timeline"
import type { HistoryPoint } from "./types"
import { omnibusWindow } from "./window"

/**
 * `regular_above_reference`: a sale applies now and the regular price, the
 * one storefronts usually show crossed out, is higher than the reference.
 * A discount computed from the regular price then looks bigger than the
 * Omnibus Directive allows.
 */
export type PriceIssue = "regular_above_reference"

export type PriceStep = {
  amount: number
  from: string
  to: string | null
}

export type VariantPriceInsight = VariantOmnibus & {
  /**
   * Price in effect now without sale price lists: the override or base
   * price. Medusa returns it as `original_amount`. Null when none applies.
   */
  regular_amount: number | null
  /** A sale price list sets a price below the regular price now. */
  on_sale: boolean
  issue: PriceIssue | null
  /** Effective price steps from the start of the current step's window, oldest first. */
  steps: PriceStep[]
}

function isBelow(amount: number, than: number, currencyCode: string): boolean {
  return amount < than && !sameMoney(amount, than, currencyCode)
}

function regularAmount(points: readonly HistoryPoint[], now: Date): number | null {
  const time = now.getTime()
  const active = points.filter(
    (point) => point.source !== "sale" && covers(point.valid_from, point.valid_to, time)
  )
  return amountOf(active)
}

function stepsSince(segments: readonly PriceSegment[], from: Date | null): PriceStep[] {
  const start = from?.getTime() ?? Number.NEGATIVE_INFINITY
  return segments
    .filter((segment) => segment.to === null || segment.to.getTime() > start)
    .map((segment) => ({
      amount: segment.amount,
      from: segment.from.toISOString(),
      to: segment.to ? segment.to.toISOString() : null,
    }))
}

/**
 * What the admin shows for one variant in one currency: the Omnibus data of
 * the current step, the regular price, whether a sale applies, and whether
 * the regular price is above the reference. Expects the variant's whole
 * history in that currency, or at least the rows from the window of the
 * current step on.
 */
export function insightFromHistory(
  points: readonly HistoryPoint[],
  currencyCode: string,
  settings: ReadSettings
): VariantPriceInsight {
  const segments = effectiveTimeline(points, currencyCode)
  const omnibus = omnibusFromTimeline(segments, settings)
  const regular = regularAmount(points, settings.now)
  const onSale =
    omnibus.current_amount !== null &&
    regular !== null &&
    isBelow(omnibus.current_amount, regular, currencyCode)
  const reference = omnibus.reference
  const issue =
    onSale && reference && isBelow(reference.amount, regular!, currencyCode)
      ? "regular_above_reference"
      : null
  const windowStart = omnibus.as_of
    ? omnibusWindow(new Date(omnibus.as_of), settings).start
    : null
  return {
    ...omnibus,
    regular_amount: regular,
    on_sale: onSale,
    issue,
    steps: stepsSince(segments, windowStart),
  }
}
