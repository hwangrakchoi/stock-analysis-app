import { mean, quantileSorted, sorted, wilson } from '../math/stats.js'
import { makeRng } from '../math/random.js'
import { stationaryIndices, defaultBlock } from '../stats/moments.js'

export const MIN_AT_RISK = 20
const Z = 1.959963984540054

/**
 * Discrete life table of excursion lengths in observations.
 * h(j) = P(length = j | length ≥ j). A right-censored excursion seen for c observations is at
 * risk for h(1) … h(c−1). Left-censored excursions have unknown age and are left out.
 */
export function makeLifeTable() {
  const events = []
  const censored = []
  let nEvents = 0
  let exposure = 0
  return {
    add(length, event) {
      const target = event ? events : censored
      target[length] = (target[length] ?? 0) + 1
      if (event) nEvents++
      exposure += event ? length : length - 1
    },
    get events() {
      return nEvents
    },
    // Constant per-session hazard, the age-blind baseline
    get meanHazard() {
      return exposure ? nEvents / exposure : NaN
    },
    /** P(end within k more observations | alive at age a), with a Greenwood log-log interval */
    endWithin(a, k, minimum = MIN_AT_RISK) {
      const top = Math.max(events.length, censored.length) - 1
      let risk = 0
      for (let j = a; j <= top; j++) risk += (events[j] ?? 0) + (j > a ? (censored[j] ?? 0) : 0)
      const atRisk = risk
      let survival = 1
      let greenwood = 0
      for (let j = a; j < a + k; j++) {
        if (risk < (j === a ? minimum : Math.min(minimum, 10))) return { p: null, atRisk, reason: `only ${risk} comparable excursions at age ${j}` }
        const d = events[j] ?? 0
        survival *= 1 - d / risk
        if (d === risk) {
          survival = 0
          break
        }
        greenwood += d / (risk * (risk - d))
        risk -= d + (censored[j + 1] ?? 0) // censored at j+1 are not at risk for h(j+1)
      }
      return { p: 1 - survival, atRisk, ...survivalInterval(survival, greenwood) }
    },
  }
}

// Complementary log-log interval for a survival probability, returned for 1 − S
function survivalInterval(S, greenwood) {
  if (!(S > 0 && S < 1) || !(greenwood > 0)) return { lo: null, hi: null }
  const se = Math.sqrt(greenwood) / Math.abs(Math.log(S))
  return { lo: 1 - S ** Math.exp(-Z * se), hi: 1 - S ** Math.exp(Z * se) }
}

/** Kaplan–Meier over magnitude: P(M ≥ L | M ≥ m). Open excursions are right-censored at their current maximum. */
export function magnitudeExceedance(sample, m, L, minimum = MIN_AT_RISK) {
  const ordered = sample.filter((o) => o.magnitude >= m).sort((a, b) => a.magnitude - b.magnitude)
  const atRisk = ordered.length
  if (atRisk < minimum) return { p: null, atRisk, reason: `only ${atRisk} comparable excursions reached this magnitude` }
  let S = 1
  let greenwood = 0
  for (let i = 0; i < ordered.length;) {
    const v = ordered[i].magnitude
    if (v >= L) break
    const risk = ordered.length - i
    let d = 0
    while (i < ordered.length && ordered[i].magnitude === v) d += ordered[i++].event ? 1 : 0
    if (risk < Math.min(minimum, 10)) return { p: null, atRisk, reason: 'too few excursions observed near the target magnitude' }
    S *= 1 - d / risk
    if (S === 0) break
    greenwood += d / (risk * (risk - d))
  }
  const ci = survivalInterval(S, greenwood)
  return { p: S, atRisk, lo: ci.hi === null ? null : 1 - ci.hi, hi: ci.lo === null ? null : 1 - ci.lo }
}

// The excursion in progress at observation t, described only by data up to t
export function stateAt(excursions, x, t) {
  const e = excursions.find((c) => c.first <= t && t <= c.last)
  if (!e) return null
  let runningMax = 0
  for (let i = e.first; i <= t; i++) runningMax = Math.max(runningMax, Math.abs(x[i]))
  return { excursion: e, direction: e.direction, age: t - e.first + 1, runningMax, current: Math.abs(x[t]), leftCensored: e.leftCensored }
}

/** Comparison set at time t: earlier same-direction excursions as they were known at t */
export function comparisonSet(excursions, state) {
  return excursions
    .filter((e) => e.direction === state.direction && e.first < state.excursion.first && !e.leftCensored)
    .map((e) => ({ excursion: e, length: e.observations, event: !e.rightCensored, magnitude: e.maxAbs }))
}

