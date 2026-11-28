// Special functions. Lanczos gamma and Euler–Maclaurin zeta are ported from the author's
// excursion-app project (src/App.tsx) and independently validated in tests/special.test.js.

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012,
  9.9843695780195716e-6, 1.5056327351493116e-7,
]

// ln Γ(z) for z > 0
export function logGamma(z) {
  if (!(z > 0)) throw new RangeError('logGamma requires z > 0')
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z)
  const zm1 = z - 1
  let x = LANCZOS[0]
  for (let i = 1; i < LANCZOS.length; i++) x += LANCZOS[i] / (zm1 + i)
  const t = zm1 + 7.5
  return 0.5 * Math.log(2 * Math.PI) + (zm1 + 0.5) * Math.log(t) - t + Math.log(x)
}

export const gamma = (z) => Math.exp(logGamma(z))

// Even Bernoulli numbers B_2 … B_14
const BERNOULLI = [1 / 6, -1 / 30, 1 / 42, -1 / 30, 5 / 66, -691 / 2730, 7 / 6]

// Riemann ζ(s) for real s > 0, s ≠ 1 (Euler–Maclaurin continuation)
export function zeta(s) {
  if (!(s > 0) || s === 1) throw new RangeError('zeta requires s > 0, s ≠ 1')
  const N = 16
  let sum = 0
  for (let n = 1; n < N; n++) sum += n ** -s
  const p = N ** -s
  sum += (N * p) / (s - 1) + 0.5 * p
  let coefficient = s / 2
  let power = p / N
  for (let k = 0; k < BERNOULLI.length; k++) {
    if (k > 0) {
      const twoK = 2 * (k + 1)
      coefficient *= ((s + twoK - 3) * (s + twoK - 2)) / ((twoK - 1) * twoK)
      power /= N * N
    }
    sum += BERNOULLI[k] * coefficient * power
  }
  return sum
}

// 2ξ(s) = s(s−1) π^(−s/2) Γ(s/2) ζ(s); removable singularity at s = 1 where 2ξ(1) = 1
export function twoXi(s) {
  if (Math.abs(s - 1) < 1e-7) return 1
  return s * (s - 1) * Math.exp(logGamma(s / 2) - (s / 2) * Math.log(Math.PI)) * zeta(s)
}
export const xi = (s) => twoXi(s) / 2

export const SQRT_2_OVER_PI = Math.sqrt(2 / Math.PI)

// CDF of the maximum of a standard Brownian excursion (Chung 1976, Kennedy 1976):
// P(M ≤ x) = 1 + 2 Σ (1 − 4n²x²) exp(−2n²x²)
// For small x the dual theta series converges faster:
// P(M ≤ x) = √(2) π^{5/2} x^{−3} Σ n² exp(−n²π²/(2x²))
export function excursionMaxCdf(x) {
  if (x <= 0) return 0
  let sum = 0
  if (x < 1) {
    for (let n = 1; n <= 12; n++) sum += n * n * Math.exp((-n * n * Math.PI ** 2) / (2 * x * x))
    return (Math.SQRT2 * Math.PI ** 2.5 * sum) / x ** 3
  }
  for (let n = 1; n <= 12; n++) {
    const a = 2 * n * n * x * x
    sum += (1 - 2 * a) * Math.exp(-a)
  }
  return Math.min(1, 1 + 2 * sum)
}

// CDF and quantile of X = √(2/π) M, whose moments are E[X^s] = 2ξ(s)
export const bpyCdf = (x) => excursionMaxCdf(x / SQRT_2_OVER_PI)
export function bpyQuantile(p) {
  let lo = 0
  let hi = 8
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2
    if (bpyCdf(mid) < p) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

// Mean of a standard Brownian excursion at u ∈ [0, 1]
export const meanExcursion = (u) => 2 * SQRT_2_OVER_PI * Math.sqrt(Math.max(0, u * (1 - u)))
