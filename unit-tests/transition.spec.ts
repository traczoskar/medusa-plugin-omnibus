import { planKeyClose, planKeyWrite, type KeyRow } from "../src/lib/transition"
import { at } from "./helpers"

const NOW = at("2026-03-10T12:00:00Z")

function row(
  id: string,
  amount: number,
  from: string,
  to: string | null = null
): KeyRow {
  return { id, amount, valid_from: at(from), valid_to: to ? at(to) : null }
}

function write(amount: number, from: string, to: string | null = null) {
  return { amount, valid_from: at(from), valid_to: to ? at(to) : null }
}

describe("planKeyWrite", () => {
  it("inserts the first row at the requested start", () => {
    expect(
      planKeyWrite({
        rows: [],
        write: write(100, "2026-03-01T00:00:00Z"),
        now: NOW,
        currencyCode: "eur",
      })
    ).toEqual({
      deleteIds: [],
      closes: [],
      update: null,
      insert: write(100, "2026-03-01T00:00:00Z"),
    })
  })

  it("does nothing when the same amount is already open", () => {
    expect(
      planKeyWrite({
        rows: [row("a", 100, "2026-03-01T00:00:00Z")],
        write: write(100.001, "2026-03-05T00:00:00Z"),
        now: NOW,
        currencyCode: "eur",
      })
    ).toEqual({ deleteIds: [], closes: [], update: null, insert: null })
  })

  it("closes the open row and inserts a new amount from now", () => {
    expect(
      planKeyWrite({
        rows: [row("a", 100, "2026-03-01T00:00:00Z")],
        write: write(90, "2026-03-01T00:00:00Z"),
        now: NOW,
        currencyCode: "eur",
      })
    ).toEqual({
      deleteIds: [],
      closes: [{ id: "a", valid_to: NOW }],
      update: null,
      insert: { amount: 90, valid_from: NOW, valid_to: null },
    })
  })

  it("keeps a requested start that lies after the open row", () => {
    const plan = planKeyWrite({
      rows: [row("a", 100, "2026-03-01T00:00:00Z")],
      write: write(90, "2026-03-15T00:00:00Z"),
      now: NOW,
      currencyCode: "eur",
    })
    expect(plan.closes).toEqual([{ id: "a", valid_to: at("2026-03-15T00:00:00Z") }])
    expect(plan.insert?.valid_from).toEqual(at("2026-03-15T00:00:00Z"))
  })

  it("deletes duplicate open rows of the same amount and keeps the oldest", () => {
    const plan = planKeyWrite({
      rows: [
        row("a", 100, "2026-03-01T00:00:00Z"),
        row("b", 100, "2026-03-02T00:00:00Z"),
      ],
      write: write(100, "2026-03-01T00:00:00Z"),
      now: NOW,
      currencyCode: "eur",
    })
    expect(plan).toEqual({ deleteIds: ["b"], closes: [], update: null, insert: null })
  })

  it("moves the end of the kept row when the list end changes", () => {
    const plan = planKeyWrite({
      rows: [row("a", 80, "2026-03-01T00:00:00Z", "2026-03-20T00:00:00Z")],
      write: write(80, "2026-03-01T00:00:00Z", "2026-03-25T00:00:00Z"),
      now: NOW,
      currencyCode: "eur",
    })
    expect(plan.update).toEqual({ id: "a", valid_to: at("2026-03-25T00:00:00Z") })
  })

  it("never moves the end of the kept row before its start", () => {
    const plan = planKeyWrite({
      rows: [row("a", 80, "2026-03-12T00:00:00Z")],
      write: write(80, "2026-03-12T00:00:00Z", "2026-03-11T00:00:00Z"),
      now: NOW,
      currencyCode: "eur",
    })
    expect(plan.update).toEqual({ id: "a", valid_to: at("2026-03-12T00:00:00Z") })
  })

  it("closes a future row at its own start", () => {
    const plan = planKeyWrite({
      rows: [row("a", 80, "2026-04-01T00:00:00Z")],
      write: write(70, "2026-03-01T00:00:00Z"),
      now: NOW,
      currencyCode: "eur",
    })
    expect(plan.closes).toEqual([{ id: "a", valid_to: at("2026-04-01T00:00:00Z") }])
    expect(plan.insert?.valid_from).toEqual(NOW)
  })

  it("skips a write that ends before it would start", () => {
    expect(
      planKeyWrite({
        rows: [row("a", 100, "2026-03-01T00:00:00Z")],
        write: write(90, "2026-03-01T00:00:00Z", "2026-03-05T00:00:00Z"),
        now: NOW,
        currencyCode: "eur",
      })
    ).toEqual({ deleteIds: [], closes: [], update: null, insert: null })
  })

  it("truncates a closed row that overlaps a backdated first row", () => {
    const plan = planKeyWrite({
      rows: [row("a", 80, "2026-03-01T00:00:00Z", "2026-03-05T00:00:00Z")],
      write: write(70, "2026-03-03T00:00:00Z"),
      now: NOW,
      currencyCode: "eur",
    })
    expect(plan.closes).toEqual([{ id: "a", valid_to: at("2026-03-03T00:00:00Z") }])
    expect(plan.insert?.valid_from).toEqual(at("2026-03-03T00:00:00Z"))
  })
})

describe("planKeyClose", () => {
  it("S10: ends rows still in effect and leaves finished rows alone", () => {
    expect(
      planKeyClose({
        rows: [
          row("a", 80, "2026-03-01T00:00:00Z", "2026-03-05T00:00:00Z"),
          row("b", 70, "2026-03-06T00:00:00Z"),
          row("c", 60, "2026-04-01T00:00:00Z"),
        ],
        at: NOW,
      })
    ).toEqual([
      { id: "b", valid_to: NOW },
      { id: "c", valid_to: at("2026-04-01T00:00:00Z") },
    ])
  })
})
