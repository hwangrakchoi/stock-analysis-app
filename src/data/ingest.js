import { CALENDARS, fromDay, sessionsBetween, toDay } from './calendar.js'
import { quantile } from '../math/stats.js'

export const FIELDS = ['open', 'high', 'low', 'close', 'adjClose', 'volume']

// Header → field, ignoring case, spaces and punctuation
const ALIASES = {
  date: 'date', timestamp: 'date', datetime: 'date', time: 'date',
  open: 'open', high: 'high', low: 'low', close: 'close', price: 'close',
  adjclose: 'adjClose', adjustedclose: 'adjClose', adjcloseprice: 'adjClose',
  volume: 'volume', vol: 'volume',
}
const canonical = (key) => ALIASES[key.toLowerCase().replace(/[^a-z]/g, '')] ?? null

// RFC 4180-style CSV: quoted fields, doubled quotes, CRLF, BOM
export function parseCsv(text) {
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  const source = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (quoted) throw new Error('CSV ends inside a quoted field')
  if (cell !== '' || row.length) rows.push([...row, cell])
  const filled = rows.filter((r) => r.some((c) => c.trim() !== ''))
  if (!filled.length) return []
  const header = filled[0].map((h) => h.trim())
  return filled.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])))
}

export function parseDataset(text, format) {
  if (format === 'csv') return parseCsv(text)
  const json = JSON.parse(text)
  const rows = Array.isArray(json) ? json : (json.data ?? json.rows)
  if (!Array.isArray(rows)) throw new Error('JSON must be an array of rows, or an object with a "data" or "rows" array')
  return rows
}

// Number('') and Number(null) are 0 in JavaScript, so empty cells are rejected explicitly
export function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string' || value.trim() === '') return null
  const text = value.trim().replace(/^\$/, '')
  const plain = /^[-+]?\d{1,3}(,\d{3})+(\.\d*)?$/.test(text) ? text.replaceAll(',', '') : text
  const n = Number(plain)
  return Number.isFinite(n) ? n : null
}

// ISO calendar dates only: regional formats such as 01/02/2020 are ambiguous
export function toDate(value) {
  const match = /^(\d{4}-\d{2}-\d{2})(?:$|[T ](.*)$)/.exec(String(value ?? '').trim())
  if (!match) return null
  const day = toDay(match[1])
  if (!Number.isFinite(day) || fromDay(day) !== match[1]) return null
  const time = match[2] && !/^00:00(:00(\.0+)?)?(Z|[+-]00:?00)?$/.test(match[2])
  return { date: match[1], intraday: Boolean(time) }
}

/**
 * Normalize raw rows. Nothing is imputed. Rows with an unusable date or a duplicate date
 * cannot be placed on the time axis and are excluded, each one listed in `report.issues`.
 * Rows with invalid prices stay in place with a null value, which breaks every calculation
 * that would span them.
 */
