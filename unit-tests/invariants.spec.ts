import fc from "fast-check"

import { planKey, type HistoryChanges } from "../src/lib/plan"
import { readOmnibus } from "../src/lib/read"
import type { DesiredRow, StoredRow } from "../src/lib/scopes"
import { effectiveTimeline, segmentAt, type PromotionPoint } from "../src/lib/timeline"
import type { HistoryPoint, HistorySource } from "../src/lib/types"
import { omnibusWindow } from "../src/lib/window"
import { WARSAW, effectiveAmount, omnibusForVariant, resolveOmnibusReference } from "./helpers"

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const T0 = Date.UTC(2026, 2, 1)

type Sync = {
  advanceH: number
  target: { amount: number; source: HistorySource; fromOffsetH: number | null; durationH: number | null } | null
}

const syncArb: fc.Arbitrary<Sync> = fc.record({
  advanceH: fc.integer({ min: 0, max: 48 }),
  target: fc.option(
    fc.record({
      amount: fc.constantFrom(10, 10.001, 20, 30),
      source: fc.constantFrom("sale" as const, "override" as const),
      fromOffsetH: fc.option(fc.integer({ min: -72, max: 72 }), { nil: null }),
      durationH: fc.option(fc.integer({ min: 1, max: 96 }), { nil: null }),
    }),
    { nil: null, freq: 4 }
  ),
})

function end(row: { valid_to: Date | null }): number {
  return row.valid_to ? row.valid_to.getTime() : Number.POSITIVE_INFINITY
}

function apply(rows: StoredRow[], changes: HistoryChanges, nextId: () => string): StoredRow[] {
  const dropped = new Set(changes.drop)
  const next = rows.filter((row) => !dropped.has(row.id)).map((row) => ({ ...row }))
  for (const change of [...changes.end, ...changes.extend]) {
    const row = next.find((candidate) => candidate.id === change.id)
    if (row) row.valid_to = change.valid_to
  }
  for (const row of changes.create) next.push({ ...row, id: nextId() })
  return next
}

function desiredOf(target: NonNullable<Sync["target"]>, now: number): DesiredRow {
  const from = target.fromOffsetH === null ? null : now + target.fromOffsetH * HOUR
  const start = from ?? now
  return {
    variant_id: "variant_1",
    currency_code: "eur",
    price_list_id: "pl_1",
    region_id: null,
    product_id: "prod_1",
    source: target.source,
    amount: target.amount,
    valid_from: from === null ? null : new Date(from),
    valid_to: target.durationH === null ? null : new Date(start + target.durationH * HOUR),
  }
}

/** Runs the syncs and checks every step with `check`. */
function run(
  syncs: Sync[],
  check: (state: { before: StoredRow[]; after: StoredRow[]; now: number; desired: DesiredRow | null }) => void
): void {
  let rows: StoredRow[] = []
  let now = T0
  let id = 0
  for (const sync of syncs) {
    now += sync.advanceH * HOUR
    const desired = sync.target ? desiredOf(sync.target, now) : null
    const changes = planKey({ rows, desired, now: new Date(now), currencyCode: "eur" })
    const after = apply(rows, changes, () => `row_${(id += 1)}`)
    check({ before: rows, after, now, desired })
    rows = after
  }
}

const syncsArb = fc.array(syncArb, { maxLength: 40 })

describe("history invariants", () => {
  it("N1: one key never has more than one open row", () => {
    fc.assert(
      fc.property(syncsArb, (syncs) =>
        run(syncs, ({ after }) => {
          expect(after.filter((row) => row.valid_to === null).length).toBeLessThanOrEqual(1)
        })
      ),
      { numRuns: 500 }
    )
  })

  it("N2: rows never overlap and every row lasts a positive time", () => {
    fc.assert(
      fc.property(syncsArb, (syncs) =>
        run(syncs, ({ after }) => {
          for (const row of after) expect(end(row)).toBeGreaterThan(row.valid_from.getTime())
          for (let i = 0; i < after.length; i += 1) {
            for (let j = i + 1; j < after.length; j += 1) {
              const left = after[i]!
              const right = after[j]!
              const start = Math.max(left.valid_from.getTime(), right.valid_from.getTime())
              expect(start < Math.min(end(left), end(right))).toBe(false)
            }
          }
        })
      ),
      { numRuns: 500 }
    )
  })

  it("N4: after a sync, the key holds exactly the desired price from now on", () => {
    fc.assert(
      fc.property(syncsArb, (syncs) =>
        run(syncs, ({ after, now, desired }) => {
          const from = desired ? Math.max(desired.valid_from?.getTime() ?? now, now) : null
          const to = desired?.valid_to?.getTime() ?? Number.POSITIVE_INFINITY
          const probes = [now, now + HOUR, now + 30 * HOUR, now + 200 * HOUR]
          if (from !== null) probes.push(from, from + 1, to - 1, to)
          for (const time of probes.filter((probe) => probe >= now && Number.isFinite(probe))) {
            const covering = after.filter((row) => row.valid_from.getTime() <= time && end(row) > time)
            const wanted = desired !== null && from !== null && from < to && time >= from && time < to
            expect(covering).toHaveLength(wanted ? 1 : 0)
            if (wanted) {
              expect(covering[0]!.amount).toBeCloseTo(desired!.amount, 2)
              expect(covering[0]!.source).toBe(desired!.source)
            }
          }
        })
      ),
      { numRuns: 500 }
    )
  })

  it("N5: rows that ended by the time of a sync never change", () => {
    fc.assert(
      fc.property(syncsArb, (syncs) =>
        run(syncs, ({ before, after, now }) => {
          for (const row of before.filter((candidate) => end(candidate) <= now)) {
            expect(after.find((candidate) => candidate.id === row.id)).toEqual(row)
          }
        })
      ),
      { numRuns: 500 }
    )
  })
})

