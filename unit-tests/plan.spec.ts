import { planKey, planScopes } from "../src/lib/plan"
import { at, desired, stored } from "./helpers"

const NOW = at("2026-12-06T12:00:00Z")
const LIST = { price_list_id: "pl_1", source: "sale" as const }

function plan(rows: ReturnType<typeof stored>[], target: ReturnType<typeof desired> | null) {
  return planKey({ rows, desired: target, now: NOW, currencyCode: "eur" })
}

describe("planKey", () => {
  it("opens the first price from now", () => {
    expect(plan([], desired(100))).toEqual({
      drop: [],
      end: [],
      extend: [],
      create: [expect.objectContaining({ amount: 100, valid_from: NOW, valid_to: null })],
    })
  })

  it("leaves an unchanged price alone", () => {
    expect(plan([stored("r1", 100, "2026-12-01T00:00:00Z")], desired(100))).toEqual({
      drop: [],
      end: [],
      extend: [],
      create: [],
    })
  })

  it("ends the old price and opens the new one at the same instant", () => {
    const changes = plan(
      [stored("r0", 90, "2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z"), stored("r1", 100, "2026-12-01T00:00:00Z")],
      desired(80)
    )
    expect(changes.end).toEqual([{ id: "r1", valid_to: NOW }])
    expect(changes.create).toEqual([expect.objectContaining({ amount: 80, valid_from: NOW })])
    expect(changes.drop).toEqual([])
  })

  it("ends the price when it is no longer wanted", () => {
    expect(plan([stored("r1", 100, "2026-12-01T00:00:00Z")], null).end).toEqual([
      { id: "r1", valid_to: NOW },
    ])
  })

  it("S18: drops a future list row when the list goes away before it starts", () => {
    const changes = plan([stored("r1", 50, "2026-12-15T00:00:00Z", null, LIST)], null)
    expect(changes).toEqual({ drop: ["r1"], end: [], extend: [], create: [] })
  })

  it("S19: moves a future list to a later start", () => {
    const changes = plan(
      [stored("r1", 70, "2026-12-10T00:00:00Z", null, LIST)],
      desired(70, "2026-12-15T00:00:00Z", null, LIST)
    )
    expect(changes.drop).toEqual(["r1"])
    expect(changes.create).toEqual([
      expect.objectContaining({ amount: 70, valid_from: at("2026-12-15T00:00:00Z") }),
    ])
  })

  it("S19: moves a future list to an earlier start with a new price", () => {
    const changes = plan(
      [stored("r1", 70, "2026-12-15T00:00:00Z", null, LIST)],
      desired(60, "2026-12-10T00:00:00Z", null, LIST)
    )
    expect(changes.drop).toEqual(["r1"])
    expect(changes.create).toEqual([
      expect.objectContaining({ amount: 60, valid_from: at("2026-12-10T00:00:00Z") }),
    ])
  })

  it("keeps a future list row that already matches", () => {
    const rows = [stored("r1", 70, "2026-12-10T00:00:00Z", "2026-12-20T00:00:00Z", LIST)]
    const target = desired(70, "2026-12-10T00:00:00Z", "2026-12-20T00:00:00Z", LIST)
    expect(plan(rows, target)).toEqual({ drop: [], end: [], extend: [], create: [] })
  })

  it("S20: never writes a start in the past", () => {
    const changes = plan([], desired(70, "2026-03-04T10:00:00Z", null, LIST))
    expect(changes.create).toEqual([expect.objectContaining({ valid_from: NOW })])
  })

  it("moves the planned end of the price in effect", () => {
    const rows = [stored("r1", 70, "2026-12-01T00:00:00Z", "2026-12-31T00:00:00Z", LIST)]
    expect(plan(rows, desired(70, "2026-12-01T00:00:00Z", "2027-01-15T00:00:00Z", LIST)).extend).toEqual([
      { id: "r1", valid_to: at("2027-01-15T00:00:00Z") },
    ])
    expect(plan(rows, desired(70, "2026-12-01T00:00:00Z", null, LIST)).extend).toEqual([
      { id: "r1", valid_to: null },
    ])
  })

  it("pauses a running list that is moved to a later start", () => {
    const changes = plan(
      [stored("r1", 70, "2026-12-01T00:00:00Z", null, LIST)],
      desired(70, "2026-12-10T00:00:00Z", null, LIST)
    )
    expect(changes.end).toEqual([{ id: "r1", valid_to: NOW }])
    expect(changes.create).toEqual([
      expect.objectContaining({ valid_from: at("2026-12-10T00:00:00Z") }),
    ])
  })

  it("drops instead of ending a row that started at this very instant", () => {
    const changes = plan([stored("r1", 100, NOW.toISOString())], desired(80))
    expect(changes.drop).toEqual(["r1"])
    expect(changes.end).toEqual([])
    expect(changes.create).toHaveLength(1)
  })

  it("writes nothing for a list that already ended", () => {
    const changes = plan(
      [stored("r1", 70, "2026-12-01T00:00:00Z", null, LIST)],
      desired(70, "2026-11-01T00:00:00Z", "2026-12-05T00:00:00Z", LIST)
    )
    expect(changes).toEqual({ drop: [], end: [{ id: "r1", valid_to: NOW }], extend: [], create: [] })
  })

  it("starts a new row when the list changes type at the same price", () => {
    const changes = plan(
      [stored("r1", 70, "2026-12-01T00:00:00Z", null, LIST)],
      desired(70, null, null, { price_list_id: "pl_1", source: "override" })
    )
    expect(changes.end).toEqual([{ id: "r1", valid_to: NOW }])
    expect(changes.create).toEqual([expect.objectContaining({ source: "override" })])
  })
})

