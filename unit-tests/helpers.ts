import type { HistoryPoint, HistorySource } from "../src/lib/types"
import type { WindowSettings } from "../src/lib/window"

export const WARSAW: WindowSettings = {
  timeZone: "Europe/Warsaw",
  windowDays: 30,
}

export function at(iso: string): Date {
  return new Date(iso)
}

export function point(
  amount: number,
  from: string,
  to: string | null = null,
  source: HistorySource = "base"
): HistoryPoint {
  return {
    amount,
    valid_from: at(from),
    valid_to: to ? at(to) : null,
    source,
  }
}
