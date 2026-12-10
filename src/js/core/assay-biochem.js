/* Assay type 'biochem': the hidden ground truth for a biochemical enzyme assay.
 * (Shared machinery lives in assay-kit.js; this file is only what is specific to this assay.)
 *
 * The objective is Z' (Zhang 1999), and it is never modelled directly. The simulation models
 * what a plate reader would actually see: the high signal of a condition's wells (uninhibited
 * enzyme in that buffer), the no-enzyme background, and the well-to-well scatter of each.
 * Each of these is a function of the six assay parameters. Z' is then derived as
 *
 *     Z' = 1 - 3 (sd_pos + sd_neg) / |mu_pos - mu_neg|
 *
 * The story behind the surface (generic "target X", a cysteine-dependent enzyme):
 *  - pH x DTT. The catalytic cysteine must be reduced. With DTT present, activity rises with
 *    pH because more of the cysteine is the reactive thiolate, so the best pH moves up (to about
 *    pH 8) as DTT increases. Without DTT, higher pH speeds up oxidation of the cysteine and
 *    kills the enzyme. What survives is a modest activity peak near pH 7. That peak is the
 *    LOCAL optimum, and it is where a scientist who starts from a plain buffer ends up.
 *  - Enzyme x substrate. Over a fixed read time, the window tracks how much of the substrate
 *    is turned over, so it depends on enzyme per substrate (the E:S ratio). With too little,
 *    the product barely clears background. With too much, the substrate runs out early and the
 *    product overwhelms the detection reagent (a hook effect), so the window collapses again.
 *    Separately, total substrate near Km is best. Far below Km the rate is low; far above it,
 *    substrate background and inner-filter effects grow.
 *  - DMSO x enzyme. DMSO partially unfolds the enzyme. Dilute enzyme (low nM) is far less
 *    stable, with no reserve and more loss to the plastic, so its DMSO tolerance is lower.
 *    A little DMSO (around 1%) helps by keeping the substrate in solution.
 *  - NaCl has a broad optimum around 100 mM (ionic strength), with a small effect.
 *  - Noise. Positive-control scatter has a CV that rises at low signal (slow turnover is more
 *    sensitive to dispense and timing error). Scatter also rises at extreme pH (enzyme
 *    instability) and at high DMSO (substrate and compound precipitation).
 *
 * In normalised space [0,1]^6 the window is a sum of two Gaussian modes: a broad global one
 * (reduced enzyme, pH ~8, DTT ~2.5 mM) and a narrower local one (partly oxidised, pH ~7, no
 * DTT), each with its own Gaussian ridge in log(E/S), times broad Gaussian terms in substrate
 * level, NaCl and DMSO, and a floor on enzyme. That makes it a sum of sheared 6-D Gaussians;
 * the off-diagonal terms (shears) are the mandatory interactions.
 *
 * Noise setting: noiseSD is the reproducibility noise on each measured Z'. Above the default
 * (0.03) it also adds well-to-well scatter, which lowers the TRUE Z' everywhere (see createAssay).
 */
