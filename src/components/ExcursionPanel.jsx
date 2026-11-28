import { useMemo, useState } from 'react'
import { excursionPath, isCompleted } from '../excursions/extract.js'
import { EXCURSION_COLUMNS, downloadCsv, downloadJson, metadata } from '../export/export.js'
import { METRIC_LABELS, METRIC_UNITS } from './charts.js'
import { Select, Table } from './Controls.jsx'
import { Plot } from './Plot.jsx'
import { longDate, number, percent } from './format.js'

const ROWS = 100
const SORTS = {
  recent: ['Most recent', (a, b) => b.first - a.first],
  largest: ['Largest maximum', (a, b) => b.maxAbs - a.maxAbs],
  longest: ['Longest', (a, b) => b.duration - a.duration],
}

export function ExcursionDetails({ excursion: e, children }) {
  const unit = METRIC_UNITS[e.metric]
  const bound = e.durationIsLowerBound ? '≥ ' : ''
  return (
    <section className="card details" aria-label="Selected excursion">
      <header>
        <div>
          <h2>{METRIC_LABELS[e.metric]}: {e.direction > 0 ? 'positive' : 'negative'} excursion</h2>
          <p>{longDate(e.startDate)} – {e.endDate ? longDate(e.endDate) : `${longDate(e.lastDate)} (unfinished)`} · {e.status}{e.endReason === 'window-expiry' ? ', reference left the window' : ''}</p>
        </div>
        <div className="actions">{children}</div>
      </header>
      <dl>
        {[
          ['Duration', `${bound}${number(e.duration, 2)} sessions`],
          ['Observations inside', e.observations],
          ['Maximum magnitude', `${number(e.maxAbs, 3)} ${unit}`],
          ['Time to maximum', `${number(e.timeToMax, 2)} sessions`],
          ['Maximum on', longDate(e.peakDate)],
          ['Signed area', `${number(e.area, 2)} ${unit}·sessions`],
          ['Price return inside', percent(e.simpleReturn, 2)],
          ['Return volatility inside', percent(e.realizedVol, 2)],
          ['Return volatility before', percent(e.priorVol, 2)],
          ['Step size √(QV/T)', number(e.metric === 'drawdown' && e.incrementSd !== null ? e.incrementSd * 100 : e.incrementSd, 3) + (e.metric === 'drawdown' ? ' log %' : ` ${unit}`)],
        ].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
    </section>
  )
}

export function ExcursionPanel({ data, basis, config, indicators, excursions, range, metric, setMetric, selected, onSelect, compare, setCompare, context }) {
  const [direction, setDirection] = useState('0')
  const [status, setStatus] = useState('all')
  const [period, setPeriod] = useState('all')
  const [sort, setSort] = useState('recent')
  const list = useMemo(() => excursions[metric].filter((e) =>
    (direction === '0' || e.direction === Number(direction)) &&
    (status === 'all' || (status === 'completed') === isCompleted(e)) &&
    (period === 'all' || (e.last >= range[0] && e.first < range[1])),
  ).sort(SORTS[sort][1]), [excursions, metric, direction, status, period, range, sort])

  const exportName = `${data.entry.id}-${metric}-excursions`
  const exportRows = () => list.map((e) => Object.fromEntries(EXCURSION_COLUMNS.map((c) => [c, e[c] ?? null])))
  const addToCompare = (e) => {
    const key = `${context}|${e.id}`
    if (compare.some((c) => c.key === key)) return
    setCompare([...compare, { key, label: `${data.entry.symbol} ${METRIC_LABELS[e.metric]} ${e.firstDate}`, context, excursion: e, path: excursionPath(e, indicators[e.metric]) }].slice(-4))
  }
  const overlay = useMemo(() => compare.map((c, k) => ({
    name: c.label, color: k + 1, kind: 'line', dash: k % 2 === 1,
    points: c.path.map((y, i) => ({ x: i / (c.path.length - 1), y: y / c.excursion.maxAbs })),
  })), [compare])

  return (
    <>
      <div className="toolbar">
        <Select label="Metric" value={metric} options={METRIC_LABELS} onChange={setMetric} />
        <Select label="Direction" value={direction} options={{ 0: 'Both', 1: 'Positive', '-1': 'Negative' }} onChange={setDirection} />
        <Select label="Status" value={status} options={{ all: 'All', completed: 'Completed', open: 'Censored or ongoing' }} onChange={setStatus} />
        <Select label="Period" value={period} options={{ all: 'All history', visible: 'Overlapping visible range' }} onChange={setPeriod} />
        <Select label="Sort" value={sort} options={Object.fromEntries(Object.entries(SORTS).map(([k, v]) => [k, v[0]]))} onChange={setSort} />
        <button type="button" onClick={() => downloadCsv(exportName, exportRows(), EXCURSION_COLUMNS)}>CSV</button>
        <button type="button" onClick={() => downloadJson(exportName, { metadata: metadata(data, basis, config, { metric, filters: { direction, status, period } }), excursions: exportRows() })}>JSON</button>
      </div>
      {selected && (
        <ExcursionDetails excursion={selected}>
          <button type="button" onClick={() => addToCompare(selected)}>Add to comparison</button>
        </ExcursionDetails>
      )}
      {compare.length > 0 && (
        <>
          <Plot title="Compared excursions" note="Each path divided by its own maximum; time as a share of duration. Open ends are drawn to zero." series={overlay} xLabel="Share of duration" yLabel="Share of maximum" digits={2} />
          <Table head={['Excursion', 'Settings', 'Status', 'Duration', 'Maximum', 'Area', 'Return inside']} rows={compare.map((c) => [
            c.label, c.context, c.excursion.status, number(c.excursion.duration, 1), `${number(c.excursion.maxAbs, 2)} ${METRIC_UNITS[c.excursion.metric]}`, number(c.excursion.area, 1), percent(c.excursion.simpleReturn, 2)])} />
          <div className="actions"><button type="button" onClick={() => setCompare([])}>Clear comparison</button></div>
        </>
      )}
      <p className="hint">{list.length.toLocaleString('en-US')} excursions{list.length > ROWS ? `; first ${ROWS} shown, all are exported` : ''}. Select a date to inspect it, or click a chart on the dashboard.</p>
      <Table
        head={['First session', 'Last session', 'Direction', 'Status', 'Duration', `Maximum (${METRIC_UNITS[metric]})`, 'Time to max', 'Area', 'Return inside']}
        rows={list.slice(0, ROWS).map((e) => [
          <button type="button" className="link" aria-pressed={selected?.id === e.id} onClick={() => onSelect(e)}>{longDate(e.firstDate)}</button>,
          longDate(e.lastDate), e.direction > 0 ? 'Positive' : 'Negative', e.status,
          `${e.durationIsLowerBound ? '≥ ' : ''}${number(e.duration, 1)}`, number(e.maxAbs, 2), number(e.timeToMax, 1), number(e.area, 1), percent(e.simpleReturn, 2),
        ])}
      />
    </>
  )
}

