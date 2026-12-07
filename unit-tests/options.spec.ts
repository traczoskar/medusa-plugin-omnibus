import { OmnibusOptionsError, resolveOptions } from "../src/lib/options"

describe("resolveOptions", () => {
  it("applies defaults around the required time zone", () => {
    expect(resolveOptions({ timeZone: "Europe/Berlin" })).toEqual({
      currencies: null,
      timeZone: "Europe/Berlin",
      windowDays: 30,
      priceListTypes: ["sale", "override"],
      maxConcurrentSyncs: null,
      reconcile: true,
      admin: true,
      promotions: false,
      promotionCodes: [],
    })
  })

  it("requires a time zone", () => {
    expect(() => resolveOptions({})).toThrow(/timeZone is required/)
    expect(() => resolveOptions(undefined)).toThrow(OmnibusOptionsError)
  })

  it("normalizes currencies and keeps valid values", () => {
    expect(
      resolveOptions({
        currencies: ["EUR", " pln ", "eur"],
        timeZone: "Europe/Berlin",
        windowDays: 60,
        priceListTypes: ["sale"],
        maxConcurrentSyncs: 2,
        reconcile: false,
        admin: false,
        promotions: true,
        promotionCodes: [" BW20 ", "BW20", "WELCOME"],
      })
    ).toEqual({
      currencies: ["eur", "pln"],
      timeZone: "Europe/Berlin",
      windowDays: 60,
      priceListTypes: ["sale"],
      maxConcurrentSyncs: 2,
      reconcile: false,
      admin: false,
      promotions: true,
      promotionCodes: ["BW20", "WELCOME"],
    })
    expect(
      resolveOptions({ timeZone: "UTC", promotions: true, promotionCodes: "targeted" }).promotionCodes
    ).toBe("targeted")
  })

  it("ignores keys it does not know", () => {
    expect(() => resolveOptions({ timeZone: "UTC", somethingElse: true })).not.toThrow()
  })

  it("reports every invalid option at once", () => {
    let error: unknown
    try {
      resolveOptions({
        currencies: ["euro"],
        timeZone: "Mars/Olympus",
        windowDays: 14,
        priceListTypes: ["clearance"],
        maxConcurrentSyncs: 0,
        reconcile: "yes",
        admin: "no",
        promotions: 1,
        promotionCodes: ["", 5],
      })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(OmnibusOptionsError)
    expect((error as OmnibusOptionsError).problems).toHaveLength(9)
  })

  it("rejects a window shorter than 30 days", () => {
    expect(() => resolveOptions({ timeZone: "UTC", windowDays: 29 })).toThrow(/windowDays/)
    expect(() => resolveOptions({ timeZone: "UTC", windowDays: 30.5 })).toThrow(/windowDays/)
  })

  it("rejects options that are not an object", () => {
    expect(() => resolveOptions("eur")).toThrow(OmnibusOptionsError)
    expect(() => resolveOptions(null)).toThrow(OmnibusOptionsError)
  })
})
