import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from '../src/finance/transforms.js'
import { DEFAULT_CONFIG, LEGACY_CONFIG, sanitizeConfig } from '../src/finance/config.js'
import { METRICS, computeIndicators, displayIndicators } from '../src/finance/indicators.js'
import { extractExcursions } from '../src/excursions/extract.js'
import { close, gbmSeries, seriesOf } from './helpers.js'

test('log and simple returns', () => {
  const r = T.returns([100, 110, 99], 'log')
  close(r[1], Math.log(1.1))
  close(r[1] + r[2], Math.log(0.99)) // additive
  close(T.returns([100, 110], 'simple')[1], 0.1)
})

test('SMA, WMA and EMA by hand', () => {
  const x = [1, 2, 3, 4, 5]
  assert.deepEqual(T.smooth(x, 'sma', 3), [null, null, 2, 3, 4])
  close(T.smooth(x, 'wma', 3)[2], (3 * 3 + 2 * 2 + 1) / 6)
  const ema = T.smooth(x, 'ema', 3) // seeded with the SMA, α = 1/2
  assert.deepEqual(ema, [null, null, 2, 3, 4])
  assert.deepEqual(T.smooth([1, 2, null, 4, 5], 'sma', 2), [null, 1.5, null, null, 4.5])
  assert.deepEqual(T.smooth(x, 'ema', 2, [false, false, false, true, false])[3], null)
})

test('smoothing lag on a ramp is (n−1)/2 for SMA and EMA, (n−1)/3 for WMA', () => {
  const ramp = Array.from({ length: 400 }, (_, i) => i)
  close(399 - T.smooth(ramp, 'sma', 9)[399], 4, 1e-9)
  close(399 - T.smooth(ramp, 'ema', 9)[399], 4, 1e-9)
  close(399 - T.smooth(ramp, 'wma', 9)[399], 8 / 3, 1e-9)
})

test('acceleration is the second difference of log price, zero under constant growth', () => {
  const s = gbmSeries(50)
  const a = computeIndicators(s, { ...DEFAULT_CONFIG, growthMethod: 'none' }).acceleration
  for (let t = 2; t < 50; t++) {
    close(a[t], 100 * (Math.log(s.price[t]) - 2 * Math.log(s.price[t - 1]) + Math.log(s.price[t - 2])), 1e-9)
  }
  const steady = computeIndicators(seriesOf(Array.from({ length: 40 }, (_, i) => 100 * 1.01 ** i)), DEFAULT_CONFIG)
  close(steady.acceleration[20], 0, 1e-9)
  close(steady.growth[20], 100 * Math.log(1.01), 1e-9)
})

test('rolling standard deviation matches the sample formula', () => {
  close(T.rollingStdev([1, 2, 3, 4], 4)[3], Math.sqrt(5 / 3))
  assert.equal(T.rollingStdev([1, null, 3, 4], 3)[3], null)
})

test('volatility reference uses strictly earlier values', () => {
  const v = [1, 1, 1, 2, 5]
  const out = T.causalReferenceDeviation(v, 'expanding', 3)
  assert.deepEqual(out.slice(0, 3), [null, null, null])
  close(out[3], 2 / 1 - 1)
  close(out[4], 5 / 1.25 - 1)
  close(T.causalReferenceDeviation(v, 'trailing', 2)[4], 5 / 1.5 - 1)
  // The retrospective measure does change when the future changes
  assert.notEqual(T.retrospectiveDeviation([1, 2, 3])[0], T.retrospectiveDeviation([1, 2, 30])[0])
})

test('drawdown: historical and trailing against brute force', () => {
  const { price } = gbmSeries(600, { seed: 3 })
  const hist = T.historicalDrawdown(price)
  const trail = T.trailingDrawdown(price, 50)
  price.forEach((p, i) => {
    close(hist[i], p / Math.max(...price.slice(0, i + 1)) - 1, 1e-12)
    close(trail[i], p / Math.max(...price.slice(Math.max(0, i - 49), i + 1)) - 1, 1e-12)
  })
})

const CONFIGS = [
  DEFAULT_CONFIG,
  { ...DEFAULT_CONFIG, returnType: 'simple', growthMethod: 'ema', accelMethod: 'wma', maMethod: 'ema', volReference: 'trailing', drawdownMode: 'trailing', volReferenceWindow: 60, drawdownWindow: 60 },
]

test('no look-ahead: changing future prices changes no past indicator', () => {
  const n = 700
  for (const config of CONFIGS) {
    const full = gbmSeries(n)
    const before = computeIndicators(full, config)
    for (const t of [100, 355, 640]) {
      const altered = seriesOf(full.price.map((p, i) => (i > t ? p * (3 + Math.sin(i)) : p)))
      const truncated = seriesOf(full.price.slice(0, t + 1))
      for (const other of [computeIndicators(altered, config), computeIndicators(truncated, config)]) {
        for (const key of [...METRICS, 'volatility', 'returns']) {
          assert.deepEqual(other[key].slice(0, t + 1), before[key].slice(0, t + 1), `${key} at ${t}`)
        }
      }
    }
  }
})

