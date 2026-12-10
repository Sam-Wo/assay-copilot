// Find seeds where the cell race tells the typical story (used to pick the cell default seed).
import { loadAC } from './load.mjs';
const AC = loadAC(); const out = [];
for (let seed = 1; seed <= +(process.argv[2] || 150); seed++) {
  const n = AC.createRace({ type: 'cell', seed }).runToEnd(), g = AC.createRace({ type: 'cell', seed, guard: true }).runToEnd();
  const nb = n.lanes.bo, firstDead = nb.incumbent.findIndex((i) => i.meaningless) + 1;
  const ok = nb.meaningless && firstDead >= 2 && firstDead <= 3 && g.lanes.bo.qualifiedAt >= 2 && g.lanes.bo.qualifiedAt <= 3 && !g.lanes.bo.meaningless &&
    (g.lanes.doe.qualifiedAt == null || g.lanes.doe.qualifiedDay > g.lanes.bo.qualifiedDay) && !g.lanes.ofat.qualifiedAt && n.lanes.ofat.meaningless;
  if (ok) out.push(`${seed}: naive BO dead from plate ${firstDead} | guard BO q${g.lanes.bo.qualifiedAt} d${g.lanes.bo.qualifiedDay} final ${g.lanes.bo.best.at(-1).toFixed(2)} | DoE q${g.lanes.doe.qualifiedAt ?? '-'} d${g.lanes.doe.qualifiedDay ?? '-'} | naive DoE dead ${n.lanes.doe.meaningless}`);
}
console.log(out.join('\n'));
