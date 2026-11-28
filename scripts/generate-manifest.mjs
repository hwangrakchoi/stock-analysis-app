// Scan public/data for JSON/CSV datasets and write manifest.json. Hand-edited label, symbol,
// calendar, currency and adjustment values in an existing manifest are preserved.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ingest, parseDataset } from '../src/data/ingest.js'
import { CALENDARS } from '../src/data/calendar.js'

const dir = process.argv[2] ?? fileURLToPath(new URL('../public/data/', import.meta.url))
const target = join(dir, 'manifest.json')
let previous = []
try {
  previous = JSON.parse(readFileSync(target, 'utf8')).datasets ?? []
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}

const datasets = []
for (const file of readdirSync(dir).sort()) {
  const format = extname(file).slice(1).toLowerCase()
  if (file === 'manifest.json' || file.startsWith('.') || !['json', 'csv'].includes(format)) continue
  const buffer = readFileSync(join(dir, file))
  const old = previous.find((d) => d.file === file)
  try {
    const raw = parseDataset(buffer.toString('utf8'), format)
    const { report } = ingest(raw, { calendar: 'none' })
    if (!report.rows) throw new Error('no usable rows')
    const id = file.slice(0, -extname(file).length)
    const symbol = old?.symbol ?? id.replace(/[_-]?data$/i, '').toUpperCase()
    const calendar = old?.calendar ?? (report.frequency === 'daily' ? 'XNYS' : 'none')
    if (!CALENDARS[calendar]) throw new Error(`unknown calendar "${calendar}"`)
    datasets.push({
      id, file, format, symbol,
      label: old?.label ?? symbol,
      currency: old?.currency ?? 'USD',
      calendar,
      // null = not declared; the app falls back to its factor diagnosis
      adjustment: old?.adjustment ?? null,
      first: report.first, last: report.last, rows: report.rows,
      sha256: createHash('sha256').update(buffer).digest('hex'),
    })
  } catch (error) {
    console.error(`Skipped ${file}: ${error.message}`)
    // Keep going: one bad file should not block the others
  }
}
if (!datasets.length) process.exitCode = 1
writeFileSync(target, `${JSON.stringify({ version: 1, datasets }, null, 2)}\n`)
console.log(`manifest.json: ${datasets.map((d) => d.file).join(', ') || 'no datasets'}`)
