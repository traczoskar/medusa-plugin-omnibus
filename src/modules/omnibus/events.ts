/** Events the plugin emits through Medusa's event bus. */
export const OmnibusEvents = {
  /**
   * The price or promotion history of some products changed: their Omnibus
   * data may differ now or at a planned moment (a sale that starts later).
   * Data: `OmnibusPricesUpdatedData`.
   */
  PRICES_UPDATED: "omnibus.prices.updated",
} as const

export type OmnibusPricesUpdatedData = {
  /** Products whose history changed, sorted. */
  product_ids: string[]
}
