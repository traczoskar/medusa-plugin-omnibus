import { effectiveTimeline, segmentAt } from "./timeline"
import type { HistoryPoint, OmnibusReference } from "./types"
import { resolveOmnibusReference, type WindowSettings } from "./window"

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

/**
 * Omnibus data for one variant in one currency. `asOf` defaults to the start
 * of the step that set the current price. Pass it to evaluate a different
 * reduction, for example one the storefront announces from a later date.
 */
export function omnibusForVariant(
  args: WindowSettings & {
    entries: readonly HistoryPoint[]
    currencyCode: string
    now: Date
    asOf?: Date | null
  }
): VariantOmnibus {
  const current = segmentAt(
    effectiveTimeline(args.entries, args.currencyCode),
    args.now
  )
  const asOf = args.asOf ?? current?.from ?? null
  return {
    current_amount: current ? current.amount : null,
    as_of: asOf ? asOf.toISOString() : null,
    reference: asOf
      ? resolveOmnibusReference({
          entries: args.entries,
          asOf,
          currencyCode: args.currencyCode,
          timeZone: args.timeZone,
          windowDays: args.windowDays,
        })
      : null,
  }
}
