import test from 'node:test'
import assert from 'node:assert/strict'
import { EXCURSION_COLUMNS, metadata, toCsv } from '../src/export/export.js'
import { parseCsv } from '../src/data/ingest.js'
import { computeIndicators } from '../src/finance/indicators.js'
import { extractExcursions } from '../src/excursions/extract.js'
import { DEFAULT_CONFIG } from '../src/finance/config.js'
import { gbmSeries } from './helpers.js'

test('CSV export round-trips through the CSV parser', () => {
  const rows = [{ a: 'x,"y"', b: 1.5, c: null }, { a: 'line\nbreak', b: NaN, c: 0 }]
  assert.deepEqual(parseCsv(toCsv(rows)), [{ a: 'x,"y"', b: '1.5', c: '' }, { a: 'line\nbreak', b: '', c: '0' }])
})

test('excursion export columns exist on excursions', () => {
  const s = gbmSeries(400)
  const [e] = extractExcursions('growth', s, computeIndicators(s, DEFAULT_CONFIG), DEFAULT_CONFIG)
  for (const c of EXCURSION_COLUMNS) if (c !== 'X') assert.ok(c in e, c)
})

test('metadata is serializable and names the data and the parameters', () => {
  const m = JSON.parse(JSON.stringify(metadata({ entry: { id: 'a', file: 'a.csv', symbol: 'A', sha256: 'h' }, hash: null }, 'adjusted', DEFAULT_CONFIG, { seed: 3 })))
  assert.equal(m.dataset.sha256, 'h')
  assert.equal(m.config.volWindow, DEFAULT_CONFIG.volWindow)
  assert.equal(m.seed, 3)
})
