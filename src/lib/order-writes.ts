/**
 * Every transaction takes the per-variant locks in the same order, so two
 * concurrent batches cannot deadlock on each other.
 */
export function orderHistoryWrites<T extends { variant_id: string }>(
  writes: readonly T[]
): T[] {
  return [...writes].sort((left, right) => {
    if (left.variant_id === right.variant_id) return 0
    return left.variant_id < right.variant_id ? -1 : 1
  })
}
