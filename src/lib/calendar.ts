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

function dayNumber(year: number, month: number, day: number): number {
  return Date.UTC(year, month - 1, day) / (24 * 60 * 60 * 1000)
}

function localDayNumber(instant: Date, timeZone: string): number {
  const parts = zonedParts(instant, timeZone)
  return dayNumber(parts.year, parts.month, parts.day)
}

const SEARCH_MS = 3 * 60 * 60 * 1000

/**
 * UTC instant where a calendar date starts in `timeZone`: local 00:00, or
 * the first instant of the day where a clock change skips midnight.
 */
function localMidnight(
  year: number,
  month: number,
  day: number,
  timeZone: string
): Date {
  const utcMidnight = Date.UTC(year, month - 1, day, 0, 0, 0)
  const guess = new Date(utcMidnight - offsetMs(new Date(utcMidnight), timeZone))
  const candidate = new Date(utcMidnight - offsetMs(guess, timeZone))
  const target = dayNumber(year, month, day)
  const parts = zonedParts(candidate, timeZone)
  if (
    dayNumber(parts.year, parts.month, parts.day) === target &&
    parts.hour === 0 &&
    parts.minute === 0 &&
    parts.second === 0
  ) {
    return candidate
  }
  // Midnight does not exist that day: find the first second of the day.
  let before = Math.floor((candidate.getTime() - SEARCH_MS) / 1000)
  let onDay = Math.ceil((candidate.getTime() + SEARCH_MS) / 1000)
  while (onDay - before > 1) {
    const middle = Math.floor((before + onDay) / 2)
    if (localDayNumber(new Date(middle * 1000), timeZone) >= target) onDay = middle
    else before = middle
  }
  return new Date(onDay * 1000)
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
