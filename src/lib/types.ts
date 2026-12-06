/** Where a recorded unit price came from. */
export const HISTORY_SOURCES = ["base", "price_list"] as const

export type HistorySource = (typeof HISTORY_SOURCES)[number]

/**
 * `30d`: the lowest price in the full window before the reduction.
 * `since_launch`: the product has been on offer for less than the window,
 * so the reference covers the whole time since it was introduced.
 */
export type OmnibusLabel = "30d" | "since_launch"

export type OmnibusReference = {
  amount: number
  label: OmnibusLabel
}

/**
 * One recorded unit price (quantity 1) of one variant in one currency.
 * The interval is half-open: `[valid_from, valid_to)`. `valid_to: null`
 * means the price is still in effect.
 */
export type HistoryPoint = {
  amount: number
  valid_from: Date
  valid_to: Date | null
  source: HistorySource
}

/** Article 6a of Directive 98/6/EC: not shorter than 30 days. */
export const MIN_WINDOW_DAYS = 30

export const DEFAULT_WINDOW_DAYS = 30

export const DEFAULT_TIME_ZONE = "Europe/Warsaw"
