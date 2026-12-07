import { covers, endTime } from "./interval"
import { sameMoney } from "./money"
import { applyPromotions, type PromotionDiscount } from "./promotions"
import type { HistoryPoint } from "./types"

/**
 * A recorded promotion discount on one product, half-open like a price row.
 * `currency_code: null` applies in every currency (a percentage without a
 * currency); otherwise only in that currency.
 */
export type PromotionPoint = PromotionDiscount & {
  currency_code: string | null
  valid_from: Date
  valid_to: Date | null
}

/** A stretch of time with one effective unit price. `to: null` has no end. */
export type PriceSegment = {
  amount: number
  from: Date
  to: Date | null
}

/** Drops rows that never applied: an interval that ends at or before its start. */
function appliedPoints<T extends { valid_from: Date; valid_to: Date | null }>(points: readonly T[]): T[] {
  return points.filter((point) => endTime(point.valid_to) > point.valid_from.getTime())
}

/**
 * Medusa's order of matching prices: a price with more rules first (a region
 * price before the currency price), then the lower amount.
 */
function byPriority(left: HistoryPoint, right: HistoryPoint): number {
  const rank = (point: HistoryPoint) => (point.region_id === null ? 0 : 1)
  return rank(right) - rank(left) || left.amount - right.amount
}

/**
 * Unit price a customer pays when `active` are the rows in effect, following
 * Medusa's price selection:
 *
 * - The first list price (see `byPriority`) is an `override`: that price.
 * - It is a `sale`: the sale price, or the original price when that is
 *   lower. The original price is the first `override` price, otherwise the
 *   first base price.
 * - No list price: the first base price.
 *
 * Null when no price is in effect.
 */
export function amountOf(active: readonly HistoryPoint[]): number | null {
  const ordered = [...active].sort(byPriority)
  const base = ordered.find((point) => point.source === "base")
  const listPrice = ordered.find((point) => point.source !== "base")
  if (!listPrice) return base ? base.amount : null
  if (listPrice.source === "override") return listPrice.amount
  const original = ordered.find((point) => point.source === "override") ?? base
  return original ? Math.min(listPrice.amount, original.amount) : listPrice.amount
}

/**
 * The effective price over time, oldest first. Touching stretches with the
 * same amount at the currency's precision merge, so a segment starts at the
 * moment its price began to apply. Time when no price applies is a gap.
 *
 * `promotions` are discounts on top of the catalog price (see
 * `applyPromotions`); their starts and ends are steps like a price change.
 *
 * Sweeps the rows once in start order. The rows in effect at one moment are
 * at most one per history key, so this stays close to O(n log n).
 */
export function effectiveTimeline(
  points: readonly HistoryPoint[],
  currencyCode: string,
  promotions: readonly PromotionPoint[] = []
): PriceSegment[] {
  const byStart = appliedPoints(points).sort(
    (left, right) => left.valid_from.getTime() - right.valid_from.getTime()
  )
  const discounts = appliedPoints(promotions).filter(
    (promotion) => promotion.currency_code === null || promotion.currency_code === currencyCode
  )
  const instants = new Set<number>()
  for (const point of [...byStart, ...discounts]) {
    instants.add(point.valid_from.getTime())
    if (point.valid_to) instants.add(point.valid_to.getTime())
  }
  const times = [...instants].sort((left, right) => left - right)

  const segments: PriceSegment[] = []
  let active: HistoryPoint[] = []
  let next = 0
  times.forEach((start, index) => {
    active = active.filter((point) => endTime(point.valid_to) > start)
    while (next < byStart.length && byStart[next]!.valid_from.getTime() <= start) {
      active.push(byStart[next]!)
      next += 1
    }
    const catalog = amountOf(active)
    if (catalog === null) return
    const amount = applyPromotions(
      catalog,
      discounts.filter((promotion) => covers(promotion.valid_from, promotion.valid_to, start)),
      currencyCode
    )
    const following = times[index + 1]
    const to = following === undefined ? null : new Date(following)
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
  return segments.find((segment) => covers(segment.from, segment.to, time)) ?? null
}
