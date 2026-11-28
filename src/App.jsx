import { useCallback, useEffect, useMemo, useState } from 'react'
import './App.css'
import { CALENDARS } from './data/calendar.js'
import { defaultBasis, toSeries } from './data/ingest.js'
import { loadDataset, loadManifest } from './data/load.js'
import { DEFAULT_CONFIG } from './finance/config.js'
import { METRICS, computeIndicators, displayIndicators } from './finance/indicators.js'
import { extractExcursions } from './excursions/extract.js'
import { chartDefinitions } from './components/charts.js'
import { BacktestPanel } from './components/BacktestPanel.jsx'
import { BenchmarkPanel } from './components/BenchmarkPanel.jsx'
import { Chart } from './components/Chart.jsx'
import { ConditionalPanel } from './components/ConditionalPanel.jsx'
import { ConfigPanel } from './components/ConfigPanel.jsx'
import { Select } from './components/Controls.jsx'
import { DataPanel } from './components/DataPanel.jsx'
import { DistributionPanel } from './components/DistributionPanel.jsx'
import { ExcursionDetails, ExcursionPanel } from './components/ExcursionPanel.jsx'
import { longDate } from './components/format.js'

const BASE = import.meta.env.BASE_URL
const TABS = {
  dashboard: 'Dashboard', excursions: 'Excursions', distributions: 'Distributions', benchmark: 'Benchmark',
  conditional: 'Conditional', backtest: 'Backtest', data: 'Data & methods',
}

// Settings that differ from the defaults, to label saved comparisons
const describe = (basis, config) => [basis, ...Object.entries(config).filter(([k, v]) => DEFAULT_CONFIG[k] !== v).map(([k, v]) => `${k}=${v}`)].join(', ')

function App() {
  const [manifest, setManifest] = useState(null)
  const [chosenId, setChosenId] = useState(null)
  const [loaded, setLoaded] = useState(null)
  const [error, setError] = useState(null)
  const [config, setConfig] = useState(DEFAULT_CONFIG)
  // Kept here so that comparisons survive a change of dataset or settings
  const [pins, setPins] = useState([])
  const [compare, setCompare] = useState([])
  const [tests, setTests] = useState([])

  useEffect(() => {
    const controller = new AbortController()
    loadManifest(BASE, controller.signal).then(setManifest, (err) => {
      if (err.name !== 'AbortError') setError(err.message)
    })
    return () => controller.abort()
  }, [])

  const entry = manifest && (manifest.datasets.find((d) => d.id === chosenId) ?? manifest.datasets[0])
  useEffect(() => {
    if (!entry) return
    const controller = new AbortController()
    loadDataset(BASE, entry, controller.signal).then((data) => {
      setError(null)
      setLoaded(data)
    }, (err) => {
      if (err.name !== 'AbortError') setError(err.message)
    })
    return () => controller.abort()
  }, [entry])

  const data = loaded && loaded.entry === entry ? loaded : null
  const datasets = manifest && Object.fromEntries(manifest.datasets.map((d) => [d.id, d.label]))
  const selector = manifest?.datasets.length > 1
    ? <Select label="Dataset" value={entry.id} options={datasets} onChange={(id) => { setError(null); setChosenId(id) }} />
    : null

  if (error) return <div className="message" role="alert"><p>Could not load the data: {error}</p>{selector}</div>
  if (!data) return <p className="message">Loading data…</p>
  if (data.rows.length === 0) return <div className="message"><p>No usable rows in {entry.file}.</p>{selector}</div>
  return <Workspace key={entry.id} {...{ data, config, setConfig, pins, setPins, compare, setCompare, tests, setTests, selector }} />
}

