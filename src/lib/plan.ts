import { sameMoney } from "./money"
import { inScope, keyOf, type DesiredRow, type HistoryScope, type StoredRow } from "./scopes"

export type NewHistoryRow = Omit<DesiredRow, "valid_from"> & { valid_from: Date }

/**
 * Changes for one sync. The writer applies `drop` and `end` first, then
 * `extend` and `create`, so a key never holds two open rows on the way.
 */
export type HistoryChanges = {
  /** Rows that never applied (they start at or after the sync). Soft-deleted. */
  drop: string[]
  /** Rows that stop applying at `valid_to`. */
  end: Array<{ id: string; valid_to: Date }>
  /** The row in effect keeps its price and gets a new planned end. */
  extend: Array<{ id: string; valid_to: Date | null }>
  create: NewHistoryRow[]
}

export function emptyChanges(): HistoryChanges {
  return { drop: [], end: [], extend: [], create: [] }
}

export function isEmptyChanges(changes: HistoryChanges): boolean {
  return (
    changes.drop.length === 0 &&
    changes.end.length === 0 &&
    changes.extend.length === 0 &&
    changes.create.length === 0
  )
}

function endTime(row: { valid_to: Date | null }): number {
  return row.valid_to ? row.valid_to.getTime() : Number.POSITIVE_INFINITY
}

function sameInstant(left: Date | null, right: Date | null): boolean {
  if (left === null || right === null) return left === right
  return left.getTime() === right.getTime()
}

function samePrice(
  row: { amount: number; source: string },
  target: { amount: number; source: string },
  currencyCode: string
): boolean {
  return row.source === target.source && sameMoney(row.amount, target.amount, currencyCode)
}

/** The desired row from `now` on, or null when it would not apply at all. */
function fromNow(desired: DesiredRow | null, now: Date): NewHistoryRow | null {
  if (!desired) return null
  const requested = desired.valid_from?.getTime() ?? now.getTime()
  const validFrom = new Date(Math.max(requested, now.getTime()))
  if (desired.valid_to && desired.valid_to.getTime() <= validFrom.getTime()) {
    return null
  }
  return { ...desired, valid_from: validFrom }
}

/**
 * Plans one key so that, from `now` on, it holds exactly the desired row.
 *
 * - Rows that ended by `now` are history and never change.
 * - Rows that start after `now` never applied. They are dropped, unless one
 *   already is the desired row.
 * - The row in effect keeps going when its price and source match a desired
 *   row that applies now; only its planned end moves. Otherwise it ends at
 *   `now` (or is dropped, when it started at `now`).
 *
 * Expects rows that satisfy N1 and N2 (see SPEC.md) and keeps them so.
 */
export function planKey(args: {
  rows: readonly StoredRow[]
  desired: DesiredRow | null
  now: Date
  currencyCode: string
}): HistoryChanges {
  const { rows, now, currencyCode } = args
  const time = now.getTime()
  const target = fromNow(args.desired, now)
  const changes = emptyChanges()

  let futureKept = false
  for (const row of rows.filter((row) => row.valid_from.getTime() > time)) {
    const isTarget =
      target !== null &&
      samePrice(row, target, currencyCode) &&
      sameInstant(row.valid_from, target.valid_from) &&
      sameInstant(row.valid_to, target.valid_to)
    if (isTarget && !futureKept) {
      futureKept = true
      continue
    }
    changes.drop.push(row.id)
  }

  const current = rows.find(
    (row) => row.valid_from.getTime() <= time && endTime(row) > time
  )
  if (
    current &&
    target &&
    target.valid_from.getTime() === time &&
    samePrice(current, target, currencyCode)
  ) {
    if (!sameInstant(current.valid_to, target.valid_to)) {
      changes.extend.push({ id: current.id, valid_to: target.valid_to })
    }
    return changes
  }
  if (current) {
    if (current.valid_from.getTime() < time) {
      changes.end.push({ id: current.id, valid_to: now })
    } else {
      changes.drop.push(current.id)
    }
  }
  if (target && !futureKept) changes.create.push(target)
  return changes
}

/**
 * Plans a sync of several scopes. Each owned key is planned once against its
 * desired row; desired rows outside every scope are ignored.
 */
export function planScopes(args: {
  scopes: readonly HistoryScope[]
  rows: readonly StoredRow[]
  desired: readonly DesiredRow[]
  now: Date
}): HistoryChanges {
  const owned = (key: { variant_id: string; currency_code: string; price_list_id: string | null }) =>
    args.scopes.some((scope) => inScope(key, scope))

  const rowsByKey = new Map<string, StoredRow[]>()
  for (const row of args.rows) {
    if (!owned(row)) continue
    const key = keyOf(row)
    rowsByKey.set(key, [...(rowsByKey.get(key) ?? []), row])
  }
  const desiredByKey = new Map<string, DesiredRow>()
  for (const row of args.desired) {
    if (owned(row)) desiredByKey.set(keyOf(row), row)
  }

  const changes = emptyChanges()
  const keys = [...new Set([...rowsByKey.keys(), ...desiredByKey.keys()])].sort()
  for (const key of keys) {
    const rows = rowsByKey.get(key) ?? []
    const desired = desiredByKey.get(key) ?? null
    const currencyCode = desired?.currency_code ?? rows[0]?.currency_code ?? ""
    const planned = planKey({ rows, desired, now: args.now, currencyCode })
    changes.drop.push(...planned.drop)
    changes.end.push(...planned.end)
    changes.extend.push(...planned.extend)
    changes.create.push(...planned.create)
  }
  return changes
}
