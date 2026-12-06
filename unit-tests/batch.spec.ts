import { isEmptyApplyInput, planHistoryBatch } from "../src/lib/batch"
import { at } from "./helpers"

const NOW = at("2026-03-10T12:00:00Z")
const FILTER = {
  priceListTypes: ["sale", "override"],
  excludedRuleAttributes: ["customer_group_id", "sales_channel_id"],
}

function plan(args: Partial<Parameters<typeof planHistoryBatch>[0]>) {
  return planHistoryBatch({
    baseVariants: [],
    priceLists: [],
    missingPriceListIds: [],
    deletedVariantIds: [],
    variantIdByPriceSet: new Map(),
    filter: FILTER,
    currencies: ["eur", "pln"],
    now: NOW,
    ...args,
  })
}

describe("planHistoryBatch", () => {
  it("writes base prices from now and closes currencies that lost theirs", () => {
    const result = plan({
      baseVariants: [
        {
          id: "variant_1",
          price_set_id: "pset_1",
          prices: [
            { amount: 100, currency_code: "eur" },
            { amount: 80, currency_code: "eur", price_list_id: "plist_1" },
          ],
        },
      ],
    })
    expect(result.writes).toEqual([
      {
        variant_id: "variant_1",
        price_set_id: "pset_1",
        currency_code: "eur",
        amount: 100,
        source: "base",
        price_list_id: null,
        valid_from: NOW.toISOString(),
        valid_to: null,
      },
    ])
    expect(result.close_base).toEqual([{ variant_id: "variant_1", currency_codes: ["pln"] }])
  })

  it("skips a variant without a price set", () => {
    expect(
      isEmptyApplyInput(
        plan({ baseVariants: [{ id: "variant_1", price_set_id: null, prices: [] }] })
      )
    ).toBe(true)
  })

  it("maps price list writes to variants and keeps what the list still prices", () => {
    const result = plan({
      variantIdByPriceSet: new Map([["pset_1", "variant_1"]]),
      priceLists: [
        {
          id: "plist_1",
          type: "sale",
          status: "active",
          starts_at: "2026-03-10T00:00:00Z",
          prices: [
            { amount: 80, currency_code: "eur", price_set_id: "pset_1" },
            { amount: 30, currency_code: "eur", price_set_id: "pset_unknown" },
          ],
        },
      ],
    })
    expect(result.writes.map((write) => [write.variant_id, write.price_list_id])).toEqual([
      ["variant_1", "plist_1"],
    ])
    expect(result.retain_price_lists).toEqual([
      { price_list_id: "plist_1", keep: [{ variant_id: "variant_1", currency_code: "eur" }] },
    ])
  })

  it("closes inactive lists, missing lists and deleted variants", () => {
    const result = plan({
      priceLists: [{ id: "plist_draft", type: "sale", status: "draft" }],
      missingPriceListIds: ["plist_gone", "plist_gone"],
      deletedVariantIds: ["variant_9"],
    })
    expect(result.close_price_list_ids).toEqual(["plist_gone", "plist_draft"])
    expect(result.close_variant_ids).toEqual(["variant_9"])
    expect(result.writes).toEqual([])
  })
})
