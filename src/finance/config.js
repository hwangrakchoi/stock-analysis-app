// Analytical configuration. All windows are counted in observations (trading sessions for
// daily data).
export const DEFAULT_CONFIG = {
  returnType: 'log',
  gapPolicy: 'break',
  growthMethod: 'sma',
  growthWindow: 5,
  accelMethod: 'none',
  accelWindow: 5,
  maMethod: 'sma',
  maWindow: 20,
  volWindow: 21,
  volReference: 'expanding', // expanding | trailing | retrospective (display only)
  volReferenceWindow: 252,
  drawdownMode: 'historical', // historical | trailing | selected (display only)
  drawdownWindow: 252,
  epsilon: 1e-12, // absolute tolerance for a value to count as on the baseline
}

// The definitions used by the dashboard before this module existed
export const LEGACY_CONFIG = {
  ...DEFAULT_CONFIG,
  returnType: 'simple',
  growthMethod: 'none',
  accelMethod: 'none',
  maWindow: 5,
  volWindow: 5,
  volReference: 'retrospective',
  drawdownMode: 'selected',
}

const clampInt = (v, lo, hi, fallback) => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) && v !== '' ? Math.min(hi, Math.max(lo, n)) : fallback
}
export const WINDOW_LIMITS = {
  growthWindow: [1, 252], accelWindow: [1, 252], maWindow: [2, 504], volWindow: [2, 504],
  volReferenceWindow: [2, 2520], drawdownWindow: [2, 2520],
}
export function sanitizeConfig(config) {
  const out = { ...DEFAULT_CONFIG, ...config }
  for (const [key, [lo, hi]] of Object.entries(WINDOW_LIMITS)) out[key] = clampInt(out[key], lo, hi, DEFAULT_CONFIG[key])
  return out
}

// Modes whose definition depends on the visible range are never used for excursions
export const analysisModes = (config) => ({
  drawdown: config.drawdownMode === 'selected' ? 'historical' : config.drawdownMode,
  volReference: config.volReference === 'retrospective' ? 'expanding' : config.volReference,
})
