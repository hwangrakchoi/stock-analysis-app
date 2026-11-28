import { returns } from '../finance/transforms.js'
import { makeRng } from '../math/random.js'
import { ksDistance, mean, quantileSorted, sorted, stdev } from '../math/stats.js'
import { calibrate, syntheticSeries } from '../models/models.js'
import { S_GRID, bootstrapIntervals, moment, topShare } from '../stats/moments.js'
import { twoXi } from '../math/special.js'
import { isBrownian } from '../excursions/normalize.js'
import { analyzeMetric } from './pipeline.js'

export const MIN_SAMPLE = 30
export const MIN_REPLICATES = 99
const PROBABILITIES = [0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95]

/**
 * Compare historical excursions with a calibrated stochastic model.
 *
 * Each replicate is a full synthetic price history on the historical dates, sent through
 * analyzeMetric with the same configuration, window and filters. The replicates give the
 * sampling distribution of every statistic under the model, including the effects of serial
 * dependence, overlapping windows, discrete sampling and censoring.
 *
 * P-values are Monte Carlo ranks (1 + #extreme)/(B + 1). Moments across s are tested jointly
 * with the max-|t| statistic, which controls the family-wise error across the grid. They are
 * conditional on the calibrated parameters (parameter uncertainty is not propagated).
 */
