// Engine tests: sim.js, gp.js and strategies.js loaded into a node:vm context, as a browser would.
// Checks every item in CONTRACT.md "Required behaviour" across many seeds, then prints a summary.
//   node tests/engine.test.mjs            (300 seeds, uses worker threads)
//   node tests/engine.test.mjs 60         (quicker)
import fs from 'node:fs';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = path.join(ROOT, 'src', 'js', 'core');

function loadAC() {
  const ctx = { console, Math, Float64Array, Array, Object, JSON, performance };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['ns.js', 'assay-kit.js', 'assay-biochem.js', 'gp.js', 'strategies.js']) {
    vm.runInContext(fs.readFileSync(path.join(CORE, f), 'utf8'), ctx, { filename: f });
  }
  return ctx.AC;
}

const KEYS = ['ofat', 'doe', 'bo'];
const CONFIGS = {
  default: {},
  cold: { warmStart: false },
  deceptive: { scenario: 'deceptive' },
  noise15: { noiseSD: 0.15 },
  noise25: { noiseSD: 0.25 },
  noiseTop: { noiseSD: 0.30 },
  constraints: { constraints: true },
  edgeRing: { useEdgeRing: true },
};

// ------------------------------------------------------------------ per-seed summary (workers)
function d2(a, b, dims) { let s = 0; for (const i of dims) s += (a[i] - b[i]) ** 2; return Math.sqrt(s); }

function summarise(AC, seed, cfg) {
  const race = AC.createRace({ seed, ...cfg }).runToEnd();
  const A = race.assay, rec = { seed, q: {}, final: {}, plates: {}, rejected: {}, flattered: {} };
  for (const k of KEYS) {
    const L = race.lanes[k];
    rec.q[k] = L.qualifiedAt;
    rec.final[k] = L.best[L.best.length - 1];
    rec.plates[k] = L.plates.length;
    rec.rejected[k] = L.rejected.length;
    rec.flattered[k] = L.incumbent.filter((i) => i.zObsMean != null && i.zObsMean - i.zTrue > 0.1).length;
  }
  // OFAT "stuck at the local optimum": not qualified, and its final incumbent sits in the local
  // optimum's basin (closer to it than to the global optimum in the pH x DTT plane).
  const o = race.lanes.ofat, ou = o.incumbent[o.incumbent.length - 1].u;
  rec.ofatStuck = o.qualifiedAt == null && d2(ou, A.optima.local.u, [0, 4]) < d2(ou, A.optima.global.u, [0, 4]);
  rec.boPlate1 = race.lanes.bo.best[0];
  // A purely random plate (16 uniform conditions, best observed nominated) as the baseline.
  const rr = AC.rng(AC.hashSeed(seed, 'random-baseline'));
  const pts = Array.from({ length: 16 }, () => Array.from({ length: 6 }, () => rr.next()));
  const rp = A.runPlate(pts, rr, 1);
  rec.randomPlate1 = rp.conditions.reduce((a, c) => (c.zObs > a.zObs ? c : a)).zTrue;
  // Constraint layer bookkeeping.
  rec.reasons = [];
  for (const k of KEYS) for (const r of race.lanes[k].rejected) if (rec.reasons.length < 3) rec.reasons.push(...r.reasons);
  rec.allRunFeasible = KEYS.every((k) => race.lanes[k].plates.every((p) => p.conditions.every((c) => c.feasible)));
  rec.screenedOut = race.lanes.bo.screenedOut;
  rec.globalFeasible = AC.checkFeasible(AC.toReal(A.optima.global.u)).ok;
  // Warm start: how good is the condition that history itself rates best, on THIS assay?
  const W = race.lanes.bo.warmStartData;
  rec.historyBest = W.length ? A.trueZ(W.reduce((a, w) => (w.z > a.z ? w : a)).u) : null;
  // DoE: which factors the screen chose.
  const an = race.lanes.doe.analysis;
  rec.doeChosen = an ? an.chosenFactors.slice().sort().join('+') : '';
  rec.globalZ = A.optima.global.z; rec.localZ = A.optima.local.z;
  return rec;
}


// ------------------------------------------------------------------ main thread
async function runConfig(cfgName, seeds) {
  const nw = Math.max(1, Math.min(os.cpus().length - 1, 15));
  const chunks = Array.from({ length: nw }, (_, i) => seeds.filter((_, j) => j % nw === i)).filter((c) => c.length);
  const parts = await Promise.all(chunks.map((c) => new Promise((res, rej) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { cfgName, seeds: c } });
    w.once('message', res); w.once('error', rej);
  })));
  return parts.flat().sort((a, b) => a.seed - b.seed);
}

