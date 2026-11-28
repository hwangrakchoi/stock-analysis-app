import test from 'node:test'
import assert from 'node:assert/strict'
import { findRuns, findDrawdownRuns, extractExcursions, excursionPath, isCompleted } from '../src/excursions/extract.js'
import { SAMPLING_SHIFT, brownianEligibility, normalizeExcursions, priorRms } from '../src/excursions/normalize.js'
import { historicalDrawdown, trailingDrawdown } from '../src/finance/transforms.js'
import { computeIndicators, METRICS } from '../src/finance/indicators.js'
import { DEFAULT_CONFIG } from '../src/finance/config.js'
import { twoXi } from '../src/math/special.js'
import { makeRng } from '../src/math/random.js'
import { stdev } from '../src/math/stats.js'
import { moment } from '../src/stats/moments.js'
import { close, gbmSeries, seriesOf } from './helpers.js'

const status = (r) => [r.direction, r.first, r.last, r.leftCensored, r.rightCensored, r.ongoing]

test('crossings are interpolated; ends are censored', () => {
  const runs = findRuns([1, -1, -3, 1, 2])
  assert.deepEqual(runs.map(status), [[1, 0, 0, true, false, false], [-1, 1, 2, false, false, false], [1, 3, 4, false, true, true]])
  close(runs[1].start, 0.5)
  close(runs[1].end, 2.75)
})

test('zeros end excursions, and runs of zeros belong to none', () => {
  const runs = findRuns([0, 1, 2, 0, 0, 0, 3, 0, 4, 0])
  assert.deepEqual(runs.map((r) => [r.start, r.end, r.endReason]), [[0, 3, 'baseline'], [5, 7, 'baseline'], [7, 9, 'baseline']])
  assert.ok(runs.every((r) => !r.leftCensored && !r.rightCensored))
  assert.equal(findRuns([0, 0, 0]).length, 0)
})

test('values within epsilon of the baseline count as zero', () => {
  assert.equal(findRuns([0, 1e-13, 0], { epsilon: 1e-12 }).length, 0)
})

test('missing data censors both sides and is not bridged', () => {
  const runs = findRuns([0, 1, null, 1, 0])
  assert.deepEqual(runs.map(status), [[1, 1, 1, false, true, false], [1, 3, 3, true, false, false]])
  const broken = findRuns([0, 1, 1, 0], { breaks: [false, false, true, false] })
  assert.deepEqual(broken.map(status), [[1, 1, 1, false, true, false], [1, 2, 2, true, false, false]])
})

test('drawdowns run from the maximum to the interpolated recovery', () => {
  const price = [100, 110, 99, 105, 121, 120]
  const runs = findDrawdownRuns(historicalDrawdown(price).map((v) => v * 100), price)
  assert.equal(runs.length, 2)
  const [a, b] = runs
  assert.equal(a.start, 1)
  close(a.end, 3 + Math.log(110 / 105) / Math.log(121 / 105))
  assert.equal(a.endReason, 'recovery')
  assert.ok(b.ongoing && b.start === 4)
})

test('a drawdown from the first observation is left-censored', () => {
  const price = [100, 90, 101, 100, 102]
  const runs = findDrawdownRuns(historicalDrawdown(price).map((v) => v * 100), price)
  assert.deepEqual(runs.map((r) => r.leftCensored), [true, false])
})

test('a trailing maximum that expires is not a recovery', () => {
  const price = [1, 10, 8, 7, 6, 5.9, 6.5, 8]
  const runs = findDrawdownRuns(trailingDrawdown(price, 3).map((v) => v * 100), price)
  assert.equal(runs[0].endReason, 'window-expiry')
})

test('excursion statistics on a triangle', () => {
  // Smoothing off: growth equals the log return, so choose returns directly (in %)
  const growth = [0, 1, 2, 3, 2, 1, 0]
  let log = 0
  const series = seriesOf([1, ...growth].map((g, i) => Math.exp(i ? (log += g / 100) : 0)))
  const config = { ...DEFAULT_CONFIG, growthMethod: 'none', epsilon: 1e-9 }
  const ind = computeIndicators(series, config)
  const [e, ...rest] = extractExcursions('growth', series, ind, config)
  assert.equal(rest.length, 0)
  assert.equal(e.status, 'completed')
  assert.equal(e.direction, 1)
  close(e.duration, 6)
  close(e.maxAbs, 3, 1e-9)
  close(e.timeToMax, 3)
  close(e.area, 9, 1e-9) // triangle: base 6, height 3
  close(e.logReturn, 0.09, 1e-12)
  close(e.quadraticVariation, 6, 1e-9)
  const path = excursionPath(e, ind.growth, 6)
  path.forEach((v, i) => close(v, [0, 1, 2, 3, 2, 1, 0][i], 1e-9))
})

