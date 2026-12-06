import {
  activeUnitPoint,
  omnibusWindow,
  resolveOmnibusReference,
} from "../src/lib/window"
import type { HistoryPoint } from "../src/lib/types"
import { WARSAW, at, point } from "./helpers"

function resolve(
  entries: HistoryPoint[],
  asOf: string,
  currentAmount: number | null,
  currencyCode = "eur"
) {
  return resolveOmnibusReference({
    ...WARSAW,
    entries,
    asOf: at(asOf),
    currentAmount,
    currencyCode,
  })
}

describe("omnibusWindow", () => {
  it("covers 30 full calendar days before the reduction day", () => {
    expect(omnibusWindow(at("2026-03-10T08:00:00Z"), WARSAW)).toEqual({
      start: at("2026-02-07T23:00:00Z"),
      end: at("2026-03-09T23:00:00Z"),
    })
  })

  it("ends at local midnight on the day clocks move forward", () => {
    expect(omnibusWindow(at("2026-03-29T10:00:00Z"), WARSAW)).toEqual({
      start: at("2026-02-26T23:00:00Z"),
      end: at("2026-03-28T23:00:00Z"),
    })
  })

  it("honours a longer window", () => {
    const window = omnibusWindow(at("2026-03-10T08:00:00Z"), {
      ...WARSAW,
      windowDays: 60,
    })
    expect(window.start).toEqual(at("2026-01-08T23:00:00Z"))
  })
})

describe("activeUnitPoint", () => {
  const entries = [
    point(100, "2026-01-01T00:00:00Z"),
    point(80, "2026-02-01T00:00:00Z", "2026-02-10T00:00:00Z", "price_list"),
  ]

  it("prefers an active price list over the base price", () => {
    expect(activeUnitPoint(entries, at("2026-02-05T00:00:00Z"))?.amount).toBe(80)
  })

  it("falls back to the base price when the list has ended", () => {
    expect(activeUnitPoint(entries, at("2026-02-10T00:00:00Z"))?.amount).toBe(100)
  })

  it("returns null before the first price", () => {
    expect(activeUnitPoint(entries, at("2025-12-31T00:00:00Z"))).toBeNull()
  })
})

