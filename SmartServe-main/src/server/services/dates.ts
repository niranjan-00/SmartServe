/** Pure calendar helpers for dashboard day buckets (no database / framework imports). */

export const DAY_MS = 24 * 3600 * 1000

/**
 * Calendar-day helpers in the viewer's timezone.
 * `tzOffsetMin` is the value of JavaScript's Date#getTimezoneOffset() in the browser
 * (UTC minus local time, e.g. -330 for India). 0 = UTC.
 */
export function dayKey(d: Date, tzOffsetMin = 0): string {
  return new Date(d.getTime() - tzOffsetMin * 60_000).toISOString().slice(0, 10)
}

/** The instant at which the viewer's current calendar day began. */
export function startOfLocalDay(now: Date, tzOffsetMin = 0): Date {
  const local = new Date(now.getTime() - tzOffsetMin * 60_000)
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + tzOffsetMin * 60_000)
}

export function normalizeTzOffset(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && Math.abs(n) <= 14 * 60 ? Math.round(n) : 0
}

