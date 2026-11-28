# Stock analysis and excursion research

A static React/Vite app for studying excursions (runs away from a baseline) in daily price data, and for comparing them with stochastic reference models. No backend, API or credentials.

## Run

```sh
npm install
npm run dev          # regenerates the dataset manifest, then starts Vite
npm test             # numerical and statistical tests (Node's built-in runner, Node 22+)
npm run lint
npm run build        # static site in dist/
npm run experiment -- --reps 499 --model gbm,garch,garcht --out results.json
```

Experiment options: `--dataset`, `--basis adjusted|close`, `--split 0.6`, `--train split|full`, `--evaluate out|full`, `--seed`.

## Add a dataset

Put a `.json` (array of rows, or `{ "data": [...] }`) or `.csv` file in `public/data/`, then run `npm run manifest` (`dev` and `build` do it too). Columns, in any letter case: `Date` (YYYY-MM-DD), `Open`, `High`, `Low`, `Close`, `Adj Close`, `Volume`. One row per date. Only `Date` and one price column are required.

You may edit `label`, `symbol`, `currency`, `calendar` (`XNYS`, `weekdays`, `24x7`, `none`) and `adjustment` (a description of the adjustment convention) in `public/data/manifest.json`; regeneration keeps them. New daily files are assumed to follow `XNYS`.

Adjusted prices are the default only if complete and their convention is declared or recognizable (a nondecreasing step factor ending at 1).

## Layout

| Folder in `src/` | Contents |
| --- | --- |
| `data` | CSV/JSON parsing, validation, NYSE calendar, loading |
| `math` | Γ, ζ, ξ, excursion-maximum law, seeded random numbers, statistics, Nelder–Mead |
| `finance` | configuration, causal transformations, indicators |
| `excursions` | extraction, censoring, normalization |
| `stats` | moments, stationary bootstrap |
| `models` | GBM, GARCH(1,1), GARCH-t, return bootstrap |
| `research` | shared pipeline, benchmark, conditional probabilities, walk-forward backtest |
| `workers`, `components`, `export` | Web Worker, interface, CSV/JSON export |

`research/pipeline.js` is the only analytical path; historical and synthetic prices both use it.

## Conventions

- One step is one observation (trading session). Windows look only backwards and never span missing data unless you choose to bridge it.
- Causal indicators are computed on the whole file, then sliced for display. Two modes depend on the visible range, are labeled as such, and are never used for excursions: the selected-period drawdown and the retrospective volatility reference. *Original dashboard definitions* in the settings restores the first version's formulas.
- Crossings are interpolated linearly. A baseline value ends an excursion. Censored and ongoing excursions are never counted as completed.
- Brownian scaling is offered only for log drawdowns from the historical maximum. σ√T is measured as the square root of the quadratic variation of the excursion. The sampling-corrected form adds 2 × 0.5826σ to M, for the parts of both maxima that daily sampling misses.
- Benchmark p-values are Monte Carlo ranks. They are withheld below 30 excursions, below 99 replicates, or if over 5% of replicates are too sparse. Joint moment tests use max-|t|; tests in a session are Holm-corrected.
- Departures from a reference model are not forecasts and do not imply profitable trading.
