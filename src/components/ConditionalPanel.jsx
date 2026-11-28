import { useMemo, useState } from 'react'
import { MIN_AT_RISK, conditionalAnalysis } from '../research/conditional.js'
import { downloadJson, metadata } from '../export/export.js'
import { METRIC_LABELS, METRIC_UNITS } from './charts.js'
import { DateField, NumberField, Select, Table } from './Controls.jsx'
import { Plot } from './Plot.jsx'
import { interval, longDate, number, percent } from './format.js'
import { useTask } from './useTask.js'

const cell = (r) => (r.reached ? 'already reached' : r.p === null ? `insufficient${r.reason ? `: ${r.reason}` : ''}` : percent(r.p))
const range = (r) => (r.lo === null || r.lo === undefined ? '–' : interval(r.lo, r.hi, percent))

export function ConditionalPanel({ data, basis, config, series, indicators, excursions, metric, setMetric, context }) {
  const { dates } = series
  const [asOf, setAsOf] = useState(dates.at(-1))
  const [horizon, setHorizon] = useState(5)
  const [level, setLevel] = useState(null)
  const found = dates.findIndex((d) => d >= asOf)
  const t = found < 0 ? dates.length - 1 : found
  const list = excursions[metric]
  const x = indicators[metric]
  const currentMax = useMemo(() => conditionalAnalysis(list, x, t, { horizons: [], levels: [], durations: [] }).state?.runningMax ?? null, [list, x, t])
  const analysis = useMemo(() => {
    const age = conditionalAnalysis(list, x, t, { horizons: [], levels: [], durations: [] }).state?.age ?? 0
    const levels = currentMax === null ? [] : [1.25, 1.5, 2, 3].map((m) => Number((m * currentMax).toPrecision(3)))
    if (level !== null) levels.push(level)
    return conditionalAnalysis(list, x, t, {
      horizons: [...new Set([1, 5, 10, 21, 63, horizon])].sort((a, b) => a - b),
      levels: levels.sort((a, b) => a - b),
      durations: [5, 10, 21, 63, 126].map((d) => age + d),
    })
  }, [list, x, t, currentMax, level, horizon])
  const { state } = analysis
  const task = useTask(`${context}|${metric}|${horizon}`)
  const v = task.result
  const from = Math.floor(dates.length * 0.4)
  return (
    <>
      <div className="toolbar">
        <Select label="Metric" value={metric} options={METRIC_LABELS} onChange={setMetric} />
        <DateField label="As of" value={asOf} min={dates[0]} max={dates.at(-1)} onChange={setAsOf} />
        <NumberField label="Horizon" value={horizon} min={1} max={252} onCommit={setHorizon} />
        <NumberField label={`Level (${METRIC_UNITS[metric]})`} value={level ?? Number((currentMax ?? 1).toFixed(2))} min={0} max={10000} step={0.01} onCommit={setLevel} />
        <button type="button" onClick={() => downloadJson(`${data.entry.id}-${metric}-conditional`, { metadata: metadata(data, basis, config, { metric, asOf: dates[t] }), analysis, validation: v ?? null })}>JSON</button>
      </div>
      <p className="hint">Exploratory. Frequencies among earlier excursions in the same direction, using only what was known on the chosen date. Durations use a Kaplan–Meier life table, so unfinished excursions count as right-censored; left-censored ones are left out because their age is unknown. At least {MIN_AT_RISK} comparable excursions are required. Intervals treat past excursions as exchangeable, so they understate uncertainty when regimes change.</p>
      {!state || state.leftCensored ? <p className="message">{analysis.reason}</p> : (
        <>
          <section className="card details">
            <header><div><h2>State on {longDate(dates[t])}</h2><p>{analysis.comparisons} earlier {state.direction > 0 ? 'positive' : 'negative'} excursions</p></div></header>
            <dl>
              <div><dt>Age</dt><dd>{state.age} sessions</dd></div>
              <div><dt>Current magnitude</dt><dd>{number(state.current, 2)} {METRIC_UNITS[metric]}</dd></div>
              <div><dt>Maximum so far</dt><dd>{number(state.runningMax, 2)} {METRIC_UNITS[metric]}</dd></div>
            </dl>
          </section>
          <Table caption="Ends within" head={['Sessions', 'Probability', '95% interval', 'At risk']} rows={analysis.ending.map((r) => [r.k, cell(r), range(r), r.atRisk])} />
          <Table caption="Lasts at least (total age in sessions)" head={['Sessions', 'Probability', '95% interval', 'At risk']} rows={analysis.continuing.map((r) => [r.D, cell(r), range(r), r.atRisk ?? '–'])} />
          <Table caption="Reaches a magnitude before returning to baseline. The first estimate conditions only on the maximum so far; the age-matched one uses excursions that were alive at this age and still below the level." head={[`Level (${METRIC_UNITS[metric]})`, 'Given maximum', '95% interval', 'At risk', 'Age-matched', '95% interval', 'Cohort']}
            rows={analysis.exceeding.map((r) => [number(r.L, 2), cell(r), range(r), r.atRisk ?? '–', r.ageMatched ? cell(r.ageMatched) : '–', r.ageMatched ? range(r.ageMatched) : '–', r.ageMatched?.n ?? '–'])} />
        </>
      )}
      <div className="actions">
        <button type="button" disabled={task.running} onClick={() => task.run('validate', { excursions: list, k: horizon, from, replicates: 1000, seed: 1 })}>{task.running ? 'Checking…' : `Check ${horizon}-session forecasts chronologically`}</button>
      </div>
      {task.error && <p role="alert">Check failed: {task.error}</p>}
      {v && (v.sufficient ? (
        <>
          <p className="hint">From {longDate(dates[from])}: {v.n.toLocaleString('en-US')} forecasts in {v.clusters} excursions. Brier score {number(v.model, 4)} against {number(v.base, 4)} for a constant hazard; skill {number(v.skill)} (95% {interval(v.skillLo, v.skillHi)}, resampling blocks of excursions). Skill here can come from the geometry of the metric alone: simulated random walks show it too. It is not evidence of predictable returns.</p>
          <Plot title="Calibration" note="Observed frequency against forecast probability" xLabel="Forecast" yLabel="Observed" series={[
            { name: 'Equality', color: 'muted', kind: 'line', dash: true, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
            { name: 'Observed', color: 1, kind: 'dots', points: v.reliability.map((b) => ({ x: b.forecast, y: b.observed })) },
          ]} />
        </>
      ) : <p className="hint">Too few excursions to check the forecasts.</p>)}
    </>
  )
}
