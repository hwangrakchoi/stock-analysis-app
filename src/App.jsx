import { memo, useEffect, useMemo, useRef, useState } from 'react'
import './App.css'

const DATA_URL = `${import.meta.env.BASE_URL}data/spy_data.json`
const WINDOW = 5 // trading days in the moving average and volatility

// ---------- Metrics ----------

const mean = (xs) => xs.reduce((sum, x) => sum + x, 0) / xs.length

// Sample standard deviation
const stdev = (xs) => {
  const m = mean(xs)
  return Math.sqrt(xs.reduce((sum, x) => sum + (x - m) ** 2, 0) / (xs.length - 1))
}

// The trailing `size` values ending at index i, or null until all are available
const trailing = (values, i, size) => {
  if (i < size - 1) return null
  const slice = values.slice(i - size + 1, i + 1)
  return slice.includes(null) ? null : slice
}

function parseRows(raw) {
  return raw
    .map((row) => ({ date: row.Date, close: Number(row.Close) }))
    .filter((row) => row.date && Number.isFinite(row.close) && row.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
}

// Metrics for rows[from] up to (not including) rows[to]. Each is null where there is
// not enough history. Days before the range still feed growth, acceleration, and the
// rolling windows; the drawdown peak and volatility average use only the range itself.
function computeMetrics(rows, from, to) {
  const price = rows.slice(0, to).map((row) => row.close)
  const inRange = (values) => values.slice(from)

  // Daily return, %
  const growth = price.map((p, i) => (i === 0 ? null : (p / price[i - 1] - 1) * 100))

  // Change in the growth rate from the previous day, percentage points
  const acceleration = growth.map((g, i) =>
    i < 2 ? null : g - growth[i - 1],
  )

  // Distance of the close from its simple moving average, %
  const maDeviation = price.map((p, i) => {
    const slice = trailing(price, i, WINDOW)
    return slice && (p / mean(slice) - 1) * 100
  })

  // Decline from the highest close so far in the range, %
  let peak = 0
  const drawdown = inRange(price).map((p) => {
    peak = Math.max(peak, p)
    return (p / peak - 1) * 100
  })

  // Rolling volatility (std. dev. of daily returns) relative to its average in the range, %
  const volatility = inRange(growth.map((_, i) => {
    const slice = trailing(growth, i, WINDOW)
    return slice && stdev(slice)
  }))
  const known = volatility.filter((v) => v !== null)
  const average = known.length ? mean(known) : 0
  const volDeviation = volatility.map((v) =>
    v === null || average === 0 ? null : (v / average - 1) * 100,
  )

  return {
    price: inRange(price),
    growth: inRange(growth),
    acceleration: inRange(acceleration),
    maDeviation: inRange(maDeviation),
    drawdown,
    volDeviation,
  }
}

// ---------- Formatting ----------

const dollars = (v) => `$${v.toFixed(2)}`
const signed = (unit, digits = 2) => (v) => {
  const text = Math.abs(v).toFixed(digits)
  const sign = Number(text) === 0 ? '' : v > 0 ? '+' : '−'
  return `${sign}${text}${unit}`
}

// Dates are calendar days, so format in UTC to avoid shifting by a day
const dateFormat = (options) => {
  const formatter = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options })
  return (date) => formatter.format(new Date(`${date}T00:00:00Z`))
}
const shortDate = dateFormat({ month: 'short', day: 'numeric' })
const monthYear = dateFormat({ month: 'short', year: 'numeric' })
const longDate = dateFormat({ month: 'short', day: 'numeric', year: 'numeric' })

const CHARTS = [
  { key: 'price', title: 'SPY price', unit: 'Daily close, USD', type: 'line', format: dollars, tick: (v) => `$${v}` },
  { key: 'growth', title: 'Growth rate', unit: 'Daily change in close, %', type: 'bar', format: signed('%') },
  { key: 'acceleration', title: 'Acceleration rate', unit: 'Daily change in growth rate, percentage points', type: 'bar', format: signed(' pp') },
  { key: 'maDeviation', title: 'Moving average deviation', unit: `Close vs. ${WINDOW}-day simple moving average, %`, type: 'bar', format: signed('%') },
  { key: 'drawdown', title: 'Drawdown', unit: 'Decline from the highest close so far in the range, %', type: 'area', format: signed('%') },
  { key: 'volDeviation', title: 'Volatility deviation', unit: `${WINDOW}-day volatility vs. its average in the range, %`, type: 'bar', format: signed('%', 1) },
]

// ---------- Chart ----------

// Round tick values covering [min, max]
function getTicks(min, max, count = 4) {
  const span = max - min || Math.abs(max) || 1
  const power = 10 ** Math.floor(Math.log10(span / count))
  const step = [1, 2, 5, 10].find((m) => m * power >= span / count) * power
  const first = Math.floor(min / step)
  const last = Math.max(Math.ceil(max / step), first + 1)
  return Array.from({ length: last - first + 1 }, (_, i) =>
    Number(((first + i) * step).toPrecision(12)),
  )
}

