/* Assay type 'cell': the hidden ground truth for a cell-based reporter assay.
 *
 * The assay. A luciferase pathway-reporter in an adherent cell line, run in inhibitor mode in
 * 384-well plates. Per condition, two control populations:
 *   vehicle wells  (high signal): stimulated cells + DMSO vehicle
 *   inhibitor wells (low signal): stimulated cells + a reference inhibitor at full inhibition
 * Z' is computed from these two populations, and both depend on the condition (seeding density,
 * serum, timing ...), so unlike the biochemical plate there are no plate-wide shared controls:
 * every condition carries its own 6 + 6 wells. Viability is read from the same wells by a
 * multiplexed live-cell fluorescence readout before the luciferase step.
 *
 * Signal = live cells x reporter output per cell, plus a no-cell background.
 *  - Cells at read: seeded density x plating efficiency (coating) x growth over the time in
 *    culture (doubling time lengthens at low serum), with a soft cap at confluence.
 *  - Over-confluence suppresses the pathway response (contact inhibition): density x duration.
 *  - Serum growth factors drive an inhibitor-independent basal signal, so the reference
 *    inhibitor's residual signal rises with serum: low serum gives the bigger window.
 *  - The inhibitor needs time to act (exposure, tau ~3 h), and cells need about a day after
 *    plating to recover their signalling before stimulation: duration x exposure.
 *  - DMSO lowers the response and adds scatter as exposure lengthens: DMSO x exposure.
 *  - Coating x density: loosely adherent cells detach from uncoated (TC-treated) plastic at high
 *    density during liquid additions, which adds well-to-well scatter.
 *
 * THE CONFOUND. At low serum (more free compound, less trophic support), long exposure and
 * higher DMSO, the reference inhibitor becomes cytotoxic. Partial killing makes the inhibitor
 * wells erratic (Z' drops), but near-complete killing drives them to background with almost no
 * scatter while the window widens: Z' climbs above anything a healthy assay reaches. That
 * condition is biologically meaningless (the window measures cell death, not target
 * inhibition), and an optimiser that scores Z' alone will find it. The viability readout is how
 * the race detects it (see the guard rail in strategies.js).
 *
 * Structured noise (well level, not a perturbation of Z'):
 *  - Edge: even with the outer ring left empty, the second ring reads ~10% low with extra
 *    scatter (evaporation and thermal gradients during attachment), plus a slight left-right
 *    gradient.
 *  - Passage drift: cells are split twice a week, so the passage number advances with calendar
 *    days. Reporter induction falls ~2.5% per passage, which narrows the window and lowers Z'
 *    over the campaign. Each plate carries reference-condition controls, and the race bridges
 *    every plate back to the first one through them. "Confirmed Z'" is defined at the starting
 *    passage (the cell bank's working passage), so all lanes are compared like for like.
 *  - Baseline scatter is higher than in the biochemical assay, and measured Z' comes from only
 *    6 + 6 wells, so it carries real sampling noise (about +/-0.1).
 *
 * All rates and sizes below are illustrative and generic, chosen to be plausible for an
 * adherent reporter line in 384-well format; they are not data from any real cell line.
 */
