import { useEffect, useMemo, useState } from 'react'
import { excursionPath } from '../excursions/extract.js'
import { analyzeMetric } from '../research/pipeline.js'
import { MIN_SAMPLE } from '../research/benchmark.js'
import { S_GRID, moment, spectrum, topShare } from '../stats/moments.js'
import { bpyCdf, bpyQuantile, meanExcursion, twoXi } from '../math/special.js'
import { autocorrelation, quantileSorted, sorted, summarize } from '../math/stats.js'
import { downloadCsv, downloadJson, metadata } from '../export/export.js'
import { METRIC_LABELS, METRIC_UNITS } from './charts.js'
import { NumberField, Select, Table, Warnings } from './Controls.jsx'
import { Plot } from './Plot.jsx'
import { interval, number } from './format.js'
import { useNormalization } from './useNormalization.js'
import { useTask } from './useTask.js'

const PROBABILITIES = [0.05, 0.25, 0.5, 0.75, 0.9, 0.95]
const ecdfPoints = (ys) => Array.from({ length: Math.min(ys.length, 300) }, (_, i, m = Math.min(ys.length, 300)) => {
  const p = (i + 1) / m
  return { x: quantileSorted(ys, p), y: p }
})
function histogram(xs, bins) {
  const ys = sorted(xs)
  const hi = quantileSorted(ys, 0.99)
  const lo = Math.min(0, ys[0])
  const w = (hi - lo) / bins
  if (!(w > 0)) return []
  const counts = new Array(bins).fill(0)
  for (const x of ys) if (x <= hi) counts[Math.min(bins - 1, Math.floor((x - lo) / w))]++
  return counts.map((c, i) => ({ x0: lo + i * w, x1: lo + (i + 1) * w, y: c }))
}

