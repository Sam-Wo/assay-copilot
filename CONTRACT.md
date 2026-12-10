# Build contract: Assay Optimisation Copilot

This file covers **how the code is organised**, so that parallel workstreams don't collide.

## Ground rules

- **Classic scripts only. No ES modules**, because they don't load from `file://`. Every JS file
  is an IIFE: `(function (AC) { 'use strict'; ... })(window.AC);`, which attaches public API to
  the global `AC` namespace. `src/js/core/ns.js` creates `AC`.
- **No dependencies, no network, no CDN, no web fonts.** Charts are hand-rolled SVG.
- **Edit only the files you own** (see the ownership table below). If you need something from a
  file you don't own, write it into your own file, or say so in your final report.
- Dev: open `src/index.html` directly in a browser. Build: `node build.mjs` produces
  `dist/assay-copilot.html` (pure inlining, so the deliverable is one file).
- Headless check:
  `"/c/Program Files/Google/Chrome/Application/chrome.exe" --headless=new --disable-gpu --window-size=1920,1080 --screenshot=<scratch>/shot.png "file:///C:/Users/SamWo/Desktop/projects/assay%20copilot/src/index.html#<section-id>"`
  When you look at screenshots, always use the scratchpad directory for the output.
- **Legibility:** 1920×1080, viewed small on a video call. **No rendered text below 14px**. Watch out
  for SVG `viewBox` scaling, which shrinks text: prefer SVGs whose `width`/`height` equal their
  viewBox (no scaling), or check the rendered size. Base font is 18px.
- Light theme only. Use the CSS tokens in `src/css/base.css` (`--ink`, `--ink-2`, `--accent`,
  `--s-bo`, `--s-doe`, `--s-ofat`, `--good/--warn/--bad` with `-text` and `-wash`, `.pill.good|warn|bad`,
  `.tag-noai`, `.tag-ai`, `.btn`, `.btn-ghost`, `.card`, `.panel`, `.hero`, `.grid2`, `.grid3`, `.toolbar`).
- Series colours: BO = `--s-bo` (blue), DoE = `--s-doe` (orange), OFAT = `--s-ofat` (aqua). Text
  never wears a series colour. Identity is carried by direct labels too, never by colour alone.
  Status colours (good, warn, bad) always come with an icon or label.
- Animations: 300ms or less. No scroll-jacking. Every interactive component has an instant reset.
- **Scenario:** generic and simulated: "target X", a biochemical enzymatic assay. Nothing proprietary.

## Helpers (in `src/js/ui/dom.js`, already written)

`AC.h(tag, props, ...children)` builds an HTML element. `AC.s(tag, attrs, ...children)` does the
same for SVG. `AC.clear(el)`, `AC.scale([d0,d1],[r0,r1])` (with `.invert`), `AC.logScale`,
`AC.ticks(lo,hi,n)`, `AC.fmt(x, digits)`, `AC.zVerdict(z)` returns `{key:'good'|'warn'|'bad', label}`,
`AC.download(name, text, mime)`, `AC.tip.show(evt, content)` and `AC.tip.hide()`,
`AC.rng(seed)` returns `{next, normal, uniform, int, fork}`, and `AC.hashSeed(seed, str)`.
Props: `class`, `style` (object), `onClick`-style handlers, `text`, and any attribute.

## Sections (`src/js/ui/shell.js`, already written)

Each section file calls `AC.registerSection({num, id, title, kicker, build(el), enter(), leave(), reset()})`.
`build` runs once at startup. The shell renders the header (number, h1 title, kicker, and a Reset
button if `reset` exists) and handles arrow keys. Arrow keys are ignored while focus is in an
input or select, so range sliders keep working. Section ids: `problem`, `decisions`, `race`,
`v1`, `failure`, `rollout`, `process`.

## Ownership

| Workstream | Files |
|---|---|
| Lead (integration) | `ns.js`, `dom.js`, `shell.js`, `charts.js`, `base.css`, `index.html`, `build.mjs`, `CONTRACT.md` |
| A: simulation engine | `src/js/core/assay-kit.js`, `assay-biochem.js`, `assay-cell.js`, `gp.js`, `strategies.js`, `tests/engine.test.mjs`, `tests/golden.test.mjs`, `tests/cell.test.mjs` |
| B: v1 plate tool | `src/js/core/fit4pl.js`, `platefile.js`, `src/js/sections/s4-v1tool.js`, `src/css/v1tool.css`, `tests/v1.test.mjs` |
| C: narrative sections | `src/js/sections/s1-problem.js`, `s2-decisions.js`, `s6-rollout.js`, `s7-process.js`, `src/css/sections-static.css` |
| Later (after A lands) | `s3-race.js`, `race.css`, `s5-failure.js`, `failure.css` |

## Engine API (workstream A implements; sections 3 and 5 consume)

Engine files must not touch the DOM. They must also run under Node through `vm` (see `tests/`).

