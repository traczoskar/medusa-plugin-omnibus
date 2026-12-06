import { sameMoney } from "./money"
import type { HistoryPoint } from "./types"

/** A stretch of time with one effective unit price. `to: null` has no end. */
export type PriceSegment = {
  amount: number
  from: Date
  to: Date | null
}

function endTime(point: HistoryPoint): number {
  return point.valid_to ? point.valid_to.getTime() : Number.POSITIVE_INFINITY
}

function covers(point: HistoryPoint, time: number): boolean {
  return point.valid_from.getTime() <= time && endTime(point) > time
}

/** Drops rows that never applied: an interval that ends at or before its start. */
function appliedPoints(points: readonly HistoryPoint[]): HistoryPoint[] {
  return points.filter((point) => endTime(point) > point.valid_from.getTime())
}

/**
 * Unit price a customer pays at `at`, following Medusa's price selection:
 *
 * - An `override` list is in effect: the lowest price of every list in effect.
 * - Otherwise a `sale` list is in effect: the lowest sale price, or the base
 *   price when that is lower.
 * - Otherwise the base price.
 *
 * Null when no price is in effect.
 */
export function effectiveAmount(
  points: readonly HistoryPoint[],
  at: Date
): number | null {
  const time = at.getTime()
  const active = appliedPoints(points).filter((point) => covers(point, time))
  const base = active.find((point) => point.source === "base")
  const lists = active.filter((point) => point.source !== "base")
  if (lists.length === 0) return base ? base.amount : null
  const lowestList = Math.min(...lists.map((point) => point.amount))
  if (lists.some((point) => point.source === "override")) return lowestList
  return base ? Math.min(lowestList, base.amount) : lowestList
}

/**
 * The effective price over time, oldest first. Touching stretches with the
 * same amount at the currency's precision merge, so a segment starts at the
 * moment its price began to apply. Time when no price applies is a gap.
 */
export function effectiveTimeline(
  points: readonly HistoryPoint[],
  currencyCode: string
): PriceSegment[] {
  const applied = appliedPoints(points)
  const instants = new Set<number>()
  for (const point of applied) {
    instants.add(point.valid_from.getTime())
    if (point.valid_to) instants.add(point.valid_to.getTime())
  }
  const times = [...instants].sort((left, right) => left - right)

  const segments: PriceSegment[] = []
  times.forEach((start, index) => {
    const amount = effectiveAmount(applied, new Date(start))
    if (amount === null) return
    const next = times[index + 1]
    const to = next === undefined ? null : new Date(next)
    const last = segments[segments.length - 1]
    if (
      last?.to &&
      last.to.getTime() === start &&
      sameMoney(last.amount, amount, currencyCode)
    ) {
      last.to = to
      return
    }
    segments.push({ amount, from: new Date(start), to })
  })
  return segments
}

/** The segment in effect at `at`, if any. */
export function segmentAt(
  segments: readonly PriceSegment[],
  at: Date
): PriceSegment | null {
  const time = at.getTime()
  return (
    segments.find(
      (segment) =>
        segment.from.getTime() <= time &&
        (segment.to === null || segment.to.getTime() > time)
    ) ?? null
  )
}
