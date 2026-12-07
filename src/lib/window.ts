import { addCalendarDays, zonedDayStart } from "./calendar"
import { endTime, overlaps } from "./interval"
import { segmentAt, type PriceSegment } from "./timeline"
import type { OmnibusReference } from "./types"

export type WindowSettings = {
  timeZone: string
  windowDays: number
}

export type WindowBounds = {
  start: Date
  end: Date
}

/**
 * The window ends at local midnight of the day the reduction starts and
 * covers `windowDays` full calendar days before it. Its coverage decides the
 * label; prices earlier on the reduction day also count for the amount (see
 * `referenceFromTimeline`).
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

function overlapping(segments: readonly PriceSegment[], from: number, to: number): PriceSegment[] {
  return segments.filter((segment) => overlaps(segment.from, segment.to, from, to))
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
 * timeline (see `effectiveTimeline`): the lowest price customers paid from
 * the start of the window until the step in effect at `asOf` started. That
 * is every price in the window, and the prices earlier on the reduction day,
 * so a second reduction on one day cites the price before it.
 *
 * `full_window` when a price applied at every moment of the window,
 * otherwise `partial_window` (the product is newer than the window, was off
 * sale for part of it, or came back on the reduction day). Null when no
 * price applied in that period.
 *
 * The reference is returned even when the current price is not below it:
 * only the storefront knows when it announces a reduction, and it must show
 * the reference whenever it does.
 */
export function referenceFromTimeline(
  segments: readonly PriceSegment[],
  asOf: Date,
  settings: WindowSettings
): OmnibusReference | null {
  const window = omnibusWindow(asOf, settings)
  const stepStart = (segmentAt(segments, asOf)?.from ?? asOf).getTime()
  const before = overlapping(
    segments,
    window.start.getTime(),
    Math.max(window.end.getTime(), stepStart)
  )
  const amount = lowest(before)
  if (amount === null) return null
  return {
    amount,
    label: coversWindow(before, window) ? "full_window" : "partial_window",
  }
}
