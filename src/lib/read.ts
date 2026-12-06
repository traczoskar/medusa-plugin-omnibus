import type { HistoryPoint, OmnibusReference } from "./types"
import {
  activeUnitPoint,
  resolveOmnibusReference,
  type WindowSettings,
} from "./window"

export type VariantOmnibus = {
  /** Unit price in effect now, from the history. */
  current_amount: number | null
  /** Start of the step that set the current price. */
  as_of: string | null
  /** Lowest price before that step, or null when there is no reduction. */
  reference: OmnibusReference | null
}

/**
 * Omnibus data for one variant in one currency. `asOf` defaults to the start
 * of the step that set the current price. Pass it to evaluate a different
 * reduction, for example one the storefront announces from a later date.
 */
export function omnibusForVariant(
  args: WindowSettings & {
    entries: HistoryPoint[]
    currencyCode: string
    now: Date
    asOf?: Date | null
  }
): VariantOmnibus {
  const current = activeUnitPoint(args.entries, args.now)
  const asOf = args.asOf ?? current?.valid_from ?? null
  return {
    current_amount: current ? current.amount : null,
    as_of: asOf ? asOf.toISOString() : null,
    reference: asOf
      ? resolveOmnibusReference({
          entries: args.entries,
          asOf,
          currentAmount: current ? current.amount : null,
          currencyCode: args.currencyCode,
          timeZone: args.timeZone,
          windowDays: args.windowDays,
        })
      : null,
  }
}
