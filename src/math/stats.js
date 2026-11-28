export function sum(xs) {
  let total = 0
  for (const x of xs) total += x
  return total
}
export const mean = (xs) => (xs.length ? sum(xs) / xs.length : NaN)

// Sample variance / standard deviation (n − 1); NaN below two observations
export function variance(xs) {
  if (xs.length < 2) return NaN
  const m = mean(xs)
  let total = 0
  for (const x of xs) total += (x - m) ** 2
  return total / (xs.length - 1)
}
export const stdev = (xs) => Math.sqrt(variance(xs))

export const sorted = (xs) => Float64Array.from(xs).sort()

// Type-7 quantile of an already sorted array
export function quantileSorted(ys, p) {
  if (!ys.length) return NaN
  const h = (ys.length - 1) * p
  const lo = Math.floor(h)
  const hi = Math.min(lo + 1, ys.length - 1)
  return ys[lo] + (h - lo) * (ys[hi] - ys[lo])
}
export const quantile = (xs, p) => quantileSorted(sorted(xs), p)

// Empirical CDF of a sorted array at x: share of values ≤ x
export function ecdfAt(ys, x) {
  let lo = 0
  let hi = ys.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (ys[mid] <= x) lo = mid + 1
    else hi = mid
  }
  return lo / ys.length
}

// Two-sample Kolmogorov–Smirnov distance between sorted arrays
export function ksDistance(a, b) {
  let i = 0
  let j = 0
  let d = 0
  while (i < a.length && j < b.length) {
    const x = Math.min(a[i], b[j])
    while (i < a.length && a[i] <= x) i++
    while (j < b.length && b[j] <= x) j++
    d = Math.max(d, Math.abs(i / a.length - j / b.length))
  }
  return d
}

export function summarize(xs) {
  const ys = sorted(xs)
  return {
    n: ys.length,
    mean: ys.length ? mean(ys) : NaN,
    sd: stdev(ys),
    min: ys.length ? ys[0] : NaN,
    q05: quantileSorted(ys, 0.05),
    q25: quantileSorted(ys, 0.25),
    median: quantileSorted(ys, 0.5),
    q75: quantileSorted(ys, 0.75),
    q95: quantileSorted(ys, 0.95),
    max: ys.length ? ys[ys.length - 1] : NaN,
  }
}

// Holm step-down adjusted p-values (family-wise error control, any dependence)
export function holm(ps) {
  const order = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0])
  const out = new Array(ps.length)
  let running = 0
  order.forEach(([p, i], k) => {
    running = Math.max(running, Math.min(1, p * (ps.length - k)))
    out[i] = running
  })
  return out
}

// Wilson score interval for a proportion
export function wilson(k, n, z = 1.959963984540054) {
  if (!n) return { p: NaN, lo: NaN, hi: NaN }
  const p = k / n
  const d = 1 + (z * z) / n
  const c = (p + (z * z) / (2 * n)) / d
  const h = (z / d) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))
  return { p, lo: Math.max(0, c - h), hi: Math.min(1, c + h) }
}

// Lag-k sample autocorrelation
export function autocorrelation(xs, lag = 1) {
  if (xs.length <= lag + 1) return NaN
  const m = mean(xs)
  let num = 0
  let den = 0
  for (let i = 0; i < xs.length; i++) {
    den += (xs[i] - m) ** 2
    if (i >= lag) num += (xs[i] - m) * (xs[i - lag] - m)
  }
  return den ? num / den : NaN
}
