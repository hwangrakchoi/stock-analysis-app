import test from 'node:test'
import assert from 'node:assert/strict'
import { calibrate, garchLogLik, simulateReturns, syntheticSeries } from '../src/models/models.js'
import { makeRng } from '../src/math/random.js'
import { autocorrelation, mean, stdev } from '../src/math/stats.js'
import { moment, spectrum, stationaryIndices, bootstrapIntervals, topShare } from '../src/stats/moments.js'
import { nelderMead } from '../src/math/optimize.js'
import { runBenchmark, MIN_SAMPLE } from '../src/research/benchmark.js'
import { analyzeMetric } from '../src/research/pipeline.js'
import { DEFAULT_CONFIG } from '../src/finance/config.js'
import { close, gbmSeries, seriesOf } from './helpers.js'

test('moments and diagnostics', () => {
  close(moment([1, 2, 3], 2), 14 / 3)
  close(topShare([1, 3], 2), 0.9)
  assert.equal(spectrum([1, 2]).length, 15)
  close(spectrum([1])[0].s, 1.5)
})

test('stationary bootstrap: marginally uniform, blocks of the requested mean length', () => {
  const idx = stationaryIndices(50, 10, makeRng(1), 200000)
  const counts = new Array(50).fill(0)
  let breaks = 0
  idx.forEach((v, i) => {
    counts[v]++
    if (i && v !== (idx[i - 1] + 1) % 50) breaks++
  })
  for (const c of counts) close(c / 4000, 1, 0.15)
  close(200000 / breaks, 10 / (1 - 1 / 50), 0.4)
})

test('block bootstrap intervals widen for dependent data', () => {
  const rng = makeRng(3)
  let x = 0
  const ar = Array.from({ length: 600 }, () => Math.exp((x = 0.9 * x + rng.normal()) / 5))
  const width = (block) => {
    const { moments } = bootstrapIntervals(ar, { grid: [2], block, replicates: 400, seed: 2 })
    return moments[0].hi - moments[0].lo
  }
  assert.ok(width(25) > 1.7 * width(1))
})

test('Nelder–Mead finds the Rosenbrock minimum', () => {
  const { x, converged } = nelderMead(([a, b]) => (1 - a) ** 2 + 100 * (b - a * a) ** 2, [-1, 1])
  assert.ok(converged)
  close(x[0], 1, 1e-4)
  close(x[1], 1, 1e-4)
})

test('GBM calibration recovers its parameters and simulates them', () => {
  const rng = makeRng(5)
  const r = Array.from({ length: 40000 }, () => 0.0004 + 0.011 * rng.normal())
  const m = calibrate('gbm', r)
  close(m.mu, 0.0004, 0.0002)
  close(m.sigma, 0.011, 0.0002)
  const sim = simulateReturns(m, 40000, makeRng(6))
  close(stdev(sim), m.sigma, 0.0002)
  close(autocorrelation(Array.from(sim, (v) => v * v)), 0, 0.02)
  assert.throws(() => calibrate('gbm', r.slice(0, 50)), /250/)
})

test('GARCH likelihood equals the Gaussian one when volatility is constant', () => {
  const e = [0.5, -1, 2]
  const ll = e.reduce((a, v) => a - 0.5 * Math.log(2 * Math.PI * 1.5) - (v * v) / 3, 0)
  close(garchLogLik(e, { omega: 1.5, alpha: 0, beta: 0 }, 1.5), ll, 1e-12)
})

test('GARCH and GARCH-t estimation recover known parameters', () => {
  const truth = { type: 'garch', mu: 0.0003, omega: 2e-6, alpha: 0.09, beta: 0.89, nu: null }
  const fit = calibrate('garch', Array.from(simulateReturns(truth, 20000, makeRng(21))))
  assert.ok(fit.converged)
  close(fit.alpha, 0.09, 0.015)
  close(fit.beta, 0.89, 0.02)
  close(fit.omega / 2e-6, 1, 0.3)
  const fitT = calibrate('garcht', Array.from(simulateReturns({ ...truth, nu: 6 }, 20000, makeRng(22))))
  close(fitT.alpha, 0.09, 0.02)
  close(fitT.beta, 0.89, 0.025)
  close(fitT.nu, 6, 0.8)
})