describe("resolveOmnibusReference", () => {
  it("S1: no history gives no reference", () => {
    expect(resolve([], "2026-03-10T08:00:00Z", 80)).toBeNull()
  })

  it("S2: an unchanged price gives no reference", () => {
    const entries = [point(100, "2026-01-01T00:00:00Z")]
    expect(resolve(entries, "2026-01-01T00:00:00Z", 100)).toBeNull()
    expect(resolve(entries, "2026-03-10T08:00:00Z", 100)).toBeNull()
  })

  it("S3: a drop after a stable price cites the window minimum, label 30d", () => {
    const entries = [
      point(100, "2026-01-01T00:00:00Z", "2026-03-10T08:00:00Z"),
      point(80, "2026-03-10T08:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-10T08:00:00Z", 80)).toEqual({
      amount: 100,
      label: "30d",
    })
  })

  it("keeps a price that starts on the reduction day out of the minimum", () => {
    const entries = [
      point(100, "2026-01-01T00:00:00Z", "2026-03-10T06:00:00Z"),
      point(60, "2026-03-10T06:00:00Z", "2026-03-10T08:00:00Z"),
      point(80, "2026-03-10T08:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-10T08:00:00Z", 80)).toEqual({
      amount: 100,
      label: "30d",
    })
  })

  it("S4: steps 100, 90, 80 cite 90 at the 80 step", () => {
    const entries = [
      point(100, "2026-01-01T00:00:00Z", "2026-03-01T00:00:00Z"),
      point(90, "2026-03-01T00:00:00Z", "2026-03-20T00:00:00Z"),
      point(80, "2026-03-20T00:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-20T00:00:00Z", 80)).toEqual({
      amount: 90,
      label: "30d",
    })
  })

  it("cites the lowest price anywhere in the window, not only the previous step", () => {
    const entries = [
      point(100, "2026-01-01T00:00:00Z", "2026-02-20T00:00:00Z"),
      point(70, "2026-02-20T00:00:00Z", "2026-02-25T00:00:00Z", "price_list"),
      point(100, "2026-02-25T00:00:00Z", "2026-03-10T08:00:00Z"),
      point(90, "2026-03-10T08:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-10T08:00:00Z", 90)).toEqual({
      amount: 70,
      label: "30d",
    })
  })

  it("S5: an offering shorter than the window cites the last known price, since_launch", () => {
    const entries = [
      point(100, "2026-03-01T09:00:00Z", "2026-03-15T09:00:00Z"),
      point(80, "2026-03-15T09:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-15T09:00:00Z", 80)).toEqual({
      amount: 100,
      label: "since_launch",
    })
  })

  it("S6: a reduction on launch day cites the lowest price since launch", () => {
    const entries = [
      point(100, "2026-03-01T09:00:00Z", "2026-03-01T13:00:00Z"),
      point(80, "2026-03-01T13:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-01T13:00:00Z", 80)).toEqual({
      amount: 100,
      label: "since_launch",
    })
  })

  it("an empty window cites the lowest price since launch, not the last one", () => {
    const entries = [
      point(100, "2026-03-01T09:00:00Z", "2026-03-01T11:00:00Z"),
      point(120, "2026-03-01T11:00:00Z", "2026-03-01T13:00:00Z"),
      point(110, "2026-03-01T13:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-01T13:00:00Z", 110)).toEqual({
      amount: 100,
      label: "since_launch",
    })
  })

  it("S7: a millisecond twin of the reduced price is not the reference", () => {
    const entries = [
      point(100, "2026-03-01T09:00:00Z", "2026-03-01T13:00:00.000Z"),
      point(80, "2026-03-01T13:00:00.000Z", "2026-03-01T13:00:00.001Z"),
      point(80, "2026-03-01T13:00:00.001Z"),
    ]
    expect(resolve(entries, "2026-03-01T13:00:00.001Z", 80)).toEqual({
      amount: 100,
      label: "since_launch",
    })
  })

  it("an earlier spell of the reduced amount still counts", () => {
    const entries = [
      point(80, "2026-03-01T09:00:00Z", "2026-03-01T11:00:00Z"),
      point(100, "2026-03-01T11:00:00Z", "2026-03-01T13:00:00Z"),
      point(80, "2026-03-01T13:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-01T13:00:00Z", null)).toEqual({
      amount: 80,
      label: "since_launch",
    })
    expect(resolve(entries, "2026-03-01T13:00:00Z", 80)).toBeNull()
  })

  it("S9: a sale that ended stays in the window of the next reduction", () => {
    const entries = [
      point(100, "2026-01-01T00:00:00Z", "2026-03-01T09:00:00Z"),
      point(70, "2026-02-01T00:00:00Z", "2026-02-10T00:00:00Z", "price_list"),
      point(90, "2026-03-01T09:00:00Z"),
    ]
    expect(activeUnitPoint(entries, at("2026-03-02T00:00:00Z"))?.amount).toBe(90)
    expect(resolve(entries, "2026-03-01T09:00:00Z", 90)).toEqual({
      amount: 70,
      label: "30d",
    })
  })

  it("S14: the window boundary is local midnight when clocks move forward", () => {
    const base = point(100, "2026-01-01T00:00:00Z", "2026-03-28T22:30:00Z")
    const lateOnPreviousDay = point(
      60,
      "2026-03-28T22:30:00Z",
      "2026-03-28T23:00:00Z"
    )
    const firstMinuteOfReductionDay = point(
      50,
      "2026-03-28T23:00:00Z",
      "2026-03-29T10:00:00Z"
    )
    const reduced = point(80, "2026-03-29T10:00:00Z")
    expect(
      resolve(
        [base, lateOnPreviousDay, firstMinuteOfReductionDay, reduced],
        "2026-03-29T10:00:00Z",
        80
      )
    ).toEqual({ amount: 60, label: "30d" })
  })

  it("S14: the window boundary is local midnight when clocks move back", () => {
    const base = point(100, "2026-08-01T00:00:00Z", "2026-10-24T21:30:00Z")
    const lateOnPreviousDay = point(
      60,
      "2026-10-24T21:30:00Z",
      "2026-10-24T22:00:00Z"
    )
    const firstMinuteOfReductionDay = point(
      50,
      "2026-10-24T22:00:00Z",
      "2026-10-25T11:00:00Z"
    )
    const reduced = point(80, "2026-10-25T11:00:00Z")
    expect(
      resolve(
        [base, lateOnPreviousDay, firstMinuteOfReductionDay, reduced],
        "2026-10-25T11:00:00Z",
        80
      )
    ).toEqual({ amount: 60, label: "30d" })
  })

  it("S15: compares the reference with the current price at JPY precision", () => {
    const entries = [
      point(1000, "2026-01-01T00:00:00Z", "2026-03-10T08:00:00Z"),
      point(1000.2, "2026-03-10T08:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-10T08:00:00Z", 1000.2, "jpy")).toBeNull()
    expect(resolve(entries, "2026-03-10T08:00:00Z", 1000.2, "eur")).toEqual({
      amount: 1000,
      label: "30d",
    })
  })

  it("S15: compares the reference with the current price at KWD precision", () => {
    const entries = [
      point(1.234, "2026-01-01T00:00:00Z", "2026-03-10T08:00:00Z"),
      point(1.2344, "2026-03-10T08:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-10T08:00:00Z", 1.2344, "kwd")).toBeNull()
  })
})
