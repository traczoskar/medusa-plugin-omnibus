import { isUnitQuantity, pickUnitPrices, publicPriceListType } from "../src/lib/prices"
import { price } from "./helpers"

describe("isUnitQuantity", () => {
  it("accepts no minimum or a minimum of 1", () => {
    expect(isUnitQuantity(null)).toBe(true)
    expect(isUnitQuantity(1)).toBe(true)
    expect(isUnitQuantity(2)).toBe(false)
  })
})

describe("pickUnitPrices", () => {
  it("S12: skips quantity tiers", () => {
    expect(pickUnitPrices([price({ min_quantity: 2 })], ["eur"])).toEqual([])
  })

  it("skips prices with rules and untracked currencies", () => {
    expect(pickUnitPrices([price({ rules_count: 1 }), price({ currency_code: "usd" })], ["eur"])).toEqual([])
  })

  it("keeps one price per price set and currency, preferring no minimum", () => {
    const withMinimum = price({ amount: 90, min_quantity: 1 })
    const withoutMinimum = price({ amount: 100 })
    expect(pickUnitPrices([withMinimum, withoutMinimum], ["EUR"])).toEqual([withoutMinimum])
    expect(pickUnitPrices([withoutMinimum, withMinimum], ["eur"])).toEqual([withoutMinimum])
  })

  it("S13: keeps each tracked currency", () => {
    const picked = pickUnitPrices([price(), price({ currency_code: "pln", amount: 400 })], ["eur", "pln"])
    expect(picked.map((entry) => entry.currency_code).sort()).toEqual(["eur", "pln"])
  })
})

describe("publicPriceListType", () => {
  const list = { type: "sale", status: "active", rules_count: 0 }

  it("returns the type of an active list without rules", () => {
    expect(publicPriceListType(list, ["sale", "override"])).toBe("sale")
    expect(publicPriceListType({ ...list, type: "override" }, ["sale", "override"])).toBe("override")
  })

  it("S10: skips a draft list", () => {
    expect(publicPriceListType({ ...list, status: "draft" }, ["sale"])).toBeNull()
  })

  it("S11: skips a list with a rule, such as a customer group", () => {
    expect(publicPriceListType({ ...list, rules_count: 1 }, ["sale"])).toBeNull()
  })

  it("skips untracked, unknown and missing types and statuses", () => {
    expect(publicPriceListType(list, ["override"])).toBeNull()
    expect(publicPriceListType({ ...list, type: "clearance" }, ["sale", "override"])).toBeNull()
    expect(publicPriceListType({ ...list, type: null }, ["sale", "override"])).toBeNull()
    expect(publicPriceListType({ ...list, status: null }, ["sale", "override"])).toBeNull()
  })
})