(function (AC) {
  'use strict';

  // ---------------------------------------------------------------- parameter space
  var SPACE = AC.makeSpace([ // order is fixed; u-vectors are length 6 in [0,1]
    { key: 'pH', label: 'pH', min: 6, max: 9, unit: '', scale: 'lin', digits: 1 },
    { key: 'NaCl', label: 'NaCl', min: 0, max: 300, unit: 'mM', scale: 'lin', digits: 0 },
    { key: 'enzyme', label: 'Enzyme', min: 0.1, max: 10, unit: 'nM', scale: 'log', digits: 2 },
    { key: 'substrate', label: 'Substrate', min: 0.1, max: 10, unit: '× Km', scale: 'log', digits: 2 },
    { key: 'DTT', label: 'DTT', min: 0, max: 5, unit: 'mM', scale: 'lin', digits: 1 },
    { key: 'DMSO', label: 'DMSO', min: 0, max: 5, unit: '% v/v', scale: 'lin', digits: 1 },
  ]);
  var IX = { pH: 0, NaCl: 1, enzyme: 2, substrate: 3, DTT: 4, DMSO: 5 };
  // Recommended default seed: a textbook race, and every section-5 toggle shows its effect.
  AC.DEFAULT_SEED = 111;
  // Global aliases: the biochemical assay is the default type, and section 4 and older code
  // use these directly.
  AC.PARAMS = SPACE.params;
  AC.PARAM_INDEX = IX;
  AC.toReal = SPACE.toReal;
  AC.toUnit = SPACE.toUnit;
  AC.formatValue = SPACE.formatValue;
  AC.formatCondition = SPACE.formatCondition;
  var clamp01 = AC.clamp01;
  var exactSample = AC.assayStats.exactSample, meanSd = AC.assayStats.meanSd, zFrom = AC.assayStats.zFrom;

  // ---------------------------------------------------------------- constraint layer
  // Three physically motivated rules for what the lab can actually dispense. The assay runs in
  // 20 uL. Enzyme is added by acoustic transfer from a 2 uM stock, and the instrument's
  // smallest droplet is 2.5 nL.
  var ASSAY_VOL_NL = 20000, ENZ_STOCK_NM = 2000, MIN_DROP_NL = 2.5;
  AC.CONSTRAINTS = {
    minEnzyme: ENZ_STOCK_NM * MIN_DROP_NL / ASSAY_VOL_NL, // 0.25 nM
    maxNaCl: 250,
    dttMaxPH: 8.5,
    describe: [
      'Enzyme is dispensed acoustically from a 2 µM stock; the smallest transfer is 2.5 nL into 20 µL, so the floor is 0.25 nM.',
      'Only the 1 M NaCl stock is in inventory (5 M is on back-order); above 250 mM it would take more than a quarter of the well volume.',
      'DTT oxidises within about an hour above pH 8.5 and TCEP is not in inventory, so DTT cannot be used above pH 8.5.'
    ]
  };
  AC.checkFeasible = function (real) {
    var C = AC.CONSTRAINTS, reasons = [];
    if (real.enzyme < C.minEnzyme - 1e-9) {
      var vol = real.enzyme / ENZ_STOCK_NM * ASSAY_VOL_NL;
      reasons.push('Volume below liquid-handler minimum: ' + real.enzyme.toFixed(2) + ' nM enzyme needs a ' +
        vol.toFixed(1) + ' nL transfer from the 2 µM stock (minimum 2.5 nL).');
    }
    if (real.NaCl > C.maxNaCl + 1e-9) {
      reasons.push('Reagent unavailable: ' + Math.round(real.NaCl) + ' mM NaCl needs the 5 M stock, which is on back-order (1 M stock tops out at 250 mM).');
    }
    if (real.pH > C.dttMaxPH + 1e-9 && real.DTT >= 0.1) {
      reasons.push('Reagent unstable: DTT oxidises within about an hour above pH 8.5 (here pH ' + real.pH.toFixed(1) +
        ') and the stable alternative, TCEP, is not in inventory.');
    }
    return { ok: reasons.length === 0, reasons: reasons };
  };

  // ---------------------------------------------------------------- surface parameters
  // All centres and widths are in normalised units. Handy conversions: pH u = (pH-6)/3;
  // DTT u = mM/5; enzyme or substrate u = (log10(x)+1)/2, so u 0.5 = 1 nM (or 1x Km) and
  // u 0.65 = 2 nM; DMSO u = %/5; NaCl u = mM/300.
  var SCENARIOS = {
    'default': {
      // Global mode, reduced enzyme: pH ~8.1 at ~2.5 mM DTT. Its best pH shifts up by kShear
      // (in u) per unit of DTT u: going from 0 to 2.5 mM DTT moves the best pH up ~0.4 units.
      gP: 0.70, gD: 0.50, gSP: 0.17, gSD: 0.20, kShear: 0.25, gAmp: 1.0,
      // Local mode, partly oxidised enzyme: pH ~7.0, no DTT. Narrower and lower.
      lP: 0.34, lD: 0.0, lSP: 0.10, lSD: 0.12, lAmp: 0.42,
      actFloor: 0.03,
      // Enzyme x substrate: ridge along log(E/S). r = u_E - u_S; r = 0 is 1 nM enzyme at 1x Km.
      // The reduced enzyme is fully active, so it needs less (rG); the partly oxidised enzyme
      // needs several-fold more for the same turnover (rL; u 0.45 apart, about 8x in E:S).
      // The substrate level is best around Km to 2x Km (l0).
      rG: -0.30, rL: 0.15, sR: 0.22, l0: 0.45, sL: 0.45, bFloor: 0.08,
      // Absolute enzyme floor: below ~0.4 nM (u 0.3) too little product forms in the read time.
      eLo: 0.30, sE: 0.10,
      // NaCl: broad optimum around 100 mM.
      n0: 0.33, sN: 0.45,
      // DMSO: up to ~1% keeps the substrate in solution, then a decline in activity whose
      // width grows with enzyme u.
      m0: 0.20, w0: 0.25, wE: 0.40,
    },
    // Deceptive: the global optimum is narrow and far (pH ~8.4, ~4.5 mM DTT), and the local
    // one is broad, near the usual starting buffer, and sits just below the finish line.
    'deceptive': {
      gP: 0.80, gD: 0.90, gSP: 0.085, gSD: 0.11, kShear: 0.25, gAmp: 1.0,
      lP: 0.36, lD: 0.04, lSP: 0.17, lSD: 0.22, lAmp: 0.46,
      actFloor: 0.03,
      rG: -0.30, rL: 0.15, sR: 0.22, l0: 0.45, sL: 0.45, bFloor: 0.08,
      // Absolute enzyme floor: below ~0.4 nM (u 0.3) too little product forms in the read time.
      eLo: 0.30, sE: 0.10,
      n0: 0.33, sN: 0.45,
      m0: 0.20, w0: 0.25, wE: 0.40,
    }
  };

  // Readout constants (arbitrary fluorescence units).
  var WMAX = 1000;       // max window (signal above background)
  var READ_SD = 10;      // detector read noise
  var CV_NEG = 0.05;     // neg-control CV (background wells)
  var CV_POS = 0.04;     // pos-control CV at full signal; rises at low signal
  var LOWSIG_K = 1.7;    // how steeply the pos CV rises as the window shrinks
  var NEG_MEAN = 500;    // no-enzyme background
  var NEG_SD = Math.sqrt(READ_SD * READ_SD + Math.pow(CV_NEG * NEG_MEAN, 2));
  var DEFAULT_NOISE = 0.03, EXTRA_CV_PER_NOISE = 0.30;

  // Apply small per-seed jitter to the optimum positions, so each seed is a slightly
  // different (but statistically equivalent) enzyme.
  function jitterSurface(base, rng) {
    var s = {}, k;
    for (k in base) s[k] = base[k];
    var j = 0.03;
    s.gP = base.gP + j * rng.normal();
    s.gD = base.gD + j * rng.normal();
    s.lP = base.lP + 0.6 * j * rng.normal();
    var dr = j * rng.normal();
    s.rG = base.rG + dr; s.rL = base.rL + dr;
    s.l0 = base.l0 + j * rng.normal();
    s.n0 = base.n0 + j * rng.normal();
    return s;
  }

  // Core surface: returns the noiseless control populations for condition u under surface S.
  function components(S, u) {
    var p = u[0], n = u[1], e = u[2], s = u[3], d = u[4], m = u[5];

    // (pH, DTT): two modes. Global mode is sheared: best pH = gP + kShear*(DTT - gD).
    var dp = (p - S.gP - S.kShear * (d - S.gD)) / S.gSP, dd = (d - S.gD) / S.gSD;
    var G = S.gAmp * Math.exp(-0.5 * (dp * dp + dd * dd));
    var lp = (p - S.lP) / S.lSP, ld = (d - S.lD) / S.lSD;
    var L = S.lAmp * Math.exp(-0.5 * (lp * lp + ld * ld));

    // Enzyme x substrate: ratio ridge (log E - log S) x broad substrate-level term. Each
    // activity mode has its own best ratio (less enzyme is needed when it is fully reduced).
    var dl = ((e + s) / 2 - S.l0) / S.sL, lvl = Math.exp(-0.5 * dl * dl);
    var drG = ((e - s) - S.rG) / S.sR, drL = ((e - s) - S.rL) / S.sR;
    var BG = S.bFloor + (1 - S.bFloor) * Math.exp(-0.5 * drG * drG) * lvl;
    var BL = S.bFloor + (1 - S.bFloor) * Math.exp(-0.5 * drL * drL) * lvl;
    var act = G * BG + L * BL + S.actFloor * 0.5 * (BG + BL);

    // NaCl: broad ionic-strength optimum.
    var dn = (n - S.n0) / S.sN;
    var C = Math.exp(-0.5 * dn * dn);

    // DMSO x enzyme: small solubility benefit up to m0, then loss of activity whose
    // tolerance width grows with enzyme concentration (dilute enzyme is less robust).
    var excess = Math.max(0, m - S.m0) / (S.w0 + S.wE * e);
    var D = (0.8 + 0.2 * Math.min(1, m / S.m0)) * Math.exp(-0.5 * excess * excess);

    // Too little enzyme: whatever the ratio, below ~0.4 nM the product barely clears background.
    var eShort = Math.max(0, S.eLo - e) / S.sE;
    var Emin = Math.exp(-0.5 * eShort * eShort);

    var Q = act * C * D * Emin;          // fraction of max window
    var window = WMAX * Q;

    // Low-signal population: the plate's no-enzyme background wells, run in the standard
    // buffer and shared by every condition on the plate. Without enzyme the background is
    // essentially buffer-independent (substrate + detection reagent), so one set of 6
    // negatives per plate serves all 16 conditions.
    // S.extraCV is the assay's extra well-to-well scatter (pipetting, mixing), set by the
    // noise slider above its default: a noisier assay has a lower true Z' everywhere.
    var muNeg = NEG_MEAN, sdNeg = Math.sqrt(NEG_SD * NEG_SD + Math.pow(S.extraCV * NEG_MEAN, 2));
    // High-signal population: the condition's own triplicate (uninhibited enzyme in that buffer).
    var muPos = muNeg + window;

    // Scatter of the condition's wells. CV rises at low signal; extreme pH (enzyme instability)
    // and high DMSO (substrate precipitation) both add well-to-well scatter.
    var pe = (p - 0.55) / 0.45, pHext = pe * pe * pe * pe;
    var fDMSO = 1 + 1.5 * m * m;
    var lowSig = 1 + LOWSIG_K * (1 - Math.min(1, Q)) * (1 - Math.min(1, Q));
    var sdPos = Math.sqrt(READ_SD * READ_SD + Math.pow(CV_POS * lowSig * muPos, 2) + Math.pow(S.extraCV * muPos, 2)) *
      fDMSO * (1 + 0.8 * pHext);

    var z = 1 - 3 * (sdPos + sdNeg) / Math.abs(muPos - muNeg);
    return { muPos: muPos, muNeg: muNeg, sdPos: sdPos, sdNeg: sdNeg, window: window, z: z };
  }

  function climb(f, u0) { return AC.climb(f, u0); }

  // ---------------------------------------------------------------- plate layouts
  // Default ("learned") layout. The outer ring (rows A and H, columns 1 and 12; 36 wells) is
  // left EMPTY: edge wells evaporate faster, which concentrates the reagents and inflates the
  // signal. The inner 60 wells (B-G x 2-11) hold:
  //   column 2  (B2-G2):  6 negative controls (no enzyme, standard buffer)
  //   column 11 (B11-G11): 6 positive reference wells (enzyme in a fixed standard buffer:
  //                        a plate sanity check and normalisation anchor, not used in Z')
  //   columns 3-10:       16 conditions in vertical triplicate. Condition c sits in column
  //                       3 + (c mod 8), rows B-D for c < 8 and rows E-G for c >= 8.
  // Naive layout (useEdgeRing:true, the spec's original plan): 16 x 3 condition wells, then 12
  // positive and 12 negative controls, filled row-major from A1 (rows A-F). Conditions 0-3 sit
  // entirely on row A, on the edge.
  var ROWS = 'ABCDEFGH';
  // Standard buffer for the positive reference wells (the lab's default starting buffer).
  var REF_REAL = { pH: 7.4, NaCl: 150, enzyme: 1, substrate: 1, DTT: 0, DMSO: 1 };

  function makeLayout(useEdgeRing) {
    var wells = [], r, c, k;
    for (r = 0; r < 8; r++) for (c = 0; c < 12; c++) {
      wells.push({ row: r, col: c, id: ROWS[r] + (c + 1), kind: 'empty', cond: null, rep: null,
        edge: r === 0 || r === 7 || c === 0 || c === 11,
        corner: (r === 0 || r === 7) && (c === 0 || c === 11) });
    }
    var condWells = [], negWells = [], posWells = [];
    for (k = 0; k < 16; k++) condWells.push([]);
    function set(idx, kind, cond, rep) {
      var w = wells[idx]; w.kind = kind; w.cond = cond; w.rep = rep;
      if (kind === 'cond') condWells[cond].push(idx);
      else if (kind === 'neg') negWells.push(idx); else posWells.push(idx);
    }
    if (!useEdgeRing) {
      for (r = 1; r <= 6; r++) { set(r * 12 + 1, 'neg', null, null); set(r * 12 + 10, 'pos', null, null); }
      for (k = 0; k < 16; k++) {
        var col = 2 + (k % 8), r0 = 1 + 3 * Math.floor(k / 8);
        for (var j = 0; j < 3; j++) set((r0 + j) * 12 + col, 'cond', k, j);
      }
    } else {
      var i = 0;
      for (k = 0; k < 16; k++) for (j = 0; j < 3; j++) set(i++, 'cond', k, j);
      for (k = 0; k < 12; k++) set(i++, 'pos', null, null);
      for (k = 0; k < 12; k++) set(i++, 'neg', null, null);
    }
    return {
      name: useEdgeRing ? 'naive' : 'inner60', useEdgeRing: !!useEdgeRing,
      rows: 8, cols: 12, conditions: 16, reps: 3,
      wells: wells, condWells: condWells, negWells: negWells, posWells: posWells,
      description: useEdgeRing
        ? '16 conditions × 3 + 12 positive + 12 negative controls, filled row-major from A1. Edge wells included.'
        : 'Outer ring empty. 6 negatives (col 2), 6 positive reference (col 11), 16 conditions in vertical triplicate (cols 3–10).'
    };
  }
  AC.makeLayout = makeLayout;

  // ---------------------------------------------------------------- assay factory
  function create(opts) {
    opts = opts || {};
    var seed = opts.seed == null ? AC.DEFAULT_SEED : opts.seed;
    var scenario = SCENARIOS[opts.scenario] ? opts.scenario : 'default';
    var noiseSD = opts.noiseSD == null ? 0.03 : opts.noiseSD;
    var layout = makeLayout(!!opts.useEdgeRing);
    // The surface depends ONLY on (seed, scenario): toggles like noise or warm start never
    // change the hidden truth, so section-5 comparisons are like for like.
    var S = jitterSurface(SCENARIOS[scenario], AC.rng(AC.hashSeed(seed, 'surface:' + scenario)));
    // The surface's SHAPE depends only on (seed, scenario). The noise setting has two parts:
    // reproducibility noise on each measured Z' (noiseSD), and, above the default 0.03, extra
    // well-to-well scatter that lowers the true Z' everywhere. Real noise is part of the assay:
    // past a point no optimiser can reach Z' 0.5 and the fix is the assay, not the algorithm.
    S.extraCV = EXTRA_CV_PER_NOISE * Math.max(0, noiseSD - DEFAULT_NOISE);

    function comp(u) { return components(S, u); }
    function trueZ(u) { return components(S, u).z; }
    var REF_U = AC.toUnit(REF_REAL);

    // Locate the two optima from their mode centres (all other dims at sensible starts).
    var gStart = [S.gP, S.n0, Math.max(S.eLo, S.l0 + S.rG / 2), S.l0 - S.rG / 2, S.gD, 0.2];
    var lStart = [S.lP, S.n0, S.l0 + S.rL / 2, S.l0 - S.rL / 2, S.lD, 0.2];
    var optima = { global: climb(trueZ, gStart), local: climb(trueZ, lStart) };

    /* Measurement model.
     * Per-condition Z' = 1 - 3(sd_cond + sd_neg) / |mean_cond - mean_neg|, where the condition's
     * triplicate is the high-signal population and the plate's shared negatives are the low one.
     * Reproducibility noise: the measured Z' is the true Z' plus N(0, noiseSD), standing for
     * plate-to-plate and day-to-day variation. The triplicate is then generated so that its own
     * mean and SD, together with the plate's actual negatives, reproduce that measured Z'
     * exactly. Why not simply sample 3 wells? An SD from 3 replicates is itself very noisy
     * (relative SE ~50%), which would put the scatter on Z' at ~0.1 near Z' = 0.7. That is a real
     * effect, but the spec fixes the noise at ~0.03 so that it is a single, explicit knob. */
    function condWells(c, neg, rng) {
      var zt = c.z + noiseSD * rng.normal();
      var mu = c.muPos * (1 + 0.01 * rng.normal());
      var win = Math.abs(mu - neg.mean);
      var sdC = (1 - zt) * win / 3 - neg.sd;
      var minSd = 0.3 * c.sdPos;          // the triplicate can't be tighter than this
      if (sdC < minSd) sdC = minSd;       // (caps the very top of the noisy Z' range)
      return exactSample(3, mu, sdC, rng);
    }
    function negWells(n, rng) {
      var x = []; for (var i = 0; i < n; i++) x.push(NEG_MEAN + NEG_SD * rng.normal());
      return x;
    }

    // One condition measured on its own (with a fresh set of 6 negatives).
    function measure(u, rng) {
      var neg = negWells(6, rng), ns = meanSd(neg);
      var pos = condWells(comp(u), ns, rng);
      return { z: zFrom(meanSd(pos), ns), pos: pos, neg: neg };
    }

    // Evaporation artefact on outer-ring wells (naive layout only): signal inflated by ~15%
    // (~24% at the corners), with extra well-to-well scatter. Size varies a little by plate.
    function applyEdge(wells, rng) {
      var plateAmp = 0.15 * (1 + 0.2 * rng.normal());
      for (var i = 0; i < wells.length; i++) {
        var w = wells[i];
        if (!w.edge || w.signal == null) continue;
        var amp = plateAmp * (w.corner ? 1.6 : 1) * (1 + 0.1 * rng.normal());
        w.signal *= 1 + Math.max(0, amp);
      }
    }

    function runPlate(conditions, rng, index) {
      var L = layout, i, k;
      var wells = L.wells.map(function (w) {
        return { row: w.row, col: w.col, id: w.id, kind: w.kind, cond: w.cond, rep: w.rep, edge: w.edge, signal: null };
      });
      var neg = negWells(L.negWells.length, rng), ns = meanSd(neg);
      for (i = 0; i < L.negWells.length; i++) wells[L.negWells[i]].signal = neg[i];
      var ref = comp(REF_U);
      for (i = 0; i < L.posWells.length; i++) wells[L.posWells[i]].signal = ref.muPos + ref.sdPos * rng.normal();
      var conds = [];
      for (k = 0; k < conditions.length; k++) {
        var u = conditions[k].map(clamp01), real = AC.toReal(u);
        var vals = condWells(comp(u), ns, rng), idx = L.condWells[k], edgeReps = 0;
        for (i = 0; i < idx.length; i++) { wells[idx[i]].signal = vals[i]; if (wells[idx[i]].edge) edgeReps++; }
        conds.push({ u: u, real: real, zObs: 0, zTrue: trueZ(u), feasible: AC.checkFeasible(real).ok,
          onEdge: edgeReps > 0, edgeReps: edgeReps });
      }
      if (L.useEdgeRing) applyEdge(wells, rng);
      // Per-condition Z' is always computed from the wells as they appear on the plate.
      var negSig = L.negWells.map(function (j) { return wells[j].signal; }), nst = meanSd(negSig);
      for (k = 0; k < conds.length; k++) {
        var cs = meanSd(L.condWells[k].map(function (j) { return wells[j].signal; }));
        conds[k].zObs = zFrom(cs, nst);
        conds[k].mean = cs.mean; conds[k].sd = cs.sd;
      }
      var pst = meanSd(L.posWells.map(function (j) { return wells[j].signal; }));
      return {
        index: index || 1, conditions: conds, wells: wells, layout: L.name,
        controls: { negMean: nst.mean, negSD: nst.sd, posMean: pst.mean, posSD: pst.sd, refZ: zFrom(pst, nst) }
      };
    }

    return {
      seed: seed, scenario: scenario, noiseSD: noiseSD,
      components: comp, trueZ: trueZ, measure: measure, runPlate: runPlate,
      optima: optima, layout: layout, reference: { real: REF_REAL, u: REF_U },
      _surface: S // exposed for tests and for generating related (historical) surfaces
    };
  }

  // A related surface for "historical assays of the same enzyme class". Family members share
  // their chemistry (pH/DTT behaviour moves only a little) but differ in kinetics (kcat, Km), so
  // the best enzyme:substrate ratio and substrate level are clearly different. Used for BO
  // warm-start data. 'scale' multiplies the per-parameter shifts (1 = default).
  AC._relatedSurfaceZ = function (assay, rng, shift) {
    var S = assay._surface, R = {}, k;
    for (k in S) R[k] = S[k];
    R.extraCV = 0; // history came from other, well-run assays: this run's noise setting doesn't apply
    if (assay.scenario === 'deceptive') {
      // History from this enzyme class says "pH ~7, no DTT works": the local mode was the
      // optimum for the earlier assays. That is what makes this scenario deceptive.
      R.gAmp = 0.25; R.lAmp = 1.0; R.lP = S.lP + 0.04 * rng.normal();
    } else {
      // Same size of shift on every seed (random direction), so history is always "close but
      // not right" rather than sometimes spot on and sometimes useless.
      function sh(size) { return shift * size * (rng.next() < 0.5 ? -1 : 1) * (0.75 + 0.5 * rng.next()); }
      R.gP = S.gP + sh(0.05);   // ~0.15 pH units
      R.gD = S.gD + sh(0.05);   // ~0.25 mM DTT
      var dr = sh(0.30); R.rG = S.rG + dr; R.rL = S.rL + dr; // E:S optimum off by ~4x
      R.l0 = S.l0 + sh(0.10);
      R.n0 = S.n0 + sh(0.10);
    }
    return function (u) { return components(R, u).z; };
  };

  AC._components = components;
  AC._SCENARIOS = SCENARIOS;

  // Nearest runnable condition: what a scientist does with a design point the lab cannot
  // dispense (clip enzyme up to the transfer floor, NaCl down to the stock limit, and cap pH
  // at 8.5 when DTT is present).
  function repairU(u) {
    var C = AC.CONSTRAINTS, v = u.slice(), r = AC.toReal(v);
    if (r.enzyme < C.minEnzyme) { r.enzyme = C.minEnzyme * 1.0001; }
    if (r.NaCl > C.maxNaCl) { r.NaCl = C.maxNaCl - 1e-6; }
    if (r.pH > C.dttMaxPH && r.DTT >= 0.1) { r.pH = C.dttMaxPH - 1e-6; }
    return AC.toUnit(r);
  }
  AC.repairU = repairU;

  // ---------------------------------------------------------------- the definition
  AC.ASSAY_TYPES.biochem = {
    key: 'biochem', label: 'Biochemical', title: 'Biochemical enzyme assay',
    space: SPACE, create: create,
    // A-priori constraint layer (what the lab cannot dispense). Off by default: section 5 turns it on.
    constraints: { describe: AC.CONSTRAINTS.describe, check: AC.checkFeasible, repair: repairU, always: false },
    relatedSurfaceZ: AC._relatedSurfaceZ,
    // Lab defaults: a plain buffer (pH 7.4, 150 mM NaCl), 1 nM enzyme, substrate at Km, no
    // reducing agent, 1% DMSO (the compound-screening concentration). Scan order follows the usual
    // bench workflow: buffer first (pH, salt), then reagents (enzyme, substrate), then additives
    // (DTT), then DMSO tolerance last, as the final check before screening.
    ofat: { defaults: { pH: 7.4, NaCl: 150, enzyme: 1, substrate: 1, DTT: 0, DMSO: 1 }, order: [0, 1, 2, 3, 4, 5],
      note: 'The usual bench order: standard buffer (no DTT), scan pH first, keep the best, then the next parameter.' },
    // DoE letters A..F -> parameter index, chosen so the three interactions that matter chemically
    // fall in DIFFERENT alias strings (see strategies.js).
    doe: { letterToParam: [0, 4, 2, 3, 1, 5] },
    // BO: the slice shown in the UI (pH x DTT: the interaction and both activity modes).
    bo: { sliceDims: [0, 4], historyLabel: 'same enzyme class' },
    // Calendar: prepare, run and read the same day; analyse next morning.
    daysPerPlate: function () { return 1; },
    strings: { neg: 'no enzyme', negLong: 'negative control (no enzyme)', pos: 'reference', posLong: 'positive reference (standard buffer)', unit: 'RFU' }
  };
})(window.AC);