export function runBenchmark({ series, config, metric, modelType, train, evaluate, replicates, seed, normalization, minObservations, direction = 0, grid = S_GRID, block }, onProgress = () => {}) {
  const logReturns = returns(series.price, 'log', series.gapBefore)
  const model = calibrate(modelType, logReturns.slice(train[0], train[1]))
  const options = { normalization, minObservations, direction, from: evaluate[0], to: evaluate[1] }
  const summarizeRun = (s) => {
    const { normalized, inWindow } = analyzeMetric(s, config, metric, options)
    return {
      X: normalized.map((e) => e.X),
      T: normalized.map((e) => e.duration),
      total: inWindow.length,
    }
  }

  const observed = summarizeRun(series)
  const runs = []
  const allCounts = [] // every replicate, including those too sparse for moments
  let invalid = 0
  for (let b = 0; b < replicates; b++) {
    const run = summarizeRun(syntheticSeries(model, series, makeRng(seed, b)))
    allCounts.push(run.X.length)
    if (run.X.length < MIN_SAMPLE) invalid++
    else runs.push(run)
    if (b % 5 === 4) onProgress((b + 1) / replicates)
  }

  const warnings = []
  const n = observed.X.length
  const testable = n >= MIN_SAMPLE && runs.length >= MIN_REPLICATES && invalid <= replicates * 0.05
  if (n < MIN_SAMPLE) warnings.push(`Only ${n} qualifying historical excursions (at least ${MIN_SAMPLE} required): no p-values reported.`)
  if (runs.length < MIN_REPLICATES) warnings.push(`Only ${runs.length} usable replicates (at least ${MIN_REPLICATES} required): no p-values reported.`)
  if (invalid > replicates * 0.05) warnings.push(`${invalid} of ${replicates} replicates had fewer than ${MIN_SAMPLE} excursions: no p-values reported, since discarding them would bias the reference.`)
  const overlap = Math.max(train[0], evaluate[0]) < Math.min(train[1], evaluate[1])
  if (overlap) warnings.push('The training and evaluation periods overlap: the comparison is in-sample and p-values tend to be conservative.')
  if (model.converged === false) warnings.push('The GARCH likelihood optimizer did not meet its convergence tolerance.')
  if (model.persistence > 0.995) warnings.push(`GARCH persistence ${model.persistence.toFixed(4)} is near 1: simulated volatility mixes very slowly.`)

  // P(|t| as extreme) for a set of values; the observed value belongs to the pool, so ranks
  // are exchangeable under the null
  const rank = (value, pool) => (1 + pool.filter((v) => v >= value - 1e-12).length) / (pool.length + 1)
  const logs = runs.map((r) => grid.map((s) => Math.log(moment(r.X, s))))
  const observedLogs = grid.map((s) => Math.log(moment(observed.X, s)))
  const center = []
  const spread = []
  if (runs.length > 1) {
    grid.forEach((_, k) => {
      const pool = [...logs.map((l) => l[k]), ...(n ? [observedLogs[k]] : [])]
      center.push(mean(pool))
      spread.push(stdev(pool))
    })
  }
  const tOf = (l) => l.map((v, k) => (spread[k] > 0 ? Math.abs(v - center[k]) / spread[k] : 0))
  const replicateT = runs.length > 1 ? logs.map(tOf) : []
  const observedT = runs.length > 1 && n ? tOf(observedLogs) : []
  const maxT = replicateT.map((t) => Math.max(...t))

  const ci = n >= MIN_SAMPLE ? bootstrapIntervals(observed.X, { grid, probabilities: PROBABILITIES, seed, block }) : null

  const moments = grid.map((s, k) => {
    const values = sorted(runs.map((r) => moment(r.X, s)))
    const historical = moment(observed.X, s)
    const synthetic = quantileSorted(values, 0.5)
    return {
      s,
      historical,
      ci: ci?.moments[k] ?? null,
      topShare: topShare(observed.X, s),
      synthetic,
      syntheticLo: quantileSorted(values, 0.025),
      syntheticHi: quantileSorted(values, 0.975),
      ratio: historical / synthetic,
      difference: historical - synthetic,
      absoluteDifference: Math.abs(historical - synthetic),
      reference: isBrownian(normalization) ? twoXi(s) : null,
      ratioToReference: isBrownian(normalization) ? historical / twoXi(s) : null,
      pPointwise: testable ? rank(observedT[k], replicateT.map((t) => t[k])) : null,
      pAdjusted: testable ? rank(observedT[k], maxT) : null,
    }
  })
  const unstable = moments.filter((m) => m.topShare > 0.25)
  if (unstable.length) warnings.push(`For s ≥ ${unstable[0].s} a single excursion contributes over 25% of the historical moment; those estimates are fragile.`)

  const pooledX = sorted(runs.flatMap((r) => r.X))
  // The historical sample joins the pool so that it and the replicates are treated alike
  const ks = (key) => {
    if (!runs.length || !n) return null
    const pooled = sorted([...runs, observed].flatMap((r) => r[key]))
    const d = ksDistance(sorted(observed[key]), pooled)
    return { d, p: testable ? rank(d, runs.map((r) => ksDistance(sorted(r[key]), pooled))) : null }
  }
  const observedSorted = sorted(observed.X)
  const replicateSorted = runs.map((r) => sorted(r.X))
  const quantiles = PROBABILITIES.map((p, k) => {
    const values = sorted(replicateSorted.map((ys) => quantileSorted(ys, p)))
    return {
      p,
      historical: quantileSorted(observedSorted, p),
      ci: ci?.quantiles[k] ?? null,
      synthetic: quantileSorted(pooledX, p),
      syntheticLo: quantileSorted(values, 0.025),
      syntheticHi: quantileSorted(values, 0.975),
    }
  })
  const qq = Array.from({ length: Math.min(n, 99) }, (_, i) => {
    const p = (i + 0.5) / Math.min(n, 99)
    const values = sorted(replicateSorted.map((ys) => quantileSorted(ys, p)))
    return { p, x: quantileSorted(pooledX, p), y: quantileSorted(observedSorted, p), lo: quantileSorted(values, 0.025), hi: quantileSorted(values, 0.975) }
  })

  const counts = sorted(allCounts)
  // Two-sided Monte Carlo p-value for the number of qualifying excursions
  const atMost = allCounts.filter((c) => c <= n).length
  const atLeast = allCounts.filter((c) => c >= n).length
  const countP = allCounts.length >= MIN_REPLICATES ? Math.min(1, (2 * (1 + Math.min(atMost, atLeast))) / (allCounts.length + 1)) : null
  const modelOut = { ...model }
  delete modelOut.returns
  return {
    model: modelOut,
    n,
    counts: { historical: n, syntheticMedian: quantileSorted(counts, 0.5), lo: quantileSorted(counts, 0.025), hi: quantileSorted(counts, 0.975), p: countP },
    replicates,
    usable: runs.length,
    invalid,
    testable,
    overlap,
    moments,
    quantiles,
    qq,
    globalMomentP: testable ? rank(Math.max(...observedT), maxT) : null,
    ksMagnitude: ks('X'),
    ksDuration: ks('T'),
    bootstrap: ci && { block: ci.block, replicates: ci.replicates, level: ci.level },
    warnings,
    settings: { metric, modelType, train, evaluate, replicates, seed, normalization, minObservations, direction, grid },
  }
}
