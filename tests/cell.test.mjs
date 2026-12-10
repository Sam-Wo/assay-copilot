// Cell-based assay tests: determinism, physical constraints, the cytotoxicity confound and the
// guard rail, across seeds.   node tests/cell.test.mjs [seeds=30]
import { loadAC } from './load.mjs';

const AC = loadAC();
const N = +(process.argv[2] || 30);
let pass = 0, fail = 0;
function check(name, ok, info) { if (ok) pass++; else fail++; console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (info ? '  (' + info + ')' : '')); }

const def = AC.ASSAY_TYPES.cell, sp = def.space;
const a = AC.createAssay({ type: 'cell', seed: 130 });
check('surface: best viable Z\' is a good-but-cell-like assay (0.5–0.7)', a.optima.global.z > 0.5 && a.optima.global.z < 0.7, a.optima.global.z.toFixed(2));
check('surface: the cell-killing optimum has the higher Z\' (the confound)', a.optima.toxic.z > a.optima.global.z + 0.1 && a.optima.toxic.viability < 0.2,
  a.optima.toxic.z.toFixed(2) + ' at viability ' + a.optima.toxic.viability.toFixed(2));
check('surface: standard protocol is a poor assay', a.optima.local.z < 0.3, a.optima.local.z.toFixed(2));
const r0 = AC.rng(1), zs = []; for (let i = 0; i < 300; i++) zs.push(a.measure(a.optima.global.u, r0).z);
const ms = AC.assayStats.meanSd(zs);
check('noise: Z\' from 6 + 6 wells scatters by ~0.1 at the optimum', ms.sd > 0.06 && ms.sd < 0.15, 'sd ' + ms.sd.toFixed(3));
check('categorical: coating snaps to a level', sp.snap([0.5, 0.5, 0.5, 0.5, 0.5, 0.3])[5] === 0.5 && sp.toReal([0, 0, 0, 0, 0, 1]).coating === 2);

const digest = (r) => JSON.stringify(['ofat', 'doe', 'bo'].map((k) => [r.lanes[k].best, r.lanes[k].days, r.lanes[k].qualifiedAt]));
check('deterministic: same seed, same race', digest(AC.createRace({ type: 'cell', seed: 42 }).runToEnd()) === digest(AC.createRace({ type: 'cell', seed: 42 }).runToEnd()));
check('biochem untouched by default', AC.createRace({}).assay.type === 'biochem');

let naiveBoDead = 0, guardDead = 0, guardBoQ = 0, guardDoeQ = 0, boFaster = 0, infeasible = 0, daysOk = true, ofatGuardQ = 0;
for (let seed = 1; seed <= N; seed++) {
  const n = AC.createRace({ type: 'cell', seed }).runToEnd(), g = AC.createRace({ type: 'cell', seed, guard: true }).runToEnd();
  if (n.lanes.bo.meaningless) naiveBoDead++;
  for (const k of ['ofat', 'doe', 'bo']) {
    if (g.lanes[k].meaningless || g.lanes[k].incumbent.some((i) => i.meaningless && g.lanes[k].qualifiedAt)) guardDead++;
    for (const r of [n, g]) {
      r.lanes[k].plates.forEach((p) => p.conditions.forEach((c) => { if (!def.constraints.check(sp.toReal(c.u)).ok) infeasible++; }));
      const d = r.lanes[k].days; if (d.some((x, i) => x - (i ? d[i - 1] : 0) < 2 || x - (i ? d[i - 1] : 0) > 5)) daysOk = false;
    }
  }
  if (g.lanes.bo.qualifiedAt) guardBoQ++;
  if (g.lanes.doe.qualifiedAt) guardDoeQ++;
  if (g.lanes.ofat.qualifiedAt) ofatGuardQ++;
  const dd = (L) => (L.qualifiedAt ? L.qualifiedDay : 99);
  if (dd(g.lanes.bo) < dd(g.lanes.doe)) boFaster++;
}
check('confound: optimising Z\' alone, BO ends on a cell-killing assay on most seeds', naiveBoDead >= 0.6 * N, naiveBoDead + '/' + N);
check('guard rail: no lane ever ends on, or qualifies with, a dead-cell assay', guardDead === 0, guardDead + ' lanes');
check('guard rail: BO reaches a viable qualified assay on most seeds', guardBoQ >= 0.85 * N, guardBoQ + '/' + N);
check('guard rail: BO is faster (in days) than DoE on most seeds', boFaster >= 0.55 * N, boFaster + '/' + N + '; DoE qualified ' + guardDoeQ);
check('guard rail: OFAT rarely gets there in the budget', ofatGuardQ <= 0.25 * N, ofatGuardQ + '/' + N);
check('constraints: no plate ever runs exposure > duration − 6 h or DMSO below the delivery floor', infeasible === 0, infeasible + ' conditions');
check('calendar: every cell plate takes 2–5 days', daysOk);

const t = performance.now(); AC.createRace({ type: 'cell', seed: 3, guard: true }).runToEnd();
check('speed: a full guarded cell race in under 1 s (node)', performance.now() - t < 1000, (performance.now() - t).toFixed(0) + ' ms');
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
