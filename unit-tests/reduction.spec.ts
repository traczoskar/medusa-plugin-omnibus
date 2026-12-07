import { reductionFrom } from "../src/lib/reduction"

describe("reductionFrom", () => {
  it("computes the percentage and the savings from the reference", () => {
    expect(reductionFrom(80, 100, "eur")).toEqual({
      is_reduction: true,
      discount_percent: 20,
      savings_amount: 20,
    })
  })

  it("rounds the percentage down, never up", () => {
    // 33.33...% and 19.99...% off.
    expect(reductionFrom(20, 30, "eur").discount_percent).toBe(33)
    expect(reductionFrom(80.01, 100, "eur").discount_percent).toBe(19)
  })

  it("compares in the currency's minor units", () => {
    expect(reductionFrom(99.999, 100, "eur")).toMatchObject({ is_reduction: false })
    expect(reductionFrom(9.9, 12.3, "eur")).toMatchObject({ savings_amount: 2.4, discount_percent: 19 })
    expect(reductionFrom(849, 999, "jpy")).toMatchObject({ savings_amount: 150, discount_percent: 15 })
  })

  it("is no reduction without a reference, at the reference or above it", () => {
    const none = { is_reduction: false, discount_percent: null, savings_amount: null }
    expect(reductionFrom(80, null, "eur")).toEqual(none)
    expect(reductionFrom(null, 100, "eur")).toEqual(none)
    expect(reductionFrom(100, 100, "eur")).toEqual(none)
    expect(reductionFrom(120, 100, "eur")).toEqual(none)
    expect(reductionFrom(0, 0, "eur")).toEqual(none)
  })

  it("is a full reduction for a free item", () => {
    expect(reductionFrom(0, 50, "eur")).toEqual({
      is_reduction: true,
      discount_percent: 100,
      savings_amount: 50,
    })
  })
})
