import { OmnibusOptionsError, resolveOptions } from "../src/lib/options"

describe("resolveOptions", () => {
  it("applies defaults", () => {
    expect(resolveOptions(undefined)).toEqual({
      currencies: null,
      timeZone: "Europe/Warsaw",
      windowDays: 30,
      priceListTypes: ["sale", "override"],
      excludedRuleAttributes: ["customer_group_id", "sales_channel_id"],
      reconcile: true,
    })
  })

  it("normalizes currencies and keeps valid values", () => {
    expect(
      resolveOptions({
        currencies: ["EUR", " pln ", "eur"],
        timeZone: "Europe/Berlin",
        windowDays: 60,
        priceListTypes: ["sale"],
        excludedRuleAttributes: [],
        reconcile: false,
      })
    ).toEqual({
      currencies: ["eur", "pln"],
      timeZone: "Europe/Berlin",
      windowDays: 60,
      priceListTypes: ["sale"],
      excludedRuleAttributes: [],
      reconcile: false,
    })
  })

  it("ignores keys it does not know", () => {
    expect(() => resolveOptions({ somethingElse: true })).not.toThrow()
  })

  it("reports every invalid option at once", () => {
    let error: unknown
    try {
      resolveOptions({
        currencies: ["euro"],
        timeZone: "Mars/Olympus",
        windowDays: 14,
        priceListTypes: ["clearance"],
        excludedRuleAttributes: "customer_group_id",
        reconcile: "yes",
      })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(OmnibusOptionsError)
    expect((error as OmnibusOptionsError).problems).toHaveLength(6)
  })

  it("rejects a window shorter than 30 days", () => {
    expect(() => resolveOptions({ windowDays: 29 })).toThrow(/windowDays/)
    expect(() => resolveOptions({ windowDays: 30.5 })).toThrow(/windowDays/)
  })

  it("rejects options that are not an object", () => {
    expect(() => resolveOptions("eur")).toThrow(OmnibusOptionsError)
    expect(() => resolveOptions(null)).toThrow(OmnibusOptionsError)
  })
})
