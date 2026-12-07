import { toCount, toDate } from "../src/lib/parse"
import { at } from "./helpers"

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

describe("toCount", () => {
  it("reads non-negative integers, also as strings", () => {
    expect(toCount(0)).toBe(0)
    expect(toCount("2")).toBe(2)
  })

  it("returns null for fractions, negatives and anything else", () => {
    expect(toCount(1.5)).toBeNull()
    expect(toCount(-1)).toBeNull()
    expect(toCount("x")).toBeNull()
    expect(toCount(null)).toBeNull()
  })
})
