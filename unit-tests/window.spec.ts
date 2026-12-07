import { omnibusWindow } from "../src/lib/window"
import type { HistoryPoint } from "../src/lib/types"
import { WARSAW, at, point, resolveOmnibusReference } from "./helpers"

function resolve(entries: HistoryPoint[], asOf: string, currencyCode = "eur") {
  return resolveOmnibusReference({ ...WARSAW, entries, asOf: at(asOf), currencyCode })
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
    const window = omnibusWindow(at("2026-03-10T08:00:00Z"), { ...WARSAW, windowDays: 60 })
    expect(window.start).toEqual(at("2026-01-08T23:00:00Z"))
  })
})

describe("referenceFromTimeline", () => {
  it("S1: no history gives no reference", () => {
    expect(resolve([], "2026-03-10T08:00:00Z")).toBeNull()
  })

  it("S2: nothing before the first price gives no reference", () => {
    expect(resolve([point(100, "2026-01-01T00:00:00Z")], "2026-01-01T00:00:00Z")).toBeNull()
  })

  it("S3: a drop after a stable price cites the window minimum, full_window", () => {
    const entries = [
      point(100, "2026-01-01T00:00:00Z", "2026-03-10T08:00:00Z"),
      point(80, "2026-03-10T08:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-10T08:00:00Z")).toEqual({ amount: 100, label: "full_window" })
  })

  it("S33: a second reduction on one day cites the price earlier that day", () => {
    const entries = [
      point(100, "2026-01-01T00:00:00Z", "2026-03-10T08:00:00Z"),
      point(70, "2026-03-10T08:00:00Z", "2026-03-10T14:00:00Z"),
      point(60, "2026-03-10T14:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-10T08:00:00Z")).toEqual({ amount: 100, label: "full_window" })
    expect(resolve(entries, "2026-03-10T14:00:00Z")).toEqual({ amount: 70, label: "full_window" })
  })

  it("S4: steps 100, 90, 80 cite 90 at the 80 step", () => {
    const entries = [
      point(100, "2026-01-01T00:00:00Z", "2026-03-01T00:00:00Z"),
      point(90, "2026-03-01T00:00:00Z", "2026-03-20T00:00:00Z"),
      point(80, "2026-03-20T00:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-20T00:00:00Z")).toEqual({ amount: 90, label: "full_window" })
  })

  it("cites the lowest price anywhere in the window, a sale included", () => {
    const entries = [
      point(100, "2026-01-01T00:00:00Z", "2026-03-10T08:00:00Z"),
      point(70, "2026-02-20T00:00:00Z", "2026-02-25T00:00:00Z", "sale"),
      point(90, "2026-03-10T08:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-10T08:00:00Z")).toEqual({ amount: 70, label: "full_window" })
  })

  it("S5: a shorter offering cites the lowest price since the first record", () => {
    const entries = [
      point(100, "2026-03-01T09:00:00Z", "2026-03-20T09:00:00Z"),
      point(70, "2026-03-05T00:00:00Z", "2026-03-10T00:00:00Z", "sale"),
      point(85, "2026-03-20T09:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-20T09:00:00Z")).toEqual({
      amount: 70,
      label: "partial_window",
    })
  })

  it("S6: a reduction on launch day cites the lowest price before the step", () => {
    const entries = [
      point(100, "2026-03-01T09:00:00Z", "2026-03-01T11:00:00Z"),
      point(120, "2026-03-01T11:00:00Z", "2026-03-01T13:00:00Z"),
      point(110, "2026-03-01T13:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-01T13:00:00Z")).toEqual({
      amount: 100,
      label: "partial_window",
    })
  })

  it("S7: a millisecond twin of the reduced price is the same step", () => {
    const entries = [
      point(100, "2026-03-01T09:00:00Z", "2026-03-01T13:00:00.000Z"),
      point(80, "2026-03-01T13:00:00.000Z", "2026-03-01T13:00:00.001Z"),
      point(80, "2026-03-01T13:00:00.001Z"),
    ]
    expect(resolve(entries, "2026-03-01T13:00:00.001Z")).toEqual({
      amount: 100,
      label: "partial_window",
    })
  })

  it("an earlier spell of the reduced amount still counts", () => {
    const entries = [
      point(80, "2026-03-01T09:00:00Z", "2026-03-01T11:00:00Z"),
      point(100, "2026-03-01T11:00:00Z", "2026-03-01T13:00:00Z"),
      point(80, "2026-03-01T13:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-01T13:00:00Z")).toEqual({
      amount: 80,
      label: "partial_window",
    })
  })

  it("S9: a sale that ended stays in the window of the next reduction", () => {
    const entries = [
      point(100, "2026-01-01T00:00:00Z", "2026-03-01T09:00:00Z"),
      point(70, "2026-02-01T00:00:00Z", "2026-02-10T00:00:00Z", "sale"),
      point(90, "2026-03-01T09:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-01T09:00:00Z")).toEqual({ amount: 70, label: "full_window" })
  })

  it("S14: the window boundary is local midnight when clocks move forward", () => {
    // The 50 step starts at local midnight of 29 March, so it is not before itself.
    const entries = [
      point(100, "2026-01-01T00:00:00Z", "2026-03-28T22:30:00Z"),
      point(60, "2026-03-28T22:30:00Z", "2026-03-28T23:00:00Z"),
      point(50, "2026-03-28T23:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-29T10:00:00Z")).toEqual({ amount: 60, label: "full_window" })
  })

  it("S14: the window boundary is local midnight when clocks move back", () => {
    // The 50 step starts at local midnight of 25 October, so it is not before itself.
    const entries = [
      point(100, "2026-08-01T00:00:00Z", "2026-10-24T21:30:00Z"),
      point(60, "2026-10-24T21:30:00Z", "2026-10-24T22:00:00Z"),
      point(50, "2026-10-24T22:00:00Z"),
    ]
    expect(resolve(entries, "2026-10-25T11:00:00Z")).toEqual({ amount: 60, label: "full_window" })
  })

  it("S18: a row that never applied is not a price", () => {
    const entries = [
      point(100, "2026-01-01T00:00:00Z", "2026-03-10T08:00:00Z"),
      point(50, "2026-03-01T00:00:00Z", "2026-03-01T00:00:00Z", "sale"),
      point(80, "2026-03-10T08:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-10T08:00:00Z")).toEqual({ amount: 100, label: "full_window" })
  })

  it("S21: a price increase still returns the reference", () => {
    const entries = [
      point(80, "2026-01-01T00:00:00Z", "2026-03-01T09:00:00Z"),
      point(100, "2026-03-01T09:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-01T09:00:00Z")).toEqual({ amount: 80, label: "full_window" })
  })

  it("S28: a product back on sale after a gap cites only the day it came back", () => {
    const entries = [
      point(50, "2026-01-01T00:00:00Z", "2026-01-10T00:00:00Z"),
      point(100, "2026-03-10T06:00:00Z", "2026-03-10T10:00:00Z"),
      point(80, "2026-03-10T10:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-10T10:00:00Z")).toEqual({
      amount: 100,
      label: "partial_window",
    })
  })

  it("S30: a gap in the window makes the reference partial_window", () => {
    const entries = [
      point(90, "2026-01-01T00:00:00Z", "2026-01-15T00:00:00Z"),
      point(100, "2026-03-05T00:00:00Z", "2026-03-10T08:00:00Z"),
      point(80, "2026-03-10T08:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-10T08:00:00Z")).toEqual({
      amount: 100,
      label: "partial_window",
    })
  })

  it("S22: a sale priced above the base price is not what customers paid", () => {
    const entries = [
      point(100, "2026-01-01T00:00:00Z", "2026-03-10T08:00:00Z"),
      point(120, "2026-02-20T00:00:00Z", "2026-02-25T00:00:00Z", "sale"),
      point(90, "2026-03-10T08:00:00Z"),
    ]
    expect(resolve(entries, "2026-03-10T08:00:00Z")).toEqual({ amount: 100, label: "full_window" })
  })

  it("S23: an override above the base price is what customers paid", () => {
    const entries = [
      point(100, "2026-01-01T00:00:00Z"),
      point(120, "2026-01-01T00:00:00Z", "2026-03-10T08:00:00Z", "override"),
      point(110, "2026-03-10T08:00:00Z", null, "override"),
    ]
    expect(resolve(entries, "2026-03-10T08:00:00Z")).toEqual({ amount: 120, label: "full_window" })
  })
})
