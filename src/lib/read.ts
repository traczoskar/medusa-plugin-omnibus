import { effectiveTimeline, segmentAt, type PriceSegment } from "./timeline"
import type { HistoryPoint, OmnibusReference } from "./types"
import { omnibusWindow, referenceFromTimeline, type WindowSettings } from "./window"

export type VariantOmnibus = {
  /** Unit price in effect now, from the history. */
  current_amount: number | null
  /** Start of the step that set the current price, or the `as_of` asked for. */
  as_of: string | null
  /**
   * Lowest price customers paid before that step (see SPEC.md), or null when
   * nothing applied before it. Show it next to any reduction you announce.
   */
  reference: OmnibusReference | null
}

export type ReadSettings = WindowSettings & {
  now: Date
  /** Evaluate a reduction from this moment instead of the current step. */
  asOf?: Date | null
}

/**
 * Omnibus data for one variant from its effective timeline. `asOf` defaults
 * to the start of the step that set the current price. Pass it to evaluate a
 * different reduction, for example one the storefront announces from a later
 * date.
 */
export function omnibusFromTimeline(
  segments: readonly PriceSegment[],
  settings: ReadSettings
): VariantOmnibus {
  const current = segmentAt(segments, settings.now)
  const asOf = settings.asOf ?? current?.from ?? null
  return {
    current_amount: current ? current.amount : null,
    as_of: asOf ? asOf.toISOString() : null,
    reference: asOf ? referenceFromTimeline(segments, asOf, settings) : null,
  }
}

const DAY_MS = 24 * 60 * 60 * 1000

/** Days read beyond the window, so time zones and clock changes never cut it short. */
const SLACK_DAYS = 2

/**
 * Where the first read of a variant's history starts: enough for a window
 * that starts at `asOf`, or for a step that started up to `windowDays` ago.
 */
export function historyReadStart(settings: ReadSettings): Date {
  const now = settings.now.getTime()
  if (settings.asOf) {
    const windowStart = omnibusWindow(settings.asOf, settings).start.getTime()
    return new Date(Math.min(windowStart, now) - SLACK_DAYS * DAY_MS)
  }
  return new Date(now - (2 * settings.windowDays + SLACK_DAYS) * DAY_MS)
}

/**
 * Where the history must be exact for the result: the start of the window
 * of the step to evaluate (`asOf`, or the start of the step in effect now).
 * Null when there is nothing to evaluate. Rows that end at or after `since`
 * (or never end) give an exact timeline from `since` on, so they decide the
 * result when this is null or after `since`.
 */
export function neededFrom(segments: readonly PriceSegment[], settings: ReadSettings): Date | null {
  const asOf = settings.asOf ?? segmentAt(segments, settings.now)?.from ?? null
  return asOf ? omnibusWindow(asOf, settings).start : null
}

/** Rows per variant id. `since: null` reads the whole history. */
export type HistoryLoader = (
  variantIds: string[],
  since: Date | null
) => Promise<Record<string, HistoryPoint[]>>

/** Reads of one variant before the plugin reads its whole history. */
const MAX_BOUNDED_READS = 3

/**
 * Evaluates many variants in one currency from bounded reads of their
 * history. Reads the recent history first. For a variant it does not decide
 * (its price has not changed for long), it reads again from the window of
 * the step it found, which starts earlier each time, and after a few reads
 * the whole history. `evaluate` gets every row that ends at or after the
 * start of that window, or never ends, and the timeline they make, which is
 * exact from there on.
 */
export async function readVariants<T>(
  args: ReadSettings & {
    variantIds: readonly string[]
    currencyCode: string
    load: HistoryLoader
  },
  evaluate: (points: HistoryPoint[], segments: PriceSegment[]) => T
): Promise<Record<string, T>> {
  const result = new Map<string, T>()
  let pending = [...new Set(args.variantIds)]
  let since: Date | null = historyReadStart(args)
  for (let reads = 1; ; reads += 1) {
    const history = await args.load(pending, since)
    const undecided: string[] = []
    let next = Infinity
    for (const id of pending) {
      const points = history[id] ?? []
      const segments = effectiveTimeline(points, args.currencyCode)
      const needed = neededFrom(segments, args)?.getTime() ?? null
      if (since === null || needed === null || needed > since.getTime()) {
        result.set(id, evaluate(points, segments))
      } else {
        undecided.push(id)
        next = Math.min(next, needed - SLACK_DAYS * DAY_MS)
      }
    }
    if (undecided.length === 0) break
    pending = undecided
    since = reads < MAX_BOUNDED_READS ? new Date(next) : null
  }
  return Object.fromEntries(args.variantIds.map((id) => [id, result.get(id)!]))
}

/** Omnibus data for many variants in one currency (see `readVariants`). */
export async function readOmnibus(
  args: ReadSettings & {
    variantIds: readonly string[]
    currencyCode: string
    load: HistoryLoader
  }
): Promise<Record<string, VariantOmnibus>> {
  return readVariants(args, (_points, segments) => omnibusFromTimeline(segments, args))
}
