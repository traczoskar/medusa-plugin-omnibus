import {
  addCalendarDays,
  assertTimeZone,
  priceListStepStart,
  toDate,
  zonedDayStart,
} from "../src/lib/calendar"
import { at } from "./helpers"

describe("zonedDayStart", () => {
  it("returns local midnight in winter time", () => {
    expect(zonedDayStart(at("2026-03-10T08:00:00Z"), "Europe/Warsaw")).toEqual(
      at("2026-03-09T23:00:00Z")
    )
  })

  it("returns local midnight in summer time", () => {
    expect(zonedDayStart(at("2026-07-10T08:00:00Z"), "Europe/Warsaw")).toEqual(
      at("2026-07-09T22:00:00Z")
    )
  })

  it("uses the local date, not the UTC date, just after local midnight", () => {
    expect(zonedDayStart(at("2026-03-09T23:30:00Z"), "Europe/Warsaw")).toEqual(
      at("2026-03-09T23:00:00Z")
    )
  })

  it("keeps winter midnight on the day clocks move forward", () => {
    expect(zonedDayStart(at("2026-03-29T10:00:00Z"), "Europe/Warsaw")).toEqual(
      at("2026-03-28T23:00:00Z")
    )
  })

  it("keeps summer midnight on the day clocks move back", () => {
    expect(zonedDayStart(at("2026-10-25T11:00:00Z"), "Europe/Warsaw")).toEqual(
      at("2026-10-24T22:00:00Z")
    )
  })

  it("works west of UTC and with half-hour offsets", () => {
    expect(
      zonedDayStart(at("2026-03-08T12:00:00Z"), "America/New_York")
    ).toEqual(at("2026-03-08T05:00:00Z"))
    expect(zonedDayStart(at("2026-03-10T12:00:00Z"), "Asia/Kolkata")).toEqual(
      at("2026-03-09T18:30:00Z")
    )
  })

  it("is UTC midnight in UTC", () => {
    expect(zonedDayStart(at("2026-03-10T12:34:56.789Z"), "UTC")).toEqual(
      at("2026-03-10T00:00:00Z")
    )
  })
})

describe("addCalendarDays", () => {
  it("counts calendar days across the spring clock change", () => {
    const day = at("2026-03-28T23:00:00Z")
    expect(addCalendarDays(day, 1, "Europe/Warsaw")).toEqual(
      at("2026-03-29T22:00:00Z")
    )
    expect(addCalendarDays(day, -1, "Europe/Warsaw")).toEqual(
      at("2026-03-27T23:00:00Z")
    )
  })

  it("counts calendar days across the autumn clock change", () => {
    const day = at("2026-10-24T22:00:00Z")
    expect(addCalendarDays(day, 1, "Europe/Warsaw")).toEqual(
      at("2026-10-25T23:00:00Z")
    )
    expect(addCalendarDays(day, -30, "Europe/Warsaw")).toEqual(
      at("2026-09-24T22:00:00Z")
    )
  })

  it("crosses month and year boundaries", () => {
    expect(addCalendarDays(at("2026-01-01T00:00:00Z"), -1, "UTC")).toEqual(
      at("2025-12-31T00:00:00Z")
    )
  })
})

describe("assertTimeZone", () => {
  it("accepts IANA names and rejects unknown ones", () => {
    expect(() => assertTimeZone("Europe/Berlin")).not.toThrow()
    expect(() => assertTimeZone("Mars/Olympus")).toThrow(RangeError)
  })
})

describe("toDate", () => {
  it("reads dates, ISO strings and timestamps", () => {
    expect(toDate(at("2026-01-01T00:00:00Z"))).toEqual(at("2026-01-01T00:00:00Z"))
    expect(toDate("2026-01-01T00:00:00Z")).toEqual(at("2026-01-01T00:00:00Z"))
    expect(toDate(0)).toEqual(new Date(0))
  })

  it("returns null for anything else", () => {
    expect(toDate("not a date")).toBeNull()
    expect(toDate(new Date("nope"))).toBeNull()
    expect(toDate(null)).toBeNull()
    expect(toDate({})).toBeNull()
  })
})

describe("priceListStepStart", () => {
  const now = at("2026-03-10T12:00:00Z")

  it("prefers starts_at, then created_at, then now", () => {
    expect(
      priceListStepStart(
        { starts_at: "2026-03-01T00:00:00Z", created_at: "2026-02-01T00:00:00Z" },
        now
      )
    ).toEqual(at("2026-03-01T00:00:00Z"))
    expect(
      priceListStepStart({ starts_at: null, created_at: "2026-02-01T00:00:00Z" }, now)
    ).toEqual(at("2026-02-01T00:00:00Z"))
    expect(priceListStepStart({}, now)).toEqual(now)
  })
})
