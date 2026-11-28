import { twoXi } from '../math/special.js'
import { sorted, quantileSorted, sum } from '../math/stats.js'
import { makeRng } from '../math/random.js'

export const S_GRID = Array.from({ length: 15 }, (_, i) => 1.5 + i * 0.25)

// μ̂(s) = (1/N) Σ X_i^s
export function moment(xs, s) {
  if (!xs.length) return NaN
  let total = 0
  for (const x of xs) total += x ** s
  return total / xs.length
}

// Share of Σ X^s contributed by the single largest value: above roughly a quarter the moment
// is essentially one observation.
export function topShare(xs, s) {
  const powers = xs.map((x) => x ** s)
  return powers.length ? Math.max(...powers) / sum(powers) : NaN
}

export const spectrum = (xs, grid = S_GRID) =>
  grid.map((s) => ({ s, moment: moment(xs, s), topShare: topShare(xs, s), reference: twoXi(s) }))

// Stationary bootstrap (Politis & Romano 1994): blocks of geometric length, circular
export function stationaryIndices(n, meanBlock, rng, length = n) {
  const out = new Int32Array(length)
  let k = 0
  for (let i = 0; i < length; i++) {
    k = i === 0 || rng.uniform() < 1 / meanBlock ? rng.int(n) : (k + 1) % n
    out[i] = k
  }
  return out
}

export const defaultBlock = (n) => Math.max(2, Math.ceil(n ** (1 / 3)))

// Percentile intervals for the moments and quantiles of a time-ordered, dependent sample
export function bootstrapIntervals(xs, { grid = S_GRID, probabilities = [], block, replicates = 1000, seed = 1, level = 0.95 }) {
  const rng = makeRng(seed, 7919)
  const L = block ?? defaultBlock(xs.length)
  const moments = grid.map(() => new Float64Array(replicates))
  const quantiles = probabilities.map(() => new Float64Array(replicates))
  for (let b = 0; b < replicates; b++) {
    const sample = Array.from(stationaryIndices(xs.length, L, rng), (i) => xs[i])
    grid.forEach((s, k) => (moments[k][b] = moment(sample, s)))
    if (probabilities.length) {
      const ys = sorted(sample)
      probabilities.forEach((p, k) => (quantiles[k][b] = quantileSorted(ys, p)))
    }
  }
  const interval = (values) => {
    values.sort()
    return { lo: quantileSorted(values, (1 - level) / 2), hi: quantileSorted(values, (1 + level) / 2) }
  }
  return { block: L, replicates, level, moments: moments.map(interval), quantiles: quantiles.map(interval) }
}