test('no look-ahead: excursions known by t are unaffected by later prices', () => {
  const t = 500
  const full = gbmSeries(700, { seed: 8 })
  const cut = seriesOf(full.price.slice(0, t + 1))
  for (const config of CONFIGS) {
    const a = computeIndicators(full, config)
    const b = computeIndicators(cut, config)
    for (const metric of METRICS) {
      const known = (list) => list.filter((e) => e.knownAt !== null && e.knownAt <= t)
      const full_ = known(extractExcursions(metric, full, a, config))
      assert.ok(full_.length > 0)
      assert.deepEqual(known(extractExcursions(metric, cut, b, config)), full_)
    }
  }
})

test('the visible range never changes causal indicators; legacy modes do depend on it', () => {
  const s = gbmSeries(700, { seed: 5 })
  const ind = computeIndicators(s, DEFAULT_CONFIG)
  const whole = displayIndicators(ind, DEFAULT_CONFIG, 0, 700)
  const part = displayIndicators(ind, DEFAULT_CONFIG, 350, 600)
  for (const key of METRICS) assert.deepEqual(part[key], whole[key].slice(350, 600), key)
  const legacy = computeIndicators(s, LEGACY_CONFIG)
  const a = displayIndicators(legacy, LEGACY_CONFIG, 0, 700)
  const b = displayIndicators(legacy, LEGACY_CONFIG, 350, 600)
  assert.notDeepEqual(b.drawdown, a.drawdown.slice(350, 600))
  assert.notDeepEqual(b.volDeviation, a.volDeviation.slice(350, 600))
})

test('legacy preset reproduces the original dashboard formulas', () => {
  const s = gbmSeries(120, { seed: 6 })
  const [from, to] = [30, 110]
  const p = s.price
  const ind = displayIndicators(computeIndicators(s, LEGACY_CONFIG), LEGACY_CONFIG, from, to)
  const g = p.map((v, i) => (i ? (v / p[i - 1] - 1) * 100 : null))
  const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length
  const sd = (xs) => Math.sqrt(xs.reduce((a, b) => a + (b - avg(xs)) ** 2, 0) / (xs.length - 1))
  const vol = g.map((_, i) => (i < 5 ? null : sd(g.slice(i - 4, i + 1)))).slice(from, to)
  for (let i = 0; i < to - from; i++) {
    const t = from + i
    close(ind.growth[i], g[t], 1e-9)
    close(ind.acceleration[i], g[t] - g[t - 1], 1e-9)
    close(ind.maDeviation[i], (p[t] / avg(p.slice(t - 4, t + 1)) - 1) * 100, 1e-9)
    close(ind.drawdown[i], (p[t] / Math.max(...p.slice(from, t + 1)) - 1) * 100, 1e-9)
    close(ind.volDeviation[i], (vol[i] / avg(vol) - 1) * 100, 1e-9)
  }
})

test('indicators are invariant to price scale, so backward adjustment levels cannot leak', () => {
  const s = gbmSeries(500, { seed: 9 })
  const scaled = seriesOf(s.price.map((p) => p * 4))
  const a = computeIndicators(s, DEFAULT_CONFIG)
  const b = computeIndicators(scaled, DEFAULT_CONFIG)
  for (const key of METRICS) a[key].forEach((v, i) => (v === null ? assert.equal(b[key][i], null) : close(b[key][i], v, 1e-8)))
})

test('parameters are independent of each other', () => {
  const s = gbmSeries(700)
  const base = computeIndicators(s, DEFAULT_CONFIG)
  const changed = { growthWindow: ['growth', 'acceleration'], accelMethod: ['acceleration'], maWindow: ['maDeviation'], volWindow: ['volDeviation'], volReferenceWindow: ['volDeviation'] }
  for (const [key, affected] of Object.entries(changed)) {
    const other = computeIndicators(s, { ...DEFAULT_CONFIG, [key]: key === 'accelMethod' ? 'sma' : DEFAULT_CONFIG[key] + 7 })
    for (const m of METRICS) (affected.includes(m) ? assert.notDeepEqual : assert.deepEqual)(other[m], base[m], `${key} → ${m}`)
  }
})

test('configuration input is sanitized', () => {
  assert.equal(sanitizeConfig({ volWindow: '' }).volWindow, DEFAULT_CONFIG.volWindow)
  assert.equal(sanitizeConfig({ volWindow: -3 }).volWindow, 2)
  assert.equal(sanitizeConfig({ growthWindow: '12.4' }).growthWindow, 12)
})
