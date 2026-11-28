import { SQRT_2_OVER_PI, zeta } from '../math/special.js'
import { isCompleted } from './extract.js'

export const NORMALIZATIONS = {
  brownianCorrected: 'Brownian, sampling-corrected: X = √(2/π)·(M + 1.165σ) / (σ√T)',
  brownian: 'Brownian, raw: X = √(2/π)·M / (σ√T)',
  duration: 'Duration-scaled: M / √QV (no reference law)',
  rms: 'Causal RMS: M / RMS of earlier values',
  mean: 'Sample mean: M / mean(M)',
  none: 'None: M in display units',
}

export const isBrownian = (mode) => mode === 'brownian' || mode === 'brownianCorrected'

// A random walk with step σ understates the maximum of the Brownian path it samples by
// −ζ(1/2)/√(2π) · σ ≈ 0.5826 σ on average (Chernoff 1965; Broadie, Glasserman & Kou 1997). A
// drawdown loses this once at the reference maximum and once at the trough.
export const SAMPLING_SHIFT = (-2 * zeta(0.5)) / Math.sqrt(2 * Math.PI)

/**
 * Whether Brownian scaling has a theoretical basis for this metric.
 *
 * For Brownian motion B, Lévy's theorem says max(B) − B is a reflecting Brownian motion, so log
 * drawdowns are Brownian excursions. Conditional on its length, an excursion of Brownian motion
 * with constant drift has the same law (the Girsanov density depends only on the length and the
 * end points), and a continuous martingale with volatility independent of its driving noise is
 * Brownian on the clock of its quadratic variation. Hence σ√T is measured as √QV over the
 * excursion. No comparable result covers the other metrics.
 */
export function brownianEligibility(metric, drawdownMode) {
  if (metric === 'drawdown') {
    return drawdownMode === 'historical'
      ? { eligible: true, reason: 'Log drawdown of a Brownian log price is a reflecting Brownian motion (Lévy). Holds only approximately here: daily sampling, jumps and leverage effects break the assumptions.' }
      : { eligible: false, reason: 'A trailing-window maximum can fall without a new high, so the process is not a reflecting Brownian motion.' }
  }
  return {
    eligible: false,
    reason: {
      growth: 'Growth rates are (smoothed) increments, not a path: raw log returns are near white noise, and smoothing yields a short-memory stationary process.',
      acceleration: 'Acceleration is a differenced, negatively autocorrelated sequence whose variance diverges as the sampling step shrinks.',
      maDeviation: 'Deviation from a moving average is mean-reverting (Ornstein–Uhlenbeck-like); only excursions much shorter than the window could look Brownian.',
      volDeviation: 'Volatility deviation is a bounded-below ratio built from overlapping windows; its increments are neither Gaussian nor independent.',
    }[metric],
  }
}

export const defaultNormalization = (metric, drawdownMode) =>
  brownianEligibility(metric, drawdownMode).eligible ? 'brownianCorrected' : 'rms'

// Root mean square of x about its zero baseline using indices < i (expanding, minimum 60)
export function priorRms(x, minimum = 60) {
  let squares = 0
  let n = 0
  return x.map((v) => {
    const out = n >= minimum ? Math.sqrt(squares / n) : null
    if (v !== null) {
      squares += v * v
      n++
    }
    return out
  })
}

/**
 * Completed excursions with a normalized magnitude X. Excursions shorter than
 * `minObservations` observations are left out, because the maximum of a path seen at one or two
 * points says more about sampling than about the process.
 */
export function normalizeExcursions(excursions, { metric, mode, drawdownMode, x, minObservations = 5 }) {
  if (isBrownian(mode) && !brownianEligibility(metric, drawdownMode).eligible) {
    throw new Error(`Brownian scaling is not justified for ${metric}`)
  }
  const used = excursions.filter((e) =>
    isCompleted(e) && e.observations >= minObservations && e.endReason !== 'window-expiry')
  const rms = mode === 'rms' ? priorRms(x) : null
  const average = mode === 'mean' ? used.reduce((s, e) => s + e.maxAbs, 0) / used.length : null
  const out = []
  for (const e of used) {
    const M = e.metric === 'drawdown' ? e.maxAbsLog : e.maxAbs
    const root = Math.sqrt(e.quadraticVariation)
    let X
    if (mode === 'brownian') X = root > 0 ? (SQRT_2_OVER_PI * M) / root : null
    else if (mode === 'brownianCorrected') X = root > 0 ? (SQRT_2_OVER_PI * (M + SAMPLING_SHIFT * e.incrementSd)) / root : null
    else if (mode === 'duration') X = root > 0 ? M / root : null
    else if (mode === 'rms') X = rms[e.first - 1] > 0 ? e.maxAbs / rms[e.first - 1] : null
    else if (mode === 'mean') X = e.maxAbs / average
    else X = e.maxAbs
    if (X !== null && Number.isFinite(X)) out.push({ ...e, X })
  }
  return out
}