test('signs are symmetric', () => {
  const x = gbmSeries(300).price.map((p) => Math.log(p) - Math.log(100))
  const up = findRuns(x)
  const down = findRuns(x.map((v) => -v))
  assert.deepEqual(up.map((r) => [-r.direction, r.start, r.end]), down.map((r) => [r.direction, r.start, r.end]))
})

test('unfinished excursions never enter the completed sample', () => {
  const s = gbmSeries(900, { seed: 4 })
  const ind = computeIndicators(s, DEFAULT_CONFIG)
  for (const metric of METRICS) {
    const all = extractExcursions(metric, s, ind, DEFAULT_CONFIG)
    const open = all.filter((e) => !isCompleted(e))
    assert.ok(open.some((e) => e.leftCensored) || open.some((e) => e.ongoing), metric)
    const used = normalizeExcursions(all, { metric, mode: 'none', drawdownMode: 'historical', x: ind[metric], minObservations: 1 })
    assert.ok(used.every(isCompleted))
    assert.equal(used.length, all.length - open.length)
  }
})

test('Brownian scaling is refused where it is not justified', () => {
  assert.ok(brownianEligibility('drawdown', 'historical').eligible)
  for (const [m, d] of [['growth', 'historical'], ['acceleration', 'historical'], ['maDeviation', 'historical'], ['volDeviation', 'historical'], ['drawdown', 'trailing']]) {
    assert.equal(brownianEligibility(m, d).eligible, false)
    assert.throws(() => normalizeExcursions([], { metric: m, mode: 'brownian', drawdownMode: d, x: [] }))
  }
})

test('causal RMS uses only earlier values', () => {
  const a = priorRms([1, 2, 3, 4], 2)
  const b = priorRms([1, 2, 3, 400], 2)
  assert.deepEqual(a, b)
  close(a[2], Math.sqrt(2.5))
})

test('normalization does not depend on price level or on volatility', () => {
  const values = [0.005, 0.02].map((sigma) => {
    const s = gbmSeries(5000, { mu: 0, sigma, seed: 11 })
    const ind = computeIndicators(s, DEFAULT_CONFIG, 'drawdown')
    const all = extractExcursions('drawdown', s, ind, DEFAULT_CONFIG)
    return normalizeExcursions(all, { metric: 'drawdown', mode: 'brownian', drawdownMode: 'historical', x: ind.drawdown, minObservations: 5 }).map((e) => e.X)
  })
  assert.equal(values[0].length, values[1].length)
  values[0].forEach((v, i) => close(v, values[1][i], 1e-6))
})

// Pooled completed drawdowns of simulated Brownian log prices
function brownianDrawdowns(mu, mode, minObservations) {
  const xs = []
  for (let path = 0; path < 300; path++) {
    const rng = makeRng(77, path)
    let log = 0
    const s = seriesOf(Array.from({ length: 4000 }, (_, i) => Math.exp(i ? (log += 0.01 * (rng.normal() + mu)) : 0)))
    const none = s.price.map(() => null)
    const ind = { drawdown: historicalDrawdown(s.price).map((v) => v * 100), returns: none, volatility: none }
    const all = extractExcursions('drawdown', s, ind, DEFAULT_CONFIG)
    for (const e of normalizeExcursions(all, { metric: 'drawdown', mode, drawdownMode: 'historical', x: ind.drawdown, minObservations })) xs.push(e.X)
  }
  return xs
}

test('sampling-corrected Brownian drawdowns follow 2ξ(s), with and without drift', () => {
  for (const mu of [0, 0.05]) {
    const xs = brownianDrawdowns(mu, 'brownianCorrected', 50)
    assert.ok(xs.length > 1000, `${xs.length}`)
    for (const s of [1, 2, 3, 4]) {
      const se = stdev(xs.map((x) => x ** s)) / Math.sqrt(xs.length)
      close(moment(xs, s) / twoXi(s), 1, (4 * se) / twoXi(s) + 0.01 * s)
    }
  }
})

test('raw Brownian scaling is biased low by daily sampling, and less so for long excursions', () => {
  const ratio = (minimum) => moment(brownianDrawdowns(0.05, 'brownian', minimum), 2) / twoXi(2)
  const [short, long] = [ratio(10), ratio(400)]
  assert.ok(short < 0.8, `${short}`)
  assert.ok(long > short + 0.1 && long < 1, `${long}`)
  close(SAMPLING_SHIFT / 2, 0.5826, 1e-4)
})
