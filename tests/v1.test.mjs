// v1 plate tool engine tests. Run: node tests/v1.test.mjs
// Loads ns.js, fit4pl.js and platefile.js into node:vm (no DOM), as the browser would.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'js', 'core');
const ctx = { console, Math };
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ['ns.js', 'fit4pl.js', 'platefile.js']) vm.runInContext(readFileSync(join(root, f), 'utf8'), ctx, { filename: f });
const AC = ctx.AC;

let failed = 0, passed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ok   ' + name + (detail ? '  (' + detail + ')' : '')); }
  else { failed++; console.log('  FAIL ' + name + (detail ? '  (' + detail + ')' : '')); }
}
const near = (x, y, tol) => Math.abs(x - y) <= tol;
const pct = (n, N) => (100 * n / N).toFixed(1) + '%';

/* ---------------- 4PL fit ---------------- */
console.log('4PL fit');
const doses = []; for (let k = 0; k < 10; k++) doses.push(10 / Math.pow(3, k));
const spec = (x, a, b, c, d) => d + (a - d) / (1 + Math.pow(x / c, b));

{ // pplot's parameterisation and the spec's are the same curve under a = bottom, d = top, b = hill
  const { fourPLlog } = AC._fitInternals;
  let maxErr = 0;
  for (const x of doses) maxErr = Math.max(maxErr, Math.abs(fourPLlog(Math.log10(x), 5, 95, Math.log10(0.1), 1.2) - spec(x, 95, 1.2, 0.1, 5)));
  check('pplot form == spec form with a=bottom, d=top, b=hill', maxErr < 1e-9, 'max diff ' + maxErr.toExponential(1));
}
{ // noiseless, falling (inhibition)
  const xs = [], ys = [];
  for (const x of doses) for (let r = 0; r < 3; r++) { xs.push(x); ys.push(spec(x, 100, 1.1, 0.08, 2)); }
  const f = AC.fit4PL(xs, ys);
  check('noiseless: IC50 recovered', near(f.ic50, 0.08, 0.08 * 1e-3), 'IC50 ' + f.ic50.toPrecision(5));
  check('noiseless: Hill recovered', near(f.b, 1.1, 1e-3), 'b ' + f.b.toFixed(5));
  check('noiseless: asymptotes recovered', near(f.a, 100, 0.05) && near(f.d, 2, 0.05), 'a ' + f.a.toFixed(3) + ', d ' + f.d.toFixed(3));
  check('noiseless: R² = 1', f.r2 > 0.99999);
  check('sign convention: falling curve has b > 0 and a (zero dose) > d', f.b > 0 && f.a > f.d && f.falling);
}
{ // rising curve: still b > 0 in canonical form, a < d
  const xs = [], ys = [];
  for (const x of doses) { xs.push(x); ys.push(spec(x, 0, 1.4, 0.3, 100)); }
  const f = AC.fit4PL(xs, ys);
  check('sign convention: rising curve has b > 0 and a < d', f.b > 0 && f.a < f.d && near(f.ic50, 0.3, 1e-3) && near(f.b, 1.4, 1e-3),
    'a ' + f.a.toFixed(2) + ', d ' + f.d.toFixed(2) + ', b ' + f.b.toFixed(3));
}
{ // noisy: 200 datasets, 10 doses x 4 replicates, 4% noise
  let okIC = 0, okHill = 0, cover = 0;
  const N = 200;
  for (let s = 0; s < N; s++) {
    const rng = AC.rng(9000 + s), ic = Math.pow(10, rng.uniform(-1.5, -0.5)), b = rng.uniform(0.8, 1.5);
    const xs = [], ys = [];
    for (const x of doses) for (let r = 0; r < 4; r++) { xs.push(x); ys.push(spec(x, 100, b, ic, 0) + 4 * rng.normal()); }
    const f = AC.fit4PL(xs, ys);
    if (f && Math.abs(Math.log10(f.ic50 / ic)) < 0.1) okIC++;
    if (f && Math.abs(f.b - b) < 0.25) okHill++;
    if (f && f.ic50CI && f.ic50CI[0] <= ic && ic <= f.ic50CI[1]) cover++;
  }
  check('noisy: IC50 within 1.26x of truth', okIC === N, okIC + '/' + N);
  check('noisy: Hill within ±0.25 of truth', okHill >= 0.98 * N, okHill + '/' + N);
  check('noisy: 95% CI of IC50 covers truth ~95% of the time', cover >= 0.9 * N && cover <= N, 'coverage ' + pct(cover, N));
}
check('t975 matches tables', near(AC.t975(10), 2.228, 0.005) && near(AC.t975(76), 1.992, 0.002), 'df10 ' + AC.t975(10).toFixed(3));
check('fit returns null on too few points', AC.fit4PL([1, 2, 3], [1, 2, 3]) === null);

