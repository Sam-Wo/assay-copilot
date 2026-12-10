import { loadAC } from './load.mjs';
const AC = loadAC(); const N = +(process.argv[2] || 40), extra = process.argv[3] ? JSON.parse(process.argv[3]) : {};
for (const guard of [false, true]) {
  const st = {}; let t0 = performance.now(), mx = 0, faster = 0;
  for (const k of ['ofat', 'doe', 'bo']) st[k] = { q: 0, day: 0, finalDead: 0, qualDead: 0, finalZ: 0, deadBy: [] };
  for (let seed = 1; seed <= N; seed++) {
    const t = performance.now(); const r = AC.createRace({ type: 'cell', seed, guard, ...extra }).runToEnd(); mx = Math.max(mx, performance.now() - t);
    for (const k of ['ofat', 'doe', 'bo']) { const L = r.lanes[k], S = st[k];
      if (L.qualifiedAt) { S.q++; S.day += L.qualifiedDay; } else S.day += 25;
      if (L.meaningless) { S.finalDead++; S.deadBy.push(L.incumbent.findIndex((i) => i.meaningless) + 1); }
      if (L.qualifiedMeaningless) S.qualDead++;
      S.finalZ += L.best.at(-1); }
    const d = (k) => r.lanes[k].qualifiedAt ? r.lanes[k].qualifiedDay : 99; if (d('bo') < d('doe')) faster++;
  }
  console.log(guard ? 'GUARD' : 'NAIVE', Object.entries(st).map(([k, S]) => `${k}: q ${S.q}/${N} meanDay ${(S.day / N).toFixed(1)} finalZ ${(S.finalZ / N).toFixed(2)} finalDead ${S.finalDead} (first dead plate ${S.deadBy.length ? (S.deadBy.reduce((a, b) => a + b, 0) / S.deadBy.length).toFixed(1) : '-'}) qualDead ${S.qualDead}`).join(' | '), `| BO faster ${faster}/${N} | avg ${((performance.now() - t0) / N).toFixed(0)}ms max ${mx.toFixed(0)}`);
}
