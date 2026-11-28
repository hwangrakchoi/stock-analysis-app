import { logGamma } from '../math/special.js'
import { mean, variance } from '../math/stats.js'
import { nelderMead } from '../math/optimize.js'
import { stationaryIndices } from '../stats/moments.js'

// All models describe log returns per session.

export const MODELS = {
  gbm: 'Geometric Brownian motion (constant volatility)',
  garch: 'GARCH(1,1), Gaussian innovations',
  garcht: 'GARCH(1,1), Student-t innovations',
  bootstrap: 'Stationary bootstrap of training returns',
}

/** Log-likelihood of GARCH(1,1) for demeaned returns, with h₀ = sample variance */
export function garchLogLik(e, { omega, alpha, beta, nu }, h0) {
  let h = h0
  let ll = 0
  const c = nu ? logGamma((nu + 1) / 2) - logGamma(nu / 2) - 0.5 * Math.log(Math.PI * (nu - 2)) : -0.5 * Math.log(2 * Math.PI)
  for (let t = 0; t < e.length; t++) {
    if (t) h = omega + alpha * e[t - 1] * e[t - 1] + beta * h
    const z2 = (e[t] * e[t]) / h
    ll += c - 0.5 * Math.log(h) - (nu ? ((nu + 1) / 2) * Math.log1p(z2 / (nu - 2)) : 0.5 * z2)
  }
  return ll
}

const logistic = (x) => 1 / (1 + Math.exp(-x))

export function fitGarch(returns, student = false) {
  const mu = mean(returns)
  const scale = Math.sqrt(variance(returns))
  const e = returns.map((r) => (r - mu) / scale) // unit variance for conditioning
  const unpack = (p) => {
    const persistence = Math.min(logistic(p[1]), 0.9999)
    const share = logistic(p[2])
    return {
      omega: Math.exp(Math.max(-30, Math.min(5, p[0]))),
      alpha: persistence * share,
      beta: persistence * (1 - share),
      nu: student ? Math.min(2.05 + Math.exp(p[3]), 200) : null,
    }
  }
  const objective = (p) => {
    const ll = garchLogLik(e, unpack(p), 1)
    return Number.isFinite(ll) ? -ll : 1e12
  }
  const start = [Math.log(0.02), 3.5, -2.4, ...(student ? [Math.log(5)] : [])]
  const fit = nelderMead(objective, start)
  const p = unpack(fit.x)
  const persistence = p.alpha + p.beta
  return {
    type: student ? 'garcht' : 'garch',
    n: returns.length,
    mu,
    omega: p.omega * scale * scale,
    alpha: p.alpha,
    beta: p.beta,
    nu: p.nu,
    persistence,
    unconditionalSd: scale * Math.sqrt(p.omega / (1 - persistence)),
    logLik: -fit.f - returns.length * Math.log(scale),
    converged: fit.converged,
  }
}

export function calibrate(type, returns) {
  const clean = returns.filter((r) => r !== null)
  if (clean.length < 250) throw new Error(`Calibration needs at least 250 returns; the training period has ${clean.length}`)
  if (type === 'gbm') {
    const v = variance(clean)
    const m = mean(clean)
    return {
      type, n: clean.length, mu: m, sigma: Math.sqrt(v),
      logLik: clean.reduce((ll, r) => ll - 0.5 * Math.log(2 * Math.PI * v) - (r - m) ** 2 / (2 * v), 0),
    }
  }
  if (type === 'garch' || type === 'garcht') return fitGarch(clean, type === 'garcht')
  if (type === 'bootstrap') return { type, n: clean.length, block: 21, returns: clean }
  throw new Error(`Unknown model "${type}"`)
}

export function simulateReturns(model, length, rng) {
  if (model.type === 'gbm') return Float64Array.from({ length }, () => model.mu + model.sigma * rng.normal())
  if (model.type === 'bootstrap') {
    return Float64Array.from(stationaryIndices(model.returns.length, model.block, rng, length), (i) => model.returns[i])
  }
  const { mu, omega, alpha, beta, nu } = model
  const out = new Float64Array(length)
  let h = omega / (1 - alpha - beta)
  for (let t = -1000; t < length; t++) {
    const e = Math.sqrt(h) * (nu ? rng.standardT(nu) : rng.normal())
    if (t >= 0) out[t] = mu + e
    h = omega + alpha * e * e + beta * h
  }
  return out
}

// A synthetic series on the same dates, with the same missing observations and breaks
export function syntheticSeries(model, series, rng) {
  const steps = simulateReturns(model, series.price.length, rng)
  let logPrice = Math.log(series.price.find((p) => p !== null))
  return {
    dates: series.dates,
    gapBefore: series.gapBefore,
    price: series.price.map((p, i) => {
      if (i) logPrice += steps[i]
      return p === null ? null : Math.exp(logPrice)
    }),
  }
}

// Standard Brownian excursion (Vervaat transform of a bridge), used to validate the pipeline.
// The bridge minimum and the maximum are both sampled with the exact within-step law.
export function brownianExcursionMax(steps, rng) {
  const dt = 1 / steps
  const w = new Float64Array(steps + 1)
  for (let i = 1; i <= steps; i++) w[i] = w[i - 1] + rng.normal() * Math.sqrt(dt)
  let lo = 0
  let hi = 0
  let prev = 0
  for (let i = 1; i <= steps; i++) {
    const b = w[i] - (i / steps) * w[steps]
    const d2 = (b - prev) ** 2
    hi = Math.max(hi, 0.5 * (prev + b + Math.sqrt(d2 - 2 * dt * Math.log(rng.uniform()))))
    lo = Math.min(lo, 0.5 * (prev + b - Math.sqrt(d2 - 2 * dt * Math.log(rng.uniform()))))
    prev = b
  }
  return hi - lo // the excursion maximum equals the range of the bridge
}
