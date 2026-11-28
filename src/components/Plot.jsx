import { memo, useMemo, useState } from 'react'
import { getTicks, useWidth } from './chartUtils.js'
import { number } from './format.js'

const margin = { top: 10, right: 16, bottom: 40, left: 52 }

// x → value lookup for tooltips: nearest point of a sorted series
function nearest(points, x) {
  let lo = 0
  let hi = points.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (points[mid].x < x) lo = mid
    else hi = mid
  }
  return Math.abs(points[lo].x - x) <= Math.abs(points[hi].x - x) ? points[lo] : points[hi]
}

/**
 * Small numeric x–y plot.
 * series: { name, color: 1–4 | 'muted', kind: 'line' | 'dots' | 'band' | 'bars' | 'ghost', points, dash }
 * Points are { x, y }, band points { x, lo, hi }, bars { x0, x1, y }. Ghosts are arrays of y
 * arrays drawn faintly on x ∈ [0, 1]. Series sorted by x get a tooltip entry.
 */
export const Plot = memo(function Plot({ title, note, series, xLabel, yLabel, height = 260, zero = false, marker = null, digits = 3 }) {
  const [ref, width] = useWidth()
  const [hover, setHover] = useState(null)
  const innerWidth = Math.max(1, width - margin.left - margin.right)
  const innerHeight = height - margin.top - margin.bottom

  const geometry = useMemo(() => {
    let x0 = Infinity
    let x1 = -Infinity
    let y0 = zero ? 0 : Infinity
    let y1 = -Infinity
    const see = (x, ...ys) => {
      for (const y of ys) {
        if (!Number.isFinite(y)) continue
        y0 = Math.min(y0, y)
        y1 = Math.max(y1, y)
      }
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
    }
    for (const s of series) {
      if (s.kind === 'ghost') for (const path of s.points) see(0, ...path)
      else if (s.kind === 'bars') for (const p of s.points) see(p.x0, 0, p.y), see(p.x1, p.y)
      else if (s.kind === 'band') for (const p of s.points) see(p.x, p.lo, p.hi)
      else for (const p of s.points) see(p.x, p.y)
      if (s.kind === 'ghost' && s.points.length) see(1)
    }
    if (!(x1 > x0) || !Number.isFinite(y0) || !Number.isFinite(y1)) return null
    const yTicks = getTicks(y0, y1)
    const xTicks = getTicks(x0, x1, Math.max(3, Math.floor(innerWidth / 90))).filter((t) => t >= x0 - 1e-9 && t <= x1 + 1e-9)
    const X = (v) => margin.left + ((v - x0) / (x1 - x0)) * innerWidth
    const Y = (v) => margin.top + ((yTicks.at(-1) - v) / (yTicks.at(-1) - yTicks[0])) * innerHeight
    const line = (points) => points.filter((p) => Number.isFinite(p.y)).map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(2)},${Y(p.y).toFixed(2)}`).join('')
    const shapes = series.map((s) => {
      if (s.kind === 'ghost') return s.points.map((ys) => line(ys.map((y, i) => ({ x: i / (ys.length - 1), y })))).join('')
      if (s.kind === 'bars') return s.points.map((p) => `M${X(p.x0) + 1},${Y(0)}V${Y(p.y)}H${Math.max(X(p.x0) + 2, X(p.x1) - 1)}V${Y(0)}Z`).join('')
      if (s.kind === 'band') {
        const ok = s.points.filter((p) => Number.isFinite(p.lo) && Number.isFinite(p.hi))
        return ok.length ? `${line(ok.map((p) => ({ x: p.x, y: p.lo })))}${line(ok.map((p) => ({ x: p.x, y: p.hi })).reverse()).replace('M', 'L')}Z` : ''
      }
      return line(s.points)
    })
    return { x0, x1, xTicks, yTicks, X, Y, shapes }
  }, [series, zero, innerWidth, innerHeight])

  const readable = series.filter((s) => s.kind !== 'ghost' && s.points.length)
  const tooltip = useMemo(() => {
    if (hover === null || !geometry) return null
    return readable.map((s) => {
      if (s.kind === 'bars') {
        const p = s.points.find((b) => hover >= b.x0 && hover < b.x1)
        return p && { s, text: `${number(p.x0, 2)}–${number(p.x1, 2)}: ${number(p.y, digits)}` }
      }
      const p = nearest(s.points, hover)
      return { s, text: s.kind === 'band' ? `${number(p.lo, digits)} to ${number(p.hi, digits)}` : number(p.y, digits) }
    }).filter(Boolean)
  }, [hover, geometry, readable, digits])

  const move = (event) => {
    const left = event.currentTarget.getBoundingClientRect().left
    const u = Math.min(1, Math.max(0, (event.clientX - left - margin.left) / innerWidth))
    setHover(geometry.x0 + u * (geometry.x1 - geometry.x0))
  }
  const key = (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!step) return
    event.preventDefault()
    const span = geometry.x1 - geometry.x0
    setHover((h) => Math.min(geometry.x1, Math.max(geometry.x0, (h ?? geometry.x0) + (step * span) / 50)))
  }

  return (
    <article className="card">
      <header>
        <div>
          <h2>{title}</h2>
          {note && <p>{note}</p>}
        </div>
      </header>
      {series.filter((s) => s.name).length > 1 && (
        <ul className="legend">
          {series.filter((s) => s.name).map((s) => (
            <li key={s.name}>
              <span className={`swatch c-${s.color} ${s.kind} ${s.dash ? 'dashed' : ''}`} aria-hidden="true" />
              {s.name}
            </li>
          ))}
        </ul>
      )}
      <div className="plot" ref={ref} style={{ height }}>
        {!geometry && <p className="message">Not enough data.</p>}
        {width > 0 && geometry && (
          <svg width={width} height={height} role="img" tabIndex={0} aria-label={`${title}. ${note ?? ''} Horizontal: ${xLabel}. Vertical: ${yLabel}. Use arrow keys to inspect.`}
            onPointerMove={move} onPointerLeave={() => setHover(null)} onBlur={() => setHover(null)} onKeyDown={key}>
            {geometry.yTicks.map((t) => (
              <g key={t}>
                <line className={t === 0 ? 'baseline' : 'grid'} x1={margin.left} x2={width - margin.right} y1={geometry.Y(t)} y2={geometry.Y(t)} />
                <text x={margin.left - 8} y={geometry.Y(t)} dy="0.32em" textAnchor="end">{`${t}`.replace('-', '−')}</text>
              </g>
            ))}
            {geometry.xTicks.map((t) => (
              <text key={t} x={geometry.X(t)} y={height - 24} textAnchor="middle">{`${t}`.replace('-', '−')}</text>
            ))}
            <text x={margin.left + innerWidth / 2} y={height - 6} textAnchor="middle">{xLabel}</text>
            {marker !== null && marker >= geometry.x0 && marker <= geometry.x1 && (
              <line className="crosshair" x1={geometry.X(marker)} x2={geometry.X(marker)} y1={margin.top} y2={margin.top + innerHeight} />
            )}
            {series.map((s, i) => (
              s.kind === 'dots'
                ? <g key={i} className={`dots c-${s.color}`}>{s.points.map((p, k) => Number.isFinite(p.y) && <circle key={k} cx={geometry.X(p.x)} cy={geometry.Y(p.y)} r="4" />)}</g>
                : <path key={i} className={`${s.kind} c-${s.color}`} d={geometry.shapes[i]} strokeDasharray={s.dash ? '6 5' : undefined} />
            ))}
            {hover !== null && <line className="crosshair" x1={geometry.X(hover)} x2={geometry.X(hover)} y1={margin.top} y2={margin.top + innerHeight} />}
          </svg>
        )}
        {tooltip && (
          <div className="tooltip" style={geometry.X(hover) < width / 2 ? { left: geometry.X(hover) + 12 } : { right: width - geometry.X(hover) + 12 }}>
            <span>{xLabel}: {number(hover, 2)}</span>
            {tooltip.map(({ s, text }) => (
              <span key={s.name ?? s.kind}>{s.name ? `${s.name}: ` : ''}<b>{text}</b></span>
            ))}
          </div>
        )}
      </div>
    </article>
  )
})
