import { effectiveHistoryStart } from "./record"
import { sameMoney } from "./money"

/** A stored row of one history key (variant, currency, source, price list). */
export type KeyRow = {
  id: string
  amount: number
  valid_from: Date
  valid_to: Date | null
}

export type KeyWrite = {
  amount: number
  valid_from: Date
  valid_to: Date | null
}

/**
 * Changes to apply, in this order, in one transaction:
 * delete duplicates, close rows, update the kept row, insert the new row.
 */
export type KeyWritePlan = {
  deleteIds: string[]
  closes: Array<{ id: string; valid_to: Date }>
  update: { id: string; valid_to: Date | null } | null
  insert: KeyWrite | null
}

const EMPTY_PLAN: KeyWritePlan = {
  deleteIds: [],
  closes: [],
  update: null,
  insert: null,
}

function endTime(row: KeyRow): number {
  return row.valid_to ? row.valid_to.getTime() : Number.POSITIVE_INFINITY
}

/** Still in effect, or ending after `at`. */
function isUnresolved(row: KeyRow, at: Date): boolean {
  return endTime(row) > at.getTime()
}

/** A row never ends before it starts. A future row closes at its own start. */
function closeInstant(row: KeyRow, at: Date): Date {
  return row.valid_from.getTime() > at.getTime() ? row.valid_from : at
}

function closeAt(rows: KeyRow[], at: Date): KeyWritePlan["closes"] {
  return rows
    .filter((row) => isUnresolved(row, at))
    .map((row) => ({ id: row.id, valid_to: closeInstant(row, at) }))
}

function sameInstant(left: Date | null, right: Date | null): boolean {
  if (left === null || right === null) return left === right
  return left.getTime() === right.getTime()
}

/**
 * Plans one write to one history key.
 *
 * - The same amount is already open: keep the oldest such row, delete its
 *   duplicates, close any other open row, and move its end to the new end.
 * - A new amount: close every row still in effect at the new start and
 *   insert the new row. The new start never falls at or behind the open
 *   row (see `effectiveHistoryStart`).
 *
 * The result keeps at most one open row per key and no two overlapping
 * intervals, provided the rows already satisfy both.
 */
export function planKeyWrite(args: {
  rows: readonly KeyRow[]
  write: KeyWrite
  now: Date
  currencyCode: string
}): KeyWritePlan {
  const { rows, write, now, currencyCode } = args
  const unresolved = rows.filter((row) => isUnresolved(row, now))
  const sameAmount = unresolved
    .filter((row) => sameMoney(row.amount, write.amount, currencyCode))
    .sort((left, right) => left.valid_from.getTime() - right.valid_from.getTime())

  const kept = sameAmount[0]
  if (kept) {
    const deleteIds = sameAmount.slice(1).map((row) => row.id)
    const deleted = new Set(deleteIds)
    const others = unresolved.filter(
      (row) => row.id !== kept.id && !deleted.has(row.id)
    )
    const nextEnd =
      write.valid_to && write.valid_to.getTime() < kept.valid_from.getTime()
        ? kept.valid_from
        : write.valid_to
    return {
      deleteIds,
      closes: closeAt(others, kept.valid_from),
      update: sameInstant(kept.valid_to, nextEnd)
        ? null
        : { id: kept.id, valid_to: nextEnd },
      insert: null,
    }
  }

  const lastOpen = [...unresolved].sort(
    (left, right) => right.valid_from.getTime() - left.valid_from.getTime()
  )[0]
  const insertFrom = effectiveHistoryStart({
    requestedFrom: write.valid_from,
    openFrom: lastOpen ? lastOpen.valid_from : null,
    now,
  })
  if (write.valid_to && write.valid_to.getTime() <= insertFrom.getTime()) {
    return EMPTY_PLAN
  }
  return {
    deleteIds: [],
    closes: closeAt([...rows], insertFrom),
    update: null,
    insert: { amount: write.amount, valid_from: insertFrom, valid_to: write.valid_to },
  }
}

/** Ends every row of a key that is still in effect at `at`. */
export function planKeyClose(args: {
  rows: readonly KeyRow[]
  at: Date
}): KeyWritePlan["closes"] {
  return closeAt([...args.rows], args.at)
}
