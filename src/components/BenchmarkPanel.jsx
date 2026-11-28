import { useMemo, useState } from 'react'
import { MODELS } from '../models/models.js'
import { MIN_REPLICATES, MIN_SAMPLE } from '../research/benchmark.js'
import { holm } from '../math/stats.js'
import { downloadCsv, downloadJson, metadata } from '../export/export.js'
import { METRIC_LABELS } from './charts.js'
import { DateField, NumberField, Select, Table, Warnings } from './Controls.jsx'
import { Plot } from './Plot.jsx'
import { interval, number } from './format.js'
import { useNormalization } from './useNormalization.js'
import { useTask } from './useTask.js'

const PARAMETERS = { mu: 'μ', sigma: 'σ', omega: 'ω', alpha: 'α', beta: 'β', nu: 'ν', persistence: 'α+β', unconditionalSd: 'unconditional σ', n: 'training returns', logLik: 'log-likelihood', block: 'mean block' }

export function BenchmarkPanel({ data, basis, config, series, metric, setMetric, tests, setTests, context }) {
  const n = series.price.length
  const { dates } = series
  const [modelType, setModel] = useState('gbm')
  const [trainFrom, setTrainFrom] = useState(dates[0])
  const [trainTo, setTrainTo] = useState(dates[Math.floor(n * 0.6)])
  const [evaluation, setEvaluation] = useState('after')
  const [replicates, setReplicates] = useState(299)
  const [seed, setSeed] = useState(1)
  const [minObservations, setMin] = useState(5)
  const normalization = useNormalization(metric, config)
  const indexOf = (date) => {
    const i = dates.findIndex((d) => d >= date)
    return i < 0 ? n : i
  }
  const train = [indexOf(trainFrom), Math.min(n, indexOf(trainTo) + 1)]
  const evaluate = evaluation === 'after' ? [train[1], n] : [0, n]
  const key = JSON.stringify([context, metric, modelType, train, evaluate, replicates, seed, minObservations, normalization.value])
  const task = useTask(key)
  const r = task.result
  const start = () => task.run('benchmark', { series, config, metric, modelType, train, evaluate, replicates, seed, normalization: normalization.value, minObservations }, (result) => {
    if (result.globalMomentP !== null) {
      setTests((list) => [...list.filter((t) => t.key !== key), { key, label: `${data.entry.symbol} · ${METRIC_LABELS[metric]} · ${modelType}`, p: result.globalMomentP }])
    }
  })
  const adjusted = holm(tests.map((t) => t.p))

  const plots = useMemo(() => r && {
    spectrum: [
      { name: 'Model, 95% of replicates', color: 2, kind: 'band', points: r.moments.map((m) => ({ x: m.s, lo: m.syntheticLo, hi: m.syntheticHi })) },
      { name: 'Model median', color: 2, kind: 'line', points: r.moments.map((m) => ({ x: m.s, y: m.synthetic })) },
      { name: 'Historical', color: 1, kind: 'dots', points: r.moments.map((m) => ({ x: m.s, y: m.historical })) },
      ...(r.moments[0].reference !== null ? [{ name: '2ξ(s)', color: 3, kind: 'line', dash: true, points: r.moments.map((m) => ({ x: m.s, y: m.reference })) }] : []),
    ],
    ratio: [
      { name: 'Historical ÷ model median', color: 1, kind: 'dots', points: r.moments.map((m) => ({ x: m.s, y: m.ratio })) },
      { name: 'Model, 95% of replicates', color: 2, kind: 'band', points: r.moments.map((m) => ({ x: m.s, lo: m.syntheticLo / m.synthetic, hi: m.syntheticHi / m.synthetic })) },
    ],
    qq: [
      { name: 'Model, 95% of replicates', color: 2, kind: 'band', points: r.qq.map((q) => ({ x: q.x, lo: q.lo, hi: q.hi })) },
      { name: 'Equality', color: 'muted', kind: 'line', dash: true, points: r.qq.map((q) => ({ x: q.x, y: q.x })) },
      { name: 'Historical', color: 1, kind: 'dots', points: r.qq.map((q) => ({ x: q.x, y: q.y })) },
    ],
  }, [r])
  const name = `${data.entry.id}-${metric}-${modelType}-benchmark`

  return (
    <>
      <div className="toolbar">
        <Select label="Metric" value={metric} options={METRIC_LABELS} onChange={setMetric} />
        <Select label="Model" value={modelType} options={MODELS} onChange={setModel} />
        <DateField label="Train from" value={trainFrom} min={dates[0]} max={trainTo} onChange={setTrainFrom} />
        <DateField label="to" value={trainTo} min={trainFrom} max={dates[n - 1]} onChange={setTrainTo} />
        <Select label="Evaluate" value={evaluation} options={{ after: 'After training', full: 'All history' }} onChange={setEvaluation} />
        <Select label="Normalization" value={normalization.value} options={normalization.options} onChange={normalization.setChoice} />
        <NumberField label="Min. observations" value={minObservations} min={1} max={500} onCommit={setMin} />
        <NumberField label="Replicates" value={replicates} min={20} max={5000} onCommit={setReplicates} />
        <NumberField label="Seed" value={seed} min={0} max={2147483647} onCommit={setSeed} />
        {task.running
          ? <button type="button" onClick={task.cancel}>Cancel</button>
          : <button type="button" className="primary" onClick={start} disabled={train[1] - train[0] < 251 || evaluate[0] >= n}>Run benchmark</button>}
      </div>
      <p className="hint">Each replicate is a full synthetic price history on the historical dates, sent through the same code as the real prices. The model is fitted to the training period only. P-values test the fitted model as a whole, conditional on its estimated parameters; they need at least {MIN_SAMPLE} excursions and {MIN_REPLICATES} replicates. A rejection says this model does not reproduce these statistics. It does not say prices are predictable.</p>
      {task.running && <progress value={task.progress} max="1" aria-label="Benchmark progress" />}
      {task.error && <p role="alert">Benchmark failed: {task.error}</p>}
      {r && (
        <>
          <Warnings items={r.warnings} />
          <section className="card details">
            <header><div><h2>Result</h2><p>{dates[train[0]]} – {dates[train[1] - 1]} training; excursions starting {dates[evaluate[0]]} – {dates[n - 1]}</p></div>
              <div className="actions">
                <button type="button" onClick={() => downloadCsv(name, r.moments.map((m) => ({ ...m, ciLo: m.ci?.lo, ciHi: m.ci?.hi, ci: null })))}>CSV</button>
                <button type="button" onClick={() => downloadJson(name, { metadata: metadata(data, basis, config, { settings: r.settings, trainDates: [dates[train[0]], dates[train[1] - 1]] }), result: r })}>JSON</button>
              </div>
            </header>
            <dl>
              <div><dt>Historical excursions</dt><dd>{r.n}</dd></div>
              <div><dt>Model excursions (95%)</dt><dd>{number(r.counts.syntheticMedian, 0)} {interval(r.counts.lo, r.counts.hi, (v) => number(v, 0))} (p {number(r.counts.p)})</dd></div>
              <div><dt>Moments, joint p</dt><dd>{number(r.globalMomentP)}</dd></div>
              <div><dt>Magnitude KS distance</dt><dd>{number(r.ksMagnitude?.d)} (p {number(r.ksMagnitude?.p)})</dd></div>
              <div><dt>Duration KS distance</dt><dd>{number(r.ksDuration?.d)} (p {number(r.ksDuration?.p)})</dd></div>
              {Object.entries(PARAMETERS).filter(([k]) => r.model[k] !== null && r.model[k] !== undefined).map(([k, label]) => <div key={k}><dt>{label}</dt><dd>{Math.abs(r.model[k]) < 0.001 ? r.model[k].toExponential(3) : number(r.model[k], k === 'n' ? 0 : 4)}</dd></div>)}
            </dl>
          </section>
          <div className="grid-2">
            <Plot title="Moment spectrum" note="Historical and model excursions" series={plots.spectrum} xLabel="Exponent s" yLabel="Moment" />
            <Plot title="Moment ratio" note="1 means equal" series={plots.ratio} xLabel="Exponent s" yLabel="Ratio" marker={null} />
            <Plot title="Q–Q plot" note="Historical against pooled model quantiles" series={plots.qq} xLabel="Model quantile" yLabel="Historical quantile" />
          </div>
          <Table caption="Moments" head={['s', 'Historical', '95% block bootstrap', 'Model median', 'Model 95%', 'Ratio', 'Difference', '|Difference|', 'Largest share', ...(r.moments[0].reference !== null ? ['2ξ(s)', '÷ 2ξ(s)'] : []), 'p (pointwise)', 'p (adjusted)']}
            rows={r.moments.map((m) => [m.s, number(m.historical), m.ci ? interval(m.ci.lo, m.ci.hi) : '–', number(m.synthetic), interval(m.syntheticLo, m.syntheticHi), number(m.ratio), number(m.difference), number(m.absoluteDifference), `${number(m.topShare * 100, 1)}%`, ...(m.reference !== null ? [number(m.reference), number(m.ratioToReference)] : []), number(m.pPointwise), number(m.pAdjusted)])} />
          <Table caption="Quantiles of X" head={['Probability', 'Historical', '95% block bootstrap', 'Model', 'Model 95%']}
            rows={r.quantiles.map((q) => [q.p, number(q.historical), q.ci ? interval(q.ci.lo, q.ci.hi) : '–', number(q.synthetic), interval(q.syntheticLo, q.syntheticHi)])} />
        </>
      )}
      {tests.length > 0 && (
        <Table caption="Joint moment tests run this session, with Holm correction across all of them. Testing several settings and reporting the best one would invalidate these p-values." head={['Test', 'p', 'p (Holm)']}
          rows={tests.map((t, i) => [t.label, number(t.p), number(adjusted[i])])} />
      )}
    </>
  )
}
