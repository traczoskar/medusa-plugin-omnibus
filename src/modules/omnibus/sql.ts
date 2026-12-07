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
