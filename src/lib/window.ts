import { addCalendarDays, zonedDayStart } from "./calendar"
import { sameMoney } from "./money"
import type { HistoryPoint, HistorySource, OmnibusReference } from "./types"

export type WindowSettings = {
  timeZone: string
  windowDays: number
}

export type WindowBounds = {
  start: Date
  end: Date
}

export type ResolveReferenceInput = WindowSettings & {
  /** Unit-price history of one variant in one currency. */
  entries: HistoryPoint[]
  /** Start of the reduction step. */
  asOf: Date
  /** Unit price the customer pays now. A reference equal to it is no reduction. */
  currentAmount: number | null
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

function endOf(entry: HistoryPoint): number {
  return entry.valid_to ? entry.valid_to.getTime() : Number.POSITIVE_INFINITY
}

function overlaps(entry: HistoryPoint, window: WindowBounds): boolean {
  return (
    entry.valid_from.getTime() < window.end.getTime() &&
    endOf(entry) > window.start.getTime()
  )
}

function beforeReductionDay(
  entry: HistoryPoint,
  window: WindowBounds
): boolean {
  return entry.valid_from.getTime() < window.end.getTime()
}

function sourceRank(source: HistorySource): number {
  return source === "price_list" ? 1 : 0
}

/** Latest start first. On a tie a price list ranks above the base price. */
function newestFirst(left: HistoryPoint, right: HistoryPoint): number {
  const from = right.valid_from.getTime() - left.valid_from.getTime()
  if (from !== 0) return from
  return sourceRank(right.source) - sourceRank(left.source)
}

function oldestFirst(left: HistoryPoint, right: HistoryPoint): number {
  return -newestFirst(left, right)
}

/** Unit price in effect at `at`. An active price list wins over the base price. */
export function activeUnitPoint(
  entries: HistoryPoint[],
  at: Date
): HistoryPoint | null {
  const time = at.getTime()
  const active = entries.filter(
    (entry) => entry.valid_from.getTime() <= time && endOf(entry) > time
  )
  const lists = active.filter((entry) => entry.source === "price_list")
  const pool = lists.length > 0 ? lists : active
  return [...pool].sort(newestFirst)[0] ?? null
}

function latestPoint(entries: HistoryPoint[]): HistoryPoint | null {
  return [...entries].sort(newestFirst)[0] ?? null
}

function lastKnownBefore(
  entries: HistoryPoint[],
  window: WindowBounds
): number | null {
  const prior = entries.filter((entry) => beforeReductionDay(entry, window))
  return latestPoint(prior)?.amount ?? null
}

/**
 * Lowest unit price since introduction, excluding the price after the
 * reduction. That price is the one in effect at `asOf`; when the step starts
 * before every row, it is the latest recorded price.
 *
 * A base-price sync can leave two rows of the reduced amount one millisecond
 * apart. Both belong to the step after the drop, so neither is the reference.
 * An earlier spell of the same amount, with a different price between them,
 * still counts.
 */
function lowestSinceIntroduction(
  entries: HistoryPoint[],
  asOf: Date,
  currencyCode: string
): number | null {
  const current = activeUnitPoint(entries, asOf) ?? latestPoint(entries)
  if (!current) return null

  const ordered = [...entries].sort(oldestFirst)
  const currentIndex = ordered.indexOf(current)
  if (currentIndex < 0) return current.amount

  let priorEnd = currentIndex
  while (priorEnd > 0) {
    const previous = ordered[priorEnd - 1]
    if (!previous || !sameMoney(previous.amount, current.amount, currencyCode)) {
      break
    }
    priorEnd -= 1
  }
  const prior = ordered.slice(0, priorEnd)
  if (prior.length === 0) return current.amount
  return Math.min(...prior.map((entry) => entry.amount))
}

/** Lowest amount of every interval that overlaps the window. */
export function minimumInWindow(
  entries: HistoryPoint[],
  window: WindowBounds
): number | null {
  const amounts = entries
    .filter((entry) => overlaps(entry, window))
    .map((entry) => entry.amount)
  if (amounts.length === 0) return null
  return Math.min(...amounts)
}

function hasFullWindow(entries: HistoryPoint[], window: WindowBounds): boolean {
  if (entries.length === 0) return false
  const earliest = Math.min(
    ...entries.map((entry) => entry.valid_from.getTime())
  )
  return earliest <= window.start.getTime()
}

/**
 * Reference price for one reduction step.
 *
 * - Full history before the window: the lowest price in the window, `30d`.
 * - Shorter offering: the last known price before the reduction day,
 *   `since_launch`.
 * - Nothing recorded before the reduction day (a reduction on the day the
 *   product launched): the lowest price since introduction, `since_launch`.
 *
 * Returns null when there is no history, or when the reference equals the
 * current price (there is no reduction to explain).
 */
export function resolveOmnibusReference(
  input: ResolveReferenceInput
): OmnibusReference | null {
  if (input.entries.length === 0) return null
  const window = omnibusWindow(input.asOf, input)
  const strictWindowHasPrice = input.entries.some((entry) =>
    beforeReductionDay(entry, window)
  )

  let reference: OmnibusReference | null = null
  if (!strictWindowHasPrice) {
    const amount = lowestSinceIntroduction(
      input.entries,
      input.asOf,
      input.currencyCode
    )
    reference = amount === null ? null : { amount, label: "since_launch" }
  } else if (!hasFullWindow(input.entries, window)) {
    const amount = lastKnownBefore(input.entries, window)
    reference = amount === null ? null : { amount, label: "since_launch" }
  } else {
    const amount = minimumInWindow(input.entries, window)
    reference = amount === null ? null : { amount, label: "30d" }
  }
  if (!reference) return null

  if (
    input.currentAmount !== null &&
    sameMoney(reference.amount, input.currentAmount, input.currencyCode)
  ) {
    return null
  }
  return reference
}
