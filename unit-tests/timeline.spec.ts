import { effectiveAmount, effectiveTimeline, segmentAt } from "../src/lib/timeline"
import { at, point } from "./helpers"

describe("effectiveAmount", () => {
  const moment = at("2026-03-01T12:00:00Z")

  it("uses the base price when no list applies", () => {
    expect(effectiveAmount([point(100, "2026-01-01T00:00:00Z")], moment)).toBe(100)
  })

  it("returns null when nothing applies", () => {
    expect(effectiveAmount([point(100, "2026-03-02T00:00:00Z")], moment)).toBeNull()
  })

  it("uses a sale price below the base price", () => {
    const points = [point(100, "2026-01-01T00:00:00Z"), point(80, "2026-01-01T00:00:00Z", null, "sale")]
    expect(effectiveAmount(points, moment)).toBe(80)
  })

  it("keeps the base price when a sale is priced above it", () => {
    const points = [point(100, "2026-01-01T00:00:00Z"), point(120, "2026-01-01T00:00:00Z", null, "sale")]
    expect(effectiveAmount(points, moment)).toBe(100)
  })

  it("uses an override even above the base price", () => {
    const points = [point(100, "2026-01-01T00:00:00Z"), point(120, "2026-01-01T00:00:00Z", null, "override")]
    expect(effectiveAmount(points, moment)).toBe(120)
  })

  it("uses the lowest of several lists when an override applies", () => {
    const points = [
      point(100, "2026-01-01T00:00:00Z"),
      point(130, "2026-01-01T00:00:00Z", null, "override"),
      point(125, "2026-01-01T00:00:00Z", null, "override"),
      point(110, "2026-01-01T00:00:00Z", null, "sale"),
    ]
    expect(effectiveAmount(points, moment)).toBe(110)
  })

  it("S27: a region price wins over the currency price, even when higher", () => {
    const points = [
      point(100, "2026-01-01T00:00:00Z"),
      point(110, "2026-01-01T00:00:00Z", null, "base", "reg_pl"),
    ]
    expect(effectiveAmount(points, moment)).toBe(110)
  })

  it("S27: a sale is compared with the region price it replaces", () => {
    const points = [
      point(100, "2026-01-01T00:00:00Z"),
      point(110, "2026-01-01T00:00:00Z", null, "base", "reg_pl"),
      point(105, "2026-01-01T00:00:00Z", null, "sale"),
    ]
    expect(effectiveAmount(points, moment)).toBe(105)
  })

  it("S27: a region list price wins over a lower list price for every region", () => {
    const points = [
      point(110, "2026-01-01T00:00:00Z", null, "base", "reg_pl"),
      point(90, "2026-01-01T00:00:00Z", null, "sale"),
      point(108, "2026-01-01T00:00:00Z", null, "sale", "reg_pl"),
    ]
    expect(effectiveAmount(points, moment)).toBe(108)
  })

  it("ignores a row that never applied", () => {
    const points = [
      point(100, "2026-01-01T00:00:00Z"),
      point(50, "2026-03-01T12:00:00Z", "2026-03-01T12:00:00Z", "sale"),
    ]
    expect(effectiveAmount(points, moment)).toBe(100)
  })
})

describe("effectiveTimeline", () => {
  it("merges touching stretches with the same price", () => {
    const points = [
      point(100, "2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z"),
      point(100, "2026-02-01T00:00:00Z", null, "sale"),
    ]
    expect(effectiveTimeline(points, "eur")).toEqual([
      { amount: 100, from: at("2026-01-01T00:00:00Z"), to: null },
    ])
  })

  it("splits a sale out of the base price and returns to it", () => {
    const points = [
      point(100, "2026-01-01T00:00:00Z"),
      point(70, "2026-02-01T00:00:00Z", "2026-02-10T00:00:00Z", "sale"),
    ]
    expect(effectiveTimeline(points, "eur")).toEqual([
      { amount: 100, from: at("2026-01-01T00:00:00Z"), to: at("2026-02-01T00:00:00Z") },
      { amount: 70, from: at("2026-02-01T00:00:00Z"), to: at("2026-02-10T00:00:00Z") },
      { amount: 100, from: at("2026-02-10T00:00:00Z"), to: null },
    ])
  })

  it("keeps a gap between prices", () => {
    const points = [
      point(100, "2026-01-01T00:00:00Z", "2026-01-10T00:00:00Z"),
      point(100, "2026-01-20T00:00:00Z"),
    ]
    expect(effectiveTimeline(points, "eur")).toHaveLength(2)
  })

  it("S15: merges amounts equal at the currency's precision", () => {
    const points = [
      point(1000, "2026-01-01T00:00:00Z", "2026-03-10T08:00:00Z"),
      point(1000.2, "2026-03-10T08:00:00Z"),
    ]
    expect(effectiveTimeline(points, "jpy")).toHaveLength(1)
    expect(effectiveTimeline(points, "eur")).toHaveLength(2)
    const kwd = [
      point(1.234, "2026-01-01T00:00:00Z", "2026-03-10T08:00:00Z"),
      point(1.2344, "2026-03-10T08:00:00Z"),
    ]
    expect(effectiveTimeline(kwd, "kwd")).toHaveLength(1)
  })

  it("finds the segment in effect", () => {
    const segments = effectiveTimeline(
      [point(100, "2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z"), point(80, "2026-02-01T00:00:00Z")],
      "eur"
    )
    expect(segmentAt(segments, at("2026-02-01T00:00:00Z"))?.amount).toBe(80)
    expect(segmentAt(segments, at("2025-12-31T00:00:00Z"))).toBeNull()
  })
})
