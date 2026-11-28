import { dollars, signed } from './format.js'

export const METRIC_LABELS = {
  growth: 'Growth rate',
  acceleration: 'Acceleration rate',
  maDeviation: 'Moving average deviation',
  drawdown: 'Drawdown',
  volDeviation: 'Volatility deviation',
}
export const METRIC_UNITS = { growth: '%', acceleration: 'pp', maDeviation: '%', drawdown: '%', volDeviation: '%' }

const smoothing = (method, window) => (method === 'none' || window === 1 ? '' : `, ${window}-session ${method.toUpperCase()}`)

// The six dashboard charts, described by the active configuration
export function chartDefinitions(config, basis, symbol) {
  const log = config.returnType === 'log'
  const change = log ? 'log return' : 'change in price'
  return [
    { key: 'price', title: `${symbol} price`, unit: basis === 'adjusted' ? 'Daily close adjusted for distributions (not a quoted price)' : 'Daily close, as quoted', type: 'line', format: dollars, tick: (v) => `$${v}` },
    { key: 'growth', title: METRIC_LABELS.growth, unit: `Daily ${change}${smoothing(config.growthMethod, config.growthWindow)}, %`, type: 'bar', format: signed('%') },
    { key: 'acceleration', title: METRIC_LABELS.acceleration, unit: `Daily change in growth rate${smoothing(config.accelMethod, config.accelWindow)}, percentage points`, type: 'bar', format: signed(' pp') },
    { key: 'maDeviation', title: METRIC_LABELS.maDeviation, unit: `${log ? 'Log of price ÷' : 'Price vs.'} ${config.maWindow}-session ${config.maMethod.toUpperCase()}, %`, type: 'bar', format: signed('%') },
    { key: 'drawdown', title: METRIC_LABELS.drawdown, unit: {
      historical: 'Decline from the highest price in all available history, %',
      trailing: `Decline from the highest price of the last ${config.drawdownWindow} sessions, %`,
      selected: 'Decline from the highest price so far in the visible range, %. Display only; excursions use full history.',
    }[config.drawdownMode], type: 'area', format: signed('%') },
    { key: 'volDeviation', title: METRIC_LABELS.volDeviation, unit: {
      expanding: `${config.volWindow}-session volatility vs. its average over all earlier sessions, %`,
      trailing: `${config.volWindow}-session volatility vs. its average over the previous ${config.volReferenceWindow} sessions, %`,
      retrospective: `${config.volWindow}-session volatility vs. its average over the whole visible range, %. Retrospective (looks ahead); excursions use the expanding baseline.`,
    }[config.volReference], type: 'bar', format: signed('%', 1) },
  ]
}
