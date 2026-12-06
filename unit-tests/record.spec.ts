import {
  effectiveHistoryStart,
  isRecordablePriceList,
  pickBaseUnitPrices,
  pickUnitPrices,
  planPriceListSync,
  priceListRuleAttributes,
  type PriceListLike,
} from "../src/lib/record"
import { at } from "./helpers"

const FILTER = {
  priceListTypes: ["sale", "override"],
  excludedRuleAttributes: ["customer_group_id", "sales_channel_id"],
}

const NOW = at("2026-03-10T12:00:00Z")

function saleList(overrides: Partial<PriceListLike> = {}): PriceListLike {
  return {
    id: "plist_1",
    type: "sale",
    status: "active",
    starts_at: "2026-03-10T00:00:00Z",
    ends_at: null,
    rules: {},
    prices: [
      { amount: 80, currency_code: "eur", min_quantity: null, price_set_id: "pset_1" },
    ],
    ...overrides,
  }
}

describe("priceListRuleAttributes", () => {
  it("reads rule arrays, rule maps and price_list_rules", () => {
    expect(priceListRuleAttributes({ rules: [{ attribute: "customer_group_id" }] })).toEqual([
      "customer_group_id",
    ])
    expect(priceListRuleAttributes({ rules: { sales_channel_id: ["sc_1"] } })).toEqual([
      "sales_channel_id",
    ])
    expect(
      priceListRuleAttributes({ price_list_rules: [{ attribute: "region_id" }] })
    ).toEqual(["region_id"])
  })
})

describe("isRecordablePriceList", () => {
  it("records sale and override lists without audience rules", () => {
    expect(isRecordablePriceList({ type: "sale" }, FILTER)).toBe(true)
    expect(isRecordablePriceList({ type: "override" }, FILTER)).toBe(true)
  })

  it("S11: skips a list aimed at a customer group or a sales channel", () => {
    expect(
      isRecordablePriceList(
        { type: "sale", rules: { customer_group_id: ["cusgroup_1"] } },
        FILTER
      )
    ).toBe(false)
    expect(
      isRecordablePriceList(
        { type: "sale", rules: [{ attribute: "sales_channel_id" }] },
        FILTER
      )
    ).toBe(false)
  })

  it("follows the configured types and excluded attributes", () => {
    const saleOnly = { ...FILTER, priceListTypes: ["sale"] }
    expect(isRecordablePriceList({ type: "override" }, saleOnly)).toBe(false)
    const noExclusions = { ...FILTER, excludedRuleAttributes: [] }
    expect(
      isRecordablePriceList(
        { type: "sale", rules: { customer_group_id: ["cusgroup_1"] } },
        noExclusions
      )
    ).toBe(true)
  })
})

describe("pickUnitPrices", () => {
  const prices = [
    { amount: 80, currency_code: "eur", min_quantity: null },
    { amount: 79, currency_code: "eur", min_quantity: 1 },
    { amount: 70, currency_code: "eur", min_quantity: 2 },
    { amount: 75, currency_code: "eur", min_quantity: null, rules_count: 1 },
    { amount: 90, currency_code: "usd", min_quantity: null },
  ]

  it("S12: keeps unit prices and skips tiers from quantity 2", () => {
    expect(pickUnitPrices(prices, ["eur"]).map((price) => price.amount)).toEqual([
      80, 79,
    ])
  })

  it("skips prices scoped by rules and currencies that are not tracked", () => {
    expect(pickUnitPrices(prices, ["EUR"]).some((price) => price.amount === 75)).toBe(
      false
    )
    expect(pickUnitPrices(prices, ["eur"]).some((price) => price.amount === 90)).toBe(
      false
    )
  })
})