export function conditionalAnalysis(excursions, x, t, { horizons, levels, durations }) {
  const state = stateAt(excursions, x, t)
  if (!state) return { state: null, reason: 'The metric is on its baseline, or unavailable, at this date.' }
  if (state.leftCensored) return { state, reason: 'The current excursion began before the available data, so its age is unknown.' }
  const set = comparisonSet(excursions, state)
  const table = makeLifeTable()
  for (const o of set) table.add(o.length, o.event)
  const cohortAt = (L) => {
    // Alive at the current age with running maximum still below L then
    const cohort = set.filter((o) => {
      if (!o.event || o.length < state.age) return false
      for (let i = 0; i < state.age; i++) if (Math.abs(x[o.excursion.first + i]) >= L) return false
      return true
    })
    const k = cohort.filter((o) => o.magnitude >= L).length
    return cohort.length < MIN_AT_RISK ? { p: null, n: cohort.length } : { ...wilson(k, cohort.length), n: cohort.length }
  }
  return {
    state,
    comparisons: set.length,
    ending: horizons.map((k) => ({ k, ...table.endWithin(state.age, k) })),
    continuing: durations.map((D) => {
      if (D <= state.age) return { D, p: 1, reached: true }
      const r = table.endWithin(state.age, D - state.age)
      return { D, atRisk: r.atRisk, reason: r.reason, p: r.p === null ? null : 1 - r.p, lo: r.hi == null ? null : 1 - r.hi, hi: r.lo == null ? null : 1 - r.lo }
    }),
    exceeding: levels.map((L) => (L <= state.runningMax
      ? { L, p: 1, reached: true }
      : { L, ...magnitudeExceedance(set, state.runningMax, L), ageMatched: cohortAt(L) })),
  }
}

/**
 * Chronological check of the end-within-k forecasts: for every session, forecast from
 * excursions already finished, then score. The baseline ignores age (constant hazard).
 * Uncertainty resamples blocks of whole excursions.
 */
export function validateConditional(excursions, { k = 5, from = 0, replicates = 1000, seed = 1 }) {
  const clusters = []
  for (const direction of [1, -1]) {
    const table = makeLifeTable()
    for (const e of excursions) {
      if (e.direction !== direction) continue
      if (!e.leftCensored && e.first >= from) {
        const rows = []
        for (let a = 1; a <= e.observations; a++) {
          const known = !e.rightCensored || e.observations >= a + k
          if (!known) continue
          const forecast = table.endWithin(a, k)
          if (forecast.p === null) break // later ages have fewer comparisons still
          const outcome = !e.rightCensored && e.observations <= a + k - 1 ? 1 : 0
          const base = 1 - (1 - table.meanHazard) ** k
          rows.push({ p: forecast.p, base, outcome })
        }
        if (rows.length) clusters.push({ first: e.first, rows })
      }
      if (!e.leftCensored) table.add(e.observations, !e.rightCensored)
    }
  }
  clusters.sort((a, b) => a.first - b.first)
  const rows = clusters.flatMap((c) => c.rows)
  if (clusters.length < MIN_AT_RISK) return { n: rows.length, clusters: clusters.length, sufficient: false }
  const score = (set) => {
    let model = 0
    let base = 0
    let n = 0
    for (const c of set) for (const r of c.rows) {
      model += (r.p - r.outcome) ** 2
      base += (r.base - r.outcome) ** 2
      n++
    }
    return { model: model / n, base: base / n, skill: 1 - model / base }
  }
  const rng = makeRng(seed, 104729)
  const skills = sorted(Array.from({ length: replicates }, () =>
    score(Array.from(stationaryIndices(clusters.length, defaultBlock(clusters.length), rng), (i) => clusters[i])).skill))
  const reliability = Array.from({ length: 10 }, (_, b) => {
    const bin = rows.filter((r) => Math.min(9, Math.floor(r.p * 10)) === b)
    return { bin: b, n: bin.length, forecast: mean(bin.map((r) => r.p)), observed: mean(bin.map((r) => r.outcome)) }
  }).filter((b) => b.n)
  return { sufficient: true, k, n: rows.length, clusters: clusters.length, ...score(clusters), skillLo: quantileSorted(skills, 0.025), skillHi: quantileSorted(skills, 0.975), reliability }
}
