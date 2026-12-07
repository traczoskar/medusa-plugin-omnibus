import { historyReadStart, isDecidedSince, readOmnibus, type HistoryLoader } from "../src/lib/read"
import { effectiveTimeline } from "../src/lib/timeline"
import type { HistoryPoint } from "../src/lib/types"
import { omnibusWindow } from "../src/lib/window"
import { WARSAW, at, omnibusForVariant, point } from "./helpers"

const DAY = 24 * 60 * 60 * 1000

describe("historyReadStart", () => {
  const now = at("2026-06-01T12:00:00Z")

  it("covers a step that started up to a window ago and that step's window", () => {
    expect(historyReadStart({ ...WARSAW, now })).toEqual(new Date(now.getTime() - 62 * DAY))
  })

  it("starts two days before the window of an explicit step start", () => {
    const asOf = at("2026-03-15T10:00:00Z")
    expect(historyReadStart({ ...WARSAW, now, asOf })).toEqual(
      new Date(omnibusWindow(asOf, WARSAW).start.getTime() - 2 * DAY)
    )
  })

  it("never starts after now, even for a step start far ahead", () => {
    const asOf = new Date(now.getTime() + 100 * DAY)
    expect(historyReadStart({ ...WARSAW, now, asOf })).toEqual(new Date(now.getTime() - 2 * DAY))
  })
})

describe("isDecidedSince", () => {
  const now = at("2026-06-01T12:00:00Z")
  const since = at("2026-04-01T00:00:00Z")
  const timeline = (from: string) =>
    effectiveTimeline([point(100, "2025-01-01T00:00:00Z", from), point(80, from)], "eur")

  it("decides a variant without a current price", () => {
    expect(isDecidedSince([], since, { ...WARSAW, now })).toBe(true)
  })

  it("decides a step whose window starts after since", () => {
    expect(isDecidedSince(timeline("2026-05-20T00:00:00Z"), since, { ...WARSAW, now })).toBe(true)
  })

  it("does not decide a step whose window starts before since", () => {
    expect(isDecidedSince(timeline("2026-04-20T00:00:00Z"), since, { ...WARSAW, now })).toBe(false)
  })

  it("does not decide a step that started before since", () => {
    expect(isDecidedSince(timeline("2026-03-01T00:00:00Z"), since, { ...WARSAW, now })).toBe(false)
  })

  it("decides by the window of an explicit step start", () => {
    const segments = timeline("2026-03-01T00:00:00Z")
    expect(isDecidedSince(segments, since, { ...WARSAW, now, asOf: at("2026-05-20T00:00:00Z") })).toBe(true)
    expect(isDecidedSince(segments, since, { ...WARSAW, now, asOf: at("2026-04-20T00:00:00Z") })).toBe(false)
  })
})

describe("omnibusFromTimeline", () => {
  const entries = [
    point(100, "2026-01-01T00:00:00Z", "2026-03-10T08:00:00Z"),
    point(80, "2026-03-10T08:00:00Z"),
  ]

  it("evaluates the step that set the current price", () => {
    expect(
      omnibusForVariant({ ...WARSAW, entries, currencyCode: "eur", now: at("2026-03-12T00:00:00Z") })
    ).toEqual({
      current_amount: 80,
      as_of: "2026-03-10T08:00:00.000Z",
      reference: { amount: 100, label: "full_window" },
    })
  })

  it("accepts an explicit step start", () => {
    // A day later the reduced price is already inside the window.
    const result = omnibusForVariant({
      ...WARSAW,
      entries,
      currencyCode: "eur",
      now: at("2026-03-12T00:00:00Z"),
      asOf: at("2026-03-11T08:00:00Z"),
    })
    expect(result.as_of).toBe("2026-03-11T08:00:00.000Z")
    expect(result.reference).toEqual({ amount: 80, label: "full_window" })
  })

  it("S2: an unchanged price has no reference", () => {
    expect(
      omnibusForVariant({
        ...WARSAW,
        entries: [point(100, "2026-01-01T00:00:00Z")],
        currencyCode: "eur",
        now: at("2026-03-12T00:00:00Z"),
      })
    ).toEqual({ current_amount: 100, as_of: "2026-01-01T00:00:00.000Z", reference: null })
  })

  it("S15: a change below the currency's precision is no step", () => {
    const jpy = [
      point(1000, "2026-01-01T00:00:00Z", "2026-03-10T08:00:00Z"),
      point(1000.2, "2026-03-10T08:00:00Z"),
    ]
    const now = at("2026-03-12T00:00:00Z")
    expect(omnibusForVariant({ ...WARSAW, entries: jpy, currencyCode: "jpy", now }).reference).toBeNull()
    expect(omnibusForVariant({ ...WARSAW, entries: jpy, currencyCode: "eur", now }).reference).toEqual({
      amount: 1000,
      label: "full_window",
    })
  })

  it("S1: returns nulls without history", () => {
    expect(
      omnibusForVariant({ ...WARSAW, entries: [], currencyCode: "eur", now: at("2026-03-12T00:00:00Z") })
    ).toEqual({ current_amount: null, as_of: null, reference: null })
  })
})