export function DistributionPanel({ data, basis, config, series, range, metric, setMetric, pins, setPins, context }) {
  const [direction, setDirection] = useState('0')
  const [period, setPeriod] = useState('all')
  const [minObservations, setMin] = useState(5)
  const [s, setS] = useState(2)
  const normalization = useNormalization(metric, config)
  const [from, to] = period === 'all' ? [0, series.price.length] : range
  const analysis = useMemo(
    () => analyzeMetric(series, config, metric, { normalization: normalization.value, minObservations, from, to, direction: Number(direction) }),
    [series, config, metric, normalization.value, minObservations, from, to, direction],
  )
  const X = useMemo(() => analysis.normalized.map((e) => e.X), [analysis])
  const T = useMemo(() => analysis.normalized.map((e) => e.duration), [analysis])
  const key = useMemo(() => ({ X }), [X])
  const bootstrap = useTask(key)
  const { run } = bootstrap
  useEffect(() => {
    if (X.length < MIN_SAMPLE) return
    const timer = setTimeout(() => run('bootstrap', { xs: X, probabilities: PROBABILITIES, replicates: 1000, seed: 1 }), 150)
    return () => clearTimeout(timer)
    // `run` is recreated each render but always starts the same job for X
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [X])
  const ci = bootstrap.result
  const rows = useMemo(() => spectrum(X), [X])
  const brownian = normalization.brownian

  const plots = useMemo(() => {
    if (X.length < 2) return null
    const ys = sorted(X)
    const overlayCount = Math.min(80, analysis.normalized.length)
    const shown = analysis.normalized.filter((_, i, all) => i % Math.ceil(all.length / overlayCount) === 0)
    const pathOf = (e) => {
      const scale = brownian ? Math.sqrt(e.quadraticVariation) : e.maxAbs
      const raw = excursionPath(e, analysis.indicators[metric])
      // Brownian scaling is defined for the log drawdown
      return raw.map((v) => (brownian ? -Math.log1p(-v / 100) : v) / scale)
    }
    const all = analysis.normalized.map(pathOf)
    const average = all[0].map((_, k) => ({ x: k / (all[0].length - 1), y: all.reduce((t, p) => t + p[k], 0) / all.length }))
    return {
      spectrum: [
        ...(ci ? [{ name: `95% block-bootstrap interval`, color: 1, kind: 'band', points: S_GRID.map((g, k) => ({ x: g, ...ci.moments[k] })) }] : []),
        { name: 'Historical μ̂(s)', color: 1, kind: 'dots', points: rows.map((r) => ({ x: r.s, y: r.moment })) },
        ...(brownian ? [{ name: '2ξ(s), Brownian excursion', color: 3, kind: 'line', dash: true, points: rows.map((r) => ({ x: r.s, y: r.reference })) }] : []),
        ...pins.filter((p) => p.normalization === normalization.value).map((p, k) => ({ name: p.label, color: k % 2 ? 4 : 2, kind: 'line', points: p.moments.map((m) => ({ x: m.s, y: m.moment })) })),
      ],
      ecdf: [
        { name: 'Historical', color: 1, kind: 'line', points: ecdfPoints(ys) },
        ...(brownian ? [{ name: 'Brownian excursion', color: 3, kind: 'line', dash: true, points: Array.from({ length: 100 }, (_, i) => ({ x: (i + 1) * 0.03, y: bpyCdf((i + 1) * 0.03) })) }] : []),
      ],
      magnitudes: [{ name: 'Count', color: 1, kind: 'bars', points: histogram(X, 30) }],
      durations: [{ name: 'Count', color: 1, kind: 'bars', points: histogram(T, 30) }],
      paths: [
        { kind: 'ghost', color: 1, points: shown.map(pathOf) },
        { name: 'Historical mean', color: 1, kind: 'line', points: average },
        ...(brownian ? [{ name: 'Mean Brownian excursion', color: 3, kind: 'line', dash: true, points: average.map(({ x }) => ({ x, y: meanExcursion(x) })) }] : []),
      ],
    }
  }, [X, T, rows, ci, analysis, metric, brownian, pins, normalization.value])

  const summary = useMemo(() => [['Magnitude X', summarize(X)], ['Duration (sessions)', summarize(T)]], [X, T])
  const ys = sorted(X)
  const censored = analysis.inWindow.filter((e) => e.durationIsLowerBound).length
  const acf = autocorrelation(X)
  const name = `${data.entry.id}-${metric}-moments`
  const settings = { metric, normalization: normalization.value, minObservations, direction: Number(direction), period: [series.dates[from], series.dates[to - 1]], bootstrap: ci && { block: ci.block, replicates: ci.replicates, seed: 1 } }
  const momentRows = rows.map((r, k) => ({ s: r.s, moment: r.moment, lo: ci?.moments[k].lo, hi: ci?.moments[k].hi, largestShare: r.topShare, twoXi: brownian ? r.reference : null }))
  const warnings = [
    ...(X.length < MIN_SAMPLE ? [`Only ${X.length} qualifying excursions; intervals need at least ${MIN_SAMPLE}.`] : []),
    ...(rows.some((r) => r.topShare > 0.25) ? [`From s = ${rows.find((r) => r.topShare > 0.25).s} a single excursion supplies over a quarter of the moment.`] : []),
    ...(normalization.value === 'brownian' ? ['Daily sampling misses part of each maximum, so raw Brownian scaling falls below 2ξ(s) even for exact Brownian motion. Use the sampling-corrected option for a direct comparison.'] : []),
  ]

  return (
    <>
      <div className="toolbar">
        <Select label="Metric" value={metric} options={METRIC_LABELS} onChange={setMetric} />
        <Select label="Direction" value={direction} options={{ 0: 'Both', 1: 'Positive', '-1': 'Negative' }} onChange={setDirection} />
        <Select label="Normalization" value={normalization.value} options={normalization.options} onChange={normalization.setChoice} />
        <NumberField label="Min. observations" value={minObservations} min={1} max={500} onCommit={setMin} />
        <Select label="Period" value={period} options={{ all: 'All history', visible: 'Starting in visible range' }} onChange={setPeriod} />
        <button type="button" disabled={X.length < 2} onClick={() => setPins([...pins, {
          label: `${data.entry.symbol} ${METRIC_LABELS[metric]} ${pins.length + 1}`, context, normalization: normalization.value, metric, n: X.length,
          period: `${series.dates[from]} – ${series.dates[to - 1]}`, summary: summary.map((r) => r[1]), moments: rows,
        }].slice(-2))}>Pin for comparison</button>
        <button type="button" onClick={() => downloadCsv(name, momentRows)}>CSV</button>
        <button type="button" onClick={() => downloadJson(name, { metadata: metadata(data, basis, config, settings), moments: momentRows, summary: Object.fromEntries(summary) })}>JSON</button>
      </div>
      <p className="hint"><strong>{normalization.eligibility.eligible ? 'Brownian scaling: justified in the ideal model.' : 'Brownian scaling: not offered.'}</strong> {normalization.eligibility.reason}</p>
      <p className="hint">{X.length} completed excursions used; {censored} censored or ongoing excluded; the rest have fewer than {minObservations} observations{normalization.value === 'rms' ? ' or too little earlier history' : ''}. Lag-1 autocorrelation of X: {number(acf, 2)}. Intervals resample blocks of consecutive excursions{ci ? ` (mean length ${ci.block})` : ''}.</p>
      <Warnings items={warnings} />
      {bootstrap.error && <p role="alert">Bootstrap failed: {bootstrap.error}</p>}
      <div className="slider">
        <label>Exponent s = {s.toFixed(2)}
          <input type="range" min="1.5" max="5" step="0.05" value={s} onChange={(e) => setS(Number(e.target.value))} />
        </label>
        <span>μ̂(s) = <b>{number(moment(X, s), 4)}</b></span>
        {brownian && <span>2ξ(s) = <b>{number(twoXi(s), 4)}</b> · ratio <b>{number(moment(X, s) / twoXi(s), 3)}</b></span>}
        <span>largest excursion’s share: <b>{number(100 * topShare(X, s), 1)}%</b></span>
      </div>
      {plots ? (
        <div className="grid-2">
          <Plot title="Moment spectrum" note="μ̂(s) = (1/N) Σ Xᵢˢ" series={plots.spectrum} xLabel="Exponent s" yLabel="Moment" marker={s} />
          <Plot title="Cumulative distribution of X" note="Empirical share of excursions at or below X" series={plots.ecdf} xLabel="X" yLabel="Share" />
          <Plot title="Maximum magnitudes" note="Count per bin, up to the 99th percentile" series={plots.magnitudes} xLabel="X" yLabel="Count" zero digits={0} />
          <Plot title="Durations" note="Count per bin, up to the 99th percentile" series={plots.durations} xLabel="Trading sessions" yLabel="Count" zero digits={0} />
          <Plot title="Normalized paths" note={brownian ? 'Log drawdown ÷ √QV (not sampling-corrected), time ÷ duration' : 'Path ÷ own maximum, time ÷ duration (shape only)'} series={plots.paths} xLabel="Share of duration" yLabel="Scaled path" zero />
        </div>
      ) : <p className="message">Not enough completed excursions.</p>}
      <Table caption={`Summary (X in ${normalization.value === 'none' ? METRIC_UNITS[metric] : 'dimensionless units'})`} head={['', 'N', 'Mean', 'SD', '5%', 'Median', '95%', 'Max']}
        rows={summary.map(([label, v]) => [label, v.n, ...['mean', 'sd', 'q05', 'median', 'q95', 'max'].map((k) => number(v[k], 3))])} />
      <Table caption="Quantiles of X" head={['Probability', 'Historical', '95% interval', ...(brownian ? ['Brownian excursion'] : [])]}
        rows={PROBABILITIES.map((p, k) => [p, number(quantileSorted(ys, p)), ci ? interval(ci.quantiles[k].lo, ci.quantiles[k].hi) : '–', ...(brownian ? [number(bpyQuantile(p))] : [])])} />
      {pins.length > 0 && (
        <>
          <Table caption="Pinned analyses (spectra are drawn when the normalization matches)" head={['Analysis', 'Settings', 'Period', 'Normalization', 'N', 'Median X', 'Median duration', 'μ̂(2)']}
            rows={pins.map((p) => [p.label, p.context, p.period, p.normalization, p.n, number(p.summary[0].median), number(p.summary[1].median, 1), number(p.moments.find((m) => m.s === 2).moment)])} />
          <div className="actions"><button type="button" onClick={() => setPins([])}>Clear pins</button></div>
        </>
      )}
    </>
  )
}
