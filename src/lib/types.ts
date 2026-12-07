/**
 * Where a recorded unit price came from: the base price, or a price list of
 * type `sale` or `override`. The type decides which price applies when
 * several are in effect at once (see `amountOf`).
 */
export const PRICE_LIST_TYPES = ["sale", "override"] as const

export type PriceListType = (typeof PRICE_LIST_TYPES)[number]

export const HISTORY_SOURCES = ["base", ...PRICE_LIST_TYPES] as const

export type HistorySource = (typeof HISTORY_SOURCES)[number]

/**
 * `full_window`: a price applied at every moment of the window, and the
 * reference is the lowest of them.
 * `partial_window`: prices applied during only part of the window, and the
 * reference is the lowest of those. That happens when the product launched
 * (or the plugin was installed) less than `windowDays` ago, when the product
 * was off sale for part of the window, or when it came back on the day of
 * the reduction (the reference is then the lowest price of that day before
 * the reduction).
 */
export type OmnibusLabel = "full_window" | "partial_window"

export type OmnibusReference = {
  amount: number
  label: OmnibusLabel
}

/**
 * One recorded unit price (quantity 1) of one variant in one currency.
 * The interval is half-open: `[valid_from, valid_to)`. `valid_to: null`
 * means the price has no planned end. `region_id` is set for a price that
 * applies only in one region, and null for the price of the whole currency.
 */
export type HistoryPoint = {
  amount: number
  valid_from: Date
  valid_to: Date | null
  source: HistorySource
  region_id: string | null
}

/** Article 6a of Directive 98/6/EC: not shorter than 30 days. */
export const MIN_WINDOW_DAYS = 30

export const DEFAULT_WINDOW_DAYS = 30
