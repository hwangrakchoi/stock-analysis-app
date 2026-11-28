import { CALENDARS } from '../data/calendar.js'
import { downloadJson, metadata } from '../export/export.js'
import { Table } from './Controls.jsx'
import { number } from './format.js'

const lag = (method, window) => (method === 'none' ? 0 : method === 'wma' ? (window - 1) / 3 : (window - 1) / 2)

export function DataPanel({ data, basis, config }) {
  const { report, entry, hash } = data
  const a = report.adjustment
  const g = config.growthMethod === 'none' ? 1 : config.growthWindow
  const ac = config.accelMethod === 'none' ? 1 : config.accelWindow
  return (
    <>
      <div className="actions">
        <button type="button" onClick={() => downloadJson(`${entry.id}-experiment`, metadata(data, basis, config, { validation: report }))}>Export settings and validation report</button>
      </div>
      <Table caption="Data file" head={['Property', 'Value']} rows={[
        ['File', entry.file], ['SHA-256', hash ?? 'not available (requires https or localhost)'],
        ['Rows supplied / used', `${report.rawRows} / ${report.rows}`], ['Period', `${report.first} – ${report.last}`],
        ['Calendar', CALENDARS[entry.calendar]?.label ?? entry.calendar], ['Missing sessions', CALENDARS[entry.calendar]?.isSession && report.frequency === 'daily' ? report.missingSessions : 'not checked'],
        ['Sampling', report.frequency], ['Days between rows', Object.entries(report.intervals).map(([d, c]) => `${d}: ${c}`).join(', ')],
        ['Valid values', Object.entries(report.coverage).map(([f, c]) => `${f} ${c}`).join(', ')],
        ['Adjustment', entry.adjustment ?? (a.available ? a.inferred : 'no adjusted prices')],
        ...(a.available ? [['Adj ÷ close', `${number(a.firstFactor, 4)} at start, ${number(a.lastFactor, 4)} at end, ${a.steps} steps, ${a.decreases} decreases`]] : []),
      ]} />
      <h2 className="section">Validation issues</h2>
      {report.issues.length === 0 ? <p className="hint">None found.</p> : (
        <>
          <Table head={['Severity', 'Check', 'Detail']} rows={report.issues.slice(0, 500).map((i) => [i.severity, i.code, i.message])} />
          {report.issues.length > 500 && <p className="hint">First 500 of {report.issues.length}; the export has all of them.</p>}
        </>
      )}
      <Table caption="Indicators with the current settings" head={['Indicator', 'Definition', 'Unit', 'First value after', 'Mean smoothing lag']} rows={[
        ['Return', config.returnType === 'log' ? 'ln(P(t)/P(t−1))' : 'P(t)/P(t−1) − 1', '% per session', '1 session', '0'],
        ['Growth rate', g > 1 ? `${config.growthMethod.toUpperCase()} of returns` : 'Return', '% per session', `${g} sessions`, `${number(lag(config.growthMethod, g), 1)} sessions`],
        ['Acceleration', g > 1 || ac > 1 ? 'One-session change in growth rate' : 'Second difference of price', 'pp per session²', `${g + ac} sessions`, `${number(lag(config.growthMethod, g) + lag(config.accelMethod, ac) + 0.5, 1)} sessions`],
        ['Moving average deviation', config.returnType === 'log' ? 'ln(P/MA)' : 'P/MA − 1', '%', `${config.maWindow - 1} sessions`, `average lags ${number(lag(config.maMethod, config.maWindow), 1)} sessions`],
        ['Drawdown', 'P ÷ running maximum − 1', '%', '0 (historical)', '0'],
        ['Volatility deviation', 'Rolling SD ÷ mean of earlier rolling SDs − 1', '%', `${config.volWindow + config.volReferenceWindow} sessions`, `SD centred ${number((config.volWindow - 1) / 2, 1)} sessions back`],
      ]} />
      <div className="prose">
        <h2 className="section">Methods and limits</h2>
        <p>Time counts observations: one step is one trading session, whatever the number of calendar days. Growth and acceleration are finite differences at that step. They do not estimate derivatives, which do not exist along ideal Brownian paths; as the step shrinks their variance diverges. Longer windows reduce noise, add lag, lengthen excursions, and reduce how many there are. Values from overlapping windows are strongly autocorrelated.</p>
        <p>An excursion is a run strictly on one side of zero. Crossing times between two closes are interpolated linearly. Touching zero ends an excursion. Drawdowns start at the last maximum and end when the price regains it. Runs cut by missing data, or by the start or end of the file, are censored and never counted as completed.</p>
        <p>For a standard Brownian excursion e with maximum M, X = √(2/π)·M satisfies E[Xˢ] = 2ξ(s) = s(s−1)π^(−s/2)Γ(s/2)ζ(s) (Biane–Pitman–Yor). Only log drawdowns from the historical maximum are compared with it, because the drawdown of a Brownian path is a reflecting Brownian motion. Market data depart from that ideal through daily sampling, jumps, the leverage effect, and rounding. Departures from 2ξ(s) describe the data and the sampling; they are not forecasts.</p>
        <p>The running maximum starts with the file, so earlier highs are unknown. Backward-adjusted prices are rescaled as later distributions are paid, but every indicator here is unchanged by rescaling, so that does not leak into past values.</p>
      </div>
    </>
  )
}