const entryArb: fc.Arbitrary<HistoryPoint> = fc
  .record({
    amount: fc.integer({ min: 1, max: 1000 }),
    fromOffsetH: fc.integer({ min: -120 * 24, max: 24 }),
    durationH: fc.option(fc.integer({ min: 1, max: 60 * 24 }), { nil: null }),
    source: fc.constantFrom("base" as const, "sale" as const, "override" as const),
    region: fc.constantFrom(null, "reg_1"),
  })
  .map(({ amount, fromOffsetH, durationH, source, region }) => {
    const from = T0 + 90 * DAY + fromOffsetH * HOUR
    return {
      amount,
      valid_from: new Date(from),
      valid_to: durationH === null ? null : new Date(from + durationH * HOUR),
      source,
      region_id: region,
    }
  })

const asOfArb = fc.integer({ min: 0, max: 48 }).map((offsetH) => new Date(T0 + 90 * DAY + offsetH * HOUR))

/** Every instant in `[start, finish)` where the effective price can change. */
function probes(entries: HistoryPoint[], start: number, finish: number): number[] {
  const instants = new Set([start])
  for (const entry of entries) {
    for (const time of [entry.valid_from.getTime(), entry.valid_to?.getTime()]) {
      if (time !== undefined && time > start && time < finish) instants.add(time)
    }
  }
  return [...instants]
}

/** Lowest effective price over the window, and whether some price applied throughout. */
function bruteForceWindow(entries: HistoryPoint[], start: number, finish: number) {
  const amounts = probes(entries, start, finish).map((time) =>
    effectiveAmount(entries, new Date(time))
  )
  const applied = amounts.filter((amount): amount is number => amount !== null)
  return {
    lowest: applied.length === 0 ? null : Math.min(...applied),
    covered: applied.length === amounts.length,
  }
}

describe("timeline invariants", () => {
  it("N6: the timeline gives the effective price at every instant", () => {
    fc.assert(
      fc.property(fc.array(entryArb, { maxLength: 16 }), (entries) => {
        const timeline = effectiveTimeline(entries, "eur")
        for (const time of probes(entries, 0, Number.POSITIVE_INFINITY)) {
          for (const at of [time, time + HOUR / 2]) {
            expect(segmentAt(timeline, new Date(at))?.amount ?? null).toBe(
              effectiveAmount(entries, new Date(at))
            )
          }
        }
      }),
      { numRuns: 1000 }
    )
  })
})

describe("reference invariants", () => {
  it("N3: the reference is the lowest price paid from the window start until the step", () => {
    fc.assert(
      fc.property(fc.array(entryArb, { maxLength: 12 }), asOfArb, (entries, asOf) => {
        const reference = resolveOmnibusReference({ ...WARSAW, entries, asOf, currencyCode: "eur" })
        const window = omnibusWindow(asOf, WARSAW)
        const step = segmentAt(effectiveTimeline(entries, "eur"), asOf)
        const stepStart = (step?.from ?? asOf).getTime()
        const start = window.start.getTime()
        const paid = bruteForceWindow(entries, start, Math.max(window.end.getTime(), stepStart))
        const { covered } = bruteForceWindow(entries, start, window.end.getTime())
        expect(reference).toEqual(
          paid.lowest === null
            ? null
            : { amount: paid.lowest, label: covered ? "full_window" : "partial_window" }
        )
      }),
      { numRuns: 2000 }
    )
  })

  it("N3: a price that starts after the step never changes the reference", () => {
    fc.assert(
      fc.property(
        fc.array(entryArb, { minLength: 1, maxLength: 12 }),
        asOfArb,
        fc.integer({ min: 1, max: 23 * 60 }),
        (entries, asOf, minutesAfter) => {
          const input = { ...WARSAW, asOf, currencyCode: "eur" }
          const later: HistoryPoint = {
            amount: 0.5,
            valid_from: new Date(asOf.getTime() + minutesAfter * 60 * 1000),
            valid_to: null,
            source: "override",
            region_id: null,
          }
          expect(resolveOmnibusReference({ ...input, entries: [...entries, later] })).toEqual(
            resolveOmnibusReference({ ...input, entries })
          )
        }
      ),
      { numRuns: 1000 }
    )
  })
})

