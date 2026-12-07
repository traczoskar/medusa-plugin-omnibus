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
      reconcileSchedule: "30 2 * * *",
      admin: true,
      promotions: false,
      promotionCodes: [],
      excludeProductTags: [],
      excludeGiftCards: false,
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
        reconcileSchedule: " 0  4 * * 1 ",
        admin: false,
        promotions: true,
        promotionCodes: [" BW20 ", "BW20", "WELCOME"],
        excludeProductTags: [" no-omnibus ", "no-omnibus", "service"],
        excludeGiftCards: true,
      })
    ).toEqual({
      currencies: ["eur", "pln"],
      timeZone: "Europe/Berlin",
      windowDays: 60,
      priceListTypes: ["sale"],
      maxConcurrentSyncs: 2,
      reconcile: false,
      reconcileSchedule: "0 4 * * 1",
      admin: false,
      promotions: true,
      promotionCodes: ["BW20", "WELCOME"],
      excludeProductTags: ["no-omnibus", "service"],
      excludeGiftCards: true,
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
        reconcileSchedule: "daily",
        admin: "no",
        promotions: 1,
        promotionCodes: ["", 5],
        excludeProductTags: [" "],
        excludeGiftCards: "yes",
      })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(OmnibusOptionsError)
    expect((error as OmnibusOptionsError).problems).toHaveLength(12)
  })

  it("takes a cron expression of 5 or 6 fields as the schedule", () => {
    expect(resolveOptions({ timeZone: "UTC", reconcileSchedule: "0 */6 * * *" }).reconcileSchedule).toBe(
      "0 */6 * * *"
    )
    expect(resolveOptions({ timeZone: "UTC", reconcileSchedule: "0 30 2 * * MON-FRI" }).reconcileSchedule).toBe(
      "0 30 2 * * MON-FRI"
    )
    for (const schedule of ["", "* * * *", "0 0 0 0 0 0 0", "30 2 * * * ;", "99 25 * * *", "a b c d e", 230]) {
      expect(() => resolveOptions({ timeZone: "UTC", reconcileSchedule: schedule })).toThrow(/reconcileSchedule/)
    }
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