(function (AC) {
  'use strict';

  var COATINGS = ['TC-treated', 'Poly-D-lysine', 'Collagen I'];
  var SPACE = AC.makeSpace([
    { key: 'density', label: 'Seeding density', min: 1000, max: 20000, unit: 'cells/well', scale: 'log', digits: 0, thousands: true },
    { key: 'serum', label: 'Serum', min: 0.5, max: 10, unit: '% FBS', scale: 'log', digits: 1 },
    { key: 'exposure', label: 'Compound exposure', min: 1, max: 48, unit: 'h', scale: 'log', digits: 0 },
    { key: 'duration', label: 'Assay duration', min: 24, max: 72, unit: 'h', scale: 'lin', digits: 0 },
    { key: 'DMSO', label: 'DMSO', min: 0.1, max: 1.0, unit: '%', scale: 'lin', digits: 2 },
    { key: 'coating', label: 'Coating', type: 'cat', levels: COATINGS }
  ]);
  var clamp01 = AC.clamp01, meanSd = AC.assayStats.meanSd, zFrom = AC.assayStats.zFrom;

  // ---------------------------------------------------------------- constraint layer
  // Physical facts, so always on (the definition sets constraints.always).
  var ATTACH_H = 6, MIN_DMSO = 0.2;
  var CONSTRAINTS = {
    attachH: ATTACH_H, minDMSO: MIN_DMSO,
    describe: [
      'Cells need ' + ATTACH_H + ' h to attach before compound is added, so exposure can be at most the assay duration minus ' + ATTACH_H + ' h.',
      'The library is delivered from 10 mM DMSO stocks; a 20 µM top concentration needs at least ' + MIN_DMSO + '% DMSO in the well.'
    ]
  };
  function check(real) {
    var reasons = [];
    if (real.exposure > real.duration - ATTACH_H + 1e-9) {
      reasons.push('Impossible timing: ' + Math.round(real.exposure) + ' h exposure in a ' + Math.round(real.duration) +
        ' h assay leaves under ' + ATTACH_H + ' h for the cells to attach.');
    }
    if (real.DMSO < MIN_DMSO - 1e-9) {
      reasons.push('Below the library’s delivery floor: ' + real.DMSO.toFixed(2) + '% DMSO cannot carry a 20 µM top concentration from 10 mM stocks (minimum ' + MIN_DMSO + '%).');
    }
    return { ok: reasons.length === 0, reasons: reasons };
  }
  function repair(u) {
    var r = SPACE.toReal(u);
    if (r.exposure > r.duration - ATTACH_H) r.exposure = Math.max(1, r.duration - ATTACH_H - 1e-6);
    if (r.DMSO < MIN_DMSO) r.DMSO = MIN_DMSO + 1e-6;
    return SPACE.toUnit(r);
  }

  // ---------------------------------------------------------------- biology
  var BASE = {
    plating: [0.85, 0.95, 0.92],   // plating efficiency by coating
    respCoat: [1.0, 0.97, 1.06],   // reporter response by coating (collagen: slightly better signalling)
    detach: [0.10, 0.03, 0.06],    // detachment scatter at confluence, by coating
    nMax: 15000,                   // cells per 384 well at confluence
    td0: 20, tdK: 40, tdS: 1.0,    // doubling time (h) = td0 + tdK / (1 + serum/tdS)
    conflOn: 0.75, conflW: 0.25,   // contact inhibition sets in above ~75% confluence
    r0: 0.25, rSerum: 0.022,       // residual signal under full inhibition = r0 + rSerum * serum%
    recov: 0.5, recovT: 12,        // signalling recovers from trypsinisation over ~a day after plating
    tau: 3,                        // h for the inhibitor to act
    dmsoResp: 0.30,                // response loss per % DMSO at 48 h exposure
    // Cytotoxicity of the reference inhibitor (stress index s, kill fraction T = logistic).
    tox0: 1.15, toxW: 0.20, toxSerum: 0.8, toxDMSO: 1.2,
    // Noise (well-to-well CVs).
    cvBio: 0.05, cvSeedK: 5, cvDisp: 0.04, cvDMSO: 0.04, cvTox: 0.9,
    bg: 2000, readSD: 400, perCell: 100,  // RLU: no-cell background, read noise, per cell at full response
    edge2: 0.10, edgeCV: 0.06, gradient: 0.03,
    drift: 0.025, passageDays: 3.5
  };

  function jitter(rng) {
    var S = {}, k; for (k in BASE) S[k] = BASE[k];
    S.tox0 = BASE.tox0 + 0.06 * rng.normal();
    S.rSerum = BASE.rSerum * (1 + 0.1 * rng.normal());
    S.td0 = BASE.td0 * (1 + 0.08 * rng.normal());
    S.conflOn = BASE.conflOn + 0.03 * rng.normal();
    S.tau = BASE.tau * (1 + 0.15 * rng.normal());
    return S;
  }
  function smooth(x) { x = clamp01(x); return x * x * (3 - 2 * x); }

  // Noiseless truth for one condition, at induction g (1 = starting passage).
  function components(S, u, g) {
    if (g == null) g = 1;
    var r = SPACE.toReal(u), coat = r.coating;
    var td = S.td0 + S.tdK / (1 + r.serum / S.tdS);
    var nFree = r.density * S.plating[coat] * Math.pow(2, Math.max(0, r.duration - ATTACH_H) / td);
    var x = nFree / S.nMax, cells = S.nMax * x / Math.pow(1 + x * x * x * x, 0.25), confl = cells / S.nMax;
    // Per-cell output (coating), and the pathway INDUCTION, which is what makes the window:
    // contact inhibition, DMSO (worse with longer exposure) and post-plating recovery all
    // reduce induction. (A factor on total signal would barely move Z', which is a ratio.)
    var resp = S.respCoat[coat];
    var induction = g * (1 - 0.5 * smooth((confl - S.conflOn) / S.conflW)) *
      (1 - S.dmsoResp * r.DMSO * Math.sqrt(r.exposure / 48)) *
      (1 - S.recov * Math.exp(-Math.max(0, r.duration - r.exposure - ATTACH_H) / S.recovT));
    // Starvation: long culture in low serum costs some vehicle viability.
    var vVeh = 1 - 0.25 * smooth((r.duration - 44) / 28) * smooth((2 - r.serum) / 1.5);
    vVeh *= 1 - 0.35 * Math.max(0, r.DMSO - 0.5) * (r.exposure / 48);
    // The reference inhibitor's cytotoxicity.
    var s = Math.log(r.exposure / 24) + S.toxSerum * Math.log(3 / (r.serum + 0.3)) + S.toxDMSO * (r.DMSO - 0.2);
    var T = 1 / (1 + Math.exp(-(s - S.tox0) / S.toxW));
    var vInh = vVeh * (1 - T);
    var resid = S.r0 + S.rSerum * r.serum, inhib = 1 - Math.exp(-r.exposure / S.tau);
    // Per-cell signal: basal (residual) + induced part; drift g scales the induced part.
    var perVeh = resid + (1 - resid) * induction, perInh = resid + (1 - resid) * induction * (1 - inhib);
    var cellVeh = S.perCell * cells * vVeh * resp * perVeh;
    var cellInh = S.perCell * cells * vInh * resp * perInh;
    // Well-to-well CV of the cell signal.
    var cv2 = S.cvBio * S.cvBio + S.cvDisp * S.cvDisp + S.cvSeedK / Math.max(50, r.density * S.plating[coat]) +
      Math.pow(S.detach[coat] * confl * confl, 2) + Math.pow(S.cvDMSO * r.DMSO, 2) + S.extraCV * S.extraCV;
    var cv = Math.sqrt(cv2), cvInh = Math.sqrt(cv2 + S.cvTox * S.cvTox * T * (1 - T));
    var muVeh = S.bg + cellVeh, muInh = S.bg + cellInh;
    var sdVeh = Math.sqrt(S.readSD * S.readSD + Math.pow(cv * cellVeh, 2));
    var sdInh = Math.sqrt(S.readSD * S.readSD + Math.pow(cvInh * cellInh, 2));
    var z = 1 - 3 * (sdVeh + sdInh) / Math.max(1e-9, Math.abs(muVeh - muInh));
    return {
      muPos: muVeh, muNeg: muInh, sdPos: sdVeh, sdNeg: sdInh, window: muVeh - muInh, z: z,
      cells: cells, confluence: confl, viability: vInh / Math.max(1e-9, vVeh), vehViability: vVeh, kill: T,
      cv: cv, cvInh: cvInh, cellVeh: cellVeh, cellInh: cellInh, live: S.perCell * cells
    };
  }

  // ---------------------------------------------------------------- 384-well layout
  // Outer ring (rows A, P; columns 1, 24) empty. Inside it, blocks of 3 rows x 4 columns:
  // 4 block-rows (rows B-M) x 5 block-columns (columns 3-22). In each block, columns 1 and 3 are
  // vehicle wells, 2 and 4 reference-inhibitor wells (6 + 6, interleaved so position does not
  // confound the comparison). The middle block-column holds the reference-condition controls
  // (24 + 24), used to bridge plates. The 16 condition blocks are assigned at random each plate.
  // The remaining inner wells (column 2, column 23, rows N-O) hold no-cell background wells.
  var ROWS = 'ABCDEFGHIJKLMNOP';
  function makeLayout() {
    var wells = [], r, c;
    for (r = 0; r < 16; r++) for (c = 0; c < 24; c++) {
      var ring = Math.min(r, 15 - r, c, 23 - c); // 0 = outer ring, 1 = second ring
      wells.push({ row: r, col: c, id: ROWS[r] + (c + 1), kind: ring === 0 ? 'empty' : 'bg', cond: null, rep: null,
        ring: ring, edge: ring === 0, corner: (r === 0 || r === 15) && (c === 0 || c === 23) });
    }
    var slots = [], refVeh = [], refInh = [];
    for (var br = 0; br < 4; br++) for (var bc = 0; bc < 5; bc++) {
      var cells = { veh: [], inh: [] };
      for (r = 0; r < 3; r++) for (c = 0; c < 4; c++) {
        var idx = (1 + br * 3 + r) * 24 + (2 + bc * 4 + c);
        (c % 2 === 0 ? cells.veh : cells.inh).push(idx);
      }
      if (bc === 2) { refVeh = refVeh.concat(cells.veh); refInh = refInh.concat(cells.inh); } else slots.push(cells);
    }
    refVeh.forEach(function (i) { wells[i].kind = 'refPos'; });
    refInh.forEach(function (i) { wells[i].kind = 'refNeg'; });
    var bgWells = []; wells.forEach(function (w, i) { if (w.kind === 'bg') bgWells.push(i); });
    return {
      name: 'cell384', format: 384, rows: 16, cols: 24, conditions: 16, reps: 6,
      wells: wells, slots: slots, refPos: refVeh, refNeg: refInh, bgWells: bgWells,
      description: '384-well. Outer ring empty. 16 conditions, each 6 vehicle + 6 reference-inhibitor wells (randomised blocks); 24 + 24 reference-condition controls; no-cell background wells.'
    };
  }

  // Standard conditions (the lab's starting protocol; also the reference-condition controls).
  var STANDARD = { density: 5000, serum: 10, exposure: 24, duration: 48, DMSO: 0.5, coating: 0 };

  // ---------------------------------------------------------------- assay factory
  function create(opts) {
    var seed = opts.seed == null ? AC.DEFAULT_SEED : opts.seed;
    var noiseSD = opts.noiseSD == null ? 0.03 : opts.noiseSD;
    var S = jitter(AC.rng(AC.hashSeed(seed, 'surface:cell')));
    S.extraCV = 0.3 * Math.max(0, noiseSD - 0.03);
    var layout = makeLayout();
    function comp(u, g) { return components(S, u, g); }
    function trueZ(u) { return components(S, u, 1).z; }
    function trueViability(u) { return components(S, u, 1).viability; }
    var REF_U = SPACE.toUnit(STANDARD);

    // Optima: best Z' overall (which may be the cell-killing one) and best among conditions
    // with viability >= 0.8 (the best real assay). Coarse search over every coating, then climb.
    function findOptimum(viableOnly) {
      var f = function (u) {
        var cc = components(S, u, 1);
        if (!check(SPACE.toReal(u)).ok) return -5;
        return viableOnly ? cc.z - 4 * Math.max(0, 0.8 - cc.viability) : cc.z;
      };
      var rng = AC.rng(AC.hashSeed(seed, 'optimum:cell')), best = null;
      for (var lvl = 0; lvl < 3; lvl++) {
        for (var i = 0; i < 250; i++) {
          var u = [rng.next(), rng.next(), rng.next(), rng.next(), rng.next(), lvl / 2];
          var fu = f(u); if (!best || fu > best.f) best = { u: u, f: fu };
        }
      }
      var res = AC.climb(f, best.u, [5]);
      return { u: res.u, z: components(S, res.u, 1).z, viability: components(S, res.u, 1).viability };
    }
    var optima = { global: findOptimum(true), toxic: findOptimum(false) };
    // 'local' (the biochem chart's second line) is the standard protocol here.
    optima.local = { u: REF_U, z: trueZ(REF_U) };

    // Draw the 6 + 6 wells of one condition at a set of well positions.
    function wellSignal(c, kind, w, plateFx, rng) {
      var cell = kind === 'veh' ? c.cellVeh : c.cellInh, cv = kind === 'veh' ? c.cv : c.cvInh;
      var f = plateFx.factor(w), extra = plateFx.cv(w);
      var v = cell * f * (1 + Math.sqrt(cv * cv + extra * extra) * rng.normal());
      return S.bg + Math.max(-S.bg * 0.5, v) + S.readSD * rng.normal();
    }
    function liveSignal(c, kind, w, plateFx, rng) {
      var live = c.live * c.vehViability * (kind === 'veh' ? 1 : c.viability);
      return live * plateFx.factor(w) * (1 + 0.05 * rng.normal()) + 50 * rng.normal();
    }
    function plateEffects(rng) {
      var amp = S.edge2 * (1 + 0.25 * rng.normal()), grad = S.gradient * rng.normal();
      return {
        amp: amp, grad: grad,
        factor: function (w) { return (w.ring === 1 ? 1 - amp : 1) * (1 + grad * (w.col - 11.5) / 11.5); },
        cv: function (w) { return w.ring === 1 ? S.edgeCV : 0; }
      };
    }
    function summarise(veh, inh, lv, li) {
      var a = meanSd(veh), b = meanSd(inh);
      return { z: zFrom(a, b), vehMean: a.mean, vehSD: a.sd, inhMean: b.mean, inhSD: b.sd,
        viability: meanSd(li).mean / Math.max(1e-9, meanSd(lv).mean) };
    }

    // One condition measured on its own (6 + 6 inner wells, starting passage).
    function measure(u, rng) {
      var c = comp(u, 1), fx = { factor: function () { return 1; }, cv: function () { return 0; } }, w = { ring: 2, col: 11 };
      var veh = [], inh = [], lv = [], li = [];
      for (var i = 0; i < 6; i++) {
        veh.push(wellSignal(c, 'veh', w, fx, rng)); inh.push(wellSignal(c, 'inh', w, fx, rng));
        lv.push(liveSignal(c, 'veh', w, fx, rng)); li.push(liveSignal(c, 'inh', w, fx, rng));
      }
      var sm = summarise(veh, inh, lv, li);
      return { z: sm.z, viability: sm.viability, pos: veh, neg: inh };
    }

    // plateCtx: { day } (calendar day the plate is seeded; sets the passage and so the drift).
    function runPlate(conditions, rng, index, plateCtx) {
      var L = layout, day = (plateCtx && plateCtx.day) || 0;
      var passages = Math.floor(day / S.passageDays);
      var g = Math.exp(-S.drift * passages) * (1 + 0.02 * rng.normal()); // induction this plate
      var fx = plateEffects(rng);
      var wells = L.wells.map(function (w) {
        return { row: w.row, col: w.col, id: w.id, kind: w.kind, cond: null, rep: null, edge: w.edge, ring: w.ring,
          signal: null, live: null };
      });
      // Randomised block assignment.
      var order = L.slots.map(function (_, i) { return i; });
      for (var i = order.length - 1; i > 0; i--) { var j = rng.int(i + 1), t = order[i]; order[i] = order[j]; order[j] = t; }
      wells.forEach(function (w) { if (w.kind === 'bg') w.signal = S.bg + S.readSD * rng.normal(); });
      var ref = comp(REF_U, g);
      L.refPos.forEach(function (ix) { wells[ix].signal = wellSignal(ref, 'veh', wells[ix], fx, rng); wells[ix].live = liveSignal(ref, 'veh', wells[ix], fx, rng); });
      L.refNeg.forEach(function (ix) { wells[ix].signal = wellSignal(ref, 'inh', wells[ix], fx, rng); wells[ix].live = liveSignal(ref, 'inh', wells[ix], fx, rng); });
      var conds = [];
      for (var k = 0; k < conditions.length; k++) {
        var u = SPACE.snap(conditions[k].map(clamp01)), real = SPACE.toReal(u), c = comp(u, g);
        var slot = L.slots[order[k]], veh = [], inh = [], lv = [], li = [], edgeReps = 0;
        slot.veh.forEach(function (ix, r) {
          var w = wells[ix]; w.kind = 'pos'; w.cond = k; w.rep = r;
          w.signal = wellSignal(c, 'veh', w, fx, rng); w.live = liveSignal(c, 'veh', w, fx, rng);
          veh.push(w.signal); lv.push(w.live); if (w.ring === 1) edgeReps++;
        });
        slot.inh.forEach(function (ix, r) {
          var w = wells[ix]; w.kind = 'neg'; w.cond = k; w.rep = r;
          w.signal = wellSignal(c, 'inh', w, fx, rng); w.live = liveSignal(c, 'inh', w, fx, rng);
          inh.push(w.signal); li.push(w.live); if (w.ring === 1) edgeReps++;
        });
        var sm = summarise(veh, inh, lv, li), truth = components(S, u, 1);
        conds.push({ u: u, real: real, zObs: sm.z, zTrue: truth.z, viabObs: sm.viability, viabTrue: truth.viability,
          feasible: check(real).ok, onEdge: edgeReps > 0, edgeReps: edgeReps, slot: order[k],
          mean: sm.vehMean, sd: sm.vehSD, negMean: sm.inhMean, negSD: sm.inhSD });
      }
      var rp = meanSd(L.refPos.map(function (ix) { return wells[ix].signal; }));
      var rn = meanSd(L.refNeg.map(function (ix) { return wells[ix].signal; }));
      var bgs = meanSd(L.bgWells.map(function (ix) { return wells[ix].signal; }));
      return {
        index: index || 1, conditions: conds, wells: wells, layout: L.name,
        day: day, passage: passages, induction: g, edgeAmp: fx.amp,
        controls: { posMean: rp.mean, posSD: rp.sd, negMean: rn.mean, negSD: rn.sd, refZ: zFrom(rp, rn),
          refWindow: rp.mean - rn.mean, bgMean: bgs.mean }
      };
    }

    return {
      seed: seed, scenario: 'default', noiseSD: noiseSD,
      components: comp, trueZ: trueZ, trueViability: trueViability, measure: measure, runPlate: runPlate,
      optima: optima, layout: layout, reference: { real: STANDARD, u: REF_U },
      _surface: S
    };
  }

  // Historical data "from earlier assays in this cell line": same biology, different reporter
  // construct and inhibitor, so the serum dependence, timing and toxicity threshold differ.
  function relatedSurfaceZ(assay, rng, shift) {
    var S = assay._surface, R = {}, k;
    for (k in S) R[k] = S[k];
    R.extraCV = 0;
    function sh(size) { return shift * size * (rng.next() < 0.5 ? -1 : 1) * (0.75 + 0.5 * rng.next()); }
    R.rSerum = S.rSerum * (1 + sh(0.25));
    R.tau = S.tau * (1 + sh(0.4));
    R.conflOn = S.conflOn + sh(0.06);
    R.tox0 = S.tox0 + sh(0.25);
    // One evaluation serves both readouts (the warm start asks for z and then viability of u).
    var lastU = null, last = null;
    function at(u) { if (u !== lastU) { lastU = u; last = components(R, u, 1); } return last; }
    var f = function (u) { return at(u).z; };
    f.viability = function (u) { return at(u).viability; };
    return f;
  }

  AC.ASSAY_TYPES.cell = {
    key: 'cell', label: 'Cell-based', title: 'Cell-based reporter assay',
    defaultSeed: 130, // see tests/seedsearch-cell.mjs: a typical run of the story, not a best case
    space: SPACE, create: create,
    constraints: { describe: CONSTRAINTS.describe, check: check, repair: repair, always: true },
    relatedSurfaceZ: relatedSurfaceZ,
    ofat: { defaults: STANDARD, order: [0, 1, 5, 3, 2, 4],
      note: 'The usual order: seeding density first, then serum, coating, timing, and DMSO tolerance last.' },
    // A = exposure, B = serum, C = density, D = duration, E = DMSO, F = coating. With E = ABC and
    // F = BCD the interactions that matter biologically fall in different alias strings:
    //   serum x exposure = AB (alias CE)   density x duration = CD (alias BF)
    //   DMSO x exposure  = AE (alias BC)   coating x density  = CF (alias BD)
    doe: { letterToParam: [2, 1, 0, 3, 4, 5], catScreen: { 5: [0, 0.5] } },
    bo: { sliceDims: [1, 2], historyLabel: 'earlier assays, same cell line', warmShift: 1.5 },
    // Seed, culture for the longest duration on the plate, read; plus a day to analyse.
    daysPerPlate: function (conds) {
      var mx = 0; conds.forEach(function (u) { mx = Math.max(mx, SPACE.toReal(u).duration); });
      return Math.ceil(mx / 24) + 1;
    },
    viability: { min: 0.8 },
    race: { budget: 5 },   // five plates, about three weeks of cell culture
    zNoiseSD: 0.10,   // Z' from 6 + 6 wells: sampling scatter the GP should expect
    strings: { neg: 'reference inhibitor', negLong: 'reference inhibitor (low control)', pos: 'vehicle', posLong: 'vehicle (high control)', unit: 'RLU' },
    _components: components, _BASE: BASE
  };
})(window.AC);
