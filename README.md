# Assay Optimisation Copilot: interview case study demo

One self-contained HTML file. It is both the presentation and a working demo. It runs offline
from a local file, with no network calls, no dependencies and no backend.

- **Try it online:** https://sam-wo.github.io/assay-copilot/ (GitHub Pages, deployed from `dist/` by `.github/workflows/pages.yml` on every push to `master`).
- **Deliverable:** `dist/assay-copilot.html` (~300 KB). The PDF fallback is `dist/assay-copilot-fallback.pdf`; `dist/assay-copilot-fallback-cell.pdf` holds the two cell-mode screens (guard rail off, then on).
- **Develop:** open `src/index.html` directly. Classic scripts on a global `AC` namespace.
- **Build:** `node build.mjs`. This only inlines `src/` into one file; it is not a build system.
- **Tests:**
  - `node tests/engine.test.mjs`: 57 checks over 300 seeds per configuration, about 75 s.
  - `node tests/v1.test.mjs`: 40 checks.
  - `node tests/failure-copy.test.mjs`: section 5 text agrees with its run, over 20 seeds × 7 states.
  - `node tests/golden.test.mjs`: biochem output is bit-identical to the recorded digests (`--write` re-records them).
  - `node tests/cell.test.mjs`: 15 checks on the cell-based assay: the confound, the guard rail, constraints and the calendar, over 30 seeds.
- **PDF fallback:** after a rebuild, run:
  `chrome --headless=new --no-pdf-header-footer --print-to-pdf=dist/assay-copilot-fallback.pdf "file:///…/dist/assay-copilot.html?autoload&steps=all&reveal"`
- **Deploy (homelab):** run `./deploy/deploy.sh user@host`. It uses the same pattern as onco-ward:
  Caddy on port 8092 behind the Cloudflare Tunnel. Add a tunnel ingress for the chosen subdomain
  pointing to `http://localhost:8092`, then set `LIVE_URL` in `src/js/sections/s7-process.js`.

## Driving it live

| Key | Action |
|---|---|
| ← → (also PgUp/PgDn) | Previous/next section. Ignored while a slider or text box has focus. |
| 1–7, Home/End | Jump to a section |
| R | Reset the current section |
| Space or N (section 3) | Run the next plate |
| E (section 3) | Run the race to completion |

Present in F11 fullscreen. Every section was measured to fit 1920×1080 with no rendered text
below 14px.

Dev URL flags (harmless): `?steps=2` or `?steps=all` (race), `?autoload` or `?autoload=all`
(v1 tool), `?reveal` (decision table), `?fail=cold,deceptive,edge,constraints&noise=0.2` (section 5).
Put the query before the `#section`.

## Default seed 111: what the audience sees

- **Race:**
  - BO qualifies on plate 2, with confirmed Z′ going 0.40 → 0.61.
  - DoE qualifies on plate 3, going −0.15 → 0.10 → 0.58.
  - OFAT never qualifies: it stalls at 0.29, below the local-optimum line.
- **Section 5 on the same seed:**
  - Cold start: BO needs 4 plates.
  - Deceptive surface: BO fails.
  - Noise 0.30: nobody qualifies.
  - Constraints: 4 BO picks are rejected for using DTT above pH 8.5, and BO still qualifies on plate 2.
  - Edge ring: BO's plate-2 pick sits on the edge (observed 0.67, true 0.47), so it needs 4 plates.

## Honest caveats

These are true of the simulation, so say them before an interviewer finds them:

1. **The finish line is confirmed Z′.** The race plots the true Z′ of each strategy's pick, as a
   confirmation plate would measure it, not the best noisy observation. The maximum of noisy
   readings rises with noise, which would reward bad assays.
2. **BO is warm-started.** It begins from 24 historical points on a related enzyme, which agree on
   pH/DTT and are about 4× off on the enzyme:substrate optimum. The cold-start toggle removes them.
   With warm start, BO qualifies on plate 1 for 56% of seeds. Its ordering ahead of DoE and OFAT
   holds on 89% of seeds and ties with DoE on another 9%.
3. **The OFAT trap depends on bench order:** pH scanned before DTT, starting from a buffer with no
   DTT. That is the usual habit, but with DTT scanned first, OFAT qualifies on about 60% of seeds.
   That *is* the point: OFAT's answer depends on the order you happen to choose, because of the
   pH×DTT interaction.
4. **DoE aliasing is real.** In the 2^(6−2) resolution-IV screen, enzyme×substrate is aliased with
   DTT×DMSO, and the effects view shows that.
5. **The deceptive surface beats everyone.** BO fails on 86% of seeds, but DoE rescues only 3%. The
   lesson is "BO commits to what history said", not "DoE wins".
6. **The edge ring hurts BO and OFAT, not DoE.** DoE's randomised run order turns the edge bias into
   scatter. That's a good classical-statistics point.
7. **The noise slider degrades the assay itself**, through well-to-well scatter, not just the
   measurement. Best achievable Z′ falls from 0.73 to 0.42 at σ = 0.30. "Fix the assay, not the
   algorithm."
8. **v1 tool:** with the edge effect on, the curve tops out near 87% because the high controls sit
   in edge columns. That is a real reason to keep controls off the edge.

## Layout

`src/js/core/`: the engine. `assay-kit.js` holds the shared parameter space (including categorical
dimensions), the Z′ scale and createAssay. `assay-biochem.js` and `assay-cell.js` are the two assay
definitions. Then `gp.js` (with an overlap kernel for categorical dimensions), `strategies.js`, and the v1
engine (`fit4pl.js`, ported from pplot's Levenberg–Marquardt fit, and `platefile.js`).
`src/js/ui/`: the shell, DOM helpers and shared charts. `src/js/sections/s1…s7`: one file per section; `a1-deploy.js` is the untimed appendix (key A): data requirements and a proposed tech stack for the deployed tool.
`CONTRACT.md`: the engine API and the build rules.

## Cell-based mode (section 3, press C)

- **The assay:** a 384-well luciferase reporter run in inhibitor mode, with 6 vehicle + 6 reference-inhibitor wells per condition and a multiplexed viability readout.
- **Parameters:** seeding density, serum, exposure, duration, DMSO and coating (categorical).
- **Structured noise:** a second-ring edge effect; passage drift, bridged through reference-condition controls; and 6 + 6-well sampling noise on Z′.
- **Calendar and budget:** 3–4 days per plate, with a fixed budget of 5 plates.
- **The cytotoxicity confound:** with low serum, long exposure and high DMSO, the reference inhibitor kills the cells, which gives Z′ ≈ 0.77 against about 0.58 for the best viable assay.
- **The guard rail** (press G): BO uses EI weighted by P(viability ≥ 80%) from a second GP, and dead-cell Z′ values are dropped from the Z′ model. OFAT and DoE get a desirability penalty.
- **Default seed 130:** chosen by `tests/seedsearch-cell.mjs` as a typical run.
- **Dev flags:** `?assay=cell` and `&guard=1`.
