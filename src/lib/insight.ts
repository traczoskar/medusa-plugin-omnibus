import { covers } from "./interval"
import { sameMoney } from "./money"
import { variantOmnibus, type ReadSettings, type VariantOmnibus, type VariantRows } from "./read"
import { amountOf, effectiveTimeline, type PriceSegment, type PromotionPoint } from "./timeline"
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
   * Price in effect now without sale price lists and promotions: the
   * override or base price. Medusa returns it as `original_amount`. Null
   * when none applies.
   */
  regular_amount: number | null
  /** A sale price list or a promotion sets a price below the regular price now. */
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

/**
 * Steps that applied from `from` until `now`. A planned step is left out,
 * and the current step has no end (`to: null`) even when its end is planned.
 */
function stepsBetween(segments: readonly PriceSegment[], from: Date | null, now: Date): PriceStep[] {
  const start = from?.getTime() ?? Number.NEGATIVE_INFINITY
  const end = now.getTime()
  return segments
    .filter((segment) => segment.from.getTime() <= end)
    .filter((segment) => segment.to === null || segment.to.getTime() > start)
    .map((segment) => ({
      amount: segment.amount,
      from: segment.from.toISOString(),
      to: segment.to && segment.to.getTime() <= end ? segment.to.toISOString() : null,
    }))
}

/**
 * What the admin shows for one variant in one currency: the Omnibus data of
 * the current step, the regular price, whether a sale applies, whether the
 * regular price is above the reference, and the steps since the window of
 * the current step started. Expects the rows that end at or after the start
 * of that window, or never end, and the timeline they make (`readVariants`
 * reads exactly that).
 */
export function insightFromTimeline(
  rows: VariantRows,
  currencyCode: string,
  settings: ReadSettings
): VariantPriceInsight {
  const { points, segments } = rows
  const omnibus = variantOmnibus({ ...rows, currencyCode, settings })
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
    steps: stepsBetween(segments, windowStart, settings.now),
  }
}

/** `insightFromTimeline` from the rows alone. */
export function insightFromHistory(
  points: readonly HistoryPoint[],
  currencyCode: string,
  settings: ReadSettings,
  promotions: readonly PromotionPoint[] = []
): VariantPriceInsight {
  const rows: VariantRows = {
    points: [...points],
    promotions: [...promotions],
    segments: effectiveTimeline(points, currencyCode, promotions),
  }
  return insightFromTimeline(rows, currencyCode, settings)
}