describe("pickBaseUnitPrices", () => {
  it("S13: picks one base price per tracked currency", () => {
    expect(
      pickBaseUnitPrices(
        [
          { amount: 100, currency_code: "eur" },
          { amount: 430, currency_code: "pln" },
          { amount: 110, currency_code: "usd" },
          { amount: 80, currency_code: "eur", price_list_id: "plist_1" },
        ],
        ["pln", "eur"]
      )
    ).toEqual([
      { amount: 100, currency_code: "eur" },
      { amount: 430, currency_code: "pln" },
    ])
  })

  it("prefers a price without a minimum quantity over a minimum of 1", () => {
    expect(
      pickBaseUnitPrices(
        [
          { amount: 99, currency_code: "eur", min_quantity: 1 },
          { amount: 100, currency_code: "eur", min_quantity: null },
        ],
        ["eur"]
      )
    ).toEqual([{ amount: 100, currency_code: "eur" }])
  })

  it("skips region prices and prices without an amount", () => {
    expect(
      pickBaseUnitPrices(
        [
          { amount: 95, currency_code: "eur", rules_count: 1 },
          { amount: null, currency_code: "pln" },
        ],
        ["eur", "pln"]
      )
    ).toEqual([])
  })
})

describe("effectiveHistoryStart", () => {
  it("uses the requested start for the first row, even in the past", () => {
    expect(
      effectiveHistoryStart({
        requestedFrom: at("2026-03-01T00:00:00Z"),
        openFrom: null,
        now: NOW,
      })
    ).toEqual(at("2026-03-01T00:00:00Z"))
  })

  it("uses now when the requested start is not after the open row", () => {
    expect(
      effectiveHistoryStart({
        requestedFrom: at("2026-03-01T00:00:00Z"),
        openFrom: at("2026-03-01T00:00:00Z"),
        now: NOW,
      })
    ).toEqual(NOW)
  })

  it("keeps a requested start after the open row", () => {
    expect(
      effectiveHistoryStart({
        requestedFrom: at("2026-03-12T00:00:00Z"),
        openFrom: at("2026-03-01T00:00:00Z"),
        now: NOW,
      })
    ).toEqual(at("2026-03-12T00:00:00Z"))
  })
})

describe("planPriceListSync", () => {
  const args = { ...FILTER, currencies: ["eur"], now: NOW }

  it("records the unit price from the start of the list to its end", () => {
    expect(
      planPriceListSync(saleList({ ends_at: "2026-03-20T00:00:00Z" }), args)
    ).toEqual({
      action: "sync",
      writes: [
        {
          price_set_id: "pset_1",
          amount: 80,
          currency_code: "eur",
          source: "price_list",
          price_list_id: "plist_1",
          valid_from: "2026-03-10T00:00:00.000Z",
          valid_to: "2026-03-20T00:00:00.000Z",
        },
      ],
    })
  })

  it("S8: a future start becomes a future row", () => {
    const plan = planPriceListSync(saleList({ starts_at: "2026-04-01T00:00:00Z" }), args)
    expect(plan.action === "sync" && plan.writes[0]?.valid_from).toBe(
      "2026-04-01T00:00:00.000Z"
    )
  })

  it("S10: a draft list closes its rows", () => {
    expect(planPriceListSync(saleList({ status: "draft" }), args)).toEqual({
      action: "close",
    })
  })

  it("S11: a customer-group list closes its rows", () => {
    expect(
      planPriceListSync(saleList({ rules: { customer_group_id: ["cusgroup_1"] } }), args)
    ).toEqual({ action: "close" })
  })

  it("S12: skips tier prices", () => {
    const plan = planPriceListSync(
      saleList({
        prices: [
          { amount: 70, currency_code: "eur", min_quantity: 3, price_set_id: "pset_1" },
        ],
      }),
      args
    )
    expect(plan).toEqual({ action: "sync", writes: [] })
  })

  it("S13: writes one row per tracked currency", () => {
    const plan = planPriceListSync(
      saleList({
        prices: [
          { amount: 80, currency_code: "eur", price_set_id: "pset_1" },
          { amount: 340, currency_code: "PLN", price_set_id: "pset_1" },
          { amount: 85, currency_code: "usd", price_set_id: "pset_1" },
        ],
      }),
      { ...args, currencies: ["eur", "pln"] }
    )
    expect(
      plan.action === "sync" && plan.writes.map((write) => write.currency_code)
    ).toEqual(["eur", "pln"])
  })

  it("skips prices without a price set or a readable amount", () => {
    const plan = planPriceListSync(
      saleList({
        prices: [
          { amount: 80, currency_code: "eur", price_set_id: null },
          { amount: "n/a", currency_code: "eur", price_set_id: "pset_1" },
        ],
      }),
      args
    )
    expect(plan).toEqual({ action: "sync", writes: [] })
  })
})