/* ---------------- Z' ---------------- */
console.log("Z'");
{ // hand-computed: pos = 100,110,90,100 -> mean 100, sample SD sqrt(200/3)=8.1650; neg = 10,12,8,10 -> mean 10, SD sqrt(8/3)=1.6330
  // Z' = 1 - 3(8.1650 + 1.6330)/90 = 1 - 29.394/90 = 0.67340
  const z = AC.zPrime([100, 110, 90, 100], [10, 12, 8, 10]);
  check("Z' hand-computed example (sample SD, n-1)", near(z, 0.67340, 1e-4), z.toFixed(5));
  check("Z' independent of which group is 'pos'", near(AC.zPrime([10, 12, 8, 10], [100, 110, 90, 100]), z, 1e-12));
}

/* ---------------- file format ---------------- */
console.log('Plate file + parser');
{
  const p = AC.generatePlate({ seed: 7 });
  const q = AC.generatePlate({ seed: 7 });
  check('generator is deterministic', p.csv === q.csv);
  check('generator: 96 values', p.values.length === 96 && p.values.every(Number.isFinite));
  check('export has generic metadata header', /Instrument,Generic Plate Reader/.test(p.csv) && /Plate ID,/.test(p.csv) && /Gain,/.test(p.csv));
  const r = AC.parsePlateCSV(p.csv);
  check('CSV round-trips through the parser', r.ok && r.format === 'matrix' && r.values.every((v, i) => v === p.values[i]));
  check('parser recovers metadata', r.meta['Plate ID'] === p.meta['Plate ID'] && r.meta['Instrument'] === 'Generic Plate Reader');

  // semicolon + decimal comma + BOM + extra junk + trailing delimiters
  const semi = '﻿Some other reader;v9\nUser;lab\n\n;1;2;3;4;5;6;7;8;9;10;11;12;\n' +
    'ABCDEFGH'.split('').map((L, ri) => L + ';' + p.values.slice(ri * 12, ri * 12 + 12).map(v => (v + 0.5).toString().replace('.', ',')).join(';') + ';').join('\r\n') + '\n';
  const rs = AC.parsePlateCSV(semi);
  check('parser: semicolon + decimal comma + BOM', rs.ok && rs.delimiter === 'semicolon' && rs.values.every((v, i) => near(v, p.values[i] + 0.5, 1e-9)));

  // tab separated, no header row of column numbers
  const tab = 'Plate\tP1\n' + 'ABCDEFGH'.split('').map((L, ri) => L + '\t' + p.values.slice(ri * 12, ri * 12 + 12).join('\t')).join('\n');
  const rt = AC.parsePlateCSV(tab);
  check('parser: tab-delimited, no column header', rt.ok && rt.delimiter === 'tab' && rt.values.every((v, i) => v === p.values[i]));

  // long Well,Value format with zero-padded ids and shuffled order
  const longLines = ['Well,Content,Value'];
  for (let i = 95; i >= 0; i--) { const r0 = Math.floor(i / 12), c0 = i % 12; longLines.push('ABCDEFGH'[r0] + String(c0 + 1).padStart(2, '0') + ',Sample,' + p.values[i]); }
  const rl = AC.parsePlateCSV(longLines.join('\n'));
  check('parser: long Well,Value format (A01 style, any order)', rl.ok && rl.format === 'long' && rl.values.every((v, i) => v === p.values[i]));

  // non-numeric cell
  const over = p.csv.replace(/\nC,(\d+),/, '\nC,OVER,');
  const ro = AC.parsePlateCSV(over);
  check('parser: non-numeric cell becomes missing with a warning', ro.ok && Number.isNaN(ro.values[24]) && ro.warnings.length === 1);
  const bad = AC.parsePlateCSV('hello,world\n1,2,3');
  check('parser: unrelated file -> friendly error, no exception', !bad.ok && /Could not find/.test(bad.error));
  check('parser: empty file -> friendly error', !AC.parsePlateCSV('').ok);
  const an = AC.analysePlate(ro.values);
  check('analysis tolerates a missing well', an.fit && isFinite(an.z));
}

