/**
 * Excursion extraction.
 *
 * Signed metrics: an excursion is a maximal run of consecutive observations strictly on one
 * side of the zero baseline. A value within ±epsilon is on the baseline: it ends the current
 * excursion, and runs of baseline values belong to no excursion. A sign change between two
 * observations is located by linear interpolation. Times are fractional observation indices.
 *
 * Censoring: a run that begins at the first available value, or just after missing data, is
 * left-censored; one that ends in missing data is right-censored; one still open at the final
 * observation is ongoing (and therefore right-censored).
 */

const signAt = (x, eps) => (x === null || x === undefined ? null : Math.abs(x) <= eps ? 0 : Math.sign(x))

export function findRuns(x, { epsilon = 0, breaks = [] } = {}) {
  const n = x.length
  const runs = []
  let i = 0
  while (i < n) {
    const s = signAt(x[i], epsilon)
    if (!s) {
      i++
      continue
    }
    let j = i
    while (j + 1 < n && !breaks[j + 1] && signAt(x[j + 1], epsilon) === s) j++
    const before = i === 0 || breaks[i] ? null : signAt(x[i - 1], epsilon)
    const ongoing = j === n - 1
    const after = ongoing || breaks[j + 1] ? null : signAt(x[j + 1], epsilon)
    runs.push({
      direction: s,
      first: i,
      last: j,
      leftCensored: before === null,
      rightCensored: after === null,
      ongoing,
      start: before === null ? i : before === 0 ? i - 1 : i - 1 + x[i - 1] / (x[i - 1] - x[i]),
      end: after === null ? j : after === 0 ? j + 1 : j + x[j] / (x[j] - x[j + 1]),
      endReason: after === null ? null : after === 0 ? 'baseline' : 'crossing',
    })
    i = j + 1
  }
  return runs
}

/**
 * Drawdowns start at the last observed maximum and end when the price regains that maximum.
 * The recovery time is interpolated in log price. With a trailing window, the reference can
 * also drop because the old maximum leaves the window ('window-expiry'), which is not a
 * recovery. Without knowledge of prices before the dataset, a drawdown that starts at the
 * first observation is left-censored.
 */
export function findDrawdownRuns(drawdown, price, { breaks = [], epsilon = 0 } = {}) {
  const firstValid = price.findIndex((p) => p !== null)
  return findRuns(drawdown, { epsilon, breaks }).map((run) => {
    const leftCensored = run.leftCensored || run.first - 1 === firstValid
    const peakPrice = run.leftCensored
      ? price[run.first] / (1 + drawdown[run.first] / 100)
      : price[run.first - 1]
    const out = { ...run, leftCensored, peakPrice }
    if (run.rightCensored) return out
    const before = price[run.last]
    const after = price[run.last + 1]
    if (after >= peakPrice * (1 - 1e-12)) {
      out.endReason = 'recovery'
      const f = Math.log(peakPrice / before) / Math.log(after / before)
      out.end = run.last + Math.min(1, Math.max(0, f))
    } else {
      out.endReason = 'window-expiry'
      out.end = run.last + 1
    }
    return out
  })
}

const statusOf = (e) => {
  if (e.ongoing) return e.leftCensored ? 'left-censored, ongoing' : 'ongoing'
  if (e.leftCensored && e.rightCensored) return 'left- and right-censored'
  if (e.leftCensored) return 'left-censored'
  if (e.rightCensored) return 'right-censored'
  return 'completed'
}

/**
 * Extract excursions of one metric with their statistics.
 * `maxAbs`, `area` are in the metric's display units (area × sessions).
 */