describe("planScopes", () => {
  it("ends a base currency that lost its price and leaves list rows alone", () => {
    const changes = planScopes({
      scopes: [{ kind: "base", variant_id: "variant_1" }],
      rows: [
        stored("eur", 100, "2026-12-01T00:00:00Z"),
        stored("pln", 400, "2026-12-01T00:00:00Z", null, { currency_code: "pln" }),
        stored("list", 70, "2026-12-01T00:00:00Z", null, LIST),
      ],
      desired: [desired(100)],
      now: NOW,
    })
    expect(changes).toEqual({ drop: [], end: [{ id: "pln", valid_to: NOW }], extend: [], create: [] })
  })

  it("ignores a desired row outside every scope", () => {
    const changes = planScopes({
      scopes: [{ kind: "base", variant_id: "variant_1" }],
      rows: [],
      desired: [desired(70, null, null, LIST)],
      now: NOW,
    })
    expect(changes.create).toEqual([])
  })

  it("ends every row of a deleted variant and drops its future rows", () => {
    const changes = planScopes({
      scopes: [{ kind: "variant", variant_id: "variant_1" }],
      rows: [
        stored("base", 100, "2026-12-01T00:00:00Z"),
        stored("list", 70, "2026-12-01T00:00:00Z", null, LIST),
        stored("next", 60, "2026-12-20T00:00:00Z", null, { price_list_id: "pl_2", source: "sale" }),
      ],
      desired: [],
      now: NOW,
    })
    expect(changes.drop).toEqual(["next"])
    expect(changes.end.map((change) => change.id).sort()).toEqual(["base", "list"])
  })

  it("syncs only the variants of a partial list scope", () => {
    const changes = planScopes({
      scopes: [{ kind: "price_list", price_list_id: "pl_1", variant_ids: ["variant_2"] }],
      rows: [
        stored("v1", 70, "2026-12-01T00:00:00Z", null, LIST),
        stored("v2", 70, "2026-12-01T00:00:00Z", null, { ...LIST, variant_id: "variant_2" }),
      ],
      desired: [],
      now: NOW,
    })
    expect(changes.end).toEqual([{ id: "v2", valid_to: NOW }])
  })
})