// Column with a rounded data end and a square end on the zero line
function barPath(x, width, y0, y1) {
  const r = Math.min(4, width / 2, Math.abs(y1 - y0))
  const s = y1 < y0 ? r : -r
  return `M${x},${y0}V${y1 + s}Q${x},${y1} ${x + r},${y1}H${x + width - r}Q${x + width},${y1} ${x + width},${y1 + s}V${y0}Z`
}

function useWidth() {
  const ref = useRef(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

function Chart({ chart, dates, values, active, setActive }) {
  const [ref, width] = useWidth()
  const [focused, setFocused] = useState(false) // only this chart shows the tooltip

  const height = chart.type === 'line' ? 300 : 210
  const margin = { top: 12, right: 16, bottom: 28, left: 52 }
  const innerWidth = Math.max(width - margin.left - margin.right, 1)
  const innerHeight = height - margin.top - margin.bottom

  const band = innerWidth / dates.length
  const barWidth = Math.max(1, Math.min(24, band - 2))
  const x = (i) => margin.left + band * (i + 0.5)

  // Thousands of days per chart, so only rebuild the shapes when the data or size
  // changes, not on every hover. Bars are merged into one path per color.
  const { points, ticks, y, line, bars } = useMemo(() => {
    const x = (i) => margin.left + band * (i + 0.5)
    const points = values.map((v, i) => ({ v, i })).filter((p) => p.v !== null)
    const known = points.map((p) => p.v)
    const ticks = getTicks(
      ...(chart.type === 'line'
        ? [Math.min(...known), Math.max(...known)]
        : [Math.min(0, ...known), Math.max(0, ...known)]),
    )
    const y = (v) =>
      margin.top + ((ticks.at(-1) - v) / (ticks.at(-1) - ticks[0])) * innerHeight
    const bar = ({ v, i }) => barPath(x(i) - barWidth / 2, barWidth, y(0), y(v))
    const isBar = chart.type === 'bar'
    return {
      points,
      ticks,
      y,
      line: isBar ? '' : points.map((p, n) => `${n ? 'L' : 'M'}${x(p.i)},${y(p.v)}`).join(''),
      bars: isBar && {
        positive: points.filter((p) => p.v >= 0).map(bar).join(''),
        negative: points.filter((p) => p.v < 0).map(bar).join(''),
      },
    }
  }, [values, chart.type, band, barWidth, innerHeight, margin.left, margin.top])
  const latest = points.at(-1)

  const labelEvery = Math.ceil(dates.length / Math.max(2, Math.floor(innerWidth / 72)))
  const axisDate = dates.length > 252 ? monthYear : shortDate // over a trading year

  const clampIndex = (i) => Math.max(0, Math.min(dates.length - 1, i))
  const onPointerMove = (event) => {
    const left = event.currentTarget.getBoundingClientRect().left
    setFocused(true)
    setActive(clampIndex(Math.floor((event.clientX - left - margin.left) / band)))
  }
  const onKeyDown = (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!step) return
    event.preventDefault()
    setActive(clampIndex((active ?? dates.length - 1) + step))
  }
  const clear = () => {
    setFocused(false)
    setActive(null)
  }

  const value = active === null ? null : values[active]
  const tick = chart.tick ?? ((v) => `${v}`.replace('-', '−'))

  return (
    <article className="card">
      <header>
        <div>
          <h2>{chart.title}</h2>
          <p>{chart.unit}</p>
        </div>
        {latest && (
          <div className="latest">
            <strong>{chart.format(latest.v)}</strong>
            <span>{longDate(dates[latest.i])}</span>
          </div>
        )}
      </header>

      <div className="plot" ref={ref} style={{ height }}>
        {points.length === 0 && <p className="message">Not enough data in this range.</p>}
        {width > 0 && points.length > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            tabIndex={0}
            aria-label={`${chart.title}. ${chart.unit}. Latest ${chart.format(latest.v)}. Use arrow keys to inspect each day.`}
            onPointerMove={onPointerMove}
            onPointerDown={onPointerMove}
            onPointerLeave={clear}
            onFocus={() => {
              setFocused(true)
              setActive(active ?? dates.length - 1)
            }}
            onBlur={clear}
            onKeyDown={onKeyDown}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line
                  className={t === 0 ? 'baseline' : 'grid'}
                  x1={margin.left}
                  x2={width - margin.right}
                  y1={y(t)}
                  y2={y(t)}
                />
                <text x={margin.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
                  {tick(t)}
                </text>
              </g>
            ))}
            {dates.map((date, i) =>
              // Count back from the newest date so it is always labeled
              (dates.length - 1 - i) % labelEvery === 0 ? (
                <text
                  key={date}
                  x={Math.min(x(i), width - 32)} // keep the newest label inside the chart
                  y={height - 8}
                  textAnchor="middle"
                >
                  {axisDate(date)}
                </text>
              ) : null,
            )}

            {active !== null && (
              <line className="crosshair" x1={x(active)} x2={x(active)} y1={margin.top} y2={margin.top + innerHeight} />
            )}

            {chart.type === 'bar' ? (
              <>
                {['positive', 'negative'].map((sign) => (
                  <path key={sign} className={sign} opacity={active === null ? 1 : 0.5} d={bars[sign]} />
                ))}
                {active !== null && value !== null && (
                  <path
                    className={value < 0 ? 'negative' : 'positive'}
                    d={barPath(x(active) - barWidth / 2, barWidth, y(0), y(value))}
                  />
                )}
              </>
            ) : (
              <>
                {chart.type === 'area' && (
                  <path className="area" d={`${line}L${x(latest.i)},${y(0)}L${x(points[0].i)},${y(0)}Z`} />
                )}
                <path className={`line ${chart.type}`} d={line} />
                {[latest.i, active].map((i, n) =>
                  i !== null && values[i] !== null ? (
                    <circle key={n} className={chart.type === 'area' ? 'negative' : 'positive'} cx={x(i)} cy={y(values[i])} r="5" />
                  ) : null,
                )}
              </>
            )}
          </svg>
        )}
        {focused && active !== null && (
          <div
            className="tooltip"
            style={
              active < dates.length / 2
                ? { left: x(active) + 12 }
                : { right: width - x(active) + 12 }
            }
          >
            <strong>{value === null ? 'Not enough history' : chart.format(value)}</strong>
            <span>{longDate(dates[active])}</span>
          </div>
        )}
      </div>
    </article>
  )
}

