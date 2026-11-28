import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ingest, parseCsv, parseDataset, defaultBasis, toDate, toNumber, toSeries } from '../src/data/ingest.js'
import { sessionsBetween } from '../src/data/calendar.js'
import { returns } from '../src/finance/transforms.js'
import { close, csvOf } from './helpers.js'

const row = (Date, Close, AdjClose = Close) => ({ Date, Open: Close, High: Close, Low: Close, Close, 'Adj Close': AdjClose, Volume: 10 })
const codes = (d) => d.report.issues.map((i) => i.code)

test('all fields survive ingestion', () => {
  const { rows } = ingest([{ Date: '2024-01-02', Open: 1, High: 3, Low: 0.5, Close: 2, 'Adj Close': 1.5, Volume: 0 }])
  const { open, high, low, close: c, adjClose, volume } = rows[0]
  assert.deepEqual([open, high, low, c, adjClose, volume], [1, 3, 0.5, 2, 1.5, 0])
})

test('CSV: quotes, thousands separators, CRLF, BOM, header aliases', () => {
  const rows = parseCsv('\uFEFFdate,"Adj. Close",Close,Note\r\n2024-01-02,"1,234.5",1250,"a ""b"", c"\r\n')
  assert.equal(rows[0].Note, 'a "b", c')
  const d = ingest(rows)
  assert.equal(d.rows[0].adjClose, 1234.5)
  assert.ok(codes(d).includes('extra-columns'))
  assert.throws(() => parseCsv('a,b\n"x'), /quoted/)
})

test('JSON and CSV versions of a dataset ingest identically', () => {
  const json = ingest(parseDataset(JSON.stringify([row('2024-01-02', 10, 9)]), 'json'))
  const csv = ingest(parseDataset(csvOf(['2024-01-02,10,10,10,10,9,10']), 'csv'))
  assert.deepEqual(json.rows, csv.rows)
})

test('empty cells are missing, never zero', () => {
  for (const v of ['', ' ', null, 'abc', NaN, Infinity]) assert.equal(toNumber(v), null)
  assert.equal(toNumber('1e3'), 1000)
  assert.equal(toNumber('1,2'), null)
})

test('only valid ISO dates are accepted', () => {
  assert.equal(toDate('2024-02-30'), null)
  assert.equal(toDate('01/02/2024'), null)
  assert.deepEqual(toDate('2024-02-29T00:00:00Z'), { date: '2024-02-29', intraday: false })
  assert.equal(toDate('2024-02-29 09:30').intraday, true)
})

test('every excluded row is reported; invalid prices stay in place as null', () => {
  const d = ingest([row('2024-01-03', 11), row('2024-01-02', 10), row('2024-01-02', 10), row('2024-01-03', 99), row('nope', 1), row('2024-01-04', -5), row('2024-01-05', 12)])
  assert.deepEqual(d.rows.map((r) => r.date), ['2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05'])
  assert.equal(d.rows[1].close, 11)
  assert.equal(d.rows[2].close, null)
  for (const code of ['unsorted', 'duplicate', 'conflicting-duplicate', 'bad-date', 'invalid-value']) assert.ok(codes(d).includes(code), code)
  assert.equal(d.report.excluded, d.report.issues.filter((i) => /excluded/.test(i.message)).length)
  const r = returns(toSeries(d, 'close').price)
  assert.deepEqual(r.map((v) => v === null), [true, false, true, true])
})

test('price basis selection and its default', () => {
  // Factor steps up once, ends at 1: backward dividend adjustment
  const raw = Array.from({ length: 60 }, (_, i) => row(new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10), 100, i < 30 ? 99 : 100))
  const d = ingest(raw)
  assert.equal(defaultBasis(d.report, null), 'adjusted')
  assert.equal(toSeries(d, 'adjusted').price[0], 99)
  assert.equal(toSeries(d, 'close').price[0], 100)
  // Adjustment appears only in the adjusted return
  close(returns(toSeries(d, 'adjusted').price)[30], Math.log(100 / 99))
  close(returns(toSeries(d, 'close').price)[30], 0)
  // Unknown convention or incomplete column: fall back to quoted prices
  assert.equal(defaultBasis(ingest(raw.map((r, i) => ({ ...r, 'Adj Close': 100 - (i % 7) }))).report, null), 'close')
  assert.equal(defaultBasis(ingest(raw.map((r, i) => (i === 5 ? { ...r, 'Adj Close': '' } : r))).report, 'declared'), 'close')
})

