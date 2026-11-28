export function Select({ label, value, options, onChange, title }) {
  return (
    <label title={title}>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
    </label>
  )
}

// Commits on blur or Enter so that partly typed values are never applied
export function NumberField({ label, value, min, max, step = 1, onCommit, title }) {
  const commit = (event) => {
    const v = Number(event.target.value)
    if (event.target.value === '' || !Number.isFinite(v)) event.target.value = value
    else {
      const clamped = Math.min(max, Math.max(min, step === 1 ? Math.round(v) : v))
      event.target.value = clamped
      if (clamped !== value) onCommit(clamped)
    }
  }
  return (
    <label title={title}>
      {label}
      <input key={value} type="number" defaultValue={value} min={min} max={max} step={step}
        onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit(e)} />
    </label>
  )
}

export function DateField({ label, value, min, max, onChange }) {
  return (
    <label>
      {label}
      <input type="date" value={value} min={min} max={max} onChange={(e) => e.target.value && onChange(e.target.value)} />
    </label>
  )
}

export function Warnings({ items }) {
  return items.length ? <ul className="warnings">{items.map((w) => <li key={w}>{w}</li>)}</ul> : null
}

export function Table({ caption, head, rows }) {
  return (
    <div className="table-scroll">
      <table>
        {caption && <caption>{caption}</caption>}
        <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => <tr key={i}>{r.map((c, k) => (k ? <td key={k}>{c}</td> : <th key={k} scope="row">{c}</th>))}</tr>)}
        </tbody>
      </table>
    </div>
  )
}
