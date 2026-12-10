// Golden test: the biochemical engine's output must stay BIT-IDENTICAL across refactors.
//   node tests/golden.test.mjs --write   (record from the current build)
//   node tests/golden.test.mjs           (compare)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadAC, ROOT } from './load.mjs';

const AC = loadAC();
const FILE = path.join(ROOT, 'tests', 'golden-biochem.json');
const CONFIGS = {
  default: {}, cold: { warmStart: false }, deceptive: { scenario: 'deceptive' }, noise25: { noiseSD: 0.25 },
  constraints: { constraints: true }, edgeRing: { useEdgeRing: true },
  all: { warmStart: false, scenario: 'deceptive', noiseSD: 0.3, constraints: true, useEdgeRing: true },
};
const SEEDS = [1, 7, 42, 111, 2024];
const sha = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);

function digest(race) {
  const out = {};
  for (const k of race.options.strategies) {
    const L = race.lanes[k];
    out[k] = {
      q: L.qualifiedAt, note: L.note, best: L.best, phases: L.phases, screenedOut: L.screenedOut,
      inc: L.incumbent.map((i) => [i.u, i.zTrue, i.zObsMean, i.zPred]),
      rejected: L.rejected.map((r) => [r.u, r.reasons, r.plate, r.replacedBy]),
      plates: sha(L.plates.map((p) => [p.wells.map((w) => [w.id, w.kind, w.cond, w.signal]), p.conditions.map((c) => [c.u, c.zObs, c.zTrue, c.feasible, c.onEdge]), p.controls])),
    };
    if (k === 'doe') out[k].analysis = sha(L.analysis);
    if (k === 'bo') {
      out[k].warm = sha(L.warmStartData);
      out[k].gp = sha([0, 1, L.plates.length].map((j) => { const m = L.model(j), g = m.grid(12); return [m.incumbentU, m.slice, Array.from(g.mean), Array.from(g.sd), Array.from(g.gSd)]; }));
    }
  }
  const A = race.assay;
  out.assay = sha([A.optima, A.layout, A.reference, A.trueZ([0.3, 0.5, 0.6, 0.4, 0.5, 0.2])]);
  return sha(out);
}

const res = {};
for (const [name, cfg] of Object.entries(CONFIGS)) for (const s of SEEDS) res[name + ':' + s] = digest(AC.createRace({ seed: s, ...cfg }).runToEnd());
// Single-condition and plate-level API.
const a = AC.createAssay({ seed: 42 }), r = AC.rng(5);
res.api = sha([a.measure([0.5, 0.5, 0.5, 0.5, 0.5, 0.5], r), AC.toReal([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]), AC.formatCondition([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]),
  AC.checkFeasible(AC.toReal([1, 0.9, 0.01, 0.4, 0.5, 0.6])), AC.repairU([1, 0.9, 0.01, 0.4, 0.5, 0.6]), AC.PARAMS, AC.CONSTRAINTS.describe]);

if (process.argv.includes('--write')) {
  fs.writeFileSync(FILE, JSON.stringify(res, null, 1));
  console.log('wrote', Object.keys(res).length, 'digests');
} else {
  const want = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const bad = Object.keys(want).filter((k) => want[k] !== res[k]);
  console.log(bad.length ? 'FAIL golden: ' + bad.join(', ') : 'PASS golden: ' + Object.keys(want).length + ' digests bit-identical');
  process.exit(bad.length ? 1 : 0);
}
