import test from 'node:test'
import assert from 'node:assert/strict'
import { gamma, zeta, twoXi, xi, excursionMaxCdf, bpyCdf, bpyQuantile, meanExcursion } from '../src/math/special.js'
import { brownianExcursionMax } from '../src/models/models.js'
import { makeRng } from '../src/math/random.js'
import { moment, S_GRID } from '../src/stats/moments.js'
import { mean, sorted, ecdfAt, holm, wilson, ksDistance, quantile, stdev } from '../src/math/stats.js'
import { close } from './helpers.js'

test('gamma matches closed forms', () => {
  close(gamma(0.5), Math.sqrt(Math.PI), 1e-13)
  close(gamma(0.25), 3.625609908221908, 1e-12)
  close(gamma(1), 1, 1e-13)
  close(gamma(2.5), (3 * Math.sqrt(Math.PI)) / 4, 1e-13)
  close(gamma(6) / 120, 1, 1e-13)
})

test('zeta matches published values', () => {
  close(zeta(1.5), 2.612375348685488, 1e-12)
  close(zeta(2), Math.PI ** 2 / 6, 1e-12)
  close(zeta(3), 1.2020569031595942, 1e-12)
  close(zeta(4), Math.PI ** 4 / 90, 1e-12)
  close(zeta(5), 1.03692775514337, 1e-12)
  close(zeta(0.5), -1.4603545088095868, 1e-11)
  assert.throws(() => zeta(1), RangeError)
})

test('xi: closed forms, removable singularity, functional equation', () => {
  close(twoXi(1), 1)
  close(twoXi(1.0001), 1, 1e-4)
  close(twoXi(2), Math.PI / 3, 1e-12)
  close(twoXi(4), (2 * Math.PI ** 2) / 15, 1e-12)
  close(xi(3), twoXi(3) / 2)
  for (const s of [0.1, 0.3, 0.45]) close(twoXi(s), twoXi(1 - s), 1e-10)
})

test('BPY identity: moments integrated from the Chung–Kennedy law equal 2ξ(s)', () => {
  // E[X^s] = ∫ s x^{s−1} P(X > x) dx, an evaluation that uses neither Γ nor ζ
  for (const s of S_GRID) {
    const h = 1e-4
    let integral = 0
    for (let x = h / 2; x < 8; x += h) integral += s * x ** (s - 1) * (1 - bpyCdf(x)) * h
    close(integral, twoXi(s), 1e-6)
  }
})

test('maximum CDF: two series agree, is monotone, quantile inverts it', () => {
  close(excursionMaxCdf(0.999999), excursionMaxCdf(1.000001), 1e-5)
  let last = 0
  for (let x = 0.05; x < 4; x += 0.01) {
    const p = excursionMaxCdf(x)
    assert.ok(p >= last - 1e-12)
    last = p
  }
  for (const p of [0.01, 0.5, 0.99]) close(bpyCdf(bpyQuantile(p)), p, 1e-10)
  close(meanExcursion(0.5), Math.sqrt(2 / Math.PI), 1e-12)
})

test('simulated Brownian excursion maxima reproduce 2ξ(s)', () => {
  const rng = makeRng(42)
  const xs = Array.from({ length: 20000 }, () => Math.sqrt(2 / Math.PI) * brownianExcursionMax(128, rng))
  for (const s of [1, 2, 3, 4]) {
    const se = stdev(xs.map((x) => x ** s)) / Math.sqrt(xs.length)
    close(moment(xs, s), twoXi(s), 5 * se)
  }
  const ys = sorted(xs)
  for (const p of [0.1, 0.5, 0.9]) close(ecdfAt(ys, bpyQuantile(p)), p, 0.02)
})

test('random numbers are reproducible, stream-separated and correctly distributed', () => {
  const draw = (seed, stream) => Array.from({ length: 5 }, ((r) => () => r.uniform())(makeRng(seed, stream)))
  assert.deepEqual(draw(1, 2), draw(1, 2))
  assert.notDeepEqual(draw(1, 2), draw(1, 3))
  const rng = makeRng(9)
  const z = Array.from({ length: 50000 }, () => rng.normal())
  close(mean(z), 0, 0.02)
  close(stdev(z), 1, 0.02)
  const t = Array.from({ length: 50000 }, () => rng.standardT(8))
  close(stdev(t), 1, 0.03)
  // Streams with consecutive seeds must not be correlated
  const a = Array.from({ length: 4000 }, (_, i) => makeRng(1, i).normal())
  const b = Array.from({ length: 4000 }, (_, i) => makeRng(2, i).normal())
  close(mean(a), 0, 0.08)
  close(mean(a.map((v, i) => v * b[i])), 0, 0.08)
})

test('statistics helpers', () => {
  close(quantile([1, 2, 3, 4], 0.5), 2.5)
  assert.deepEqual(holm([0.01, 0.04, 0.03]).map((p) => +p.toFixed(4)), [0.03, 0.06, 0.06])
  close(ksDistance(sorted([1, 2, 3]), sorted([4, 5])), 1)
  close(ksDistance(sorted([1, 2]), sorted([1, 2])), 0)
  const w = wilson(5, 10)
  close(w.lo, 0.2366, 1e-3)
  close(w.hi, 0.7634, 1e-3)
})
