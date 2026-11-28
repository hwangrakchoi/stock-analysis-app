// Reproducible command-line experiment:
//   node scripts/run-experiment.mjs [--dataset spy_data] [--model garch] [--reps 299] [--seed 1]
//                                   [--split 0.6] [--evaluate out|full] [--train split|full] [--out results.json]
import { readFileSync, writeFileSync } from 'node:fs'
import { ingest, parseDataset, defaultBasis, toSeries } from '../src/data/ingest.js'
import { DEFAULT_CONFIG, analysisModes } from '../src/finance/config.js'
import { METRICS } from '../src/finance/indicators.js'
import { defaultNormalization } from '../src/excursions/normalize.js'
import { runBenchmark } from '../src/research/benchmark.js'
import { walkForward } from '../src/research/backtest.js'
import { validateConditional } from '../src/research/conditional.js'
import { analyzeMetric } from '../src/research/pipeline.js'
import { CALENDARS } from '../src/data/calendar.js'
import { makeRng } from '../src/math/random.js'
import { syntheticSeries } from '../src/models/models.js'
import { holm, quantileSorted } from '../src/math/stats.js'

const argv = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`)
  return i < 0 ? fallback : argv[i + 1]
}
const dataDir = new URL('../public/data/', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('manifest.json', dataDir), 'utf8'))
const id = arg('dataset', manifest.datasets[0].id)
const entry = manifest.datasets.find((d) => d.id === id)
if (!entry) throw new Error(`Unknown dataset "${id}"`)
const data = ingest(parseDataset(readFileSync(new URL(entry.file, dataDir), 'utf8'), entry.format), { calendar: entry.calendar })
const basis = arg('basis', defaultBasis(data.report, entry.adjustment))
const config = { ...DEFAULT_CONFIG }
const series = toSeries(data, basis, config.gapPolicy)
const n = series.price.length
const split = Math.floor(n * Number(arg('split', 0.6)))
const train = [0, arg('train', 'split') === 'full' ? n : split]
const evaluate = arg('evaluate', 'out') === 'full' ? [0, n] : [split, n]
const replicates = Number(arg('reps', 299))
const seed = Number(arg('seed', 1))
const models = arg('model', 'gbm,garch,garcht').split(',')
const f = (v, d = 3) => (v === null || v === undefined ? '–' : v.toFixed(d))

console.log(`${entry.symbol} ${basis}; ${n} rows; train ${series.dates[0]}…${series.dates[train[1] - 1]}; evaluate ${series.dates[evaluate[0]]}…${series.dates[n - 1]}; B=${replicates}, seed=${seed}`)
const results = { dataset: entry, basis, config, train, evaluate, benchmarks: [], conditional: [], backtests: [] }
for (const modelType of models) {
  for (const metric of METRICS) {
    const normalization = defaultNormalization(metric, analysisModes(config).drawdown)
    results.benchmarks.push(runBenchmark({ series, config, metric, modelType, train, evaluate, replicates, seed, normalization, minObservations: 5 }))
  }
}
const ps = results.benchmarks.map((r) => r.globalMomentP)
// Holm over the joint moment tests that met the sample-size requirements
const tested = ps.map((p, i) => [p, i]).filter(([p]) => p !== null)
const adjusted = ps.map(() => null)
holm(tested.map(([p]) => p)).forEach((p, k) => (adjusted[tested[k][1]] = p))
results.benchmarks.forEach((r, i) => {
  r.globalMomentPHolm = adjusted[i]
  const m = (s) => r.moments.find((row) => row.s === s)
  console.log(`${r.model.type.padEnd(8)}${r.settings.metric.padEnd(13)}${r.settings.normalization.padEnd(9)} N=${r.n} (model ${f(r.counts.lo, 0)}–${f(r.counts.hi, 0)}, p=${f(r.counts.p)})  ratio s=2 ${f(m(2).ratio)} s=4 ${f(m(4).ratio)}  global p=${f(r.globalMomentP)} Holm=${f(adjusted[i])}  KS p: X ${f(r.ksMagnitude?.p)} T ${f(r.ksDuration?.p)}`)
})
console.log('Models:', JSON.stringify(models.map((m) => results.benchmarks.find((r) => r.settings.modelType === m).model)))
for (const metric of METRICS) {
  const normalization = 'none'
  const { excursions } = analyzeMetric(series, config, metric, { normalization })
  const v = validateConditional(excursions, { k: 5, from: split, seed })
  // Control: the same check on GBM paths. Skill there comes from the geometry of the metric.
  const gbm = results.benchmarks.find((r) => r.settings.modelType === 'gbm')?.model ?? null
  const control = gbm && v.sufficient ? Array.from({ length: 40 }, (_, b) => {
    const s = syntheticSeries(gbm, series, makeRng(seed, 1e6 + b))
    return validateConditional(analyzeMetric(s, config, metric, { normalization }).excursions, { k: 5, from: split, replicates: 1 }).skill
  }).filter(Number.isFinite).sort((a, b) => a - b) : []
  results.conditional.push({ metric, ...v, gbmControl: control })
  console.log(`conditional ${metric.padEnd(13)} ${v.sufficient ? `Brier ${f(v.model, 4)} vs ${f(v.base, 4)}; skill ${f(v.skill)} [${f(v.skillLo)}, ${f(v.skillHi)}], ${v.clusters} excursions; GBM control median ${f(quantileSorted(control, 0.5))} [${f(quantileSorted(control, 0.025))}, ${f(quantileSorted(control, 0.975))}]` : 'insufficient data'}`)
}
for (const metric of METRICS) {
  const b = walkForward({ series, config, metric, seed, perYear: CALENDARS[entry.calendar].sessionsPerYear })
  results.backtests.push(b)
  if (!b.sufficient) console.log(`backtest ${metric}: ${b.reason}`)
  else console.log(`backtest ${metric.padEnd(13)} ${b.from}…${b.to} CAGR ${f(b.strategy.cagr)} Sharpe ${f(b.strategy.sharpe)} exp ${f(b.strategy.exposure, 2)} | ${b.baselines.map((x) => `${x.name}: Sharpe ${f(x.sharpe)}, Δ ${f(x.comparison.sharpeDifference)} [${x.comparison.sharpeCi.map((c) => f(c)).join(', ')}]`).join(' | ')}`)
}
const out = arg('out', null)
if (out) writeFileSync(out, JSON.stringify(results, null, 1))
