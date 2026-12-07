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

type ReadSettings = WindowSettings & {
  now: Date
  /** Evaluate a reduction from this moment instead of the current step. */
  asOf?: Date | null
}

/** Omnibus data for one variant from its effective timeline. */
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

/**
 * Omnibus data for one variant in one currency. `asOf` defaults to the start
 * of the step that set the current price. Pass it to evaluate a different
 * reduction, for example one the storefront announces from a later date.
 */
export function omnibusForVariant(
  args: ReadSettings & { entries: readonly HistoryPoint[]; currencyCode: string }
): VariantOmnibus {
  return omnibusFromTimeline(effectiveTimeline(args.entries, args.currencyCode), args)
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
 * Whether the rows that end at or after `since` (or never end) decide the
 * result. The timeline is exact from `since` on, so they do when the step in
 * effect started after `since` (or `asOf` is given) and its window starts
 * after `since` too.
 */
export function isDecidedSince(
  segments: readonly PriceSegment[],
  since: Date,
  settings: ReadSettings
): boolean {
  const time = since.getTime()
  let asOf = settings.asOf ?? null
  if (!asOf) {
    const current = segmentAt(segments, settings.now)
    if (!current) return true
    if (current.from.getTime() <= time) return false
    asOf = current.from
  }
  return omnibusWindow(asOf, settings).start.getTime() > time
}

/** Rows per variant id. `since: null` reads the whole history. */
export type HistoryLoader = (
  variantIds: string[],
  since: Date | null
) => Promise<Record<string, HistoryPoint[]>>

/**
 * Omnibus data for many variants in one currency. Reads the recent history
 * first, and the whole history only of the variants it does not decide.
 */
export async function readOmnibus(
  args: ReadSettings & {
    variantIds: readonly string[]
    currencyCode: string
    load: HistoryLoader
  }
): Promise<Record<string, VariantOmnibus>> {
  const since = historyReadStart(args)
  const recent = await args.load([...args.variantIds], since)
  const result: Record<string, VariantOmnibus> = {}
  const undecided: string[] = []
  for (const id of args.variantIds) {
    const segments = effectiveTimeline(recent[id] ?? [], args.currencyCode)
    if (isDecidedSince(segments, since, args)) {
      result[id] = omnibusFromTimeline(segments, args)
    } else {
      undecided.push(id)
    }
  }
  if (undecided.length > 0) {
    const full = await args.load(undecided, null)
    for (const id of undecided) {
      result[id] = omnibusFromTimeline(effectiveTimeline(full[id] ?? [], args.currencyCode), args)
    }
  }
  return Object.fromEntries(args.variantIds.map((id) => [id, result[id]!]))
}
