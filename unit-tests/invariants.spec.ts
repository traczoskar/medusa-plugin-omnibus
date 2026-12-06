import fc from "fast-check"

import {
  planKeyClose,
  planKeyWrite,
  type KeyRow,
  type KeyWritePlan,
} from "../src/lib/transition"
import type { HistoryPoint } from "../src/lib/types"
import { omnibusWindow, resolveOmnibusReference } from "../src/lib/window"
import { WARSAW } from "./helpers"

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const T0 = Date.UTC(2026, 2, 1)

type Op =
  | {
      kind: "write"
      advanceH: number
      amount: number
      fromOffsetH: number
      durationH: number | null
    }
  | { kind: "close"; advanceH: number }

const opArb: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("write" as const),
      advanceH: fc.integer({ min: 0, max: 48 }),
      amount: fc.constantFrom(10, 10.001, 20, 30),
      fromOffsetH: fc.integer({ min: -72, max: 72 }),
      durationH: fc.option(fc.integer({ min: 1, max: 96 }), { nil: null }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("close" as const),
      advanceH: fc.integer({ min: 0, max: 48 }),
    }),
  }
)

function applyPlan(rows: KeyRow[], plan: KeyWritePlan, newId: string): KeyRow[] {
  const deleted = new Set(plan.deleteIds)
  const next = rows
    .filter((row) => !deleted.has(row.id))
    .map((row) => ({ ...row }))
  for (const close of plan.closes) {
    const target = next.find((row) => row.id === close.id)
    if (target) target.valid_to = close.valid_to
  }
  if (plan.update) {
    const target = next.find((row) => row.id === plan.update?.id)
    if (target) target.valid_to = plan.update.valid_to
  }
  if (plan.insert) next.push({ id: newId, ...plan.insert })
  return next
}

function end(row: { valid_to: Date | null }): number {
  return row.valid_to ? row.valid_to.getTime() : Number.POSITIVE_INFINITY
}

function run(ops: Op[]): KeyRow[] {
  let rows: KeyRow[] = []
  let now = T0
  ops.forEach((op, index) => {
    now += op.advanceH * HOUR
    if (op.kind === "close") {
      rows = applyPlan(
        rows,
        { deleteIds: [], closes: planKeyClose({ rows, at: new Date(now) }), update: null, insert: null },
        `row_${index}`
      )
      return
    }
    const from = now + op.fromOffsetH * HOUR
    const plan = planKeyWrite({
      rows,
      write: {
        amount: op.amount,
        valid_from: new Date(from),
        valid_to: op.durationH === null ? null : new Date(from + op.durationH * HOUR),
      },
      now: new Date(now),
      currencyCode: "eur",
    })
    rows = applyPlan(rows, plan, `row_${index}`)
  })
  return rows
}

describe("history invariants", () => {
  it("N1: one key never has more than one open row", () => {
    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 40 }), (ops) => {
        const open = run(ops).filter((row) => row.valid_to === null)
        expect(open.length).toBeLessThanOrEqual(1)
      }),
      { numRuns: 500 }
    )
  })

  it("N2: intervals of one key never overlap and never run backwards", () => {
    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 40 }), (ops) => {
        const rows = run(ops)
        for (const row of rows) {
          expect(end(row)).toBeGreaterThanOrEqual(row.valid_from.getTime())
        }
        for (let i = 0; i < rows.length; i += 1) {
          for (let j = i + 1; j < rows.length; j += 1) {
            const left = rows[i]!
            const right = rows[j]!
            const start = Math.max(left.valid_from.getTime(), right.valid_from.getTime())
            const finish = Math.min(end(left), end(right))
            expect(start < finish).toBe(false)
          }
        }
      }),
      { numRuns: 500 }
    )
  })
})

const entryArb: fc.Arbitrary<HistoryPoint> = fc
  .record({
    amount: fc.integer({ min: 1, max: 1000 }),
    fromOffsetH: fc.integer({ min: -120 * 24, max: 24 }),
    durationH: fc.option(fc.integer({ min: 1, max: 60 * 24 }), { nil: null }),
    source: fc.constantFrom("base" as const, "price_list" as const),
  })
  .map(({ amount, fromOffsetH, durationH, source }) => {
    const from = T0 + 90 * DAY + fromOffsetH * HOUR
    return {
      amount,
      valid_from: new Date(from),
      valid_to: durationH === null ? null : new Date(from + durationH * HOUR),
      source,
    }
  })

const asOfArb = fc
  .integer({ min: 0, max: 48 })
  .map((offsetH) => new Date(T0 + 90 * DAY + offsetH * HOUR))

describe("reference invariants", () => {
  it("N3: a 30d reference is the lowest amount of every interval touching the window", () => {
    fc.assert(
      fc.property(fc.array(entryArb, { minLength: 1, maxLength: 12 }), asOfArb, (entries, asOf) => {
        const reference = resolveOmnibusReference({
          ...WARSAW,
          entries,
          asOf,
          currentAmount: null,
          currencyCode: "eur",
        })
        if (reference?.label !== "30d") return
        const window = omnibusWindow(asOf, WARSAW)
        const expected = Math.min(
          ...entries
            .filter(
              (entry) =>
                entry.valid_from.getTime() < window.end.getTime() &&
                end(entry) > window.start.getTime()
            )
            .map((entry) => entry.amount)
        )
        expect(reference.amount).toBe(expected)
      }),
      { numRuns: 1000 }
    )
  })

  it("a price starting on the reduction day never changes a 30d reference", () => {
    fc.assert(
      fc.property(
        fc.array(entryArb, { minLength: 1, maxLength: 12 }),
        asOfArb,
        fc.integer({ min: 0, max: 23 * 60 }),
        (entries, asOf, minutesIntoDay) => {
          const input = { ...WARSAW, asOf, currentAmount: null, currencyCode: "eur" }
          const before = resolveOmnibusReference({ ...input, entries })
          if (before?.label !== "30d") return
          const dayStart = omnibusWindow(asOf, WARSAW).end.getTime()
          const sameDay: HistoryPoint = {
            amount: 0.5,
            valid_from: new Date(dayStart + minutesIntoDay * 60 * 1000),
            valid_to: null,
            source: "price_list",
          }
          const after = resolveOmnibusReference({ ...input, entries: [...entries, sameDay] })
          expect(after).toEqual(before)
        }
      ),
      { numRuns: 1000 }
    )
  })
})