```js
AC.PARAMS = [ // order is fixed; u-vectors are length 6 in [0,1]
  { key:'pH', label:'pH', min:6, max:9, unit:'', scale:'lin', digits:1 },
  { key:'NaCl', label:'NaCl', min:0, max:300, unit:'mM', scale:'lin', digits:0 },
  { key:'enzyme', label:'Enzyme', min:0.1, max:10, unit:'nM', scale:'log', digits:2 },
  { key:'substrate', label:'Substrate', min:0.1, max:10, unit:'× Km', scale:'log', digits:2 },
  { key:'DTT', label:'DTT', min:0, max:5, unit:'mM', scale:'lin', digits:1 },
  { key:'DMSO', label:'DMSO', min:0, max:5, unit:'% v/v', scale:'lin', digits:1 },
];
AC.toReal(u) -> {pH, NaCl, enzyme, substrate, DTT, DMSO}
AC.toUnit(real) -> u
AC.formatCondition(u) -> 'pH 7.4 · NaCl 150 mM · ...'

AC.createAssay({ seed, scenario:'default'|'deceptive', noiseSD:0.03 }) -> assay
  assay.components(u) -> { muPos, muNeg, sdPos, sdNeg, window, z }   // noiseless, derived Z'
  assay.trueZ(u) -> number
  assay.measure(u, rng) -> { z, pos:[...], neg:[...] }            // one noisy per-condition Z'
  assay.runPlate(conditions /* 16 u-vectors */, rng) -> Plate
  assay.optima -> { global:{u,z}, local:{u,z} }

Plate = {
  index,                       // 1-based plate number within a run
  conditions: [ { u, real, zObs, zTrue, feasible } x16 ],
  wells: [ { row:0..7, col:0..11, id:'A1', kind:'pos'|'neg', cond:0..15, signal } x96 ]
}
```

**Plate layout (decided by the user):**
- **Default, the "learned" layout:** the outer ring (36 wells) is left empty because of edge
  effects. The inner 60 wells hold 16 conditions × 3 (48 wells), 6 negative (no-enzyme) wells
  and 6 positive reference wells. For each condition, Z' compares its triplicate against the
  plate's negatives.
- **`useEdgeRing:true`, a section 5 failure toggle:** the spec's naive 72-well layout, filled
  from A1. Wells on the outer ring get an evaporation artefact: their signal is inflated. Edge
  conditions look better than they are, and the optimiser chases the artefact.
- Well kinds are `cond`, `neg`, `pos` and `empty`, and each condition has an `onEdge` flag.

```js
AC.STRATEGIES = { ofat:{label:'One factor at a time', short:'OFAT', isAI:false},
                  doe:{label:'Design of experiments', short:'DoE', isAI:false},
                  bo:{label:'Bayesian optimisation', short:'BO', isAI:true} }

AC.createRace({ seed, scenario, noiseSD, warmStart:true, constraints:false, maxPlates:8,
                strategies:['ofat','doe','bo'] }) -> race
  race.step()            // run the next plate for every unfinished strategy; returns race.done
  race.runToEnd()
  race.done -> bool
  race.lanes.ofat|doe|bo -> {
    plates: [Plate],
    incumbent: [ { u, zTrue, zObsMean } per plate ],  // the strategy's recommended condition after each plate
    best: [number per plate],                          // incumbent's TRUE Z' (= "confirmed Z'"), the race chart's y
    qualifiedAt: plateNumber|null,                     // first plate where best >= 0.5
    finished: bool, note: string,                      // e.g. 'Converged: no parameter left to scan'
    rejected: [ { u, reasons:[string] } ],             // infeasible proposals filtered by the constraint layer
    phase: string                                      // e.g. 'Fractional factorial screen', 'CCD on pH, enzyme, substrate'
  }
  race.lanes.bo.model(plateIdx) -> { predict(u) -> {mean, sd}, incumbentU, slice:{dims:[i,j], fixed:u} }
  race.lanes.bo.warmStartData -> [ {u, z} ]            // simulated historical data from the same enzyme class
  race.lanes.doe.analysis -> { effects:[{name, estimate, aliases:[...]}], chosenFactors:[...] }
```

**Finish line ("confirmed Z'"):** noisy maxima rise with noise, so the race does **not** score
"best observed Z'". After each plate, each strategy nominates an incumbent: OFAT and DoE take the
best observed condition, or the model optimum for DoE's response surface; BO takes the best
posterior mean among the evaluated points. The race plots the incumbent's **true** Z', standing
for a confirmation plate. A strategy qualifies when that value reaches 0.5. More measurement
noise therefore hurts every strategy, because it nominates the wrong incumbent.

**Required behaviour** (assert in `tests/engine.test.mjs` across 300 or more seeds, not just one):
1. Default settings: plates to qualify, BO < DoE < OFAT on the large majority of seeds (report
   the rates). BO typically qualifies in 2–4 plates, DoE in 3–4, and OFAT plateaus below 0.5
   at the local optimum, stuck rather than merely slow, in most seeds.
2. Cold start (`warmStart:false`): BO's plate 1 is no better than random.
3. `scenario:'deceptive'` (a narrow, distant global optimum): BO commits early and loses to DoE,
   or fails to qualify.
4. A large `noiseSD` (around 0.15 to 0.25) degrades every strategy. At the top of the slider, none
   qualify within `maxPlates`.
5. `constraints:true`: some proposals are rejected with human-readable reasons (reagent
   unavailable, or a transfer volume below the liquid handler's minimum).
6. Same seed and options give an identical run.
