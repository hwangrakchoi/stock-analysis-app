import test from 'node:test'
import assert from 'node:assert/strict'
import { comparisonSet, conditionalAnalysis, magnitudeExceedance, makeLifeTable, stateAt, validateConditional } from '../src/research/conditional.js'
import { CANDIDATES, makeFolds, performance, simulateStrategy, thresholdFor, walkForward } from '../src/research/backtest.js'
import { computeIndicators } from '../src/finance/indicators.js'
import { extractExcursions } from '../src/excursions/extract.js'
import { DEFAULT_CONFIG } from '../src/finance/config.js'
import { makeRng } from '../src/math/random.js'
import { close, gbmSeries, seriesOf } from './helpers.js'

test('life table without censoring equals the empirical conditional probability', () => {
  const table = makeLifeTable()
  const lengths = Array.from({ length: 200 }, (_, i) => 1 + (i % 10))
  lengths.forEach((l) => table.add(l, true))
  const alive = lengths.filter((l) => l >= 3).length
  const ended = lengths.filter((l) => l >= 3 && l <= 5).length
  const r = table.endWithin(3, 3)
  close(r.p, ended / alive, 1e-12)
  assert.equal(r.atRisk, alive)
  assert.ok(r.lo < r.p && r.p < r.hi)
})

test('life table handles right-censoring (hand-computed product limit)', () => {
  const table = makeLifeTable()
  ;[[1, true], [2, false], [2, true], [3, true], [4, true]].forEach(([l, e]) => table.add(l, e))
  // h(1) = 1/5; censored-at-2 is not at risk for h(2): h(2) = 1/3; h(3) = 1/2
  close(table.endWithin(1, 1, 1).p, 1 / 5)
  close(table.endWithin(1, 3, 1).p, 1 - (4 / 5) * (2 / 3) * (1 / 2), 1e-12)
})

test('Kaplan–Meier is consistent under independent censoring while naive exclusion is biased', () => {
  const rng = makeRng(14)
  const table = makeLifeTable()
  let naive = 0
  let complete = 0
  for (let i = 0; i < 20000; i++) {
    const life = 1 + Math.floor(Math.log(rng.uniform()) / Math.log(0.9)) // geometric, hazard 0.1
    const censor = 1 + rng.int(20)
    const event = life < censor
    table.add(Math.min(life, censor), event)
    if (event) {
      complete++
      if (life <= 5) naive++
    }
  }
  const truth = 1 - 0.9 ** 5
  close(table.endWithin(1, 5).p, truth, 0.015)
  assert.ok(naive / complete - truth > 0.1)
  close(table.meanHazard, 0.1, 0.004)
})

test('insufficient comparison sets give no probability', () => {
  const table = makeLifeTable()
  for (let i = 0; i < 10; i++) table.add(5, true)
  assert.equal(table.endWithin(1, 2).p, null)
  assert.equal(magnitudeExceedance([{ magnitude: 1, event: true }], 0.5, 2).p, null)
})

test('magnitude exceedance: empirical ratio, and censoring at the current maximum', () => {
  const sample = Array.from({ length: 100 }, (_, i) => ({ magnitude: i + 1, event: true }))
  close(magnitudeExceedance(sample, 11, 51).p, 50 / 90, 1e-12)
  // An open excursion at 30 must not count as having ended at 30
  const open = magnitudeExceedance([...sample, { magnitude: 30, event: false }], 11, 51).p
  assert.ok(open > 50 / 91 && open <= 50 / 90 + 0.005)
})

test('conditional analysis at t is unaffected by what happens after t', () => {
  const t = 1500
  const full = gbmSeries(2000, { seed: 17 })
  const cut = seriesOf(full.price.slice(0, t + 1))
  const options = { horizons: [1, 5], levels: [0.5, 2], durations: [5, 10] }
  for (const metric of ['growth', 'maDeviation', 'drawdown']) {
    const run = (s) => {
      const ind = computeIndicators(s, DEFAULT_CONFIG, metric)
      const { state, ...rest } = conditionalAnalysis(extractExcursions(metric, s, ind, DEFAULT_CONFIG), ind[metric], t, options)
      return { ...rest, age: state?.age, max: state?.runningMax }
    }
    assert.deepEqual(run(full), run(cut))
  }
})

