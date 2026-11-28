// Trading-session calendars used only to *report* missing or unexpected sessions.

const DAY = 86400000
export const toDay = (date) => Date.parse(`${date}T00:00:00Z`) / DAY
export const fromDay = (day) => new Date(day * DAY).toISOString().slice(0, 10)
const weekday = (day) => (((day + 4) % 7) + 7) % 7 // 0 = Sunday

const ymd = (y, m, d) => Date.UTC(y, m - 1, d) / DAY
const nthWeekday = (y, m, wd, n) => {
  const first = ymd(y, m, 1)
  return first + ((wd - weekday(first) + 7) % 7) + 7 * (n - 1)
}
const lastWeekday = (y, m, wd) => {
  const last = ymd(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - 1
  return last - ((weekday(last) - wd + 7) % 7)
}
// Gregorian Easter Sunday (anonymous algorithm)
function easter(y) {
  const a = y % 19
  const b = Math.floor(y / 100)
  const c = y % 100
  const d = Math.floor(b / 4)
  const g = Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const n = h + l - 7 * m + 114
  return ymd(y, Math.floor(n / 31), (n % 31) + 1)
}

// Unscheduled full-day NYSE closures since 1990
const SPECIAL = new Set([
  '1994-04-27', '2001-09-11', '2001-09-12', '2001-09-13', '2001-09-14', '2004-06-11',
  '2007-01-02', '2012-10-29', '2012-10-30', '2018-12-05', '2025-01-09',
].map(toDay))

const cache = new Map()
function nyseHolidays(y) {
  if (cache.has(y)) return cache.get(y)
  const observed = (day) => (weekday(day) === 0 ? day + 1 : weekday(day) === 6 ? day - 1 : day)
  const newYear = ymd(y, 1, 1)
  const set = new Set([
    weekday(newYear) === 6 ? NaN : observed(newYear), // Saturday New Year is not moved
    nthWeekday(y, 2, 1, 3),
    easter(y) - 2,
    lastWeekday(y, 5, 1),
    observed(ymd(y, 7, 4)),
    nthWeekday(y, 9, 1, 1),
    nthWeekday(y, 11, 4, 4),
    observed(ymd(y, 12, 25)),
  ])
  if (y >= 1998) set.add(nthWeekday(y, 1, 1, 3))
  if (y >= 2022) set.add(observed(ymd(y, 6, 19)))
  cache.set(y, set)
  return set
}

export const CALENDARS = {
  XNYS: {
    label: 'NYSE sessions (computed; reliable from 1990)',
    sessionsPerYear: 252,
    isSession: (day) => {
      const wd = weekday(day)
      if (wd === 0 || wd === 6 || SPECIAL.has(day)) return false
      return !nyseHolidays(new Date(day * DAY).getUTCFullYear()).has(day)
    },
  },
  weekdays: {
    label: 'Every weekday (no holidays)',
    sessionsPerYear: 260,
    isSession: (day) => weekday(day) !== 0 && weekday(day) !== 6,
  },
  '24x7': { label: 'Every calendar day', sessionsPerYear: 365, isSession: () => true },
  none: { label: 'Unknown (missing sessions not checked)', sessionsPerYear: 252, isSession: null },
}

// Sessions strictly between two dates according to the calendar
export function sessionsBetween(calendar, a, b) {
  const { isSession } = CALENDARS[calendar] ?? CALENDARS.none
  if (!isSession) return []
  const out = []
  for (let d = toDay(a) + 1; d < toDay(b); d++) if (isSession(d)) out.push(fromDay(d))
  return out
}
