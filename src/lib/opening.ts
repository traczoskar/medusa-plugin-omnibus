import type { HistorySource } from "./types"

export type OpeningVariant = {
  id: string
  price_set_id: string | null
  /** Currencies that already have history for this variant. */
  recorded_currencies: readonly string[]
  /** Base unit price per tracked currency, from `pickBaseUnitPrices`. */
  base_prices: ReadonlyArray<{ amount: number; currency_code: string }>
}

export type PlannedOpeningRow = {
  variant_id: string
  price_set_id: string
  amount: number
  currency_code: string
  source: HistorySource
  price_list_id: null
  valid_from: string
  valid_to: null
  /** The writer skips the row when the key gained history in the meantime. */
  only_if_empty: true
}

/**
 * One opening row per variant and currency without history, at the current
 * base price, starting `now`. The start is never moved into the past: the
 * plugin cannot know which price applied before it was installed.
 */
export function planOpeningRows(input: {
  variants: readonly OpeningVariant[]
  now: Date
}): PlannedOpeningRow[] {
  const validFrom = input.now.toISOString()
  const rows: PlannedOpeningRow[] = []
  for (const variant of input.variants) {
    if (!variant.price_set_id) continue
    const recorded = new Set(
      variant.recorded_currencies.map((code) => code.toLowerCase())
    )
    for (const price of variant.base_prices) {
      const code = price.currency_code.toLowerCase()
      if (recorded.has(code)) continue
      rows.push({
        variant_id: variant.id,
        price_set_id: variant.price_set_id,
        amount: price.amount,
        currency_code: code,
        source: "base",
        price_list_id: null,
        valid_from: validFrom,
        valid_to: null,
        only_if_empty: true,
      })
    }
  }
  return rows
}
