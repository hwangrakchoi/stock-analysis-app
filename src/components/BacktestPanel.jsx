import { useState } from 'react'
import { CANDIDATES, RULES } from '../research/backtest.js'
import { downloadCsv, downloadJson, metadata } from '../export/export.js'
import { METRIC_LABELS } from './charts.js'
import { NumberField, Select, Table } from './Controls.jsx'
import { interval, number, percent } from './format.js'
import { useTask } from './useTask.js'

export function BacktestPanel({ data, basis, config, series, metric, setMetric, perYear, context }) {
  const [p, setP] = useState({ train: 1512, validation: 504, test: 252, lag: 1, costBps: 2, slippageBps: 3, seed: 1 })
  const set = (key) => (value) => setP({ ...p, [key]: value })
  const task = useTask(JSON.stringify([context, metric, p]))
  const r = task.result
  const name = `${data.entry.id}-${metric}-backtest`
  return (
    <>
      <div className="toolbar">
        <Select label="Metric" value={metric} options={METRIC_LABELS} onChange={setMetric} />
        <NumberField label="Train" value={p.train} min={252} max={5040} onCommit={set('train')} />
        <NumberField label="Validate" value={p.validation} min={63} max={2520} onCommit={set('validation')} />
        <NumberField label="Test" value={p.test} min={21} max={2520} onCommit={set('test')} />
        <NumberField label="Execution lag" value={p.lag} min={0} max={5} onCommit={set('lag')} />
        <NumberField label="Cost (bp)" value={p.costBps} min={0} max={200} step={0.5} onCommit={set('costBps')} />
        <NumberField label="Slippage (bp)" value={p.slippageBps} min={0} max={200} step={0.5} onCommit={set('slippageBps')} />
        <NumberField label="Seed" value={p.seed} min={0} max={2147483647} onCommit={set('seed')} />
        {task.running
          ? <button type="button" onClick={task.cancel}>Cancel</button>
          : <button type="button" className="primary" onClick={() => task.run('backtest', { series, config, metric, perYear, ...p })}>Run backtest</button>}
      </div>
      <p className="hint">Each fold sets thresholds and short-lists {CANDIDATES.length / 2} of {CANDIDATES.length} long/cash rules on the training sessions, picks one on the validation sessions, and runs only that one on the following test sessions. A lag of 1 trades at the close after the decision. Costs apply to each one-way trade. Cash earns nothing, and taxes are ignored. {basis === 'adjusted' ? 'Adjusted prices assume distributions are reinvested.' : 'Quoted prices leave out distributions.'} The test results stop being out-of-sample once settings are changed after seeing them. Past results do not imply future profit.</p>
      {task.running && <p role="status">Running…</p>}
      {task.error && <p role="alert">Backtest failed: {task.error}</p>}
      {r && !r.sufficient && <p className="message">{r.reason}</p>}
      {r?.sufficient && (
        <>
          <div className="actions">
            <button type="button" onClick={() => downloadCsv(name, r.folds)}>Folds CSV</button>
            <button type="button" onClick={() => downloadJson(name, { metadata: metadata(data, basis, config, { settings: r.settings }), result: r })}>JSON</button>
          </div>
          <Table caption={`Test sessions ${r.from} – ${r.to} (${r.sessions.toLocaleString('en-US')})`} head={['', 'CAGR', 'Volatility', 'Sharpe (cash 0%)', 'Max drawdown', 'Strategy − baseline, mean/yr', '95% interval', 'Sharpe difference', '95% interval']}
            rows={[
              ['Selected rules', percent(r.strategy.cagr), percent(r.strategy.vol), number(r.strategy.sharpe, 2), percent(r.strategy.maxDrawdown), '–', '–', '–', '–'],
              ...r.baselines.map((b) => [b.name, percent(b.cagr), percent(b.vol), number(b.sharpe, 2), percent(b.maxDrawdown), percent(b.comparison.meanDifference), interval(...b.comparison.meanCi, percent), number(b.comparison.sharpeDifference, 2), interval(...b.comparison.sharpeCi, (v) => number(v, 2))]),
            ]} />
          <p className="hint">Average exposure {percent(r.strategy.exposure)}; turnover {number(r.strategy.turnoverPerYear, 1)} one-way trades a year. “Constant matched exposure” holds the realized average exposure without costs, so it separates timing from simply being in the market; it is known only in hindsight. Intervals use a paired stationary bootstrap and are not corrected for trying several metrics.</p>
          <Table caption="Folds" head={['Test from', 'to', 'Rule', 'θ', 'Train Sharpe', 'Validation Sharpe', 'Test Sharpe']}
            rows={r.folds.map((f) => [f.from, f.to, RULES[f.rule].label, number(f.theta, 3), number(f.trainSharpe, 2), number(f.validationSharpe, 2), number(f.testSharpe, 2)])} />
        </>
      )}
    </>
  )
}