test('missing sessions are detected against the NYSE calendar and break returns', () => {
  // 2024-01-15 was Martin Luther King Jr. Day; 2024-01-17 is missing
  const d = ingest(['2024-01-12', '2024-01-16', '2024-01-18', '2024-01-19', '2024-01-22', '2024-01-23', '2024-01-24', '2024-01-25'].map((x, i) => row(x, 10 + i)), { calendar: 'XNYS' })
  assert.deepEqual(d.gapBefore, [false, false, true, false, false, false, false, false])
  assert.equal(d.report.missingSessions, 1)
  assert.equal(returns(...Object.values({ p: toSeries(d, 'close').price, t: 'log', b: d.gapBefore }))[2], null)
  assert.ok(toSeries(d, 'close', 'bridge').gapBefore.every((g) => !g))
})

test('calendar: holidays and special closures', () => {
  assert.deepEqual(sessionsBetween('XNYS', '2001-09-10', '2001-09-17'), [])
  assert.deepEqual(sessionsBetween('XNYS', '2012-10-26', '2012-10-31'), [])
  assert.deepEqual(sessionsBetween('XNYS', '2024-03-28', '2024-04-01'), []) // Good Friday
  assert.deepEqual(sessionsBetween('XNYS', '2021-12-30', '2022-01-03'), ['2021-12-31']) // Saturday New Year not observed
})

test('unusual sampling, OHLC errors and jumps are reported', () => {
  const weekly = ingest(Array.from({ length: 10 }, (_, i) => row(new Date(Date.UTC(2024, 0, 1 + 7 * i)).toISOString().slice(0, 10), 10)), { calendar: 'XNYS' })
  assert.equal(weekly.report.frequency, 'weekly')
  assert.ok(codes(weekly).includes('sampling'))
  const bad = ingest([row('2024-01-02', 10), { ...row('2024-01-03', 5), High: 4 }])
  assert.ok(codes(bad).includes('ohlc') && codes(bad).includes('jump'))
})

test('the bundled SPY file is complete and has no validation issues', () => {
  const raw = JSON.parse(readFileSync(new URL('../public/data/spy_data.json', import.meta.url), 'utf8'))
  const d = ingest(raw, { calendar: 'XNYS' })
  assert.equal(d.rows.length, raw.length)
  assert.deepEqual(d.report.issues, [])
  assert.equal(defaultBasis(d.report, null), 'adjusted')
  assert.equal(d.rows[0].adjClose, raw[0]['Adj Close'])
})

test('manifest generator finds JSON and CSV and keeps edited fields', () => {
  const dir = mkdtempSync(join(tmpdir(), 'manifest-'))
  const script = fileURLToPath(new URL('../scripts/generate-manifest.mjs', import.meta.url))
  const run = () => execFileSync(process.execPath, [script, dir], { stdio: 'pipe' })
  try {
    writeFileSync(join(dir, 'abc.csv'), csvOf(['2024-01-02,10,10,10,10,9,10', '2024-01-03,10,10,10,10,9,10']))
    writeFileSync(join(dir, 'xyz_data.json'), JSON.stringify([row('2024-01-02', 10)]))
    run()
    const path = join(dir, 'manifest.json')
    const manifest = JSON.parse(readFileSync(path, 'utf8'))
    assert.deepEqual(manifest.datasets.map((d) => d.symbol), ['ABC', 'XYZ'])
    manifest.datasets[0].label = 'Edited'
    writeFileSync(path, JSON.stringify(manifest))
    run()
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).datasets[0].label, 'Edited')
  } finally {
    rmSync(dir, { recursive: true })
  }
})