function Workspace({ data, config, setConfig, pins, setPins, compare, setCompare, tests, setTests, selector }) {
  const { rows, report, entry } = data
  const [basis, setBasis] = useState(() => defaultBasis(report, entry.adjustment))
  const [draft, setDraft] = useState({}) // dates being edited in the form
  const [range, setRange] = useState({}) // dates applied to the charts; empty = all data
  const [tab, setTab] = useState('dashboard')
  const [active, setActive] = useState(null) // hovered day, shared by every chart
  const [metric, setMetric] = useState('drawdown')
  const [selectedId, setSelectedId] = useState(null)

  const series = useMemo(() => toSeries(data, basis, config.gapPolicy), [data, basis, config.gapPolicy])
  const indicators = useMemo(() => computeIndicators(series, config), [series, config])
  const excursions = useMemo(
    () => Object.fromEntries(METRICS.map((m) => [m, extractExcursions(m, series, indicators, config)])),
    [series, indicators, config],
  )
  const charts = useMemo(() => chartDefinitions(config, basis, entry.symbol), [config, basis, entry.symbol])
  const context = describe(basis, config)

  const first = rows[0].date
  const last = rows.at(-1).date
  const appliedStart = range.start ?? first
  const appliedEnd = range.end ?? last
  const { dates, window, metrics } = useMemo(() => {
    const from = rows.findIndex((r) => r.date >= appliedStart)
    let to = rows.length
    while (to > 0 && rows[to - 1].date > appliedEnd) to--
    if (from < 0 || to <= from) return { dates: [], window: [0, 0], metrics: null }
    return {
      dates: series.dates.slice(from, to),
      window: [from, to],
      metrics: displayIndicators(indicators, config, from, to),
    }
  }, [rows, series, indicators, config, appliedStart, appliedEnd])

  const selected = useMemo(() => METRICS.flatMap((m) => excursions[m]).find((e) => e.id === selectedId) ?? null, [excursions, selectedId])
  const highlight = useMemo(() => {
    if (!selected || selected.end < window[0] || selected.start > window[1] - 1) return null
    return [Math.max(0, selected.start - window[0]), Math.min(window[1] - 1, selected.end) - window[0]]
  }, [selected, window])
  const onSelect = useCallback((key, local) => {
    if (key === 'price') return
    const t = local + window[0]
    setMetric(key)
    setSelectedId(excursions[key].find((e) => e.first <= t && t <= e.last)?.id ?? null)
  }, [excursions, window])

  const start = draft.start ?? first
  const end = draft.end ?? last
  const unchanged = start === appliedStart && end === appliedEnd
  const onDateChange = (event) => {
    const { name, value } = event.target
    setDraft((current) => ({ ...current, [name]: value }))
  }
  // The browser only submits when both dates are filled in and in order
  const onSubmit = (event) => {
    event.preventDefault()
    if (unchanged) return
    setActive(null)
    setRange({ start, end })
  }
  const bases = Object.fromEntries([
    ['close', 'Close (quoted)'],
    ...(report.coverage.adjClose ? [['adjusted', 'Adjusted close']] : []),
  ])
  const common = { data, basis, config, series, indicators, excursions, range: window, metric, setMetric, context }
  const errors = report.issues.filter((i) => i.severity !== 'info').length
  const onTabKey = (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!step) return
    const keys = Object.keys(TABS)
    const next = keys[(keys.indexOf(tab) + step + keys.length) % keys.length]
    setTab(next)
    event.currentTarget.querySelector(`#tab-${next}`)?.focus()
  }

  return (
    <main className="dashboard">
      <header className="page-header">
        <div>
          <h1>{entry.symbol} analysis</h1>
          {metrics && (
            <p>
              {longDate(dates[0])} – {longDate(dates.at(-1))} · {dates.length.toLocaleString('en-US')}{' '}
              trading {dates.length === 1 ? 'day' : 'days'} · {bases[basis].toLowerCase()} prices
            </p>
          )}
          {errors > 0 && <p><button type="button" className="link" onClick={() => setTab('data')}>{errors} data {errors === 1 ? 'issue' : 'issues'} reported</button></p>}
        </div>
        {selector}
        <form className="date-range" aria-label="Date range" onSubmit={onSubmit}>
          <label>
            Start date
            <input type="date" name="start" value={start} min={first} max={end || last} onChange={onDateChange} required />
          </label>
          <label>
            End date
            <input type="date" name="end" value={end} min={start || first} max={last} onChange={onDateChange} required />
          </label>
          <button type="submit" disabled={unchanged}>Apply</button>
        </form>
      </header>

      <ConfigPanel config={config} setConfig={setConfig} basis={basis} setBasis={setBasis} bases={bases}
        adjustmentNote={entry.adjustment ?? report.adjustment.inferred ?? 'unknown'} />

      <div className="tabs" role="tablist" aria-label="Views" onKeyDown={onTabKey}>
        {Object.entries(TABS).map(([key, label]) => (
          <button key={key} id={`tab-${key}`} type="button" role="tab" aria-selected={tab === key} aria-controls="panel" tabIndex={tab === key ? 0 : -1} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>

      <div id="panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'dashboard' && (metrics ? (
          <>
            {selected
              ? (
                <ExcursionDetails excursion={selected}>
                  <button type="button" onClick={() => setTab('excursions')}>All excursions</button>
                  <button type="button" onClick={() => setSelectedId(null)}>Clear</button>
                </ExcursionDetails>
              )
              : <p className="hint">Click a point on any indicator chart to inspect the excursion it belongs to.</p>}
            <div className="charts">
              {charts.map((chart) => (
                <Chart
                  key={chart.key}
                  chart={chart}
                  dates={dates}
                  values={metrics[chart.key]}
                  active={active}
                  setActive={setActive}
                  highlight={highlight}
                  onSelect={chart.key === 'price' ? undefined : onSelect}
                />
              ))}
            </div>
          </>
        ) : (
          <p className="message" role="status">No trading days in this range.</p>
        ))}
        {tab === 'excursions' && <ExcursionPanel {...common} selected={selected} onSelect={(e) => setSelectedId(e.id)} compare={compare} setCompare={setCompare} />}
        {tab === 'distributions' && <DistributionPanel {...common} pins={pins} setPins={setPins} />}
        {tab === 'benchmark' && <BenchmarkPanel {...common} tests={tests} setTests={setTests} />}
        {tab === 'conditional' && <ConditionalPanel {...common} />}
        {tab === 'backtest' && <BacktestPanel {...common} perYear={CALENDARS[entry.calendar]?.sessionsPerYear ?? 252} />}
        {tab === 'data' && <DataPanel {...common} />}
      </div>
    </main>
  )
}

export default App
