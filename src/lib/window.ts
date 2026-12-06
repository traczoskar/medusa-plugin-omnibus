import { addCalendarDays, zonedDayStart } from "./calendar"
import { effectiveTimeline, segmentAt, type PriceSegment } from "./timeline"
import type { HistoryPoint, OmnibusReference } from "./types"

export type WindowSettings = {
  timeZone: string
  windowDays: number
}

export type WindowBounds = {
  start: Date
  end: Date
}

export type ResolveReferenceInput = WindowSettings & {
  /** Unit-price history of one variant in one currency, every source. */
  entries: readonly HistoryPoint[]
  /** Start of the reduction step. */
  asOf: Date
  currencyCode: string
}

/**
 * The window ends at local midnight of the day the reduction starts and
 * covers `windowDays` full calendar days before it. A price that starts on
 * the reduction day itself is never part of the window.
 */
export function omnibusWindow(
  asOf: Date,
  settings: WindowSettings
): WindowBounds {
  const end = zonedDayStart(asOf, settings.timeZone)
  const start = addCalendarDays(end, -settings.windowDays, settings.timeZone)
  return { start, end }
}

function endTime(segment: PriceSegment): number {
  return segment.to ? segment.to.getTime() : Number.POSITIVE_INFINITY
}

function lowest(segments: readonly PriceSegment[]): number | null {
  if (segments.length === 0) return null
  return Math.min(...segments.map((segment) => segment.amount))
}

/** Lowest effective price of every segment that overlaps the window. */
export function lowestInWindow(
  segments: readonly PriceSegment[],
  window: WindowBounds
): number | null {
  return lowest(
    segments.filter(
      (segment) =>
        segment.from.getTime() < window.end.getTime() &&
        endTime(segment) > window.start.getTime()
    )
  )
}

/** Lowest effective price before the step in effect at `asOf`. */
function lowestBeforeStep(
  segments: readonly PriceSegment[],
  asOf: Date
): number | null {
  const stepStart = (segmentAt(segments, asOf)?.from ?? asOf).getTime()
  return lowest(segments.filter((segment) => segment.from.getTime() < stepStart))
}

/**
 * Reference price for the reduction that starts at `asOf`: the lowest price
 * customers paid (see `effectiveAmount`) before it.
 *
 * - A price applied before the reduction day: the lowest price in the window.
 *   `full_window` when the history covers the whole window, otherwise
 *   `since_first_record` (the lowest price of the shorter period).
 * - Nothing before the reduction day (the product launched that day): the
 *   lowest price before the step in effect at `asOf`, `since_first_record`.
 *
 * Null when no price applied before the step. The reference is returned even
 * when the current price is not below it: only the storefront knows when it
 * announces a reduction, and it must show the reference whenever it does.
 */
export function resolveOmnibusReference(
  input: ResolveReferenceInput
): OmnibusReference | null {
  const segments = effectiveTimeline(input.entries, input.currencyCode)
  const first = segments[0]
  if (!first) return null
  const window = omnibusWindow(input.asOf, input)

  if (first.from.getTime() < window.end.getTime()) {
    const amount = lowestInWindow(segments, window)
    if (amount === null) return null
    const label =
      first.from.getTime() <= window.start.getTime()
        ? "full_window"
        : "since_first_record"
    return { amount, label }
  }
  const amount = lowestBeforeStep(segments, input.asOf)
  return amount === null ? null : { amount, label: "since_first_record" }
}
