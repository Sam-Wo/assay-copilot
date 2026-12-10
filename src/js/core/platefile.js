/* v1 plate tool engine (no DOM): simulated plate-reader export, a tolerant parser, and plate QC.
 * Runs in the browser and under node:vm (needs only ns.js and fit4pl.js).
 *
 * Plate layout (the "plate map", one fixed template, as a lab would have):
 *   col 1:  A-D high control (enzyme + DMSO, 0% inhibition)   E-H low control (no enzyme, 100% inhibition)
 *   col 12: A-D low control                                     E-H high control
 *   cols 2-11: reference inhibitor, 10-point 1:3 dilution from 10 uM (col 2) down to 0.5 nM (col 11),
 *              one full series per row, so n = 8 replicates per dose.
 * Every dose has replicates in the edge rows (A, H) and in the interior, which is what makes edge and
 * row effects measurable. Each control type sits on both sides of the plate, which makes drift measurable.
 *
 * API
 *   AC.plateLayout() -> { wells:[{idx,id,row,col,role:'high'|'low'|'cmpd',dose,rep}], doses:[10] }
 *   AC.generatePlate({seed, edge=true, rowEffect=false, drift=false}) -> { values[96], csv, filename, mapCsv, mapFilename, meta, truth, layout }
 *   AC.parsePlateCSV(text) -> { ok:true, values[96], meta, format:'matrix'|'long', delimiter, warnings[] } | { ok:false, error }
 *   AC.zPrime(pos, neg) -> number   (sample SDs, n-1)
 *   AC.analysePlate(values, layout?) -> analysis (Z', normalisation, 4PL fit, QC checks, flags)
 *   AC.processedCSV(analysis, meta?) -> string
 *   AC.QC_THRESHOLDS
 */
