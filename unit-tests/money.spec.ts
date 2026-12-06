import { currencyFractionDigits, sameMoney, toAmount } from "../src/lib/money"

describe("toAmount", () => {
  it("reads numbers, numeric strings and bigints", () => {
    expect(toAmount(19.99)).toBe(19.99)
    expect(toAmount("19.99")).toBe(19.99)
    expect(toAmount(BigInt(20))).toBe(20)
  })

  it("reads BigNumber-like objects", () => {
    expect(toAmount({ numeric: 19.99 })).toBe(19.99)
    expect(toAmount({ value: "19.99", precision: 20 })).toBe(19.99)
    expect(toAmount({ valueOf: () => 7 })).toBe(7)
  })

  it("rejects empty and non-numeric values", () => {
    expect(toAmount(null)).toBeNull()
    expect(toAmount(undefined)).toBeNull()
    expect(toAmount("")).toBeNull()
    expect(toAmount("abc")).toBeNull()
    expect(toAmount(Number.NaN)).toBeNull()
    expect(toAmount(Number.POSITIVE_INFINITY)).toBeNull()
    expect(toAmount({})).toBeNull()
  })
})

describe("currencyFractionDigits", () => {
  it("follows ISO 4217 minor units", () => {
    expect(currencyFractionDigits("eur")).toBe(2)
    expect(currencyFractionDigits("PLN")).toBe(2)
    expect(currencyFractionDigits("jpy")).toBe(0)
    expect(currencyFractionDigits("kwd")).toBe(3)
  })

  it("falls back to 2 for a malformed code", () => {
    expect(currencyFractionDigits("x")).toBe(2)
  })
})

describe("sameMoney", () => {
  it("compares at two decimals for EUR", () => {
    expect(sameMoney(19.99, 19.994, "eur")).toBe(true)
    expect(sameMoney(19.99, 19.98, "eur")).toBe(false)
    expect(sameMoney(0.1 + 0.2, 0.3, "eur")).toBe(true)
  })

  it("compares whole units for JPY", () => {
    expect(sameMoney(1000, 1000.4, "jpy")).toBe(true)
    expect(sameMoney(1000, 1001, "jpy")).toBe(false)
  })

  it("compares three decimals for KWD", () => {
    expect(sameMoney(1.234, 1.2344, "kwd")).toBe(true)
    expect(sameMoney(1.234, 1.235, "kwd")).toBe(false)
  })
})