// ---------- Data table ----------

// Memoized so hovering a chart does not re-render every row
const DataTable = memo(function DataTable({ dates, metrics }) {
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">Date</th>
          {CHARTS.map((chart) => <th key={chart.key} scope="col">{chart.title}</th>)}
        </tr>
      </thead>
      <tbody>
        {dates.map((date, i) => (
          <tr key={date}>
            <th scope="row">{longDate(date)}</th>
            {CHARTS.map(({ key, format }) => (
              <td key={key}>{metrics[key][i] === null ? '–' : format(metrics[key][i])}</td>
            ))}
          </tr>
        )).reverse()}
      </tbody>
    </table>
  )
})

// ---------- App ----------

function App() {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(null)
  const [draft, setDraft] = useState({}) // dates being edited in the form
  const [range, setRange] = useState({}) // dates applied to the charts; empty = all data
  const [tableOpen, setTableOpen] = useState(false)
  const [active, setActive] = useState(null) // hovered day, shared by every chart

  useEffect(() => {
    const controller = new AbortController()
    fetch(DATA_URL, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.json()
      })
      .then((raw) => setRows(parseRows(raw)))
      .catch((err) => {
        if (err.name !== 'AbortError') setError(err.message)
      })
    return () => controller.abort()
  }, [])

  const { dates, metrics } = useMemo(() => {
    if (!rows) return { dates: [], metrics: null }
    const start = range.start ?? rows[0]?.date
    const end = range.end ?? rows.at(-1)?.date
    const dates = rows.map((row) => row.date).filter((date) => date >= start && date <= end)
    if (dates.length === 0) return { dates, metrics: null }
    const from = rows.findIndex((row) => row.date === dates[0])
    return { dates, metrics: computeMetrics(rows, from, from + dates.length) }
  }, [rows, range])

  if (error) return <p className="message" role="alert">Could not load SPY data: {error}</p>
  if (!rows) return <p className="message">Loading SPY data…</p>
  if (rows.length === 0) return <p className="message">No SPY data found.</p>

  const first = rows[0].date
  const last = rows.at(-1).date
  const start = draft.start ?? first
  const end = draft.end ?? last
  const unchanged = start === (range.start ?? first) && end === (range.end ?? last)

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

  return (
    <main className="dashboard">
      <header className="page-header">
        <div>
          <h1>SPY analysis</h1>
          {metrics && (
            <p>
              {longDate(dates[0])} – {longDate(dates.at(-1))} · {dates.length.toLocaleString('en-US')}{' '}
              trading {dates.length === 1 ? 'day' : 'days'}
            </p>
          )}
        </div>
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

      {metrics ? (
        <>
          <div className="charts">
            {CHARTS.map((chart) => (
              <Chart
                key={chart.key}
                chart={chart}
                dates={dates}
                values={metrics[chart.key]}
                active={active}
                setActive={setActive}
              />
            ))}
          </div>

          <details open={tableOpen} onToggle={(event) => setTableOpen(event.currentTarget.open)}>
            <summary>View data table</summary>
            <div className="table-scroll">
              {tableOpen && <DataTable dates={dates} metrics={metrics} />}
            </div>
          </details>
        </>
      ) : (
        <p className="message" role="status">
          No trading days in this range.
        </p>
      )}
    </main>
  )
}

export default App
