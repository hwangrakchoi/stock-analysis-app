const cell = (v) => {
  if (v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v))) return ''
  const text = String(v)
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function toCsv(rows, columns = Object.keys(rows[0] ?? {})) {
  return [columns.map(cell).join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\r\n') + '\r\n'
}

export const EXCURSION_COLUMNS = [
  'metric', 'status', 'direction', 'startDate', 'firstDate', 'lastDate', 'endDate', 'peakDate', 'start', 'end', 'duration',
  'durationIsLowerBound', 'observations', 'endReason', 'maxAbs', 'maxAbsLog', 'timeToMax', 'area', 'logReturn', 'simpleReturn',
  'realizedVol', 'priorVol', 'incrementSd', 'quadraticVariation', 'X',
]

// Everything needed to repeat a calculation on the same file
export function metadata({ entry, hash }, basis, config, extra = {}) {
  return {
    application: 'stock-analysis-app',
    schema: 1,
    exportedAt: new Date().toISOString(),
    dataset: { id: entry.id, file: entry.file, symbol: entry.symbol, sha256: hash ?? entry.sha256, calendar: entry.calendar, declaredAdjustment: entry.adjustment },
    priceBasis: basis,
    config,
    generator: 'xoshiro128** seeded by (seed, replicate)',
    ...extra,
  }
}

export function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export const downloadCsv = (name, rows, columns) => download(`${name}.csv`, toCsv(rows, columns), 'text/csv')
export const downloadJson = (name, value) => download(`${name}.json`, JSON.stringify(value, null, 2), 'application/json')