test('state describes the excursion only up to t', () => {
  const x = [0, 1, 2, 9, 1, 0]
  const e = { first: 1, last: 4, direction: 1, leftCensored: false }
  const s = stateAt([e], x, 2)
  assert.deepEqual([s.age, s.runningMax, s.current], [2, 2, 2])
  assert.equal(stateAt([e], x, 0), null)
  assert.equal(comparisonSet([e], s).length, 0)
})

test('conditional forecasts have no skill on memoryless excursions', () => {
  const rng = makeRng(6)
  let t = 0
  const excursions = Array.from({ length: 1500 }, () => {
    const observations = 1 + Math.floor(Math.log(rng.uniform()) / Math.log(0.85))
    const e = { direction: 1, first: t + 1, last: t + observations, observations, leftCensored: false, rightCensored: false }
    t += observations + 1
    return e
  })
  const v = validateConditional(excursions, { k: 3 })
  assert.ok(v.sufficient && Math.abs(v.skill) < 0.03)
})

test('folds are chronological and test periods are disjoint', () => {
  const folds = makeFolds(3000, { start: 10, train: 500, validation: 200, test: 300 })
  folds.forEach((f, i) => {
    assert.equal(f.train[1], f.validation[0])
    assert.equal(f.validation[1], f.test[0])
    if (i) assert.equal(f.test[0], folds[i - 1].test[1])
    assert.ok(f.test[1] <= 3000)
  })
})

test('execution lag and costs', () => {
  const simple = [0, 0.1, 0.1, 0.1]
  // Decide to hold at t = 1. With lag 0 that earns sessions 2, 3; with lag 1 only session 3.
  const target = (t) => (t >= 1 ? 1 : 0)
  assert.deepEqual(simulateStrategy(target, simple, 1, 4, { lag: 0, cost: 0 }).net.map((v) => +v.toFixed(6)), [0, 0.1, 0.1])
  assert.deepEqual(simulateStrategy(target, simple, 1, 4, { lag: 1, cost: 0 }).net.map((v) => +v.toFixed(6)), [0, 0, 0.1])
  close(simulateStrategy(target, simple, 1, 4, { lag: 1, cost: 0.01 }).net[2], 1.1 * 0.99 - 1)
  const p = performance([0.1, -0.5, 0.1], 252)
  close(p.maxDrawdown, -0.5)
  close(p.total, 1.1 * 0.5 * 1.1 - 1)
})

test('thresholds use the training period only', () => {
  const x = [1, 2, 3, 100, 200]
  assert.equal(thresholdFor(x, 0.5, 0, 3), 2)
  assert.equal(thresholdFor([1, 2, 3, -999, 5], 0.5, 0, 3), 2)
})

const backtest = (series) => walkForward({ series, config: DEFAULT_CONFIG, metric: 'growth', train: 500, validation: 200, test: 200, replicates: 50 })

test('walk-forward: changing later prices changes no earlier fold', () => {
  const full = gbmSeries(3000, { seed: 23 })
  const base = backtest(full)
  const cutoff = base.folds[3].to
  const i = full.dates.indexOf(cutoff)
  const altered = backtest(seriesOf(full.price.map((p, t) => (t > i ? p * (2 + Math.sin(t)) : p))))
  assert.deepEqual(altered.folds.slice(0, 4), base.folds.slice(0, 4))
  assert.notDeepEqual(altered.folds[5].testSharpe, base.folds[5].testSharpe)
  assert.equal(base.candidates, CANDIDATES.length)
})

test('walk-forward finds nothing beyond exposure in a driftless random walk', () => {
  const sharpes = Array.from({ length: 12 }, (_, s) => backtest(gbmSeries(4000, { mu: -0.00005, sigma: 0.01, seed: 40 + s })).strategy.sharpe)
  const avg = sharpes.reduce((a, b) => a + b) / sharpes.length
  assert.ok(avg < 0.3, `${avg}`) // a leak would produce a large positive Sharpe ratio
})

test('walk-forward refuses short data', () => {
  assert.equal(backtest(gbmSeries(800)).sufficient, false)
})
