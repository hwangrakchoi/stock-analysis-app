// Nelder–Mead simplex minimization with deterministic restarts
export function nelderMead(f, x0, { step = 0.5, maxIter = 2000, tol = 1e-9, restarts = 2 } = {}) {
  let best = { x: x0, f: f(x0) }
  let converged = false
  for (let r = 0; r <= restarts; r++) {
    const n = best.x.length
    const simplex = [best]
    for (let i = 0; i < n; i++) {
      const x = [...best.x]
      x[i] += step / (r + 1)
      simplex.push({ x, f: f(x) })
    }
    converged = false
    for (let iter = 0; iter < maxIter; iter++) {
      simplex.sort((a, b) => a.f - b.f)
      const size = Math.max(...simplex.map((v) => Math.max(...v.x.map((c, i) => Math.abs(c - simplex[0].x[i])))))
      if (Math.abs(simplex[n].f - simplex[0].f) < tol && size < 1e-5) {
        converged = true
        break
      }
      const centroid = best.x.map((_, i) => simplex.slice(0, n).reduce((s, v) => s + v.x[i], 0) / n)
      const at = (t) => {
        const x = centroid.map((c, i) => c + t * (simplex[n].x[i] - c))
        return { x, f: f(x) }
      }
      const reflected = at(-1)
      if (reflected.f < simplex[0].f) {
        const expanded = at(-2)
        simplex[n] = expanded.f < reflected.f ? expanded : reflected
      } else if (reflected.f < simplex[n - 1].f) {
        simplex[n] = reflected
      } else {
        const contracted = reflected.f < simplex[n].f ? at(-0.5) : at(0.5)
        if (contracted.f < Math.min(reflected.f, simplex[n].f)) simplex[n] = contracted
        else {
          for (let i = 1; i <= n; i++) {
            const x = simplex[i].x.map((c, k) => simplex[0].x[k] + 0.5 * (c - simplex[0].x[k]))
            simplex[i] = { x, f: f(x) }
          }
        }
      }
    }
    simplex.sort((a, b) => a.f - b.f)
    best = simplex[0]
  }
  return { ...best, converged }
}
