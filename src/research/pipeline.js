import { computeIndicators } from '../finance/indicators.js'
import { analysisModes, sanitizeConfig } from '../finance/config.js'
import { extractExcursions } from '../excursions/extract.js'
import { normalizeExcursions } from '../excursions/normalize.js'

/**
 * The single analytical path for historical and synthetic prices alike:
 * prices → indicators → excursions → normalized completed excursions.
 */
export function analyzeMetric(series, rawConfig, metric, { normalization, minObservations = 5, from = 0, to = Infinity, direction = 0 }) {
  const config = sanitizeConfig(rawConfig)
  const indicators = computeIndicators(series, config, metric)
  const all = extractExcursions(metric, series, indicators, config)
  // The evaluation window selects excursions by their first observation; it never redefines them
  const inWindow = all.filter((e) => e.first >= from && e.first < to && (!direction || e.direction === direction))
  const normalized = normalizeExcursions(inWindow, {
    metric, mode: normalization, drawdownMode: analysisModes(config).drawdown, x: indicators[metric], minObservations,
  })
  return { indicators, excursions: all, inWindow, normalized }
}
