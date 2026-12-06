type ZonedParts = {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
    formatters.set(timeZone, formatter)
  }
  return formatter
}

function zonedParts(instant: Date, timeZone: string): ZonedParts {
  const parts = formatterFor(timeZone).formatToParts(instant)
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0")
  const hour = read("hour")
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: hour === 24 ? 0 : hour,
    minute: read("minute"),
    second: read("second"),
  }
}

function offsetMs(instant: Date, timeZone: string): number {
  const parts = zonedParts(instant, timeZone)
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  )
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000
}

/** UTC instant of local midnight for a calendar date in `timeZone`. */
function localMidnight(
  year: number,
  month: number,
  day: number,
  timeZone: string
): Date {
  const utcMidnight = Date.UTC(year, month - 1, day, 0, 0, 0)
  const guess = new Date(utcMidnight - offsetMs(new Date(utcMidnight), timeZone))
  return new Date(utcMidnight - offsetMs(guess, timeZone))
}

/** Throws a RangeError when `timeZone` is not a valid IANA time zone. */
export function assertTimeZone(timeZone: string): void {
  formatterFor(timeZone)
}

/** UTC instant of 00:00 on the calendar day of `instant` in `timeZone`. */
export function zonedDayStart(instant: Date, timeZone: string): Date {
  const parts = zonedParts(instant, timeZone)
  return localMidnight(parts.year, parts.month, parts.day, timeZone)
}

/** Local midnight `days` calendar days after the day of `dayStart`. */
export function addCalendarDays(
  dayStart: Date,
  days: number,
  timeZone: string
): Date {
  const parts = zonedParts(dayStart, timeZone)
  return localMidnight(parts.year, parts.month, parts.day + days, timeZone)
}

export function toDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
  }
  return null
}

/**
 * Start of the reduction step a price list represents: `starts_at`, else the
 * moment the list was created, else `now`.
 *
 * When unsure, the earlier date wins. Recording a sale price too early can
 * only lower the reference (the shop understates its discount). Recording it
 * too late could hide a real earlier price and overstate the discount.
 */
export function priceListStepStart(
  list: {
    starts_at?: string | Date | null
    created_at?: string | Date | null
  },
  now: Date
): Date {
  return toDate(list.starts_at) ?? toDate(list.created_at) ?? now
}
