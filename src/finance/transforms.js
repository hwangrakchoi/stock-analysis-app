// Causal transformations of a price series. Every function returns an array aligned with its
// input, null where there is not enough contiguous history. Element i depends only on
// elements ≤ i, except the two functions explicitly named "retrospective".
//
// `breaks[i]` is true when an observation is known to be missing between i−1 and i; no return
// or window is allowed to span it.

// Per-session return as a decimal fraction
export function returns(price, type = 'log', breaks = []) {
  return price.map((p, i) => {
    const q = i ? price[i - 1] : null
    if (p === null || q === null || breaks[i]) return null
    return type === 'log' ? Math.log(p / q) : p / q - 1
  })
}

// Length of the contiguous valid run ending at each index
function runLengths(values, breaks) {
  let run = 0
  return values.map((v, i) => {
    run = v === null ? 0 : breaks[i] ? 1 : run + 1
    return run
  })
}

// Trailing smoothing. Warm-up: window − 1 observations after every interruption.
// Mean lag of SMA and EMA (α = 2/(n+1)) is (n−1)/2 sessions; of WMA, (n−1)/3.
export function smooth(values, method, window, breaks = []) {
  if (method === 'none' || window === 1) return values.slice()
  const runs = runLengths(values, breaks)
  const out = new Array(values.length).fill(null)
  const alpha = 2 / (window + 1)
  for (let i = 0; i < values.length; i++) {
    if (runs[i] < window) continue
    if (method === 'ema' && runs[i] > window) {
      out[i] = out[i - 1] + alpha * (values[i] - out[i - 1])
      continue
    }
    let total = 0
    let weights = 0
    for (let k = 0; k < window; k++) {
      const w = method === 'wma' ? window - k : 1
      total += w * values[i - k]
      weights += w
    }
    out[i] = total / weights // SMA, WMA, or the SMA seed of an EMA
  }
  return out
}

export function difference(values, breaks = []) {
  return values.map((v, i) => {
    const prev = i ? values[i - 1] : null
    return v === null || prev === null || breaks[i] ? null : v - prev
  })
}

// Trailing sample standard deviation
export function rollingStdev(values, window, breaks = []) {
  const runs = runLengths(values, breaks)
  return values.map((_, i) => {
    if (runs[i] < window) return null
    let total = 0
    for (let k = 0; k < window; k++) total += values[i - k]
    const m = total / window
    let squares = 0
    for (let k = 0; k < window; k++) squares += (values[i - k] - m) ** 2
    return Math.sqrt(squares / (window - 1))
  })
}

// Deviation of the price from its trailing moving average (which includes the current price)
export function movingAverageDeviation(price, method, window, type, breaks = []) {
  const average = smooth(price, method, window, breaks)
  return price.map((p, i) => {
    if (p === null || average[i] === null) return null
    return type === 'log' ? Math.log(p / average[i]) : p / average[i] - 1
  })
}

/**
 * Volatility relative to a reference built only from values strictly before the observation.
 *  expanding: mean of every earlier value (at least `minimum`)
 *  trailing:  mean of the previous `minimum` values
 */
export function causalReferenceDeviation(values, mode, minimum) {
  const history = []
  let total = 0
  return values.map((v) => {
    let reference = null
    if (history.length >= minimum) {
      if (mode === 'expanding') reference = total / history.length
      else {
        let recent = 0
        for (let k = history.length - minimum; k < history.length; k++) recent += history[k]
        reference = recent / minimum
      }
    }
    if (v !== null) {
      history.push(v)
      total += v
    }
    return v === null || reference === null || reference === 0 ? null : v / reference - 1
  })
}

// RETROSPECTIVE. Compares each value with the mean of the whole supplied window, including
// later observations. Descriptive only.
export function retrospectiveDeviation(values) {
  const known = values.filter((v) => v !== null)
  const average = known.reduce((a, b) => a + b, 0) / known.length
  return values.map((v) => (v === null || !(average > 0) ? null : v / average - 1))
}

// Decline from the running maximum of all available history
export function historicalDrawdown(price) {
  let peak = 0
  return price.map((p) => {
    if (p === null) return null
    if (p > peak) peak = p
    return p / peak - 1
  })
}

// Decline from the maximum of the last `window` observations (including the current one)
export function trailingDrawdown(price, window) {
  const deque = [] // indices with decreasing prices
  return price.map((p, i) => {
    while (deque.length && deque[0] <= i - window) deque.shift()
    if (p === null) return null
    while (deque.length && price[deque.at(-1)] <= p) deque.pop()
    deque.push(i)
    return p / price[deque[0]] - 1
  })
}
