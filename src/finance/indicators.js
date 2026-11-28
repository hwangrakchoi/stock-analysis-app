import { analysisModes } from './config.js'
import * as T from './transforms.js'

export const METRICS = ['growth', 'acceleration', 'maDeviation', 'drawdown', 'volDeviation']
const percent = (values) => values.map((v) => (v === null ? null : v * 100))

/**
 * Causal indicators over the complete series, in display units (%, percentage points).
 * Nothing here knows about the visible date range.
 * `only` limits the work to one metric (used by the simulations).
 */
export function computeIndicators(series, config, only = null) {
  const { price, gapBefore: breaks } = series
  const modes = analysisModes(config)
  const want = (key) => only === null || only === key
  const ret = T.returns(price, config.returnType, breaks)
  const out = { price, returns: ret }
  // A break between i−1 and i already makes return i null, so returns carry their own breaks
  out.volatility = T.rollingStdev(ret, config.volWindow)
  if (want('growth') || want('acceleration')) {
    out.growth = percent(T.smooth(ret, config.growthMethod, config.growthWindow))
  }
  if (want('acceleration')) {
    out.acceleration = T.smooth(T.difference(out.growth), config.accelMethod, config.accelWindow)
  }
  if (want('maDeviation')) {
    out.maDeviation = percent(T.movingAverageDeviation(price, config.maMethod, config.maWindow, config.returnType, breaks))
  }
  if (want('drawdown')) {
    out.drawdown = percent(modes.drawdown === 'trailing'
      ? T.trailingDrawdown(price, config.drawdownWindow)
      : T.historicalDrawdown(price))
  }
  if (want('volDeviation')) {
    out.volDeviation = percent(T.causalReferenceDeviation(out.volatility, modes.volReference, config.volReferenceWindow))
  }
  return out
}

// Values shown for [from, to). Causal indicators are sliced; only the two modes labeled as
// range-dependent are recomputed from the visible range.
export function displayIndicators(indicators, config, from, to) {
  const slice = (values) => values.slice(from, to)
  const out = { price: slice(indicators.price) }
  for (const key of METRICS) out[key] = slice(indicators[key])
  if (config.drawdownMode === 'selected') out.drawdown = percent(T.historicalDrawdown(out.price))
  if (config.volReference === 'retrospective') out.volDeviation = percent(T.retrospectiveDeviation(slice(indicators.volatility)))
  return out
}
