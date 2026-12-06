/**
 * Takes one transaction-scoped advisory lock per name, in the order given.
 * MikroORM inlines the array parameter as a comma-separated list, which
 * `ARRAY[...]` turns back into an array. Re-entrant within a transaction.
 */
export const LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtextextended(name, 0)) AS locked
FROM unnest(ARRAY[?]::text[]) AS name`

/** Lock names are namespaced so they never collide with another app's locks. */
export function advisoryLockNames(names: readonly string[]): string[] {
  return [...new Set(names)].map((name) => `medusa-plugin-omnibus:${name}`).sort()
}
