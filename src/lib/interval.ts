/**
 * Half-open intervals `[start, end)`. `end: null` means no end. History rows
 * (`valid_from`, `valid_to`) and price segments (`from`, `to`) both use them.
 */

export function endTime(end: Date | null): number {
  return end ? end.getTime() : Number.POSITIVE_INFINITY
}

/** The interval contains `time`. */
export function covers(start: Date, end: Date | null, time: number): boolean {
  return start.getTime() <= time && endTime(end) > time
}

/** The interval shares at least one instant with `[from, to)`. */
export function overlaps(start: Date, end: Date | null, from: number, to: number): boolean {
  return start.getTime() < to && endTime(end) > from
}