describe("readOmnibus", () => {
  /** Serves rows like `listHistory`: those that end at or after `since`, or never end. */
  function loaderOf(history: Record<string, HistoryPoint[]>) {
    const calls: Array<{ ids: string[]; since: Date | null }> = []
    const load: HistoryLoader = async (ids, since) => {
      calls.push({ ids, since })
      return Object.fromEntries(
        ids.map((id) => [
          id,
          (history[id] ?? []).filter(
            (row) => since === null || row.valid_to === null || row.valid_to >= since
          ),
        ])
      )
    }
    return { load, calls }
  }

  const now = at("2026-06-15T12:00:00Z")
  const recent = [
    point(100, "2025-01-01T00:00:00Z", "2026-06-14T08:00:00Z"),
    point(80, "2026-06-14T08:00:00Z"),
  ]
  const stable = [
    point(70, "2025-01-01T00:00:00Z", "2025-03-01T00:00:00Z"),
    point(120, "2025-03-01T00:00:00Z", "2025-06-01T00:00:00Z"),
    point(100, "2025-06-01T00:00:00Z"),
  ]

  it("reads only recent history when it decides the result", async () => {
    const { load, calls } = loaderOf({ recent })
    const result = await readOmnibus({
      ...WARSAW,
      variantIds: ["recent"],
      currencyCode: "eur",
      now,
      load,
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.since).not.toBeNull()
    expect(result).toEqual({
      recent: omnibusForVariant({ ...WARSAW, entries: recent, currencyCode: "eur", now }),
    })
  })

  it("reads the whole history of a price that started long ago", async () => {
    const { load, calls } = loaderOf({ recent, stable })
    const result = await readOmnibus({
      ...WARSAW,
      variantIds: ["recent", "stable", "unknown"],
      currencyCode: "eur",
      now,
      load,
    })
    expect(calls.map((call) => call.ids)).toEqual([["recent", "stable", "unknown"], ["stable"]])
    expect(calls[1]!.since).toBeNull()
    expect(result.stable).toEqual(
      omnibusForVariant({ ...WARSAW, entries: stable, currencyCode: "eur", now })
    )
    expect(result.stable!.reference).toEqual({ amount: 120, label: "full_window" })
    expect(result.unknown).toEqual({ current_amount: null, as_of: null, reference: null })
  })

  it("reads from the window of an explicit step start", async () => {
    const asOf = at("2025-06-01T00:00:00Z")
    const { load, calls } = loaderOf({ stable })
    const result = await readOmnibus({
      ...WARSAW,
      variantIds: ["stable"],
      currencyCode: "eur",
      now,
      asOf,
      load,
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.since!.getTime()).toBeLessThan(at("2025-05-01T00:00:00Z").getTime())
    expect(result.stable).toEqual(
      omnibusForVariant({ ...WARSAW, entries: stable, currencyCode: "eur", now, asOf })
    )
  })
})
