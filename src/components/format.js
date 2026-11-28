export const dollars = (v) => `$${v.toFixed(2)}`
export const signed = (unit, digits = 2) => (v) => {
  const text = Math.abs(v).toFixed(digits)
  const sign = Number(text) === 0 ? '' : v > 0 ? '+' : '−'
  return `${sign}${text}${unit}`
}
export const number = (v, digits = 3) =>
  v === null || v === undefined || !Number.isFinite(v) ? '–' : v.toFixed(digits).replace('-', '−')
export const percent = (v, digits = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : `${number(v * 100, digits)}%`)
export const interval = (lo, hi, format = number) => `[${format(lo)}, ${format(hi)}]`

// Dates are calendar days, so format in UTC to avoid shifting by a day
const dateFormat = (options) => {
  const formatter = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options })
  return (date) => (date ? formatter.format(new Date(`${date}T00:00:00Z`)) : '–')
}
export const shortDate = dateFormat({ month: 'short', day: 'numeric' })
export const monthYear = dateFormat({ month: 'short', year: 'numeric' })
export const longDate = dateFormat({ month: 'short', day: 'numeric', year: 'numeric' })
