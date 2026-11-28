import { makeRng } from '../src/math/random.js'
import { fromDay, toDay } from '../src/data/calendar.js'

export const close = (a, b, tol = 1e-9) => {
  if (!(Math.abs(a - b) <= tol)) throw new Error(`${a} differs from ${b} by more than ${tol}`)
}
export const dates = (n, start = '2000-01-03') => Array.from({ length: n }, (_, i) => fromDay(toDay(start) + i))
export function seriesOf(price, gapBefore = new Array(price.length).fill(false)) {
  return { dates: dates(price.length), price, gapBefore }
}
export function gbmSeries(n, { mu = 0.0003, sigma = 0.012, seed = 1, start = 100 } = {}) {
  const rng = makeRng(seed)
  let log = Math.log(start)
  return seriesOf(Array.from({ length: n }, (_, i) => Math.exp(i ? (log += mu + sigma * rng.normal()) : log)))
}
export const csvOf = (rows) => ['Date,Open,High,Low,Close,Adj Close,Volume', ...rows].join('\n')
