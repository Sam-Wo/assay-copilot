// Section 5 copy must agree with the run it describes, on any seed (interviewers change the seed).
import vm from 'node:vm'; import fs from 'node:fs'; import { fileURLToPath } from 'node:url'; import { dirname, join } from 'node:path';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ctx = { console }; ctx.window = ctx; vm.createContext(ctx);
for (const f of ['core/ns', 'ui/dom', 'core/assay-kit', 'core/assay-biochem', 'core/gp', 'core/strategies']) vm.runInContext(fs.readFileSync(join(root, 'src/js', f + '.js'), 'utf8'), ctx);
ctx.AC.registerSection = () => {};
vm.runInContext(fs.readFileSync(join(root, 'src/js/sections/s5-failure.js'), 'utf8'), ctx);
const AC = ctx.AC; let fails = 0, n = 0;
const check = (cond, msg) => { n++; if (!cond) { fails++; console.log('  FAIL', msg); } };
const txt = items => items.map(i => i.t + ' ' + i.b + ' ' + (i.fix || '')).join(' | ');
for (let seed = 1; seed <= 20; seed++) {
  const cases = [{ cold: true }, { deceptive: true }, { edge: true }, { constraints: true }, { noise: 0.01 }, { noise: 0.15 }, { noise: 0.30 }];
  for (const c of cases) {
    const o = { seed, cold: false, deceptive: false, edge: false, constraints: false, noise: 0.03, ...c };
    const items = AC._failureExplain(o), t = txt(items);
    const race = AC.createRace({ seed, warmStart: !o.cold, scenario: o.deceptive ? 'deceptive' : 'default', noiseSD: o.noise, useEdgeRing: o.edge, constraints: o.constraints }).runToEnd();
    const L = race.lanes;
    check(!/NaN|undefined|Infinity/.test(t), `seed ${seed} ${JSON.stringify(c)}: bad token in "${t}"`);
    if (c.deceptive) check(/stalls below the line/.test(t) === !L.bo.qualifiedAt, `seed ${seed} deceptive: stall claim vs BO qualified=${L.bo.qualifiedAt}`);
    if (c.deceptive) check(/DoE does not qualify/.test(t) === !L.doe.qualifiedAt, `seed ${seed} deceptive: DoE claim`);
    if (c.noise) { const nq = ['ofat','doe','bo'].filter(k => L[k].qualifiedAt).length; check(t.includes(nq + ' of 3 strategies qualify'), `seed ${seed} noise ${c.noise}: count`); }
    if (c.noise === 0.01) check(!/wrong condition|fix the assay/.test(t), `seed ${seed} low noise: must not blame noise`);
    if (c.constraints) { const nr = ['ofat','doe','bo'].reduce((s, k) => s + L[k].rejected.length, 0); check(nr === 0 ? /Nothing proposed/.test(t) : t.includes(nr + ' intended pick'), `seed ${seed} constraints count ${nr}`); }
    if (c.cold) check(t.includes(AC.fmt(L.bo.best[0], 2)), `seed ${seed} cold: plate-1 value`);
  }
}
console.log(`\n${n - fails} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
