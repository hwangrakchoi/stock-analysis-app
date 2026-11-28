import { computeIndicators } from '../finance/indicators.js'
import { sanitizeConfig } from '../finance/config.js'
import { returns, smooth } from '../finance/transforms.js'
import { makeRng } from '../math/random.js'
import { mean, quantile, quantileSorted, sorted, stdev } from '../math/stats.js'
import { stationaryIndices } from '../stats/moments.js'

// Long/cash rules on the causal metric x(t), decided with data up to the close of t
export const RULES = {
  'avoid-negative': { label: 'Long unless x < −θ', position: (x, q) => (x >= -q ? 1 : 0) },
  'buy-negative': { label: 'Long only if x < −θ', position: (x, q) => (x < -q ? 1 : 0) },
  'buy-positive': { label: 'Long only if x > θ', position: (x, q) => (x > q ? 1 : 0) },
  'avoid-positive': { label: 'Long unless x > θ', position: (x, q) => (x <= q ? 1 : 0) },
}
const THRESHOLDS = [0, 0.5, 0.75, 0.9]
export const CANDIDATES = Object.keys(RULES).flatMap((rule) => THRESHOLDS.map((q) => ({ rule, q })))

// θ is a quantile of |x| over the training period only
export function thresholdFor(x, q, from, to) {
  if (q === 0) return 0
  const values = x.slice(from, to).filter((v) => v !== null).map(Math.abs)
  return values.length ? quantile(values, q) : 0
}

// Positions in cash while the metric is unavailable
const targetAt = (x, t, rule, theta) => (t < 0 || x[t] === null ? 0 : RULES[rule].position(x[t], theta))

/**
 * Net returns over [from, to). The return of session t is earned by the position decided at
 * t − 1 − lag, so lag = 1 trades at the close after the decision. Costs apply to each change.
 */
export function simulateStrategy(target, simple, from, to, { lag, cost, initial = 0 }) {
  const net = []
  let position = initial
  let turnover = 0
  let exposure = 0
  for (let t = from; t < to; t++) {
    const next = target(t - 1 - lag)
    const trade = Math.abs(next - position)
    position = next
    turnover += trade
    exposure += position
    net.push((1 + position * (simple[t] ?? 0)) * (1 - trade * cost) - 1)
  }
  return { net, turnover, exposure: exposure / (to - from), position }
}

export function performance(net, perYear) {
  let equity = 1
  let peak = 1
  let maxDrawdown = 0
  for (const r of net) {
    equity *= 1 + r
    peak = Math.max(peak, equity)
    maxDrawdown = Math.min(maxDrawdown, equity / peak - 1)
  }
  const sd = stdev(net)
  return {
    cagr: equity ** (perYear / net.length) - 1,
    vol: sd * Math.sqrt(perYear),
    sharpe: sd > 0 ? (mean(net) / sd) * Math.sqrt(perYear) : 0,
    maxDrawdown,
    total: equity - 1,
  }
}

export function makeFolds(n, { start, train, validation, test }) {
  const folds = []
  for (let a = start; a + train + validation + test <= n; a += test) {
    folds.push({ train: [a, a + train], validation: [a + train, a + train + validation], test: [a + train + validation, a + train + validation + test] })
  }
  return folds
}

/**
 * Walk-forward backtest. In every fold: thresholds are set and candidates short-listed on the
 * training period, one is chosen by validation Sharpe ratio, and it alone is run on the test
 * period. Test periods never overlap and are concatenated.
 */
export function walkForward({ series, config: rawConfig, metric, train = 1512, validation = 504, test = 252, lag = 1, costBps = 2, slippageBps = 3, perYear = 252, seed = 1, replicates = 2000, block = 21 }) {
  const config = sanitizeConfig(rawConfig)
  const x = computeIndicators(series, config, metric)[metric]
  const simple = returns(series.price, 'simple', series.gapBefore)
  const start = x.findIndex((v) => v !== null)
  const folds = start < 0 ? [] : makeFolds(x.length, { start: start + 1 + lag, train, validation, test })
  if (folds.length < 3) return { sufficient: false, reason: `Only ${folds.length} folds fit in the data (3 required).` }
  const cost = (costBps + slippageBps) / 1e4
  const options = { lag, cost }
  const run = (candidate, theta, [a, b], initial) =>
    simulateStrategy((t) => targetAt(x, t, candidate.rule, theta), simple, a, b, { ...options, initial })

  const net = []
  let position = 0
  let turnover = 0
  let exposure = 0
  const chosen = folds.map((fold) => {
    const scored = CANDIDATES.map((c) => {
      const theta = thresholdFor(x, c.q, ...fold.train)
      return { ...c, theta, trainSharpe: performance(run(c, theta, fold.train).net, perYear).sharpe }
    }).sort((p, q) => q.trainSharpe - p.trainSharpe).slice(0, CANDIDATES.length / 2)
    for (const c of scored) c.validationSharpe = performance(run(c, c.theta, fold.validation).net, perYear).sharpe
    const best = scored.reduce((p, q) => (q.validationSharpe > p.validationSharpe ? q : p))
    const result = run(best, best.theta, fold.test, position)
    position = result.position
    turnover += result.turnover
    exposure += result.exposure / folds.length
    net.push(...result.net)
    return { ...best, testSharpe: performance(result.net, perYear).sharpe, from: series.dates[fold.test[0]], to: series.dates[fold.test[1] - 1] }
  })

  const [a, b] = [folds[0].test[0], folds.at(-1).test[1]]
  const hold = simulateStrategy(() => 1, simple, a, b, options)
  const sma = smooth(series.price, 'sma', 200, series.gapBefore)
  const trend = simulateStrategy((t) => (t >= 0 && sma[t] !== null && series.price[t] > sma[t] ? 1 : 0), simple, a, b, options)
  // Same average exposure, no timing. Uses the realized exposure, so it is a retrospective control.
  const constant = simple.slice(a, b).map((r) => exposure * (r ?? 0))

  // Uncertainty of strategy − baseline, by stationary bootstrap over sessions (paired)
  const compare = (other) => {
    const rng = makeRng(seed, 15485863)
    const diffs = new Float64Array(replicates)
    const sharpes = new Float64Array(replicates)
    for (let i = 0; i < replicates; i++) {
      const idx = Array.from(stationaryIndices(net.length, block, rng))
      const u = idx.map((k) => net[k])
      const v = idx.map((k) => other[k])
      diffs[i] = (mean(u) - mean(v)) * perYear
      sharpes[i] = performance(u, perYear).sharpe - performance(v, perYear).sharpe
    }
    const ci = (values) => {
      const ys = sorted(values)
      return [quantileSorted(ys, 0.025), quantileSorted(ys, 0.975)]
    }
    return {
      meanDifference: (mean(net) - mean(other)) * perYear,
      meanCi: ci(diffs),
      sharpeDifference: performance(net, perYear).sharpe - performance(other, perYear).sharpe,
      sharpeCi: ci(sharpes),
    }
  }
  const baselines = { 'Buy and hold': hold.net, '200-session trend': trend.net, 'Constant matched exposure': constant }
  return {
    sufficient: true,
    folds: chosen,
    candidates: CANDIDATES.length,
    from: series.dates[a],
    to: series.dates[b - 1],
    sessions: net.length,
    strategy: { ...performance(net, perYear), exposure, turnoverPerYear: (turnover * perYear) / net.length },
    baselines: Object.entries(baselines).map(([name, r]) => ({ name, ...performance(r, perYear), comparison: compare(r) })),
    settings: { metric, train, validation, test, lag, costBps, slippageBps, perYear, seed, replicates, block },
  }
}