export function extractExcursions(metric, series, indicators, config) {
  const x = indicators[metric]
  const { price, dates, gapBefore: breaks } = series
  const options = { epsilon: config.epsilon, breaks }
  const isDrawdown = metric === 'drawdown'
  const runs = isDrawdown ? findDrawdownRuns(x, price, options) : findRuns(x, options)

  // Path used for scale estimates: log drawdown, otherwise the metric itself
  const scaleValue = isDrawdown ? (i) => Math.log1p(x[i] / 100) : (i) => x[i]

  return runs.map((run, index) => {
    const { first, last, start, end } = run
    // Path from baseline to baseline (open at censored ends)
    let peak = first
    let magnitude = 0
    let area = 0
    let t0 = start
    let v0 = run.leftCensored && start === first ? null : 0
    for (let i = first; i <= last; i++) {
      const v = x[i]
      if (Math.abs(v) > magnitude) {
        magnitude = Math.abs(v)
        peak = i
      }
      if (v0 !== null) area += ((v0 + v) / 2) * (i - t0)
      t0 = i
      v0 = v
    }
    if (!run.rightCensored) area += (v0 / 2) * (end - t0)

    // Quadratic variation. The steps that contain a crossing contribute in proportion to the
    // part of the step that lies inside the excursion.
    let qv = 0
    for (let i = first + 1; i <= last; i++) qv += (scaleValue(i) - scaleValue(i - 1)) ** 2
    if (!run.leftCensored) {
      const step = scaleValue(first) - scaleValue(first - 1)
      qv += (first - start) * step * step
    }
    if (!run.rightCensored) {
      const step = isDrawdown ? Math.log(price[last + 1] / price[last]) : scaleValue(last + 1) - scaleValue(last)
      qv += (end - last) * step * step
    }

    // Underlying return over the sessions inside the excursion, from the last price before it
    const base = first > 0 && !breaks[first] ? price[first - 1] : null
    const logReturn = base === null || price[last] === null ? null : Math.log(price[last] / base)
    const inside = []
    for (let i = first; i <= last; i++) if (indicators.returns[i] !== null) inside.push(indicators.returns[i])
    let realizedVol = null
    if (inside.length >= 2) {
      const m = inside.reduce((a, b) => a + b, 0) / inside.length
      realizedVol = Math.sqrt(inside.reduce((a, b) => a + (b - m) ** 2, 0) / (inside.length - 1))
    }

    const observations = last - first + 1
    const excursion = {
      id: `${metric}:${dates[first]}`,
      metric,
      index,
      ...run,
      status: '',
      observations,
      duration: end - start,
      durationIsLowerBound: run.leftCensored || run.rightCensored,
      startDate: dates[Math.max(0, Math.floor(start))],
      firstDate: dates[first],
      lastDate: dates[last],
      // First observation at which the end of the excursion is known
      knownAt: run.rightCensored ? null : last + 1,
      endDate: run.rightCensored ? null : dates[last + 1],
      peakIndex: peak,
      peakDate: dates[peak],
      maxAbs: magnitude,
      maxAbsLog: isDrawdown ? -Math.log1p(x[peak] / 100) : null,
      timeToMax: peak - start,
      area,
      logReturn,
      simpleReturn: logReturn === null ? null : Math.expm1(logReturn),
      realizedVol,
      priorVol: first > 0 ? indicators.volatility[first - 1] : null,
      quadraticVariation: qv,
      incrementSd: end > start ? Math.sqrt(qv / (end - start)) : null,
    }
    excursion.status = statusOf(excursion)
    return excursion
  })
}

export const isCompleted = (e) => !e.leftCensored && !e.rightCensored

// Path on [0, 1], as `points + 1` values linearly interpolated between observations
export function excursionPath(e, x, points = 50) {
  const ts = [e.start]
  const vs = [0]
  for (let i = e.first; i <= e.last; i++) {
    ts.push(i)
    vs.push(Math.abs(x[i]))
  }
  ts.push(e.end)
  vs.push(0)
  const out = []
  let k = 0
  for (let p = 0; p <= points; p++) {
    const t = e.start + ((e.end - e.start) * p) / points
    while (k < ts.length - 2 && ts[k + 1] < t) k++
    const width = ts[k + 1] - ts[k]
    out.push(width > 0 ? vs[k] + ((vs[k + 1] - vs[k]) * (t - ts[k])) / width : vs[k + 1])
  }
  return out
}
