import { addCalendarDays, zonedDayStart } from "./calendar"
import { endTime, overlaps } from "./interval"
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

function lowest(segments: readonly PriceSegment[]): number | null {
  if (segments.length === 0) return null
  return Math.min(...segments.map((segment) => segment.amount))
}

function inWindow(segments: readonly PriceSegment[], window: WindowBounds): PriceSegment[] {
  const start = window.start.getTime()
  const end = window.end.getTime()
  return segments.filter((segment) => overlaps(segment.from, segment.to, start, end))
}

/** Lowest effective price of every segment that overlaps the window. */
export function lowestInWindow(
  segments: readonly PriceSegment[],
  window: WindowBounds
): number | null {
  return lowest(inWindow(segments, window))
}

/** Some price applied at every moment of the window. Expects segments oldest first. */
function coversWindow(segments: readonly PriceSegment[], window: WindowBounds): boolean {
  let reached = window.start.getTime()
  for (const segment of segments) {
    if (segment.from.getTime() > reached) return false
    reached = Math.max(reached, endTime(segment.to))
    if (reached >= window.end.getTime()) return true
  }
  return false
}

/**
 * Reference price for the reduction that starts at `asOf`, from an effective
 * timeline (see `effectiveTimeline`): the lowest price customers paid before
 * it.
 *
 * - A price applied in the window: the lowest of them. `full_window` when a
 *   price applied at every moment of the window, otherwise
 *   `since_first_record` (the product is newer than the window, or was off
 *   sale for part of it).
 * - No price in the window (the product launched, or came back, on the
 *   reduction day): the lowest price of that day before the step in effect
 *   at `asOf`, `since_first_record`.
 *
 * Null when neither applies. The reference is returned even when the current
 * price is not below it: only the storefront knows when it announces a
 * reduction, and it must show the reference whenever it does.
 */
export function referenceFromTimeline(
  segments: readonly PriceSegment[],
  asOf: Date,
  settings: WindowSettings
): OmnibusReference | null {
  const window = omnibusWindow(asOf, settings)
  const overlapping = inWindow(segments, window)
  const amount = lowest(overlapping)
  if (amount !== null) {
    return {
      amount,
      label: coversWindow(overlapping, window) ? "full_window" : "since_first_record",
    }
  }
  const dayStart = window.end.getTime()
  const stepStart = (segmentAt(segments, asOf)?.from ?? asOf).getTime()
  const sameDay = lowest(
    segments.filter(
      (segment) => segment.from.getTime() >= dayStart && segment.from.getTime() < stepStart
    )
  )
  return sameDay === null ? null : { amount: sameDay, label: "since_first_record" }
}

/** `referenceFromTimeline` for raw history rows. */
export function resolveOmnibusReference(
  input: ResolveReferenceInput
): OmnibusReference | null {
  return referenceFromTimeline(
    effectiveTimeline(input.entries, input.currencyCode),
    input.asOf,
    input
  )
}