/* ---------------- QC flags across seeds ---------------- */
console.log('QC flags across seeds (seeds 20000-20199; thresholds were tuned on 1000-1299)');
{
  const N = 200, S0 = 20000;
  const cfgs = {
    clean: { edge: false }, edge: { edge: true }, row: { edge: false, rowEffect: true }, drift: { edge: false, drift: true },
    'edge+row': { edge: true, rowEffect: true }, 'edge+drift': { edge: true, drift: true }, all: { edge: true, rowEffect: true, drift: true }
  };
  const res = {};
  for (const [name, o] of Object.entries(cfgs)) {
    const c = { edge: 0, rowcol: 0, drift: 0, z: 0, rowRight: 0, fitWarn: 0 };
    for (let s = S0; s < S0 + N; s++) {
      const p = AC.generatePlate(Object.assign({ seed: s }, o));
      const a = AC.analysePlate(p.values);
      const fl = Object.fromEntries(a.flags.map(f => [f.key, f.status]));
      if (fl.edge !== 'good') c.edge++;
      if (fl.rowcol !== 'good') c.rowcol++;
      if (fl.drift !== 'good') c.drift++;
      if (fl.z !== 'good') c.z++;
      if (fl.fit) c.fitWarn++;   // the fit flag only appears when the fit needs attention
      const fr = a.rows.filter(r => r.flagged);
      if (o.rowEffect && fr.length === 1 && fr[0].row === p.truth.rowIdx) c.rowRight++;
    }
    res[name] = c;
  }
  const rate = (name, key, expectOn) => {
    const n = res[name][key];
    return expectOn ? (N - n) : n; // FN count when expected on, FP count when expected off
  };
  console.log('  flag counts per ' + N + ' plates:');
  for (const [name, c] of Object.entries(res)) console.log('   ', name.padEnd(11), JSON.stringify(c));

  const rows = [];
  for (const [name, o] of Object.entries(cfgs)) {
    rows.push({ name, flag: 'edge', on: o.edge, n: rate(name, 'edge', o.edge) });
    rows.push({ name, flag: 'rowcol', on: !!o.rowEffect, n: rate(name, 'rowcol', !!o.rowEffect) });
    rows.push({ name, flag: 'drift', on: !!o.drift, n: rate(name, 'drift', !!o.drift) });
  }
  let fpN = 0, fpD = 0, fnN = 0, fnD = 0;
  rows.forEach(r => { if (r.on) { fnN += r.n; fnD += N; } else { fpN += r.n; fpD += N; } });
  console.log('  overall false-positive rate ' + pct(fpN, fpD) + ' (' + fpN + '/' + fpD + ' flag checks), false-negative rate ' + pct(fnN, fnD) + ' (' + fnN + '/' + fnD + ')');
  for (const flag of ['edge', 'rowcol', 'drift']) {
    const on = rows.filter(r => r.flag === flag && r.on), off = rows.filter(r => r.flag === flag && !r.on);
    const fn = on.reduce((s, r) => s + r.n, 0), fp = off.reduce((s, r) => s + r.n, 0);
    console.log('    ' + flag.padEnd(7) + ' FP ' + pct(fp, off.length * N) + '  FN ' + pct(fn, on.length * N));
    check(flag + ' flag: false positives <= 2% in every config', off.every(r => r.n <= 0.02 * N), off.map(r => r.name + ':' + r.n).join(' '));
    check(flag + ' flag: false negatives <= 3% in every config', on.every(r => r.n <= 0.03 * N), on.map(r => r.name + ':' + r.n).join(' '));
  }
  check('clean plate: no flags at all on >= 98% of seeds', res.clean.edge + res.clean.rowcol + res.clean.drift + res.clean.z <= 0.02 * N);
  check('row effect: the injected row (and only it) is named on >= 97% of seeds', res.row.rowRight >= 0.97 * N && res['edge+row'].rowRight >= 0.97 * N,
    res.row.rowRight + ', ' + res['edge+row'].rowRight);
  check("drift pushes Z' below 0.5 on most seeds (deliberate: drift inflates control SD)", res.drift.z >= 0.9 * N, res.drift.z + '/' + N);
  check("Z' stays >= 0.5 without drift", res.clean.z + res.edge.z + res.row.z <= 0.02 * N);
}

