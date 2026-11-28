import { runBenchmark } from '../research/benchmark.js'
import { walkForward } from '../research/backtest.js'
import { bootstrapIntervals } from '../stats/moments.js'
import { validateConditional } from '../research/conditional.js'

const TASKS = {
  benchmark: runBenchmark,
  backtest: walkForward,
  bootstrap: ({ xs, ...options }) => bootstrapIntervals(xs, options),
  validate: ({ excursions, ...options }) => validateConditional(excursions, options),
}

self.onmessage = ({ data: { id, task, payload } }) => {
  try {
    const result = TASKS[task](payload, (progress) => self.postMessage({ id, progress }))
    self.postMessage({ id, result })
  } catch (error) {
    self.postMessage({ id, error: error.message })
  }
}