describe("read invariants", () => {
  it("N7: reading the recent history first gives the result of the whole history", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(entryArb, { maxLength: 12 }),
        fc.constantFrom("Europe/Warsaw", "UTC", "America/Santiago"),
        fc.integer({ min: 0, max: 200 * 24 }),
        fc.option(fc.integer({ min: -90 * 24, max: 72 }), { nil: null }),
        fc.constantFrom(null, "reg_1"),
        async (entries, timeZone, nowOffsetH, asOfOffsetH, region) => {
          const now = T0 + nowOffsetH * HOUR
          const settings = {
            timeZone,
            windowDays: 30,
            now: new Date(now),
            asOf: asOfOffsetH === null ? null : new Date(now + asOfOffsetH * HOUR),
          }
          const visible = entries.filter(
            (entry) => entry.region_id === null || entry.region_id === region
          )
          const result = await readOmnibus({
            ...settings,
            variantIds: ["v1"],
            currencyCode: "eur",
            load: async (_ids, since) => ({
              v1: visible.filter(
                (entry) => since === null || end(entry) >= since.getTime()
              ),
            }),
          })
          expect(result.v1).toEqual(
            omnibusForVariant({ ...settings, entries: visible, currencyCode: "eur" })
          )
        }
      ),
      { numRuns: 2000 }
    )
  })

  it("N7: also when equal prices merge into steps that started long ago", async () => {
    // Back-to-back rows of two amounts over years: equal neighbours merge, so
    // each read can find an earlier step start and read again.
    const chainArb = fc.array(
      fc.record({
        amount: fc.constantFrom(10, 20),
        days: fc.integer({ min: 1, max: 200 }),
        gapDays: fc.constantFrom(0, 0, 0, 3),
      }),
      { minLength: 1, maxLength: 10 }
    )
    await fc.assert(
      fc.asyncProperty(chainArb, fc.integer({ min: 0, max: 400 }), async (chain, nowDays) => {
        const entries: HistoryPoint[] = []
        let from = T0
        chain.forEach((link, index) => {
          from += link.gapDays * DAY
          const to = from + link.days * DAY
          const last = index === chain.length - 1
          entries.push({
            amount: link.amount,
            valid_from: new Date(from),
            valid_to: last ? null : new Date(to),
            source: "base",
            region_id: null,
          })
          from = to
        })
        const settings = { timeZone: "Europe/Warsaw", windowDays: 30, now: new Date(from + nowDays * DAY) }
        let reads = 0
        const result = await readOmnibus({
          ...settings,
          variantIds: ["v1"],
          currencyCode: "eur",
          load: async (_ids, since) => {
            reads += 1
            return { v1: entries.filter((entry) => since === null || end(entry) >= since.getTime()) }
          },
        })
        expect(reads).toBeLessThanOrEqual(4)
        expect(result.v1).toEqual(omnibusForVariant({ ...settings, entries, currencyCode: "eur" }))
      }),
      { numRuns: 3000 }
    )
  })

  it("N8: with promotions, reading the recent history first gives the result of the whole history", async () => {
    const promotionArb: fc.Arbitrary<PromotionPoint> = fc
      .record({
        id: fc.constantFrom("promo_a", "promo_b"),
        type: fc.constantFrom("percentage" as const, "fixed" as const),
        value: fc.integer({ min: 1, max: 60 }),
        currency: fc.constantFrom(null, "eur", "usd"),
        fromOffsetH: fc.integer({ min: -120 * 24, max: 24 }),
        durationH: fc.option(fc.integer({ min: 1, max: 40 * 24 }), { nil: null }),
      })
      .map(({ id, type, value, currency, fromOffsetH, durationH }) => {
        const from = T0 + 90 * DAY + fromOffsetH * HOUR
        return {
          promotion_id: id,
          type,
          value,
          currency_code: type === "fixed" ? (currency ?? "eur") : currency,
          valid_from: new Date(from),
          valid_to: durationH === null ? null : new Date(from + durationH * HOUR),
        }
      })
    await fc.assert(
      fc.asyncProperty(
        fc.array(entryArb, { maxLength: 10 }),
        fc.array(promotionArb, { maxLength: 4 }),
        fc.integer({ min: 0, max: 200 * 24 }),
        async (entries, promotions, nowOffsetH) => {
          const settings = { ...WARSAW, now: new Date(T0 + nowOffsetH * HOUR) }
          const visible = entries.filter((entry) => entry.region_id === null)
          const since = <T extends { valid_to: Date | null }>(rows: T[], from: Date | null) =>
            rows.filter((row) => from === null || end(row) >= from.getTime())
          const result = await readOmnibus({
            ...settings,
            variantIds: ["v1"],
            currencyCode: "eur",
            load: async (_ids, from) => ({ v1: since(visible, from) }),
            loadPromotions: async (_ids, from) => ({ v1: since(promotions, from) }),
          })
          expect(result.v1).toEqual(
            omnibusForVariant({ ...settings, entries: visible, promotions, currencyCode: "eur" })
          )
        }
      ),
      { numRuns: 2000 }
    )
  })
})
