/**
 * Takes one transaction-scoped advisory lock per name, in the order given.
 * MikroORM inlines the array parameter as a comma-separated list, which
 * `ARRAY[...]` turns back into an array. Re-entrant within a transaction.
 */
export const LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtextextended(name, 0)) AS locked
FROM unnest(ARRAY[?]::text[]) AS name`

/**
 * The database clock. Every process that writes the history agrees on it,
 * and a sync that waited for a lock reads it after the previous one wrote.
 */
export const NOW_SQL = "SELECT clock_timestamp() AS now"

/**
 * Variants and price lists with a row in effect at the given moment or
 * later. Soft-deleted rows are no longer history.
 */
export const OPEN_SCOPES_SQL = `SELECT DISTINCT variant_id, price_list_id
FROM omnibus_price_entry
WHERE deleted_at IS NULL AND (valid_to IS NULL OR valid_to > ?)`

/**
 * Currencies with a price of the whole currency recorded for any of the
 * variants. The array parameter works as in `LOCK_SQL`.
 */
export const CURRENCY_CODES_SQL = `SELECT DISTINCT currency_code
FROM omnibus_price_entry
WHERE deleted_at IS NULL AND region_id IS NULL AND variant_id = ANY(ARRAY[?]::text[])
ORDER BY currency_code`
