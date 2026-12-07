import { covers } from "./interval"
import { sameMoney } from "./money"
import {
  promotionKeyOf,
  samePromotionDiscount,
  type DesiredPromotionRow,
  type PromotionKey,
  type StoredPromotionRow,
} from "./promotions"
import {
  keyOf,
  scopesOwn,
  type DesiredRow,
  type HistoryScope,
  type StoredRow,
} from "./scopes"

/** A desired row with its start resolved to a moment. */
export type Started<T extends { valid_from: Date | null }> = Omit<T, "valid_from"> & {
  valid_from: Date
}

export type NewHistoryRow = Started<DesiredRow>

/** A stored row as the planner sees it: an id and a half-open interval. */
export type TimedRow = { id: string; valid_from: Date; valid_to: Date | null }

/** A desired row as the planner sees it. `valid_from: null` means from the sync on. */
export type WantedRow = { valid_from: Date | null; valid_to: Date | null }

/**
 * Changes for one sync. The writer applies `drop` and `end` first, then
 * `extend` and `create`, so a key never holds two open rows on the way.
 */
export type HistoryChanges<Created = NewHistoryRow> = {
  /** Rows that never applied (they start at or after the sync). Soft-deleted. */
  drop: string[]
  /** Rows that stop applying at `valid_to`. */
  end: Array<{ id: string; valid_to: Date }>
  /** The row in effect keeps its price and gets a new planned end. */
  extend: Array<{ id: string; valid_to: Date | null }>
  create: Created[]
}

export function emptyChanges<Created = NewHistoryRow>(): HistoryChanges<Created> {
  return { drop: [], end: [], extend: [], create: [] }
}

export function isEmptyChanges(changes: HistoryChanges<unknown>): boolean {
  return (
    changes.drop.length === 0 &&
    changes.end.length === 0 &&
    changes.extend.length === 0 &&
    changes.create.length === 0
  )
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
function fromNow<D extends WantedRow>(desired: D | null, now: Date): Started<D> | null {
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
  const { currencyCode } = args
  return planRows({
    rows: args.rows,
    desired: args.desired,
    now: args.now,
    same: (row, target) => samePrice(row, target, currencyCode),
  })
}

/**
 * `planKey` for any kind of row: `same` tells whether a stored row already
 * holds what the desired row wants, apart from its interval.
 */
export function planRows<R extends TimedRow, D extends WantedRow>(args: {
  rows: readonly R[]
  desired: D | null
  now: Date
  same: (row: R, target: Started<D>) => boolean
}): HistoryChanges<Started<D>> {
  const { rows, now, same } = args
  const time = now.getTime()
  const target = fromNow(args.desired, now)
  const changes = emptyChanges<Started<D>>()

  let futureKept = false
  for (const row of rows.filter((row) => row.valid_from.getTime() > time)) {
    const isTarget =
      target !== null &&
      same(row, target) &&
      sameInstant(row.valid_from, target.valid_from) &&
      sameInstant(row.valid_to, target.valid_to)
    if (isTarget && !futureKept) {
      futureKept = true
      continue
    }
    changes.drop.push(row.id)
  }

  const current = rows.find((row) => covers(row.valid_from, row.valid_to, time))
  if (
    current &&
    target &&
    target.valid_from.getTime() === time &&
    same(current, target)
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
  const owned = scopesOwn(args.scopes)

  const rowsByKey = new Map<string, StoredRow[]>()
  for (const row of args.rows) {
    if (!owned(row)) continue
    const key = keyOf(row)
    const keyRows = rowsByKey.get(key)
    if (keyRows) keyRows.push(row)
    else rowsByKey.set(key, [row])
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

/**
 * The promotion rows one sync owns: every row of a promotion, or only the
 * rows of `product_ids`.
 */
export type PromotionScope = { promotion_id: string; product_ids: string[] | null }

/**
 * Plans promotion rows like `planScopes` plans prices: each owned key (one
 * promotion, one product) gets exactly its desired row from `now` on.
 */
export function planPromotionScopes(args: {
  scopes: readonly PromotionScope[]
  rows: readonly StoredPromotionRow[]
  desired: readonly DesiredPromotionRow[]
  now: Date
}): HistoryChanges<Started<DesiredPromotionRow>> {
  const owned = new Map<string, Set<string> | null>()
  for (const scope of args.scopes) {
    const known = owned.get(scope.promotion_id)
    if (known === null || scope.product_ids === null) owned.set(scope.promotion_id, null)
    else owned.set(scope.promotion_id, new Set([...(known ?? []), ...scope.product_ids]))
  }
  const owns = (key: PromotionKey) => {
    if (!owned.has(key.promotion_id)) return false
    const products = owned.get(key.promotion_id)
    return products === null || products!.has(key.product_id)
  }

  const rowsByKey = new Map<string, StoredPromotionRow[]>()
  for (const row of args.rows) {
    if (!owns(row)) continue
    const key = promotionKeyOf(row)
    rowsByKey.set(key, [...(rowsByKey.get(key) ?? []), row])
  }
  const desiredByKey = new Map<string, DesiredPromotionRow>()
  for (const row of args.desired) {
    if (owns(row)) desiredByKey.set(promotionKeyOf(row), row)
  }

  const changes = emptyChanges<Started<DesiredPromotionRow>>()
  const keys = [...new Set([...rowsByKey.keys(), ...desiredByKey.keys()])].sort()
  for (const key of keys) {
    const planned = planRows({
      rows: rowsByKey.get(key) ?? [],
      desired: desiredByKey.get(key) ?? null,
      now: args.now,
      same: samePromotionDiscount,
    })
    changes.drop.push(...planned.drop)
    changes.end.push(...planned.end)
    changes.extend.push(...planned.extend)
    changes.create.push(...planned.create)
  }
  return changes
}