test('GARCH simulations cluster volatility', () => {
  const sim = simulateReturns({ type: 'garch', mu: 0, omega: 2e-6, alpha: 0.09, beta: 0.89 }, 40000, makeRng(1))
  assert.ok(autocorrelation(Array.from(sim, (v) => v * v)) > 0.1)
  close(mean(sim), 0, 0.0003)
})

test('synthetic series keep dates, missing values and breaks', () => {
  const s = gbmSeries(300)
  s.price[40] = null
  s.gapBefore[100] = true
  const t = syntheticSeries({ type: 'gbm', mu: 0, sigma: 0.01 }, s, makeRng(1))
  assert.equal(t.dates, s.dates)
  assert.equal(t.gapBefore, s.gapBefore)
  assert.deepEqual(t.price.map((p) => p === null), s.price.map((p) => p === null))
  assert.equal(t.price[0], s.price[0])
})

const benchmark = (series, extra = {}) => runBenchmark({
  series, config: DEFAULT_CONFIG, metric: 'drawdown', modelType: 'gbm', train: [0, series.price.length],
  evaluate: [0, series.price.length], replicates: 120, seed: 1, normalization: 'brownian', minObservations: 3, ...extra,
})

test('historical and synthetic data receive identical processing', () => {
  // Feed replicate 7 back in as if it were history: same seed and stream must give the same statistics
  const s = gbmSeries(1500, { seed: 2 })
  const model = calibrate('gbm', s.price.map((p, i) => (i ? Math.log(p / s.price[i - 1]) : null)))
  const synthetic = syntheticSeries(model, s, makeRng(1, 7))
  const options = { normalization: 'rms', minObservations: 3, from: 300, to: 1200 }
  for (const metric of ['growth', 'maDeviation', 'drawdown', 'volDeviation', 'acceleration']) {
    const a = analyzeMetric(synthetic, DEFAULT_CONFIG, metric, options)
    const b = analyzeMetric(seriesOf(synthetic.price.slice()), DEFAULT_CONFIG, metric, options)
    assert.deepEqual(a.normalized.map((e) => e.X), b.normalized.map((e) => e.X))
    assert.ok(a.inWindow.every((e) => e.first >= 300 && e.first < 1200))
  }
})

test('benchmark is reproducible from its seed', () => {
  const s = gbmSeries(1500, { seed: 2 })
  assert.deepEqual(benchmark(s), benchmark(s))
  assert.notDeepEqual(benchmark(s).moments, benchmark(s, { seed: 2 }).moments)
})

test('p-values are calibrated under the null and small under a clear alternative', () => {
  const ps = Array.from({ length: 40 }, (_, i) => benchmark(gbmSeries(1500, { seed: 100 + i }), { metric: 'growth', normalization: 'rms' }).globalMomentP)
  assert.ok(ps.every((p) => p >= 1 / 121 && p <= 1))
  // ≤ 0.05 should occur about 2 times in 40; 7 or more has probability below 0.004
  assert.ok(ps.filter((p) => p <= 0.05).length < 7)
  assert.ok(mean(ps) > 0.3 && mean(ps) < 0.75, `${mean(ps)}`)
  // Volatility clustering against a GBM reference
  const rng = makeRng(31)
  const r = simulateReturns({ type: 'garch', mu: 0.0003, omega: 1e-6, alpha: 0.12, beta: 0.875, nu: 5 }, 4000, rng)
  let log = 0
  const heavy = seriesOf(Array.from(r, (v) => Math.exp((log += v))))
  assert.ok(benchmark(heavy, { metric: 'growth', normalization: 'rms' }).globalMomentP <= 0.02)
})

test('adjusted p-values dominate pointwise ones and the global one is their minimum', () => {
  const r = benchmark(gbmSeries(2000, { seed: 12 }), { metric: 'growth', normalization: 'rms' })
  for (const m of r.moments) assert.ok(m.pAdjusted >= m.pPointwise)
  close(Math.min(...r.moments.map((m) => m.pAdjusted)), r.globalMomentP, 1e-12)
})

test('no significance is reported from too few excursions or replicates', () => {
  const small = benchmark(gbmSeries(400), { minObservations: 40 })
  assert.ok(small.n < MIN_SAMPLE)
  assert.equal(small.globalMomentP, null)
  assert.ok(small.counts.lo < MIN_SAMPLE) // sparse replicates still count here
  assert.ok(small.moments.every((m) => m.pAdjusted === null))
  assert.equal(benchmark(gbmSeries(2000), { metric: 'growth', normalization: 'rms', replicates: 20 }).globalMomentP, null)
})
