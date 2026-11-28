// Seeded xoshiro128** generator: every simulation is reproducible from (seed, stream).

const rotl = (x, k) => (x << k) | (x >>> (32 - k))

export function makeRng(seed, stream = 0) {
  let h = (seed ^ Math.imul(stream + 1, 0x9e3779b9)) >>> 0
  const splitmix = () => {
    h = (h + 0x9e3779b9) >>> 0
    let z = h
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b)
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35)
    return (z ^ (z >>> 16)) >>> 0
  }
  // Decorrelate nearby (seed, stream) pairs before filling the state
  splitmix()
  h = (splitmix() ^ Math.imul(stream, 0x6c8e9cf5) ^ seed) >>> 0
  const s = [splitmix(), splitmix(), splitmix(), splitmix()]
  if (!s.some(Boolean)) s[0] = 1
  const next = () => {
    const result = Math.imul(rotl(Math.imul(s[1], 5), 7), 9) >>> 0
    const t = s[1] << 9
    s[2] ^= s[0]
    s[3] ^= s[1]
    s[1] ^= s[2]
    s[0] ^= s[3]
    s[2] ^= t
    s[3] = rotl(s[3], 11)
    return result
  }
  // 53-bit uniform on (0, 1)
  const uniform = () => ((next() >>> 5) * 67108864 + (next() >>> 6) + 0.5) / 9007199254740992
  let spare = null
  const normal = () => {
    if (spare !== null) {
      const v = spare
      spare = null
      return v
    }
    const r = Math.sqrt(-2 * Math.log(uniform()))
    const theta = 2 * Math.PI * uniform()
    spare = r * Math.sin(theta)
    return r * Math.cos(theta)
  }
  // Gamma(shape ≥ 1, 1), Marsaglia–Tsang
  const gammaVariate = (shape) => {
    if (shape < 1) return gammaVariate(shape + 1) * uniform() ** (1 / shape)
    const d = shape - 1 / 3
    const c = 1 / Math.sqrt(9 * d)
    for (;;) {
      const x = normal()
      const v = (1 + c * x) ** 3
      if (v > 0 && Math.log(uniform()) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v
    }
  }
  // Unit-variance Student t, ν > 2
  const standardT = (nu) => normal() * Math.sqrt((nu - 2) / (2 * gammaVariate(nu / 2)))
  return { uniform, normal, standardT, int: (n) => Math.floor(uniform() * n) }
}