export function ingest(raw, { calendar = 'none' } = {}) {
  const issues = []
  const issue = (severity, code, message, where = null) => issues.push({ severity, code, message, where })
  const rows = []
  let unknown = null
  let intraday = 0

  raw.forEach((source, index) => {
    const row = { sourceIndex: index }
    if (source === null || typeof source !== 'object' || Array.isArray(source)) {
      issue('error', 'bad-row', `Row ${index + 1} is not an object; excluded`, index)
      return
    }
    const keys = Object.keys(source)
    unknown ??= keys.filter((k) => !canonical(k))
    for (const key of keys) {
      const field = canonical(key)
      if (!field || row[field] !== undefined) continue
      row[field] = source[key]
    }
    const parsed = toDate(row.date)
    if (!parsed) {
      issue('error', 'bad-date', `Row ${index + 1}: unrecognized date "${row.date ?? ''}" (expected YYYY-MM-DD); excluded`, index)
      return
    }
    row.date = parsed.date
    if (parsed.intraday) intraday++
    for (const field of FIELDS) {
      const given = row[field]
      if (given === undefined) {
        row[field] = null
        continue
      }
      const value = toNumber(given)
      const bad = value === null || (field === 'volume' ? value < 0 : value <= 0)
      if (bad) {
        const severity = field === 'close' || field === 'adjClose' ? 'error' : 'warning'
        issue(severity, 'invalid-value', `${row.date}: invalid ${field} (${JSON.stringify(given)}); treated as missing`, row.date)
      }
      row[field] = bad ? null : value
    }
    rows.push(row)
  })

  const ordered = rows.every((r, i) => i === 0 || r.date >= rows[i - 1].date)
  if (!ordered) issue('warning', 'unsorted', 'Rows were not in chronological order; sorted by date')
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.sourceIndex - b.sourceIndex))

  const unique = []
  for (const row of rows) {
    const last = unique.at(-1)
    if (last?.date === row.date) {
      const same = FIELDS.every((f) => last[f] === row[f])
      issue(same ? 'warning' : 'error', same ? 'duplicate' : 'conflicting-duplicate',
        `${row.date}: ${same ? 'identical duplicate' : 'duplicate with conflicting values; first occurrence kept'}, row ${row.sourceIndex + 1} excluded`, row.date)
    } else unique.push(row)
  }
  if (intraday) issue('error', 'intraday', `${intraday} rows carry intraday times; only one observation per date is supported`)
  if (unknown?.length) issue('info', 'extra-columns', `Unrecognized columns ignored: ${unknown.join(', ')}`)

  // Calendar and sampling checks
  const { isSession } = CALENDARS[calendar] ?? CALENDARS.none
  const gapBefore = new Array(unique.length).fill(false)
  const intervals = {}
  for (let i = 1; i < unique.length; i++) {
    const days = toDay(unique[i].date) - toDay(unique[i - 1].date)
    intervals[days] = (intervals[days] ?? 0) + 1
  }
  const gaps = Object.entries(intervals).flatMap(([d, n]) => new Array(n).fill(Number(d)))
  const typical = gaps.length ? quantile(gaps, 0.5) : 1
  const frequency = typical < 1.5 ? 'daily' : typical >= 5 && typical <= 9 ? 'weekly' : typical >= 25 && typical <= 35 ? 'monthly' : 'irregular'
  let missing = 0
  for (let i = 1; i < unique.length; i++) {
    const days = toDay(unique[i].date) - toDay(unique[i - 1].date)
    if (frequency === 'daily' && isSession) {
      const absent = sessionsBetween(calendar, unique[i - 1].date, unique[i].date)
      if (absent.length) {
        gapBefore[i] = true
        missing += absent.length
        issue('warning', 'missing-session', `${absent.length} expected session(s) missing between ${unique[i - 1].date} and ${unique[i].date}`, unique[i].date)
      }
    } else if (days > (frequency === 'daily' ? 5 : typical * 1.6)) {
      gapBefore[i] = true
      issue('warning', 'long-gap', `Unusual ${days}-day gap between ${unique[i - 1].date} and ${unique[i].date}`, unique[i].date)
    }
  }
  if (frequency !== 'daily' && unique.length > 2) {
    issue('warning', 'sampling', `Typical spacing is ${typical} calendar days (${frequency}); "sessions" below mean observations`)
  }
  if (isSession && frequency === 'daily') {
    for (const row of unique) {
      if (!isSession(toDay(row.date))) issue('warning', 'unexpected-session', `${row.date} is not a session in the ${calendar} calendar`, row.date)
    }
  }

  // Price consistency
  for (let i = 0; i < unique.length; i++) {
    const { date, open, high, low, close, adjClose } = unique[i]
    const tol = (high ?? 0) * 1e-6
    if (high !== null && low !== null && (high < low - tol ||
      [open, close].some((p) => p !== null && (p > high + tol || p < low - tol)))) {
      issue('warning', 'ohlc', `${date}: open/high/low/close are inconsistent; kept as supplied`, date)
    }
    const prev = unique[i - 1]
    if (prev) {
      for (const [field, value] of [['close', close], ['adjClose', adjClose]]) {
        if (value !== null && prev[field] !== null && Math.abs(Math.log(value / prev[field])) > 0.25) {
          issue('warning', 'jump', `${date}: ${field} changed ${((value / prev[field] - 1) * 100).toFixed(1)}% in one step; check for unadjusted corporate actions`, date)
        }
      }
    }
  }

  const coverage = Object.fromEntries(FIELDS.map((f) => [f, unique.filter((r) => r[f] !== null).length]))
  return {
    rows: unique,
    gapBefore,
    report: {
      rawRows: raw.length,
      rows: unique.length,
      excluded: raw.length - unique.length,
      missingSessions: missing,
      frequency,
      intervals,
      coverage,
      first: unique[0]?.date ?? null,
      last: unique.at(-1)?.date ?? null,
      calendar,
      adjustment: diagnoseAdjustment(unique),
      issues,
    },
  }
}

// Structure of the factor adjClose / close. A nondecreasing step function ending at 1 is the
// signature of backward adjustment for dividends (splits already in both series).
export function diagnoseAdjustment(rows) {
  const factors = rows.filter((r) => r.close !== null && r.adjClose !== null).map((r) => r.adjClose / r.close)
  if (factors.length < 2) return { available: false }
  let steps = 0
  let decreases = 0
  for (let i = 1; i < factors.length; i++) {
    const change = factors[i] / factors[i - 1] - 1
    if (Math.abs(change) > 5e-4) steps++
    if (change < -5e-4) decreases++
  }
  const last = factors.at(-1)
  const distinct = steps > 0
  const backward = distinct && decreases === 0 && Math.abs(last - 1) < 1e-4 && steps < factors.length * 0.05
  return {
    available: true,
    firstFactor: factors[0],
    lastFactor: last,
    steps,
    decreases,
    distinct,
    inferred: backward
      ? 'backward-adjusted for distributions (inferred from factor structure)'
      : distinct ? 'unrecognized' : 'identical to close (no visible adjustment)',
    recognized: backward,
  }
}

// Adjusted prices by default only when the convention is declared or recognized and complete
export function defaultBasis(report, declared) {
  const complete = report.coverage.adjClose === report.rows && report.rows > 0
  const known = Boolean(declared) || report.adjustment.recognized
  return complete && known ? 'adjusted' : 'close'
}

// Series consumed by the analytical pipeline
export function toSeries({ rows, gapBefore }, basis, gapPolicy = 'break') {
  const field = basis === 'adjusted' ? 'adjClose' : 'close'
  return {
    dates: rows.map((r) => r.date),
    price: rows.map((r) => r[field]),
    gapBefore: gapPolicy === 'break' ? gapBefore : new Array(rows.length).fill(false),
  }
}
