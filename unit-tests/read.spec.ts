import { omnibusForVariant } from "../src/lib/read"
import { WARSAW, at, point } from "./helpers"

describe("omnibusForVariant", () => {
  const entries = [
    point(100, "2026-01-01T00:00:00Z", "2026-03-10T08:00:00Z"),
    point(80, "2026-03-10T08:00:00Z"),
  ]

  it("evaluates the step that set the current price", () => {
    expect(
      omnibusForVariant({
        ...WARSAW,
        entries,
        currencyCode: "eur",
        now: at("2026-03-12T00:00:00Z"),
      })
    ).toEqual({
      current_amount: 80,
      as_of: "2026-03-10T08:00:00.000Z",
      reference: { amount: 100, label: "30d" },
    })
  })

  it("accepts an explicit step start", () => {
    // A day later the reduced price is already inside the window, so the
    // reference equals the current price and there is nothing to explain.
    const result = omnibusForVariant({
      ...WARSAW,
      entries,
      currencyCode: "eur",
      now: at("2026-03-12T00:00:00Z"),
      asOf: at("2026-03-11T08:00:00Z"),
    })
    expect(result.as_of).toBe("2026-03-11T08:00:00.000Z")
    expect(result.reference).toBeNull()
  })

  it("S1: returns nulls without history", () => {
    expect(
      omnibusForVariant({
        ...WARSAW,
        entries: [],
        currencyCode: "eur",
        now: at("2026-03-12T00:00:00Z"),
      })
    ).toEqual({ current_amount: null, as_of: null, reference: null })
  })
})