/* ---------------- fit on the simulated plate ---------------- */
{
  let errSum = 0; const N = 100;
  for (let s = 0; s < N; s++) {
    const p = AC.generatePlate({ seed: 300 + s });
    const a = AC.analysePlate(p.values);
    errSum += Math.abs(Math.log10(a.fit.ic50 / p.truth.ic50));
  }
  check('simulated plate (edge on): IC50 recovered to < 10% on average', errSum / N < 0.04, 'mean |log10 err| ' + (errSum / N).toFixed(3));
  const p = AC.generatePlate({ seed: 7, edge: true, rowEffect: true, drift: true });
  const a = AC.analysePlate(p.values);
  const csv = AC.processedCSV(a, p.meta);
  check('processed export: 96 well rows + fit parameters', csv.split('\r\n').filter(l => /^[A-H]\d{1,2},/.test(l)).length === 96 && /IC50 \(uM\),/.test(csv) && /Hill slope/.test(csv));
}

/* ---------------- exports are ASCII; odd uploads never throw or print NaN ---------------- */
{
  const p = AC.generatePlate({ seed: 7, edge: true, rowEffect: true, drift: true });
  const a = AC.analysePlate(p.values);
  const nonAscii = s => (s.match(/[^\x00-\x7F]/g) || []).join('');
  check('exports are ASCII-only (Excel-safe)', !nonAscii(p.csv) && !nonAscii(p.mapCsv) && !nonAscii(AC.processedCSV(a, p.meta)),
    nonAscii(p.csv) + nonAscii(p.mapCsv) + nonAscii(AC.processedCSV(a, p.meta)));
  const base = AC.generatePlate({ seed: 3 }).values;
  const odd = {
    'swapped controls': base.map((v, i) => (i % 12 === 0 || i % 12 === 11) ? base[(i % 12 === 0 ? i + 11 : i - 11)] : v),
    'missing dose column': base.map((v, i) => i % 12 === 5 ? NaN : v),
    'column 1 missing': base.map((v, i) => i % 12 === 0 ? NaN : v),
    'no controls': base.map((v, i) => (i % 12 === 0 || i % 12 === 11) ? NaN : v),
    'all zero': base.map(() => 0),
    'constant': base.map(() => 1000)
  };
  let allOk = true; const bad = [];
  for (const [name, vals] of Object.entries(odd)) {
    try {
      const an = AC.analysePlate(vals);
      const txt = an.flags.map(f => f.label + ' ' + f.text).join(' ') + AC.processedCSV(an, {}).split('\r\n').slice(0, 20).join(' ');
      if (/NaN|Infinity|undefined/.test(txt)) { allOk = false; bad.push(name); }
    } catch (e) { allOk = false; bad.push(name + ': ' + e.message); }
  }
  check('odd uploads: no exception and no NaN/Infinity in flags or export', allOk, bad.join('; '));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
