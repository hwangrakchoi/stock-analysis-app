import { memo, useMemo, useState } from 'react'
import { getTicks, useWidth } from './chartUtils.js'
import { longDate, monthYear, shortDate } from './format.js'

// Column with a rounded data end and a square end on the zero line
function barPath(x, width, y0, y1) {
  const r = Math.min(4, width / 2, Math.abs(y1 - y0))
  const s = y1 < y0 ? r : -r
  return `M${x},${y0}V${y1 + s}Q${x},${y1} ${x + r},${y1}H${x + width - r}Q${x + width},${y1} ${x + width},${y1 + s}V${y0}Z`
}

export const Chart = memo(function Chart({ chart, dates, values, active, setActive, highlight, onSelect }) {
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
    if (event.key === 'Enter' && active !== null) onSelect?.(chart.key, active)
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
            aria-label={`${chart.title}. ${chart.unit}. Latest ${chart.format(latest.v)}. Use arrow keys to inspect each day${onSelect ? ' and Enter to select its excursion' : ''}.`}
            onPointerMove={onPointerMove}
            onPointerDown={onPointerMove}
            onPointerLeave={clear}
            onClick={(event) => {
              const left = event.currentTarget.getBoundingClientRect().left
              onSelect?.(chart.key, clampIndex(Math.floor((event.clientX - left - margin.left) / band)))
            }}
            onFocus={() => {
              setFocused(true)
              setActive(active ?? dates.length - 1)
            }}
            onBlur={clear}
            onKeyDown={onKeyDown}
          >
            {highlight && (
              <rect
                className="excursion-band"
                x={margin.left + band * (highlight[0] + 0.5)}
                width={Math.max(2, band * (highlight[1] - highlight[0]))}
                y={margin.top}
                height={innerHeight}
              />
            )}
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
})
