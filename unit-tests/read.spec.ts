import { omnibusForVariant } from "../src/lib/read"
import { WARSAW, at, point } from "./helpers"

describe("omnibusForVariant", () => {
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