let failures = 0, passes = 0;
function check(name, ok, detail = '') {
  if (ok) passes++; else failures++;
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
}
const inf = (q) => (q == null ? Infinity : q);
const rate = (arr, f) => arr.filter(f).length / arr.length;
const pct = (x) => (100 * x).toFixed(0) + '%';
const median = (xs) => { const s = xs.slice().sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN; };
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const fmtMed = (m) => (isFinite(m) ? String(m) : '—');

function table(name, recs) {
  const lines = [`\n${name}  (${recs.length} seeds)`];
  lines.push('  strategy  qualify  median plates  mean final Z′');
  for (const k of KEYS) {
    const qs = recs.map((r) => inf(r.q[k]));
    lines.push(`  ${k.padEnd(8)}  ${pct(rate(qs, isFinite)).padStart(6)}  ${fmtMed(median(qs)).padStart(13)}  ${mean(recs.map((r) => r.final[k])).toFixed(3).padStart(13)}`);
  }
  const lt = (a, b) => rate(recs, (r) => inf(r.q[a]) < inf(r.q[b]));
  const tie = (a, b) => rate(recs, (r) => inf(r.q[a]) === inf(r.q[b]) && r.q[a] != null);
  const hist = (k) => { const h = {}; recs.forEach((r) => { const q = r.q[k] == null ? 'none' : r.q[k]; h[q] = (h[q] || 0) + 1; }); return Object.keys(h).map((q) => q + ':' + h[q]).join(' '); };
  lines.push('  plates-to-qualify histogram   BO ' + hist('bo') + '   DoE ' + hist('doe'));
  lines.push(`  OFAT stuck at local: ${pct(rate(recs, (r) => r.ofatStuck))}`);
  lines.push(`  BO<DoE ${pct(lt('bo', 'doe'))} (tie ${pct(tie('bo', 'doe'))})   DoE<OFAT ${pct(lt('doe', 'ofat'))}   BO<OFAT ${pct(lt('bo', 'ofat'))}   ` +
    `BO<DoE<OFAT ${pct(rate(recs, (r) => inf(r.q.bo) < inf(r.q.doe) && inf(r.q.doe) < inf(r.q.ofat)))}`);
  console.log(lines.join('\n'));
}

function digest(race) {
  return JSON.stringify(KEYS.map((k) => {
    const L = race.lanes[k];
    return [L.best, L.qualifiedAt, L.note, L.rejected.length, L.incumbent.map((i) => i.u),
      L.plates.map((p) => p.wells.map((w) => w.signal))];
  }));
}

