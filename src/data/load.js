import { ingest, parseDataset } from './ingest.js'

async function get(url, signal) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  return response
}

export async function loadManifest(base, signal) {
  const manifest = await (await get(`${base}data/manifest.json`, signal)).json()
  if (!Array.isArray(manifest.datasets) || !manifest.datasets.length) {
    throw new Error('data/manifest.json lists no datasets. Run "npm run manifest".')
  }
  return manifest
}

async function sha256(buffer) {
  // crypto.subtle only exists in secure contexts (https or localhost)
  if (!globalThis.crypto?.subtle) return null
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function loadDataset(base, entry, signal) {
  const buffer = await (await get(`${base}data/${encodeURIComponent(entry.file)}`, signal)).arrayBuffer()
  const raw = parseDataset(new TextDecoder().decode(buffer), entry.format)
  const data = ingest(raw, { calendar: entry.calendar })
  const hash = await sha256(buffer)
  if (hash && entry.sha256 && hash !== entry.sha256) {
    data.report.issues.unshift({
      severity: 'warning', code: 'hash', where: null,
      message: 'File differs from the manifest checksum; run "npm run manifest" to refresh it',
    })
  }
  return { ...data, hash, entry }
}
