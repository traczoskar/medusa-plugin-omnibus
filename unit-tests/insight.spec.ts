import { insightFromHistory } from "../src/lib/insight"
import { WARSAW, at, point } from "./helpers"

const now = at("2026-12-07T12:00:00Z")
const settings = { ...WARSAW, now }

describe("insightFromHistory", () => {
  it("shows a regular price without a sale", () => {
    const insight = insightFromHistory([point(10, "2026-09-01T00:00:00Z")], "eur", settings)
    expect(insight).toMatchObject({
      current_amount: 10,
      regular_amount: 10,
      on_sale: false,
      issue: null,
    })
  })

  it("accepts a sale whose regular price is the reference", () => {
    const insight = insightFromHistory(
      [point(10, "2026-09-01T00:00:00Z"), point(9, "2026-12-07T10:00:00Z", null, "sale")],
      "eur",
      settings
    )
    expect(insight).toMatchObject({
      current_amount: 9,
      regular_amount: 10,
      on_sale: true,
      reference: { amount: 10, label: "full_window" },
      issue: null,
    })
  })

  it("flags a sale after a price raised within the window", () => {
    const insight = insightFromHistory(
      [
        point(10, "2026-09-01T00:00:00Z", "2026-11-25T00:00:00Z"),
        point(12, "2026-11-25T00:00:00Z"),
        point(9, "2026-12-07T10:00:00Z", null, "sale"),
      ],
      "eur",
      settings
    )
    expect(insight).toMatchObject({
      current_amount: 9,
      regular_amount: 12,
      on_sale: true,
      reference: { amount: 10 },
      issue: "regular_above_reference",
    })
  })

  it("flags a sale resumed within the window of an earlier sale", () => {
    const insight = insightFromHistory(
      [
        point(10, "2026-09-01T00:00:00Z"),
        point(9, "2026-11-20T00:00:00Z", "2026-11-27T00:00:00Z", "sale"),
        point(9, "2026-12-07T10:00:00Z", null, "sale"),
      ],
      "eur",
      settings
    )
    expect(insight).toMatchObject({ on_sale: true, reference: { amount: 9 }, issue: "regular_above_reference" })
  })

  it("does not count a sale price above the regular price as a sale", () => {
    const insight = insightFromHistory(
      [point(10, "2026-09-01T00:00:00Z"), point(11, "2026-12-07T10:00:00Z", null, "sale")],
      "eur",
      settings
    )
    expect(insight).toMatchObject({ current_amount: 10, regular_amount: 10, on_sale: false, issue: null })
  })

  it("treats amounts equal at the currency precision as equal", () => {
    const insight = insightFromHistory(
      [point(10, "2026-09-01T00:00:00Z"), point(9.999, "2026-12-07T10:00:00Z", null, "sale")],
      "eur",
      settings
    )
    expect(insight.on_sale).toBe(false)
  })

  it("uses the override price as the regular price", () => {
    const insight = insightFromHistory(
      [
        point(10, "2026-09-01T00:00:00Z"),
        point(8, "2026-09-01T00:00:00Z", null, "override"),
        point(7, "2026-12-07T10:00:00Z", null, "sale"),
      ],
      "eur",
      settings
    )
    expect(insight).toMatchObject({ regular_amount: 8, current_amount: 7, on_sale: true, issue: null })
  })

  it("lists the steps from the start of the current step's window", () => {
    const insight = insightFromHistory(
      [
        point(7, "2026-08-01T00:00:00Z", "2026-10-01T00:00:00Z"),
        point(10, "2026-10-01T00:00:00Z"),
        point(9, "2026-12-07T10:00:00Z", null, "sale"),
      ],
      "eur",
      settings
    )
    expect(insight.steps).toEqual([
      { amount: 10, from: "2026-10-01T00:00:00.000Z", to: "2026-12-07T10:00:00.000Z" },
      { amount: 9, from: "2026-12-07T10:00:00.000Z", to: null },
    ])
  })

  it("leaves planned steps out and shows the current step without an end", () => {
    const insight = insightFromHistory(
      [
        point(10, "2026-10-01T00:00:00Z"),
        point(9, "2026-12-07T10:00:00Z", "2026-12-10T00:00:00Z", "sale"),
        point(8, "2026-12-20T00:00:00Z", null, "sale"),
      ],
      "eur",
      settings
    )
    expect(insight.steps).toEqual([
      { amount: 10, from: "2026-10-01T00:00:00.000Z", to: "2026-12-07T10:00:00.000Z" },
      { amount: 9, from: "2026-12-07T10:00:00.000Z", to: null },
    ])
  })

  it("has nothing to show without a history", () => {
    expect(insightFromHistory([], "eur", settings)).toMatchObject({
      current_amount: null,
      regular_amount: null,
      on_sale: false,
      issue: null,
      steps: [],
    })
  })
})