async function main() {
  const N = +(process.argv[2] || 300);
  const seeds = Array.from({ length: N }, (_, i) => i + 1);
  const AC = loadAC();
  const t0 = performance.now();
  console.log(`Engine tests: ${N} seeds per configuration`);

  // ---------------------------------------------------------------- static / single-seed checks
  console.log('\nSurface, layout and measurement');
  {
    const a = AC.createAssay({ seed: 42 });
    const u = a.optima.global.u, c = a.components(u);
    check('Z′ is derived from signal and noise', Math.abs(c.z - (1 - 3 * (c.sdPos + c.sdNeg) / Math.abs(c.muPos - c.muNeg))) < 1e-12);
    check('global optimum is excellent (Z′ ≈ 0.7)', a.optima.global.z > 0.65 && a.optima.global.z < 0.8, a.optima.global.z.toFixed(3));
    check('local optimum is marginal (0.3 < Z′ < 0.45)', a.optima.local.z > 0.3 && a.optima.local.z < 0.45, a.optima.local.z.toFixed(3));
    const rg = AC.toReal(u);
    check('global optimum is chemically plausible (pH 7.6–8.5, DTT 1–4 mM, substrate 0.5–5× Km)',
      rg.pH > 7.6 && rg.pH < 8.5 && rg.DTT > 1 && rg.DTT < 4 && rg.substrate > 0.5 && rg.substrate < 5, AC.formatCondition(u));
    const r0 = AC.toReal([0.3, 0.7, 0.2, 0.9, 0.4, 0.1]), back = AC.toUnit(r0);
    check('toReal/toUnit round-trip', back.every((x, i) => Math.abs(x - [0.3, 0.7, 0.2, 0.9, 0.4, 0.1][i]) < 1e-12));

    // pH x DTT interaction: best pH rises with DTT (scan pH at DTT 1 mM and 4 mM, other dims at the optimum).
    const bestPH = (dttMM) => { let b = -1e9, bp = 0; for (let k = 0; k <= 60; k++) { const v = u.slice(); v[0] = k / 60; v[4] = dttMM / 5; const z = a.trueZ(v); if (z > b) { b = z; bp = 6 + 3 * k / 60; } } return bp; };
    check('interaction pH×DTT: best pH shifts up with DTT', bestPH(4) > bestPH(1) + 0.15, `pH* ${bestPH(1).toFixed(2)} @1 mM → ${bestPH(4).toFixed(2)} @4 mM`);
    // enzyme x substrate: best enzyme depends on substrate.
    const bestE = (sU) => { let b = -1e9, be = 0; for (let k = 0; k <= 60; k++) { const v = u.slice(); v[2] = k / 60; v[3] = sU; const z = a.trueZ(v); if (z > b) { b = z; be = k / 60; } } return be; };
    check('interaction enzyme×substrate: best enzyme tracks substrate', bestE(0.8) > bestE(0.4) + 0.1);
    // DMSO x enzyme: DMSO tolerance larger at higher enzyme (window ratio at 4% vs 1% DMSO).
    const tol = (eU) => { const v1 = u.slice(), v2 = u.slice(); v1[2] = v2[2] = eU; v1[5] = 0.2; v2[5] = 0.8; return a.components(v2).window / a.components(v1).window; };
    check('interaction DMSO×enzyme: tolerance grows with enzyme', tol(0.8) > tol(0.35) + 0.05, `${tol(0.35).toFixed(2)} → ${tol(0.8).toFixed(2)}`);
    const noisy = (v) => a.components(v).sdPos;
    const ext = u.slice(); ext[0] = 1; const hiD = u.slice(); hiD[5] = 1;
    check('noise rises at extreme pH and high DMSO', noisy(ext) > 1.3 * noisy(u) && noisy(hiD) > 1.3 * noisy(u));

    // Layouts.
    const p = a.runPlate(Array.from({ length: 16 }, () => u), AC.rng(1), 1);
    const kinds = (pl, k) => pl.wells.filter((w) => w.kind === k).length;
    check('default layout: 96 wells, 36 empty ring, 48 cond, 6 neg, 6 pos',
      p.wells.length === 96 && kinds(p, 'empty') === 36 && kinds(p, 'cond') === 48 && kinds(p, 'neg') === 6 && kinds(p, 'pos') === 6 &&
      p.wells.filter((w) => w.edge && w.kind !== 'empty').length === 0);
    const b = AC.createAssay({ seed: 42, useEdgeRing: true });
    const pb = b.runPlate(Array.from({ length: 16 }, () => u), AC.rng(1), 1);
    check('naive layout: 72 wells used, row-major from A1, some conditions on the edge',
      96 - kinds(pb, 'empty') === 72 && pb.wells[0].kind === 'cond' && pb.conditions.filter((c) => c.onEdge).length >= 4);

    // Calibration: SD of measured Z' ≈ noiseSD on the default layout; per-condition Z' equals the wells' Z'.
    for (const ns of [0.03, 0.1]) {
      const aa = AC.createAssay({ seed: 7, noiseSD: ns }), rr = AC.rng(3), errs = [];
      for (let k = 0; k < 150; k++) aa.runPlate(Array.from({ length: 16 }, () => aa.optima.local.u), rr, 1).conditions.forEach((c) => errs.push(c.zObs - c.zTrue));
      const m = mean(errs), sd = Math.sqrt(mean(errs.map((e) => (e - m) ** 2)));
      check(`measured Z′ scatter ≈ noiseSD (${ns})`, Math.abs(sd - ns) < 0.15 * ns + 0.002 && Math.abs(m) < 0.01, `sd ${sd.toFixed(4)}, bias ${m.toFixed(4)}`);
    }
    const c0 = p.conditions[0], ws = p.wells.filter((w) => w.cond === 0).map((w) => w.signal), ng = p.wells.filter((w) => w.kind === 'neg').map((w) => w.signal);
    const ms = (x) => { const m = mean(x); return [m, Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0) / (x.length - 1))]; };
    const [mc, sc] = ms(ws), [mn, sn] = ms(ng);
    check('per-condition Z′ = 1 − 3(σcond+σneg)/|μcond−μneg| from the plate wells', Math.abs(c0.zObs - (1 - 3 * (sc + sn) / Math.abs(mc - mn))) < 1e-9);

    // Constraints never exclude the global optimum or the lab defaults.
    check('constraints allow the lab defaults', AC.checkFeasible({ pH: 7.4, NaCl: 150, enzyme: 1, substrate: 1, DTT: 0, DMSO: 1 }).ok);
  }

  // DoE: alias structure derived from design-column products, not from a hardcoded list.
  console.log('\nDoE design');
  {
    const D = AC.DOE_DESIGN, idx = (key) => D.letters.findIndex((l) => l.param === key);
    const col = (letters) => D.runs.map((x) => letters.reduce((p, L) => p * x[L], 1));
    const same = (a, b) => a.every((v, i) => v === b[i]), opp = (a, b) => a.every((v, i) => v === -b[i]);
    const pairs = [['pH', 'DTT'], ['enzyme', 'substrate'], ['DMSO', 'enzyme']].map((p) => p.map(idx));
    // Every two-factor interaction column, grouped into alias strings (identical columns).
    const all2 = []; for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) all2.push([i, j]);
    const stringOf = (pr) => all2.filter((q) => same(col(q), col(pr)) || opp(col(q), col(pr))).map((q) => q.join(',')).sort().join('|');
    const strings = pairs.map(stringOf);
    check('three real interactions fall in three different alias strings', new Set(strings).size === 3, strings.join('  /  '));
    const mains = [0, 1, 2, 3, 4, 5].map((i) => col([i]));
    check('resolution IV: no main effect aliased with any 2fi or other main effect',
      mains.every((m, i) => all2.every((q) => !same(m, col(q)) && !opp(m, col(q))) && mains.every((m2, j) => i === j || !same(m, m2))));
    const r = AC.createRace({ seed: 42, strategies: ['doe'] }); r.step();
    const an = r.lanes.doe.analysis;
    check('analysis.effects exposes alias lists', an.effects.filter((e) => e.kind === '2fi').every((e) => Array.isArray(e.aliases) && e.aliases.length >= 1), `chosen: ${an.chosenFactors.join(', ')}`);
  }

  // Single-lane runs (the UI can run one strategy) match the same lane in a full race.
  {
    const same = [111, 42, 7].every((s) => {
      const full = AC.createRace({ seed: s }).runToEnd();
      return KEYS.every((k) => JSON.stringify(AC.createRace({ seed: s, strategies: [k] }).runToEnd().lanes[k].best) === JSON.stringify(full.lanes[k].best));
    });
    check('single-strategy race gives the same lane as the three-lane race', same);
  }

  // OFAT trap sensitivity (information, not a requirement): the trap relies on pH being scanned
  // before DTT, from a buffer without DTT, which is the usual bench order.
  {
    const trap = (ofat) => {
      let stuck = 0; const n = 60;
      for (let s = 1; s <= n; s++) if (AC.createRace({ seed: s, strategies: ['ofat'], _ofat: ofat }).runToEnd().lanes.ofat.qualifiedAt == null) stuck++;
      return pct(stuck / n);
    };
    console.log('  info  OFAT fails to qualify: default (pH first, no DTT) ' + trap(null) +
      ', DTT scanned before pH ' + trap({ order: [4, 0, 1, 2, 3, 5] }) +
      ', start with 1 mM DTT ' + trap({ defaults: { pH: 7.4, NaCl: 150, enzyme: 1, substrate: 1, DTT: 1, DMSO: 1 } }) + '   (60 seeds each)');
  }

  // Determinism.
  console.log('\nDeterminism');
  for (const [nm, cfg] of [['default', {}], ['constraints+edge', { constraints: true, useEdgeRing: true }], ['cold', { warmStart: false }]]) {
    const ok = [42, 7, 123].every((s) => digest(AC.createRace({ seed: s, ...cfg }).runToEnd()) === digest(AC.createRace({ seed: s, ...cfg }).runToEnd()));
    check(`same seed and options → identical run (${nm})`, ok);
  }
  {
    const a1 = AC.createAssay({ seed: 42 }), a2 = AC.createAssay({ seed: 42, noiseSD: 0.03, useEdgeRing: true });
    check('surface shape independent of layout/warm-start/constraint toggles', a1.optima.global.z === a2.optima.global.z);
    const w1 = AC.createRace({ seed: 111 }).lanes.bo.warmStartData, w2 = AC.createRace({ seed: 111, noiseSD: 0.25, useEdgeRing: true, constraints: true }).lanes.bo.warmStartData;
    check('warm-start history independent of noise/layout/constraint toggles', JSON.stringify(w1) === JSON.stringify(w2));
    check('default seed is exposed and used', AC.DEFAULT_SEED === 111 && AC.createRace({}).options.seed === 111);
  }

  // GP and BO model.
  console.log('\nGP / BO model and timing');
  {
    const r = AC.createRace({ seed: 42, scenario: 'deceptive', strategies: ['bo'] }).runToEnd(); // 8 plates, n = 152
    const L = r.lanes.bo, k = L.plates.length, m = L.model(k);
    m.grid(40);
    let t = performance.now(); const g = m.grid(40); const tGrid = performance.now() - t;
    check(`GP slice 40×40 with ${m.nObs} observations < 100 ms`, tGrid < 100, tGrid.toFixed(1) + ' ms');
    check('model(k).slice exposes dims and fixed point', m.slice.dims.length === 2 && m.slice.fixed.length === 6);
    // Uncertainty collapses round by round (mean posterior sd over the slice the UI draws, which
    // is centred on each plate's incumbent, so small blips are possible over many plates).
    const sdMean = (LL, kk, key) => mean(Array.from(LL.model(kk).grid(20)[key]));
    const sds = [0, 1, 2, 4, 8].map((kk) => sdMean(L, kk, 'gSd'));
    check('8 plates: slice uncertainty never rises and falls ≥1.4× overall',
      sds[4] < sds[0] / 1.4 && sds.every((v, i) => i === 0 || v <= sds[i - 1] * 1.02), sds.map((v) => v.toFixed(3)).join(' → '));
    const d42 = AC.createRace({ seed: 111 }).runToEnd().lanes.bo;
    const ks = Array.from({ length: d42.plates.length + 1 }, (_, i) => i);
    for (const key of ['gSd', 'sd']) {
      const v = ks.map((kk) => sdMean(d42, kk, key));
      check(`seed 111: slice uncertainty (${key}) shrinks every plate`, v.every((x, i) => i === 0 || x < v[i - 1]), v.map((x) => x.toFixed(3)).join(' → '));
    }
    const r42 = AC.createRace({ seed: 42 }); r42.step(); r42.step();
    const p2 = r42.lanes.bo.plates[1] || r42.lanes.bo.plates[0];
    const pts = p2.conditions.map((c) => [c.u[0], c.u[4]]);
    let minD = 9; for (let i = 0; i < 16; i++) for (let j = i + 1; j < 16; j++) minD = Math.min(minD, Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]));
    const spanPH = 3 * (Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0])));
    check('BO batch is visibly diverse in the pH×DTT slice', minD > 0.02 && spanPH > 0.4, `min spacing ${minD.toFixed(3)} u, pH span ${spanPH.toFixed(2)}`);
    for (const [nm, cfg] of [['default', {}], ['worst case: 8 BO plates (deceptive)', { scenario: 'deceptive' }]]) {
      t = performance.now(); AC.createRace({ seed: 42, ...cfg }).runToEnd(); const tr = performance.now() - t;
      check(`full race timing, ${nm} < 1000 ms`, tr < 1000, tr.toFixed(0) + ' ms');
    }
  }

  // ---------------------------------------------------------------- multi-seed checks
  const R = {};
  for (const name of Object.keys(CONFIGS)) R[name] = await runConfig(name, seeds);

  console.log('\n================ SUMMARY ================');
  for (const name of Object.keys(CONFIGS)) table(name, R[name]);

  console.log('\nRequired behaviour (CONTRACT.md)');
  const D = R.default;
  const lt = (recs, a, b) => rate(recs, (r) => inf(r.q[a]) < inf(r.q[b]));
  // 1. Default ordering.
  const order = rate(D, (r) => inf(r.q.bo) < inf(r.q.doe) && inf(r.q.doe) < inf(r.q.ofat));
  check('1. default: BO < DoE < OFAT on the large majority of seeds', order >= 0.85, pct(order));
  check('1. default: BO qualifies, median ≤ 3 plates', rate(D, (r) => r.q.bo != null) >= 0.98 && median(D.map((r) => inf(r.q.bo))) <= 3);
  const doeMed = median(D.map((r) => inf(r.q.doe)));
  check('1. default: DoE typically 3–4 plates', doeMed >= 3 && doeMed <= 4, 'median ' + doeMed);
  check('1. default: OFAT does not qualify', rate(D, (r) => r.q.ofat != null) <= 0.02, pct(rate(D, (r) => r.q.ofat != null)));
  check('1. default: OFAT stuck at the local optimum in most seeds', rate(D, (r) => r.ofatStuck) >= 0.8, pct(rate(D, (r) => r.ofatStuck)));
  // 2. Cold start.
  const C = R.cold, boP1 = mean(C.map((r) => r.boPlate1)), rnd = mean(C.map((r) => r.randomPlate1));
  check('2. cold start: BO plate 1 no better than a random plate', boP1 <= rnd + 0.05, `BO ${boP1.toFixed(3)} vs random ${rnd.toFixed(3)} (mean incumbent true Z′)`);
  check('2. cold start: slower than warm start', mean(C.map((r) => Math.min(9, inf(r.q.bo)))) > mean(D.map((r) => Math.min(9, inf(r.q.bo)))));
  // 3. Deceptive.
  const DC = R.deceptive, loses = rate(DC, (r) => r.q.bo == null || inf(r.q.bo) > inf(r.q.doe));
  check('3. deceptive: BO commits early and loses to DoE or fails to qualify', loses >= 0.8,
    `${pct(loses)}; BO fails ${pct(rate(DC, (r) => r.q.bo == null))}, DoE qualifies ${pct(rate(DC, (r) => r.q.doe != null))}`);
  // 4. Noise.
  for (const nm of ['noise15', 'noise25']) {
    const worse = KEYS.every((k) => mean(R[nm].map((r) => r.final[k])) < mean(D.map((r) => r.final[k])) - 0.02);
    check(`4. noise ${CONFIGS[nm].noiseSD}: every strategy degrades (mean final confirmed Z′)`, worse,
      KEYS.map((k) => `${k} ${mean(D.map((r) => r.final[k])).toFixed(2)}→${mean(R[nm].map((r) => r.final[k])).toFixed(2)}`).join(', '));
  }
  check('4. top of noise slider (0.30): none qualify within maxPlates', KEYS.every((k) => rate(R.noiseTop, (r) => r.q[k] != null) === 0));
  check('4. noise 0.25: essentially none qualify', KEYS.every((k) => rate(R.noise25, (r) => r.q[k] != null) <= 0.02),
    KEYS.map((k) => `${k} ${pct(rate(R.noise25, (r) => r.q[k] != null))}`).join(', '));
  // 5. Constraints.
  const CS = R.constraints;
  check('5. constraints: proposals rejected on most seeds', rate(CS, (r) => KEYS.some((k) => r.rejected[k] > 0)) >= 0.6,
    `${pct(rate(CS, (r) => KEYS.some((k) => r.rejected[k] > 0)))} of seeds; BO mean ${mean(CS.map((r) => r.rejected.bo)).toFixed(1)} rejected/run, ${mean(CS.map((r) => r.screenedOut)).toFixed(0)} candidates screened out`);
  const reasons = CS.flatMap((r) => r.reasons);
  check('5. constraints: reasons are human-readable', reasons.length > 0 && reasons.every((s) => typeof s === 'string' && s.length > 30),
    'e.g. "' + (reasons.find((s) => /liquid/.test(s)) || reasons[0] || '').slice(0, 90) + '…"');
  check('5. constraints: every condition that reached a plate is runnable', CS.every((r) => r.allRunFeasible));
  check('5. constraints: the global optimum stays runnable', rate(CS, (r) => r.globalFeasible) >= 0.95, pct(rate(CS, (r) => r.globalFeasible)));
  // 6. Determinism: checked above.
  // Warm-start honesty and edge ring.
  const hb = D.map((r) => r.historyBest);
  check('warm start: history alone does not hand BO the answer (its best-rated condition < 0.5 on this assay)', rate(hb, (z) => z < 0.5) >= 0.75,
    `${pct(rate(hb, (z) => z < 0.5))} of seeds; median ${median(hb).toFixed(2)}`);
  const E = R.edgeRing, mp = (recs, k) => mean(recs.map((r) => Math.min(9, inf(r.q[k]))));
  check('edge ring: degrades results vs the empty-ring layout', mp(E, 'bo') > mp(D, 'bo') + 0.15 && mean(E.map((r) => r.final.ofat)) < mean(D.map((r) => r.final.ofat)) - 0.02,
    `BO mean plates ${mp(D, 'bo').toFixed(2)}→${mp(E, 'bo').toFixed(2)}, slower on ${pct(rate(D.map((r, i) => [r, E[i]]), ([a, b]) => inf(b.q.bo) > inf(a.q.bo)))}; ` +
    `DoE ${mp(D, 'doe').toFixed(2)}→${mp(E, 'doe').toFixed(2)}; OFAT final ${mean(D.map((r) => r.final.ofat)).toFixed(2)}→${mean(E.map((r) => r.final.ofat)).toFixed(2)}; ` +
    `flattered BO incumbents ${E.reduce((s, r) => s + r.flattered.bo, 0)} vs ${D.reduce((s, r) => s + r.flattered.bo, 0)}`);

  // Default seed: a textbook race.
  console.log('\nDefault seed');
  const DEFAULT_SEED = 111; // recommended default: textbook race, and every section-5 toggle shows its effect
  const r42 = AC.createRace({ seed: DEFAULT_SEED }).runToEnd();
  const q = (k) => r42.lanes[k].qualifiedAt;
  check(`seed ${DEFAULT_SEED}: BO 2–3 plates, DoE 3–4, OFAT never`, q('bo') >= 2 && q('bo') <= 3 && q('doe') >= 3 && q('doe') <= 4 && q('ofat') == null && q('bo') < q('doe'),
    `BO ${q('bo')}, DoE ${q('doe')}, OFAT ${q('ofat')}; OFAT final ${r42.lanes.ofat.best.at(-1).toFixed(2)}`);
  const show = (r) => KEYS.map((k) => `${k} ${r.lanes[k].qualifiedAt ?? '—'} [${r.lanes[k].best.map((b) => b.toFixed(2)).join(' ')}]`).join(' | ');
  const e = AC.createRace({ seed: DEFAULT_SEED, useEdgeRing: true }).runToEnd();
  const flat = e.lanes.bo.incumbent.some((i) => i.zObsMean != null && i.zObsMean - i.zTrue > 0.1);
  check(`seed ${DEFAULT_SEED}: edge ring visibly hurts BO (slower, edge-flattered incumbent)`, (e.lanes.bo.qualifiedAt ?? 99) > q('bo') && flat, show(e));
  const c = AC.createRace({ seed: DEFAULT_SEED, warmStart: false }).runToEnd();
  check(`seed ${DEFAULT_SEED}: cold start slows BO`, (c.lanes.bo.qualifiedAt ?? 99) > q('bo'), show(c));
  const dc = AC.createRace({ seed: DEFAULT_SEED, scenario: 'deceptive' }).runToEnd();
  check(`seed ${DEFAULT_SEED}: deceptive, BO fails to qualify`, dc.lanes.bo.qualifiedAt == null, show(dc));
  const cs = AC.createRace({ seed: DEFAULT_SEED, constraints: true }).runToEnd();
  check(`seed ${DEFAULT_SEED}: constraints reject a handful of BO picks and BO still qualifies`, cs.lanes.bo.rejected.length >= 1 && cs.lanes.bo.rejected.length <= 20 && cs.lanes.bo.qualifiedAt != null,
    `${cs.lanes.bo.rejected.length} rejected, ${cs.lanes.bo.screenedOut} screened out; ` + show(cs));
  const nt = AC.createRace({ seed: DEFAULT_SEED, noiseSD: 0.3 }).runToEnd();
  check(`seed ${DEFAULT_SEED}: noise 0.30, nobody qualifies`, KEYS.every((k) => nt.lanes[k].qualifiedAt == null), show(nt));
  const s42 = AC.createRace({ seed: 42 }).runToEnd();
  console.log('  info  seed 42 default: ' + show(s42));

  console.log(`\n${passes} passed, ${failures} failed  (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
  process.exitCode = failures ? 1 : 0;
}

// ------------------------------------------------------------------ entry point
if (!isMainThread) {
  const AC = loadAC();
  const { cfgName, seeds } = workerData;
  parentPort.postMessage(seeds.map((s) => summarise(AC, s, CONFIGS[cfgName])));
} else {
  await main();
}