(function (AC) {
  'use strict';
  var ROWS = 'ABCDEFGH';
  var NR = 8, NC = 12;
  var TOP_DOSE_UM = 10, DIL = 3;

  AC.PLATE = { rows: ROWS, nRows: NR, nCols: NC };

  /* Deterministic QC thresholds. Stated in the UI verbatim. */
  AC.QC_THRESHOLDS = {
    z: 0.5,          // Z' below this -> flag (below 0 -> fail)
    edgePct: 6,      // outer vs interior difference, %
    edgeZ: 3,        // ... and at least this many standard errors
    rowPct: 10,      // one row vs the plate's typical row, %
    rowZ: 4,         // ... and at least this many standard errors
    colPts: 15,      // one dose column off the fitted curve, % activity points
    colZ: 4,
    driftPct: 10,    // high-control change, column 1 vs column 12, %
    driftT: 3        // ... and |t| at least this
  };

  function wellId(r, c) { return ROWS.charAt(r) + (c + 1); }
  AC.wellId = wellId;

  /* ---------- layout ---------- */
  AC.plateLayout = function () {
    var doses = [], wells = [], r, c;
    for (var k = 0; k < 10; k++) doses.push(TOP_DOSE_UM / Math.pow(DIL, k));
    for (r = 0; r < NR; r++) for (c = 0; c < NC; c++) {
      var w = { idx: r * NC + c, id: wellId(r, c), row: r, col: c, role: 'cmpd', dose: null, rep: null };
      if (c === 0) w.role = r < 4 ? 'high' : 'low';
      else if (c === NC - 1) w.role = r < 4 ? 'low' : 'high';
      else { w.dose = doses[c - 1]; w.rep = r + 1; }
      w.edge = r === 0 || r === NR - 1 || c === 0 || c === NC - 1;
      wells.push(w);
    }
    return { wells: wells, doses: doses, compound: 'Reference inhibitor', unit: 'µM' };
  };

  AC.roleLabel = function (w) {
    if (w.role === 'high') return 'High control (enzyme + DMSO, 0% inhibition)';
    if (w.role === 'low') return 'Low control (no enzyme, 100% inhibition)';
    return 'Reference inhibitor, ' + fmtDose(w.dose) + ' (replicate ' + w.rep + ')';
  };

  function fmtDose(um) {
    if (um >= 1) return trim(um.toPrecision(3)) + ' µM';
    if (um >= 0.001) return trim((um * 1000).toPrecision(3)) + ' nM';
    return trim((um * 1e6).toPrecision(3)) + ' pM';
  }
  function trim(s) { return s.indexOf('.') >= 0 && s.indexOf('e') < 0 ? s.replace(/0+$/, '').replace(/\.$/, '') : s; }
  AC.fmtDose = fmtDose;

  /* ---------- simulation ---------- */
  function edgeWeight(r, c) {
    var ring = Math.min(r, NR - 1 - r, c, NC - 1 - c);
    var corner = (r === 0 || r === NR - 1) && (c === 0 || c === NC - 1);
    if (corner) return 1.5;
    if (ring === 0) return 1;
    if (ring === 1) return 0.25;
    return 0;
  }

  AC.generatePlate = function (opts) {
    opts = opts || {};
    var seed = (opts.seed === undefined ? 7 : +opts.seed) >>> 0;
    var edgeOn = opts.edge !== false, rowOn = !!opts.rowEffect, driftOn = !!opts.drift;
    var layout = AC.plateLayout();
    // Separate streams so toggling one artefact never changes the others or the noise.
    var rp = AC.rng(AC.hashSeed(seed, 'plate-params'));
    var rn = AC.rng(AC.hashSeed(seed, 'plate-noise'));

    var truth = {
      seed: seed,
      high: Math.round(rp.uniform(38000, 52000)),
      lowFrac: rp.uniform(0.07, 0.1),
      ic50: Math.pow(10, rp.uniform(Math.log10(0.04), Math.log10(0.25))), // uM
      hill: rp.uniform(0.85, 1.3),
      bottomPct: rp.uniform(0, 3),
      cv: 0.04, addSD: 0.01,
      edge: edgeOn ? rp.uniform(0.15, 0.22) : 0,
      rowIdx: 1 + rp.int(6),                     // B..G: a dispenser channel under-delivering
      rowFactor: rp.uniform(0.74, 0.8),
      driftTotal: -rp.uniform(0.25, 0.32)         // signal change from column 1 to column 12
    };
    // draw all params unconditionally above (stable streams), then switch them off as requested
    if (!rowOn) { truth.rowFactor = 1; }
    if (!driftOn) { truth.driftTotal = 0; }
    truth.rowEffect = rowOn; truth.drift = driftOn;
    var H = truth.high, L = H * truth.lowFrac;
    truth.low = Math.round(L);

    var values = [];
    layout.wells.forEach(function (w) {
      var mu;
      if (w.role === 'high') mu = H;
      else if (w.role === 'low') mu = L;
      else {
        var act = truth.bottomPct / 100 + (1 - truth.bottomPct / 100) / (1 + Math.pow(w.dose / truth.ic50, truth.hill));
        mu = L + (H - L) * act;
      }
      var noisy = mu * (1 + truth.cv * rn.normal()) + truth.addSD * H * rn.normal();
      var f = 1 + truth.edge * edgeWeight(w.row, w.col);
      if (rowOn && w.row === truth.rowIdx) f *= truth.rowFactor;
      if (driftOn) f *= 1 + truth.driftTotal * w.col / (NC - 1);
      values.push(Math.max(0, Math.round(noisy * f)));
    });

    var plateId = 'AC-' + pad(seed % 100000, 5) + '-01';
    var tsec = (AC.hashSeed(seed, 'time') % 7200);
    var meta = {
      'Instrument': 'Generic Plate Reader',
      'Serial number': 'GPR-' + pad(AC.hashSeed(seed, 'sn') % 100000, 5),
      'Software version': '2.4.1',
      'Plate ID': plateId,
      'Plate type': '96-well, black, flat bottom',
      'Protocol': 'Enzyme inhibition, endpoint',
      'Read mode': 'Fluorescence intensity, top read',
      'Excitation': '485 nm',
      'Emission': '535 nm',
      'Gain': '80',
      'Flashes per well': '25',
      'Temperature': '25.0 C',
      'Date': '2026-12-11',
      'Time': pad(9 + Math.floor(tsec / 3600), 2) + ':' + pad(Math.floor(tsec / 60) % 60, 2) + ':' + pad(tsec % 60, 2),
      'Read order': 'Row-wise, A1 to H12'
    };
    var csv = AC.plateToCSV(values, meta);
    return {
      seed: seed, values: values, layout: layout, meta: meta, truth: truth,
      csv: csv, filename: plateId + '_2026-12-11.csv',
      mapCsv: AC.plateMapCSV(layout), mapFilename: 'plate-map_IC50-template.csv'
    };
  };

  function pad(n, w) { var s = String(n); while (s.length < w) s = '0' + s; return s; }

  AC.plateToCSV = function (values, meta) {
    var lines = ['Generic Plate Reader - Data Export', ''];
    for (var k in meta) lines.push(k + ',' + meta[k]);
    lines.push('', 'Results (RFU)');
    var head = [''];
    for (var c = 1; c <= NC; c++) head.push(c);
    lines.push(head.join(','));
    for (var r = 0; r < NR; r++) lines.push([ROWS.charAt(r)].concat(values.slice(r * NC, r * NC + NC)).join(','));
    lines.push('', 'End of export');
    return AC.asciiText(lines.join('\r\n') + '\r\n');
  };

  AC.plateMapCSV = function (layout) {
    var lines = ['Well,Role,Compound,Concentration (uM),Replicate'];
    layout.wells.forEach(function (w) {
      lines.push([w.id, w.role === 'cmpd' ? 'Sample' : w.role === 'high' ? 'High control' : 'Low control',
        w.role === 'cmpd' ? layout.compound : w.role === 'high' ? 'DMSO (enzyme present)' : 'No enzyme',
        w.role === 'cmpd' ? +w.dose.toPrecision(4) : '', w.rep || ''].join(','));
    });
    return lines.join('\r\n') + '\r\n';
  };

  /* ---------- parser ---------- */
  function splitLine(line, delim) {
    var out = [], cur = '', q = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line.charAt(i);
      if (ch === '"') { if (q && line.charAt(i + 1) === '"') { cur += '"'; i++; } else q = !q; }
      else if (!q && ch === delim) { out.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    out.push(cur.trim());
    return out;
  }
  function parseNum(s, decimalComma) {
    if (s === undefined || s === null) return NaN;
    s = String(s).trim().replace(/\s/g, '');
    if (s === '') return NaN;
    if (decimalComma) {
      if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '');
      s = s.replace(',', '.');
    }
    if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) return NaN;
    return parseFloat(s);
  }
  function isNumeric(s, dc) { return isFinite(parseNum(s, dc)); }

  function tryMatrix(lines, delim) {
    var dc = delim !== ',';
    for (var i = 0; i + NR <= lines.length; i++) {
      var ok = true, rows = [];
      for (var r = 0; r < NR && ok; r++) {
        var cells = splitLine(lines[i + r], delim);
        while (cells.length && cells[0] === '') cells.shift();
        if (!cells.length || cells[0].toUpperCase() !== ROWS.charAt(r)) { ok = false; break; }
        var vals = cells.slice(1, 1 + NC);
        if (vals.length < NC) { ok = false; break; }
        var nNum = 0;
        for (var c = 0; c < NC; c++) if (isNumeric(vals[c], dc)) nNum++;
        if (nNum < NC / 2) { ok = false; break; }
        rows.push(vals);
      }
      if (!ok) continue;
      var values = [], warnings = [];
      rows.forEach(function (vals, r) {
        vals.forEach(function (v, c) {
          var x = parseNum(v, dc);
          if (!isFinite(x)) warnings.push(wellId(r, c) + ': "' + v + '" is not a number (treated as missing)');
          values.push(x);
        });
      });
      return { start: i, end: i + NR, values: values, warnings: warnings };
    }
    return null;
  }

  function tryLong(lines, delim) {
    var dc = delim !== ',';
    var values = [], found = 0, first = -1, warnings = [], i;
    for (i = 0; i < NR * NC; i++) values.push(NaN);
    for (i = 0; i < lines.length; i++) {
      var cells = splitLine(lines[i], delim);
      var m = /^([A-Ha-h])\s*0?(\d{1,2})$/.exec(cells[0] || '');
      if (!m) continue;
      var r = ROWS.indexOf(m[1].toUpperCase()), c = +m[2] - 1;
      if (c < 0 || c >= NC) continue;
      var x = NaN;
      for (var k = 1; k < cells.length; k++) { x = parseNum(cells[k], dc); if (isFinite(x)) break; }
      if (!isFinite(x)) warnings.push(wellId(r, c) + ': no numeric value (treated as missing)');
      if (first < 0) first = i;
      values[r * NC + c] = x; found++;
    }
    if (found < NR * NC / 2) return null;
    if (found < NR * NC) warnings.push((NR * NC - found) + ' wells missing from the file');
    return { start: first, values: values, warnings: warnings };
  }

  function readMeta(lines, upto, delim) {
    var meta = {};
    for (var i = 0; i < upto; i++) {
      var line = lines[i];
      var cells = splitLine(line, delim).filter(function (s) { return s !== ''; });
      if (cells.length >= 2) meta[cells[0].replace(/:$/, '')] = cells.slice(1).join(' ');
      else if (cells.length === 1) {
        var m = /^([^:=]{1,40})[:=]\s*(.+)$/.exec(cells[0]);
        if (m) meta[m[1].trim()] = m[2].trim();
      }
    }
    return meta;
  }

  AC.parsePlateCSV = function (text) {
    try {
      if (typeof text !== 'string' || !text.length) return { ok: false, error: 'The file is empty.' };
      if (/[\u0000-\u0008]/.test(text.slice(0, 2000))) return { ok: false, error: 'This looks like a binary file (e.g. Excel .xlsx). Export the plate as CSV or text and try again.' };
      text = text.replace(/^﻿/, '');
      var lines = text.split(/\r\n|\r|\n/);
      var delims = ['\t', ';', ','];
      // order candidates by how often they appear on lines that start with a row letter
      var score = delims.map(function (d) {
        var s = 0;
        lines.forEach(function (l) { if (/^\s*"?[A-Ha-h]/.test(l)) s += l.split(d).length - 1; });
        return s;
      });
      var order = [0, 1, 2].sort(function (a, b) { return score[b] - score[a]; });
      var k, d, res;
      for (k = 0; k < 3; k++) {
        d = delims[order[k]];
        if (score[order[k]] === 0) continue;
        res = tryMatrix(lines, d);
        if (res) return finish(res, 'matrix', d);
      }
      for (k = 0; k < 3; k++) {
        d = delims[order[k]];
        if (score[order[k]] === 0) continue;
        res = tryLong(lines, d);
        if (res) return finish(res, 'long', d);
      }
      return { ok: false, error: 'Could not find a 96-well plate in this file. Expected an 8 × 12 block (rows A–H, columns 1–12) or a list of Well, Value pairs.' };
    } catch (e) {
      return { ok: false, error: 'Could not read this file: ' + (e && e.message || e) };
    }
    function finish(res, format, delim) {
      var meta = readMeta(lines, res.start, delim);
      var nMissing = res.values.filter(function (v) { return !isFinite(v); }).length;
      if (nMissing > 24) return { ok: false, error: 'Found a plate block, but ' + nMissing + ' of 96 wells are not numbers.' };
      return {
        ok: true, values: res.values, meta: meta, format: format,
        delimiter: delim === '\t' ? 'tab' : delim === ';' ? 'semicolon' : 'comma',
        warnings: res.warnings
      };
    }
  };

  /* ---------- statistics ---------- */
  function finite(a) { return a.filter(function (x) { return isFinite(x); }); }
  function mean(a) { a = finite(a); var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return a.length ? s / a.length : NaN; }
  function sd(a) {
    a = finite(a); if (a.length < 2) return NaN;
    var m = mean(a), s = 0; for (var i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return Math.sqrt(s / (a.length - 1));
  }
  function median(a) {
    a = finite(a).slice().sort(function (x, y) { return x - y; });
    if (!a.length) return NaN;
    var m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  function mad(a) { var m = median(a); return 1.4826 * median(finite(a).map(function (x) { return Math.abs(x - m); })); }
  AC.stats = { mean: mean, sd: sd, median: median, mad: mad };

  /** Z' = 1 - 3(sd_pos + sd_neg) / |mean_pos - mean_neg|, with sample SDs (n - 1). */
  AC.zPrime = function (pos, neg) {
    return 1 - 3 * (sd(pos) + sd(neg)) / Math.abs(mean(pos) - mean(neg));
  };

  function pct(x, d) { return (x * 100).toFixed(d === undefined ? 0 : d); }
  function signedPct(x) { var s = Math.round(Math.abs(x) * 100); return s + '%'; }
  function fmtZ(z) { return isFinite(z) ? z.toFixed(2).replace('-', '−') : 'n/a'; }

  /* ---------- analysis ---------- */
  AC.analysePlate = function (values, layout) {
    layout = layout || AC.plateLayout();
    var T = AC.QC_THRESHOLDS, W = layout.wells;
    var hi = [], lo = [];
    W.forEach(function (w) { if (w.role === 'high') hi.push(values[w.idx]); if (w.role === 'low') lo.push(values[w.idx]); });
    var Hm = mean(hi), Lm = mean(lo), win = Hm - Lm;
    var z = AC.zPrime(hi, lo);
    var out = {
      values: values, layout: layout,
      controls: { highMean: Hm, highSD: sd(hi), lowMean: Lm, lowSD: sd(lo), highCV: sd(hi) / Hm, window: win, sb: Hm / Lm },
      z: z
    };

    // Normalise: % activity (100 = high control, 0 = low control); % inhibition = 100 - activity.
    var act = values.map(function (v) { return 100 * (v - Lm) / win; });
    out.activity = act;
    out.inhibition = act.map(function (a) { return 100 - a; });

    // 4PL on every replicate (not means), % activity vs dose.
    var dx = [], dy = [];
    W.forEach(function (w) { if (w.role === 'cmpd' && isFinite(act[w.idx])) { dx.push(w.dose); dy.push(act[w.idx]); } });
    out.fit = AC.fit4PL(dx, dy);

    /* Position effects. Same-dose wells should read the same, so each well is compared with the median
     * of its own dose column (a median polish whose column step is the dose). Log residuals make the
     * effects multiplicative (evaporation, dispensing and drift all scale the signal). Only columns
     * with enough signal are used, because ratios of near-background wells are mostly noise. */
    var colMed = [], usable = [], res = [], c, r;
    for (r = 0; r < NR; r++) res.push([]);
    for (c = 1; c < NC - 1; c++) {
      // reference = median of the interior rows B-G, so an edge effect cannot contaminate its own baseline
      var colv = []; for (r = 1; r < NR - 1; r++) colv.push(values[r * NC + c]);
      var cm = median(colv); colMed[c] = cm;
      usable[c] = isFinite(cm) && cm - Lm >= 0.3 * win;
      for (r = 0; r < NR; r++) {
        var v = values[r * NC + c];
        res[r][c] = usable[c] && v > 0 ? Math.log(v / cm) : NaN;
      }
    }
    var all = [], edgeR = [], intR = [];
    for (r = 0; r < NR; r++) for (c = 1; c < NC - 1; c++) {
      var x = res[r][c]; if (!isFinite(x)) continue;
      all.push(x);
      (r === 0 || r === NR - 1 ? edgeR : intR).push(x);
    }
    var sigma = Math.max(mad(intR), 0.02);       // robust per-well SD of log residuals (interior wells)
    var k = 1.2533;                               // SE inflation of a median vs a mean
    out.noise = { sigmaLog: sigma, usableCols: usable.filter(Boolean).length };

    // Edge vs interior
    var eD = median(edgeR) - median(intR);
    var eSE = k * sigma * Math.sqrt(1 / Math.max(edgeR.length, 1) + 1 / Math.max(intR.length, 1));
    var ePct = Math.exp(eD) - 1;
    out.edge = {
      pct: ePct, z: eD / eSE, nEdge: edgeR.length, nInterior: intR.length,
      flagged: edgeR.length >= 4 && intR.length >= 4 && Math.abs(ePct) * 100 >= T.edgePct && Math.abs(eD / eSE) >= T.edgeZ
    };

    // Row effects (edge rows corrected by the edge estimate so evaporation is not double-counted)
    var rowEff = [];
    for (r = 0; r < NR; r++) {
      var rv = finite(res[r].slice(1, NC - 1));
      var e = median(rv);
      if (r === 0 || r === NR - 1) e -= eD;
      rowEff.push({ row: r, letter: ROWS.charAt(r), eff: e, n: rv.length });
    }
    var rowCentre = median(rowEff.map(function (o) { return o.eff; }));
    rowEff.forEach(function (o) {
      o.dev = o.eff - rowCentre;
      o.pct = Math.exp(o.dev) - 1;
      o.z = o.dev / (k * sigma / Math.sqrt(Math.max(o.n, 1)));
      o.flagged = o.n >= 3 && Math.abs(o.pct) * 100 >= T.rowPct && Math.abs(o.z) >= T.rowZ;
    });
    out.rows = rowEff;

    // Column effects: each dose column's median vs the fitted curve, in % activity points.
    var cols = [];
    if (out.fit && out.fit.ok) {
      var rAll = [];
      W.forEach(function (w) {
        if (w.role !== 'cmpd') return;
        var cmA = 100 * (colMed[w.col] - Lm) / win;
        if (isFinite(act[w.idx])) rAll.push(act[w.idx] - cmA);
      });
      var sAct = Math.max(mad(rAll), 1);
      for (c = 1; c < NC - 1; c++) {
        var dose = layout.doses[c - 1];
        var medA = 100 * (colMed[c] - Lm) / win, fitA = out.fit.predict(dose);
        var dev = medA - fitA, cz = dev / (k * sAct / Math.sqrt(NR));
        cols.push({ col: c, dose: dose, dev: dev, z: cz, flagged: Math.abs(dev) >= T.colPts && Math.abs(cz) >= T.colZ });
      }
    }
    out.cols = cols;

    // Control drift: each control type sits in column 1 and column 12. Drift in sample wells is
    // absorbed by the dose (dose runs along the columns), so the controls are the only clean witness.
    // Controls in a row already flagged for a dispensing fault are left out: that fault is not drift.
    function sideStats(role) {
      var L1 = [], R1 = [];
      W.forEach(function (w) {
        if (w.role !== role || rowEff[w.row].flagged) return;
        (w.col === 0 ? L1 : R1).push(values[w.idx]);
      });
      var mL = mean(L1), mR = mean(R1), sL = sd(L1), sR = sd(R1);
      var se = Math.sqrt(sL * sL / L1.length + sR * sR / R1.length);
      return { left: mL, right: mR, pct: (mR - mL) / mL, t: (mR - mL) / se, n: [L1.length, R1.length] };
    }
    var dHi = sideStats('high'), dLo = sideStats('low');
    out.drift = {
      high: dHi, low: dLo, pct: dHi.pct, t: dHi.t,
      flagged: Math.abs(dHi.pct) * 100 >= T.driftPct && Math.abs(dHi.t) >= T.driftT
    };

    out.flags = buildFlags(out);
    return out;
  };

  /* Plain-language flags. status: good | warn | bad. Deterministic: same plate -> same words.
   * The 4PL fit flag is only added when the fit needs attention (R² and the CI are shown with the chart). */
  function buildFlags(a) {
    var T = AC.QC_THRESHOLDS, F = [];
    var z = a.z;
    F.push({
      key: "z", title: "Assay window",
      status: !isFinite(z) ? "bad" : z >= T.z ? "good" : z >= 0 ? "warn" : "bad",
      label: !isFinite(z) ? "Fail" : z >= T.z ? "Pass" : z >= 0 ? "Marginal" : "Fail",
      text: !isFinite(z) ? "Z′ could not be computed from the control wells."
        : z >= T.z ? "Z′ = " + fmtZ(z) + ": controls are well separated for their noise. Fit for screening decisions."
        : z >= 0 ? "Z′ = " + fmtZ(z) + ": the window is narrow for its noise. Fix variability before trusting single points."
        : "Z′ = " + fmtZ(z) + ": the controls overlap. This plate cannot separate actives from inactives."
    });

    var e = a.edge, NA = "n/a";
    if (!isFinite(e.pct) || e.nEdge < 4 || e.nInterior < 4) F.push({ key: "edge", title: "Edge effect", status: "warn", label: NA,
      text: "Not assessable: too few wells with signal to compare outer and interior wells at the same dose." });
    else F.push({
      key: "edge", title: "Edge effect",
      status: e.flagged ? "warn" : "good", label: e.flagged ? "Detected" : "Clear",
      text: e.flagged
        ? "Outer wells read " + signedPct(e.pct) + (e.pct > 0 ? " higher" : " lower") + " than interior" +
          (e.pct > 0 ? ": classic evaporation edge effect. Avoid outer wells or use a humidified lid."
            : ": typical of a temperature gradient. Equilibrate plate and reader before reading.")
        : "Outer and interior wells agree within " + signedPct(Math.max(Math.abs(e.pct), 0.01)) + " at the same dose."
    });

    var badRows = a.rows.filter(function (o) { return o.flagged; });
    var badCols = a.cols.filter(function (o) { return o.flagged; });
    var rcText;
    if (badRows.length) {
      var o = badRows.slice().sort(function (p, q) { return Math.abs(q.pct) - Math.abs(p.pct); })[0];
      rcText = "Row " + o.letter + " reads " + signedPct(o.pct) + (o.pct < 0 ? " low" : " high") + " at every dose" +
        (badRows.length > 1 ? " (also row " + badRows.filter(function (p) { return p !== o; }).map(function (p) { return p.letter; }).join(", ") + ")" : "") +
        ": a dispenser channel is " + (o.pct < 0 ? "under" : "over") + "-delivering. Check or prime it.";
    } else if (badCols.length) {
      var oc = badCols[0];
      rcText = "Column " + (oc.col + 1) + " (" + fmtDose(oc.dose) + ") sits " + Math.abs(Math.round(oc.dev)) + " points " + (oc.dev < 0 ? "below" : "above") +
        " the curve in every row: suspect that dilution step or dispense.";
    } else rcText = "No row or dose column stands out from the rest of the plate.";
    var rowsUsable = a.rows.filter(function (o) { return o.n >= 3 && isFinite(o.pct); }).length;
    if (!badRows.length && !badCols.length && rowsUsable < 6) F.push({ key: "rowcol", title: "Row / column effect", status: "warn", label: NA,
      text: "Not assessable: too few wells with signal in each row." });
    else F.push({
      key: "rowcol", title: "Row / column effect",
      status: badRows.length || badCols.length ? "warn" : "good",
      label: badRows.length || badCols.length ? "Detected" : "Clear",
      text: rcText
    });

    var d = a.drift;
    if (!isFinite(d.pct) || !isFinite(d.t)) F.push({ key: "drift", title: "Control drift", status: "warn", label: NA,
      text: "Not assessable: needs at least two high-control wells in both column 1 and column 12." });
    else F.push({
      key: "drift", title: "Control drift",
      status: d.flagged ? "warn" : "good", label: d.flagged ? "Detected" : "Clear",
      text: d.flagged
        ? "High controls " + (d.pct < 0 ? "fall " : "rise ") + signedPct(d.pct) + " from column 1 to 12: signal drifts with dispense or read time, so IC50s are biased. Read at end-point."
        : "High controls agree across the plate (column 1 vs 12: " + (d.pct >= 0 ? "+" : "−") + pct(Math.abs(d.pct)) + "%)."
    });

    var f = a.fit;
    if (!f) F.push({ key: "fit", title: "4PL fit", status: "bad", label: "Failed", text: "The dose–response fit did not converge on this plate." });
    else if (!f.ic50InRange) F.push({ key: "fit", title: "4PL fit", status: "warn", label: "Check", text: "IC50 lies outside the tested range: an extrapolation. Shift the dilution series." });
    else if (f.r2 < 0.9) F.push({ key: "fit", title: "4PL fit", status: "warn", label: "Check", text: "R² = " + f.r2.toFixed(2) + ": poor fit. Look for outlier wells before reporting the IC50." });
    return F;
  }

  /* ---------- export ---------- */
  AC.processedCSV = function (a, meta) {
    meta = meta || {};
    var f = a.fit, L = [];
    var q = function (s) { s = String(s); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    L.push('Assay Optimisation Copilot v1 - processed plate');
    if (meta['Plate ID']) L.push('Source plate,' + q(meta['Plate ID']));
    L.push('Model,y = d + (a - d) / (1 + (x/c)^b); x in uM; y in % activity');
    if (f) {
      L.push('IC50 (uM),' + f.ic50.toPrecision(4));
      L.push('IC50 95% CI (uM),' + (f.ic50CI ? f.ic50CI[0].toPrecision(4) + ' - ' + f.ic50CI[1].toPrecision(4) : 'n/a'));
      L.push('Hill slope (b),' + f.b.toFixed(3));
      L.push('a (zero-dose asymptote; % activity),' + f.a.toFixed(2));
      L.push('d (infinite-dose asymptote; % activity),' + f.d.toFixed(2));
      L.push('R squared,' + f.r2.toFixed(4));
    } else L.push('4PL fit,failed');
    L.push("Z prime," + (isFinite(a.z) ? a.z.toFixed(3) : 'n/a'));
    L.push('High control mean (RFU),' + (isFinite(a.controls.highMean) ? a.controls.highMean.toFixed(1) : 'n/a'));
    L.push('Low control mean (RFU),' + (isFinite(a.controls.lowMean) ? a.controls.lowMean.toFixed(1) : 'n/a'));
    a.flags.forEach(function (fl) { L.push('QC: ' + fl.title + ',' + q(fl.label + ' - ' + fl.text)); });
    L.push('');
    L.push('Well,Row,Column,Role,Concentration (uM),Raw (RFU),% activity,% inhibition,Outer well,Well flags');
    var badRows = {}; a.rows.forEach(function (o) { if (o.flagged) badRows[o.row] = o; });
    var badCols = {}; a.cols.forEach(function (o) { if (o.flagged) badCols[o.col] = o; });
    a.layout.wells.forEach(function (w) {
      var fl = [];
      if (badRows[w.row]) fl.push('row effect');
      if (badCols[w.col]) fl.push('column effect');
      if (w.edge && w.role === 'cmpd' && a.edge.flagged) fl.push('edge effect');
      if (!isFinite(a.values[w.idx])) fl.push('missing');
      L.push([w.id, ROWS.charAt(w.row), w.col + 1,
        w.role === 'cmpd' ? 'Sample' : w.role === 'high' ? 'High control' : 'Low control',
        w.dose ? +w.dose.toPrecision(4) : '', isFinite(a.values[w.idx]) ? a.values[w.idx] : '',
        isFinite(a.activity[w.idx]) ? a.activity[w.idx].toFixed(1) : '',
        isFinite(a.inhibition[w.idx]) ? a.inhibition[w.idx].toFixed(1) : '',
        w.edge ? 'yes' : 'no', q(fl.join('; '))].join(','));
    });
    return AC.asciiText(L.join('\r\n') + '\r\n');
  };

  /* Exports are plain ASCII so Excel opens them cleanly whatever its default code page. */
  var ASCII_MAP = { '′': "'", '″': '"', '≥': '>=', '≤': '<=', '–': '-', '—': '-', '−': '-', '²': '^2', 'µ': 'u', 'μ': 'u',
    '×': 'x', '°': ' deg ', '·': '-', '…': '...', '✓': '', '✕': '', '‘': "'", '’': "'", '“': '"', '”': '"', '±': '+/-' };
  AC.asciiText = function (s) {
    return String(s).replace(/[^\x00-\x7F]/g, function (ch) { return ASCII_MAP[ch] !== undefined ? ASCII_MAP[ch] : '?'; });
  };
})(window.AC);
