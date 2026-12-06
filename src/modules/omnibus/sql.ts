import { MedusaError } from "@medusajs/framework/utils"

/**
 * The table is owned by this module. No statement here touches another
 * module's data.
 *
 * MikroORM inlines parameters: an array becomes a comma-separated list, so
 * use `IN (?)` with a non-empty array, and pass dates as ISO strings so the
 * time zone is never lost.
 */
export const TABLE = "omnibus_price_entry"

/**
 * Serializes writers for one variant across processes until the end of the
 * transaction. Re-entrant within one transaction.
 */
export const LOCK_VARIANT_SQL =
  "SELECT pg_advisory_xact_lock(hashtextextended(?, 0)) AS locked"

export function variantLockKey(variantId: string): string {
  return `medusa-plugin-omnibus:${variantId}`
}

const ROW_COLUMNS = `"id", "variant_id", "currency_code", "source", "price_list_id", "amount", "valid_from", "valid_to"`

export const SELECT_KEY_ROWS_SQL = `SELECT ${ROW_COLUMNS}
FROM "${TABLE}"
WHERE "variant_id" = ?
  AND "currency_code" = ?
  AND "source" = ?
  AND COALESCE("price_list_id", '') = COALESCE(?, '')
  AND "deleted_at" IS NULL`

export const HAS_CURRENCY_HISTORY_SQL = `SELECT 1 AS found
FROM "${TABLE}"
WHERE "variant_id" = ? AND "currency_code" = ? AND "deleted_at" IS NULL
LIMIT 1`

export const SELECT_VARIANT_ROWS_SQL = `SELECT ${ROW_COLUMNS}
FROM "${TABLE}"
WHERE "variant_id" IN (?) AND "deleted_at" IS NULL`

export const SELECT_PRICE_LIST_ROWS_SQL = `SELECT ${ROW_COLUMNS}
FROM "${TABLE}"
WHERE "price_list_id" IN (?) AND "deleted_at" IS NULL`

export const SELECT_PRICE_LIST_VARIANTS_SQL = `SELECT DISTINCT "variant_id"
FROM "${TABLE}"
WHERE "price_list_id" IN (?) AND "deleted_at" IS NULL`

export const SELECT_HISTORY_SQL = `SELECT ${ROW_COLUMNS}
FROM "${TABLE}"
WHERE "variant_id" IN (?) AND "currency_code" = ? AND "deleted_at" IS NULL
ORDER BY "variant_id", "valid_from", "id"`

export const SET_VALID_TO_SQL = `UPDATE "${TABLE}"
SET "valid_to" = ?, "updated_at" = now()
WHERE "id" = ? AND "deleted_at" IS NULL`

export const SOFT_DELETE_SQL = `UPDATE "${TABLE}"
SET "deleted_at" = now(), "updated_at" = now()
WHERE "id" = ? AND "deleted_at" IS NULL`

export const INSERT_SQL = `INSERT INTO "${TABLE}"
  ("id", "variant_id", "price_set_id", "currency_code", "amount", "raw_amount",
   "source", "price_list_id", "valid_from", "valid_to", "created_at", "updated_at")
VALUES (?, ?, ?, ?, ?, ?::jsonb, ?, ?, ?, ?, now(), now())`

/** The shape `model.bigNumber()` keeps next to the numeric column. */
export function rawAmount(amount: number): string {
  return JSON.stringify({ value: String(amount), precision: 20 })
}

export type StoredRow = {
  id: string
  variant_id: string
  currency_code: string
  source: string
  price_list_id: string | null
  amount: unknown
  valid_from: Date | string
  valid_to: Date | string | null
}

/** The part of a MikroORM SQL entity manager the module needs. */
export type SqlManager = {
  execute: (sql: string, params?: unknown[], method?: "all" | "get" | "run") => Promise<unknown>
  isInTransaction?: () => boolean
}

export function asSqlManager(manager: unknown): SqlManager {
  if (
    !manager ||
    typeof manager !== "object" ||
    typeof (manager as { execute?: unknown }).execute !== "function"
  ) {
    throw new MedusaError(
      MedusaError.Types.UNEXPECTED_STATE,
      "medusa-plugin-omnibus: no SQL entity manager in the context"
    )
  }
  return manager as SqlManager
}

export async function selectRows(
  manager: SqlManager,
  sql: string,
  params: unknown[]
): Promise<StoredRow[]> {
  const rows = await manager.execute(sql, params, "all")
  return Array.isArray(rows) ? (rows as StoredRow[]) : []
}
