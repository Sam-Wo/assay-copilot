/* Optimisation strategies and the plate-by-plate race.
 *
 *  OFAT: what most labs do. Start from a standard buffer, scan one parameter per plate
 *        across 16 levels, keep the best level, move to the next parameter. No AI.
 *  DoE:  classical design of experiments. A 2^(6-2) resolution IV fractional factorial screen
 *        (one plate, Lenth's test, effect heredity), then sequential response surfaces:
 *        face-centred central composite designs (16 runs) alternating between the 3 most
 *        important factors and the other 3, each fitted with a quadratic, moving to its
 *        optimum and zooming in. Randomised run order. Deterministic design. No AI.
 *  BO:   Bayesian optimisation, the only AI strategy. A GP surrogate (ARD RBF kernel), Expected
 *        Improvement against the best posterior mean, candidates from a trust region around the
 *        incumbent, and batches of 16 diverse points by local penalisation. Warm-started from
 *        historical data on the same enzyme class (cold start: a Latin hypercube plate).
 *
 * Every plate is scored by the "confirmed Z'": after each plate the strategy names one
 * incumbent condition, and the race plots that condition's TRUE Z', as if it had been re-run
 * on a confirmation plate. A lane qualifies, and stops, when its incumbent reaches 0.5.
 *
 * Models (DoE and BO) work on y = -ln(1 - Z') (see AC.zToY in sim.js): the log of the
 * separation-band ratio, which is smooth where Z' is not.
 */
(function (AC) {
  'use strict';

  AC.STRATEGIES = {
    ofat: { label: 'One factor at a time', short: 'OFAT', isAI: false },
    doe: { label: 'Design of experiments', short: 'DoE', isAI: false },
    bo: { label: 'Bayesian optimisation', short: 'BO', isAI: true }
  };

  // Every assay type has six dimensions (the 2^(6-2) screen needs exactly six), 16 conditions
  // per plate, and the same finish line. Everything else comes from the assay definition
  // (ctx.def: see assay-kit.js and CONTRACT.md).
  var NP = 6, PER_PLATE = 16, QUALIFY = 0.5;
  var PARAMS = AC.PARAMS; // biochem (default) parameter list, for AC.DOE_DESIGN only

  // ---------------------------------------------------------------- small helpers
  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function dist2(a, b) { var s = 0; for (var i = 0; i < a.length; i++) { var d = a[i] - b[i]; s += d * d; } return s; }
  function sameU(a, b) { return dist2(a, b) < 1e-12; }
  function shuffle(arr, rng) {
    for (var i = arr.length - 1; i > 0; i--) { var j = rng.int(i + 1), t = arr[i]; arr[i] = arr[j]; arr[j] = t; }
    return arr;
  }
  function median(xs) {
    var s = xs.slice().sort(function (a, b) { return a - b; }), n = s.length;
    return n ? (n % 2 ? s[(n - 1) / 2] : 0.5 * (s[n / 2 - 1] + s[n / 2])) : 0;
  }
  // Latin hypercube sample of n points in [0,1]^d.
  function lhs(n, d, rng) {
    var pts = [], i, j;
    for (i = 0; i < n; i++) pts.push(new Array(d));
    for (j = 0; j < d; j++) {
      var perm = []; for (i = 0; i < n; i++) perm.push(i);
      shuffle(perm, rng);
      for (i = 0; i < n; i++) pts[i][j] = (perm[i] + rng.next()) / n;
    }
    return pts;
  }

  // The response a strategy optimises for one measured condition: its observed Z', unless the
  // race applies a guard rail (cell assays: see 'objective' in createRace), which sets c.obj.
  function obsOf(c) { return c.obj == null ? c.zObs : c.obj; }

  // ================================================================ OFAT
  // Starting conditions and scan order come from the assay definition (def.ofat): the lab's
  // standard conditions, scanned in the usual bench order.
  function makeOFAT(ctx) {
    var def = ctx.def, sp = def.space, check = def.constraints.check;
    function pname(i) { return sp.params[i].label; }
    // ctx.ofat (internal test hook) can override the scan order and starting buffer.
    var order = (ctx.ofat && ctx.ofat.order) || def.ofat.order;
    var anchor = sp.toUnit((ctx.ofat && ctx.ofat.defaults) || def.ofat.defaults), step = 0, done = false;
    function feasibleRange(dim) {
      if (!ctx.constraints) return [0, 1];
      var lo = null, hi = null;
      for (var k = 0; k <= 200; k++) {
        var v = anchor.slice(); v[dim] = k / 200;
        if (check(sp.toReal(v)).ok) { if (lo === null) lo = v[dim]; hi = v[dim]; }
      }
      return lo === null ? [anchor[dim], anchor[dim]] : [lo, hi];
    }
    return {
      propose: function () {
        if (step >= order.length) { done = true; return null; }
        var dim = order[step], conds = [], k, v;
        if (sp.isCat(dim)) {
          // A categorical factor (e.g. coating): every level on the plate, replicated.
          var L = sp.params[dim].levels.length;
          for (k = 0; k < PER_PLATE; k++) { v = anchor.slice(); v[dim] = (k % L) / (L - 1); conds.push(v); }
          return { conditions: conds, phase: 'Compare ' + pname(dim) + ' (' + L + ' levels, replicated)' };
        }
        var rg = feasibleRange(dim);
        for (k = 0; k < PER_PLATE; k++) {
          v = anchor.slice(); v[dim] = rg[0] + (rg[1] - rg[0]) * k / (PER_PLATE - 1);
          conds.push(v);
        }
        return { conditions: conds, phase: 'Scan ' + pname(dim) + ' (16 levels, others fixed)' };
      },
      update: function (plate) {
        // Keep the level with the best observed response on this scan (replicates averaged).
        var groups = [], k, g;
        for (k = 0; k < plate.conditions.length; k++) {
          var c = plate.conditions[k];
          for (g = 0; g < groups.length; g++) if (sameU(groups[g].u, c.u)) break;
          if (g === groups.length) groups.push({ u: c.u, sum: 0, zs: 0, n: 0 });
          groups[g].sum += obsOf(c); groups[g].zs += c.zObs; groups[g].n++;
        }
        var bi = 0;
        for (g = 1; g < groups.length; g++) if (groups[g].sum / groups[g].n > groups[bi].sum / groups[bi].n) bi = g;
        anchor = groups[bi].u.slice();
        step++;
        if (step >= order.length) done = true;
        return { u: anchor.slice(), zObsMean: groups[bi].zs / groups[bi].n };
      },
      isDone: function () { return done; },
      doneNote: 'Converged: no parameter left to scan',
      _anchor: function () { return anchor.slice(); }
    };
  }

  // ================================================================ DoE
  // 2^(6-2) resolution IV: base factors A, B, C, D in a full 2^4 factorial, generators
  // E = ABC and F = BCD, so the defining relation is I = ABCE = BCDF = ADEF.
  // Letter assignment, chosen so the three interactions that matter chemically fall in
  // DIFFERENT alias strings (and so can be told apart in the screen):
  //   A = pH, B = DTT, C = enzyme, D = substrate, E = NaCl, F = DMSO
  //   pH x DTT        = AB, aliased with CE (enzyme x NaCl)
  //   enzyme x substr = CD, aliased with BF (DTT x DMSO)
  //   enzyme x DMSO   = CF, aliased with BD (DTT x substrate)
  var LETTERS = 'ABCDEF';
  // Each assay definition supplies its own letter assignment (def.doe.letterToParam), chosen by
  // the same rule for its own chemistry or biology. The biochem one is above.
  var LETTER_TO_PARAM = AC.ASSAY_TYPES.biochem.doe.letterToParam; // A..F -> index into AC.PARAMS
  // Defining words as 6-bit masks over letters A..F (bit 0 = A).
  var WORDS = (function () {
    var e = 1 | 2 | 4 | 16, f = 2 | 4 | 8 | 32; // ABCE, BCDF
    return [e, f, e ^ f];                       // ABCE, BCDF, ADEF
  })();
  function bitcount(m) { var c = 0; while (m) { c += m & 1; m >>= 1; } return c; }
  function makeWordName(params, l2p) {
    return function (mask) {
      var out = [];
      for (var i = 0; i < 6; i++) if (mask & (1 << i)) out.push(params[l2p[i]].label);
      return out.join('×');
    };
  }
  var wordName = makeWordName(PARAMS, LETTER_TO_PARAM);
  function wordLetters(mask) { var s = ''; for (var i = 0; i < 6; i++) if (mask & (1 << i)) s += LETTERS[i]; return s; }
  // Coded design (16 runs x 6 letters), standard order.
  var FF = (function () {
    var runs = [];
    for (var r = 0; r < 16; r++) {
      var x = [r & 1 ? 1 : -1, r & 2 ? 1 : -1, r & 4 ? 1 : -1, r & 8 ? 1 : -1];
      x.push(x[0] * x[1] * x[2]); // E = ABC
      x.push(x[1] * x[2] * x[3]); // F = BCD
      runs.push(x);
    }
    return runs;
  })();
  function contrastColumn(mask) {
    return FF.map(function (x) { var p = 1; for (var i = 0; i < 6; i++) if (mask & (1 << i)) p *= x[i]; return p; });
  }
  // Alias set of an effect: the effect times each defining word.
  function aliasesOf(mask) { return WORDS.map(function (w) { return w ^ mask; }); }
  AC.DOE_DESIGN = {
    letters: LETTERS.split('').map(function (L, i) { return { letter: L, param: PARAMS[LETTER_TO_PARAM[i]].key }; }),
    generators: ['E = ABC', 'F = BCD'], definingRelation: 'I = ABCE = BCDF = ADEF', resolution: 'IV',
    runs: FF, aliasesOf: aliasesOf, wordName: wordName, wordLetters: wordLetters
  };

  var SCREEN_LO = 0.25, SCREEN_HI = 0.75; // screening levels in u (e.g. pH 6.75 / 8.25)
  var T_975_5 = 2.571;                    // t(0.975, 5 df) for Lenth's margin of error

  function solveLinear(A, b) { // Gaussian elimination with partial pivoting; A is n x n
    var n = b.length, M = A.map(function (r, i) { return r.concat([b[i]]); }), i, j, k;
    for (i = 0; i < n; i++) {
      var p = i; for (k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k;
      var t = M[i]; M[i] = M[p]; M[p] = t;
      if (Math.abs(M[i][i]) < 1e-12) M[i][i] = 1e-12;
      for (k = i + 1; k < n; k++) { var f = M[k][i] / M[i][i]; for (j = i; j <= n; j++) M[k][j] -= f * M[i][j]; }
    }
    var x = new Array(n);
    for (i = n - 1; i >= 0; i--) { var s = M[i][n]; for (j = i + 1; j < n; j++) s -= M[i][j] * x[j]; x[i] = s / M[i][i]; }
    return x;
  }
  // Full quadratic in 3 coded factors: 1, x1..x3, x1^2..x3^2, x1x2, x1x3, x2x3.
  function quadTerms(x) {
    return [1, x[0], x[1], x[2], x[0] * x[0], x[1] * x[1], x[2] * x[2], x[0] * x[1], x[0] * x[2], x[1] * x[2]];
  }
  function fitQuadratic(Xc, y) {
    var p = 10, AtA = [], Atb = new Array(p).fill(0), i, j, k;
    for (i = 0; i < p; i++) AtA.push(new Array(p).fill(0));
    for (k = 0; k < Xc.length; k++) {
      var t = quadTerms(Xc[k]);
      for (i = 0; i < p; i++) { Atb[i] += t[i] * y[k]; for (j = 0; j < p; j++) AtA[i][j] += t[i] * t[j]; }
    }
    for (i = 0; i < p; i++) AtA[i][i] += 1e-6;
    var beta = solveLinear(AtA, Atb);
    var my = y.reduce(function (a, b) { return a + b; }, 0) / y.length, ssr = 0, sst = 0;
    for (k = 0; k < Xc.length; k++) {
      var f = 0, tt = quadTerms(Xc[k]); for (i = 0; i < p; i++) f += beta[i] * tt[i];
      ssr += (y[k] - f) * (y[k] - f); sst += (y[k] - my) * (y[k] - my);
    }
    return {
      beta: beta, r2: sst > 0 ? 1 - ssr / sst : 0,
      predict: function (x) { var t = quadTerms(x), f = 0; for (var i = 0; i < p; i++) f += beta[i] * t[i]; return f; }
    };
  }
  // Face-centred CCD in 3 coded factors: 8 corners + 6 face centres + 2 centre points = 16.
  var CCD = (function () {
    var pts = [], a, b, c;
    for (a = -1; a <= 1; a += 2) for (b = -1; b <= 1; b += 2) for (c = -1; c <= 1; c += 2) pts.push([a, b, c]);
    for (a = 0; a < 3; a++) for (b = -1; b <= 1; b += 2) { var p = [0, 0, 0]; p[a] = b; pts.push(p); }
    pts.push([0, 0, 0]); pts.push([0, 0, 0]);
    return pts;
  })();

  function makeDoE(ctx) {
    var rng = ctx.rng, stage = 0, analysis = null;
    var def = ctx.def, sp = def.space, PARAMS = sp.params, LETTER_TO_PARAM = def.doe.letterToParam;
    var wordName = makeWordName(PARAMS, LETTER_TO_PARAM);
    function pname(i) { return PARAMS[i].label; }
    // Screening levels in u per parameter. Categorical factors are screened at two of their
    // levels (def.doe.catScreen[dim] = [lowU, highU]); continuous ones at 0.25 / 0.75.
    function screenLevel(dim, hi) {
      var cs = def.doe.catScreen && def.doe.catScreen[dim];
      return cs ? cs[hi ? 1 : 0] : hi ? SCREEN_HI : SCREEN_LO;
    }
    var letters = LETTERS.split('').map(function (L, i) { return { letter: L, param: PARAMS[LETTER_TO_PARAM[i]].key }; });
    // Sequential response surfaces: CCDs alternate between the 3 most important factors (set 0)
    // and the remaining 3 (set 1), each run with the other factors at the current best settings.
    var sets = null, centres = null, halves = null, current = null, model = null;
    var chosen = null, centre = null, half = null, setIdx = 0;
    var obs = []; // all observations {u, zObs}
    var lastCoded = null;

    function screenAnalysis(plate) {
      // Response per run (plate order was randomised; map back via runIndex).
      var y = new Array(16);
      plate.conditions.forEach(function (c, k) { y[plate._runIndex[k]] = AC.zToY(obsOf(c)); });
      // All 15 contrasts: 6 main effects, 7 strings of two-factor interactions, 2 strings of
      // three-factor interactions only. Each 2fi string is reported once.
      var seen = {}, effects = [];
      for (var mask = 1; mask < 64; mask++) {
        if (seen[mask]) continue;
        var al = aliasesOf(mask), group = [mask].concat(al);
        var minOrder = Math.min.apply(null, group.map(bitcount));
        if (bitcount(mask) !== minOrder) continue; // represent a string by its lowest-order member
        group.forEach(function (g) { seen[g] = true; });
        var members = group.filter(function (g) { return bitcount(g) === minOrder; });
        members = members.filter(function (g, i) { return members.indexOf(g) === i; });
        if (minOrder > 3) continue;
        var col = contrastColumn(mask), est = 0;
        for (var r = 0; r < 16; r++) est += col[r] * y[r];
        est /= 8; // effect = mean(+) - mean(-)
        effects.push({ mask: mask, members: members, order: minOrder, estimate: est,
          higher: group.filter(function (g) { return bitcount(g) > minOrder; }) });
      }
      // Lenth's pseudo standard error: the usual significance test for unreplicated factorials.
      var abs = effects.map(function (e) { return Math.abs(e.estimate); });
      var s0 = 1.5 * median(abs);
      var pse = 1.5 * median(abs.filter(function (a) { return a < 2.5 * s0; }));
      var me = T_975_5 * pse;
      var mainByLetter = new Array(6).fill(0);
      effects.forEach(function (e) { if (e.order === 1) mainByLetter[Math.log2(e.mask)] = e.estimate; });
      // Effect heredity: when a 2fi string is large, credit the pair whose parent main effects
      // are larger (an interaction rarely matters if neither of its parents does).
      function heredity(m) { var s = 0; for (var i = 0; i < 6; i++) if (m & (1 << i)) s += Math.abs(mainByLetter[i]); return s; }
      var out = [];
      effects.forEach(function (e) {
        var mem = e.members.slice().sort(function (a, b) { return heredity(b) - heredity(a); });
        var named = mem[0];
        out.push({
          name: wordName(named),
          letters: wordLetters(named),
          kind: e.order === 1 ? 'main' : e.order === 2 ? '2fi' : '3fi',
          estimate: e.estimate,
          significant: Math.abs(e.estimate) > me,
          aliases: mem.slice(1).concat(e.order === 1 ? e.higher.filter(function (g) { return bitcount(g) === 3; }) : [])
            .map(wordName),
          _named: named
        });
      });
      // Factor importance: |main effect| plus half of each 2fi string credited by heredity.
      var score = new Array(6).fill(0);
      out.forEach(function (e) {
        if (e.kind === 'main') score[Math.log2(e._named)] += Math.abs(e.estimate);
        else if (e.kind === '2fi') for (var i = 0; i < 6; i++) if (e._named & (1 << i)) score[i] += 0.5 * Math.abs(e.estimate);
      });
      var order = [0, 1, 2, 3, 4, 5].sort(function (a, b) { return score[b] - score[a]; });
      var top = order.slice(0, 3);
      // Held factors: the better screening level if the main effect is significant, else mid-range.
      var heldU = new Array(NP);
      for (var L = 0; L < 6; L++) {
        var pi = LETTER_TO_PARAM[L];
        heldU[pi] = Math.abs(mainByLetter[L]) > me ? screenLevel(pi, mainByLetter[L] > 0) : sp.isCat(pi) ? screenLevel(pi, mainByLetter[L] > 0) : 0.5;
      }
      out.sort(function (a, b) { return Math.abs(b.estimate) - Math.abs(a.estimate); });
      out.forEach(function (e) { delete e._named; });
      return {
        design: '2^(6−2) fractional factorial, resolution IV',
        generators: ['E = ABC', 'F = BCD'], definingRelation: 'I = ABCE = BCDF = ADEF',
        letters: letters,
        response: 'y = −ln(1 − Z′)',
        levels: { low: SCREEN_LO, high: SCREEN_HI },
        effects: out, pse: pse, marginOfError: me,
        factorScores: order.map(function (L) { return { key: PARAMS[LETTER_TO_PARAM[L]].key, score: score[L] }; }),
        chosenFactors: top.map(function (L) { return PARAMS[LETTER_TO_PARAM[L]].key; }),
        _chosenIdx: top.map(function (L) { return LETTER_TO_PARAM[L]; }),
        _heldU: heldU
      };
    }

    function codedToU(x) {
      var u = current.slice();
      for (var i = 0; i < 3; i++) u[chosen[i]] = clamp01(centre[i] + x[i] * half[i]);
      return u;
    }
    function uToCoded(u) { return chosen.map(function (d, i) { return (u[d] - centre[i]) / half[i]; }); }

    function ccdPlate() {
      var order = shuffle(CCD.map(function (_, i) { return i; }), rng);
      lastCoded = order.map(function (i) { return CCD[i]; });
      return lastCoded.map(codedToU);
    }

    return {
      propose: function () {
        if (stage === 0) {
          var perm = shuffle(FF.map(function (_, i) { return i; }), rng); // randomised run order
          var conds = perm.map(function (r) {
            var u = new Array(NP);
            for (var L = 0; L < 6; L++) u[LETTER_TO_PARAM[L]] = screenLevel(LETTER_TO_PARAM[L], FF[r][L] > 0);
            return u;
          });
          return { conditions: conds, phase: 'Fractional factorial screen (2^(6−2), res IV)', _runIndex: perm };
        }
        setIdx = (stage - 1) % 2;
        chosen = sets[setIdx]; centre = centres[setIdx]; half = halves[setIdx];
        // Centre this set's region on the current best settings (kept inside [0,1]).
        for (var i = 0; i < 3; i++) centre[i] = Math.min(1 - half[i], Math.max(half[i], current[chosen[i]]));
        var names = chosen.map(pname).join(', ');
        var first = stage <= 2;
        return {
          conditions: ccdPlate(),
          phase: (first ? 'CCD on ' : 'Refine: zoomed CCD on ') + names
        };
      },
      update: function (plate) {
        plate.conditions.forEach(function (c) { obs.push({ u: c.u, zObs: c.zObs }); });
        if (stage === 0) {
          analysis = screenAnalysis(plate);
          var top = analysis._chosenIdx;
          // Parameter indices, most important first (from the screen's factor scores).
          var byImportance = analysis.factorScores.map(function (f) { return sp.params.map(function (p) { return p.key; }).indexOf(f.key); });
          if (sp.catDims.length) {
            // Response surfaces need continuous factors. A categorical factor stays at its better
            // screening level; the two CCD sets are the 3 most important continuous factors,
            // then the rest (padded with the most important one, revisited at the new settings).
            var cont = byImportance.filter(function (d) { return !sp.isCat(d); });
            top = cont.slice(0, 3);
            var rest = cont.slice(3);
            if (rest.length < 3) rest = rest.concat(cont.slice(0, 3 - rest.length));
            sets = [top, rest.sort(function (a, b) { return a - b; })];
            analysis.chosenFactors = top.map(function (d) { return PARAMS[d].key; });
          } else {
            sets = [top, [0, 1, 2, 3, 4, 5].filter(function (d) { return top.indexOf(d) < 0; })];
          }
          current = analysis._heldU.slice();
          for (var t = 0; t < 3; t++) current[top[t]] = 0.5;
          centres = [[0.5, 0.5, 0.5], [0, 0, 0]];
          halves = [[0.25, 0.25, 0.25], [0.25, 0.25, 0.25]];
          stage = 1;
          var bi = 0;
          plate.conditions.forEach(function (c, k) { if (obsOf(c) > obsOf(plate.conditions[bi])) bi = k; });
          return { u: plate.conditions[bi].u.slice(), zObsMean: plate.conditions[bi].zObs };
        }
        // Response-surface step: fit the quadratic to this plate's CCD (coded units).
        var Xc = plate.conditions.map(function (c) { return uToCoded(c.u); });
        var y = plate.conditions.map(function (c) { return AC.zToY(obsOf(c)); });
        model = fitQuadratic(Xc, y);
        // Optimum of the fitted surface inside the design region (grid search, 21^3).
        var best = null, bx = null;
        for (var a = -10; a <= 10; a++) for (var b = -10; b <= 10; b++) for (var c = -10; c <= 10; c++) {
          var x = [a / 10, b / 10, c / 10], f = model.predict(x);
          if (best === null || f > best) { best = f; bx = x; }
        }
        var uOpt = codedToU(bx);
        if (ctx.constraints && !def.constraints.check(sp.toReal(uOpt)).ok) uOpt = def.constraints.repair(uOpt);
        analysis.quadratic = analysis.quadratic || [];
        analysis.quadratic.push({
          plate: plate.index, factors: chosen.map(function (d) { return PARAMS[d].key; }),
          centre: centre.slice(), halfWidth: half.slice(), coef: model.beta, r2: model.r2,
          optimumCoded: bx, optimumU: uOpt, predictedZ: AC.yToZ(best)
        });
        // Next region: centre on the optimum. Shrink if the optimum is inside the box; keep the
        // size (i.e. move the box) if it sits on an edge, a ridge running out of the region.
        var onEdge = bx.some(function (v) { return Math.abs(v) > 0.95; });
        for (var i = 0; i < 3; i++) if (!onEdge) half[i] *= 0.6;
        current = uOpt.slice();
        stage++;
        var seenObs = obs.filter(function (o) { return sameU(o.u, uOpt); });
        return {
          u: uOpt, zPred: AC.yToZ(best),
          zObsMean: seenObs.length ? seenObs.reduce(function (s, o) { return s + o.zObs; }, 0) / seenObs.length : null
        };
      },
      isDone: function () { return false; },
      analysis: function () { return analysis; }
    };
  }

  // ================================================================ BO
  var N_WARM = 24;          // historical observations
  var HIST_NOISE = 0.05;    // their own assay noise on Z'
  var HIST_EXTRA_SD = 0.5;  // extra model-scale sd: a different assay, so trusted much less
  var WARM_SHIFT = 1.0;     // how far the historical optimum is from this one (see sim.js)
  var SLICE_SPACING = 0.025; // soft minimum spacing of a batch in the pH x DTT projection (u)
  var N_CAND = 1200, N_GLOBAL = 300;            // EI candidates: trust region / global
  var TR_INIT = 0.25, TR_MIN = 0.06, TR_MAX = 0.5; // trust-region half-width (u)
  var PRIOR_Q = 0.1;        // GP prior mean = this quantile of the data (pessimistic)

  // Simulated historical data "from assays of the same enzyme class": a related surface with
  // its optimum somewhere slightly different, sampled where earlier campaigns would have
  // looked (half clustered near their own optimum, half spread out), with assay noise.
  var VMIN_HIST = 0.8;
  function randU(rng, sp) { return sp.snap([rng.next(), rng.next(), rng.next(), rng.next(), rng.next(), rng.next()]); }
  function makeWarmStart(assay, seed, scale) {
    var def = assay.def, sp = def.space;
    var rng = AC.rng(AC.hashSeed(seed, 'warmstart:' + assay.scenario));
    var zRel0 = def.relatedSurfaceZ(assay, rng, scale == null ? (def.bo.warmShift || WARM_SHIFT) : scale), zRel = zRel0;
    // Assays with a viability readout: past campaigns ended at assays the lab actually used, so
    // their optimum is the best VIABLE one. And no historical run broke the physical constraints.
    var fixU = def.constraints.always ? function (u) { return def.constraints.check(sp.toReal(u)).ok ? u : def.constraints.repair(u); } : function (u) { return u; };
    var target = zRel0.viability ? function (u) { return zRel0(u) - 4 * Math.max(0, VMIN_HIST - zRel0.viability(u)); } : zRel0;
    // Find the related surface's optimum (coarse random search + compass refinement).
    var bestU = null, bestZ = -Infinity, i, k;
    for (i = 0; i < 3000; i++) {
      var u = fixU(randU(rng, sp)), z = target(u);
      if (z > bestZ) { bestZ = z; bestU = u; }
    }
    var step = 0.1;
    while (step > 0.005) {
      var moved = false;
      for (k = 0; k < NP; k++) for (var s = -1; s <= 1; s += 2) {
        if (sp.isCat(k)) continue;
        var v = fixU(bestU.slice()); v[k] = clamp01(v[k] + s * step); v = fixU(v);
        var zv = target(v); if (zv > bestZ) { bestZ = zv; bestU = v; moved = true; }
      }
      if (!moved) step /= 2;
    }
    var pts = [];
    for (i = 0; i < N_WARM / 2; i++) pts.push(fixU(sp.snap(bestU.map(function (x) { return clamp01(x + 0.08 * rng.normal()); }))));
    lhs(N_WARM / 2, NP, rng).forEach(function (u) { pts.push(fixU(sp.snap(u))); });
    var out = pts.map(function (u) { return { u: u, z: zRel(u) + HIST_NOISE * rng.normal() }; });
    // Assays with a viability readout: the history carries it too (it was multiplexed then as well).
    if (zRel.viability) out.forEach(function (w) { w.viab = zRel.viability(w.u) + 0.05 * rng.normal(); });
    return out;
  }

  // The GP models g(y): y above 0 (Z' > 0), and a compressed tail below (g = -ln(1 - y)), so a
  // Z' of -20 and one of -3 are both "bad" without dominating the fit. Order is preserved.
  function gOfY(y) { return y >= 0 ? y : -Math.log(1 - y); }
  function yOfG(g) { return g >= 0 ? g : 1 - Math.exp(-g); }
  function gSD(z, zSD) { var y = AC.zToY(z), dy = AC.ySD(z, zSD); return y >= 0 ? dy : dy / (1 - y); }

  function makeBO(ctx) {
    var rng = ctx.rng, assay = ctx.assay, noiseSD = ctx.noiseSD, def = ctx.def, sp = def.space;
    var check = def.constraints.check, repair = def.constraints.repair;
    function feasible(u) { return check(sp.toReal(u)); }
    var warm = ctx.warmStart ? makeWarmStart(assay, ctx.seed, ctx.warmShift) : [];
    var campaign = [];       // {u, zObs, viab, plate}  (zObs: bridged to plate 1 where the assay drifts)
    // Measurement noise on Z' the GP should assume: the slider's setting, or the assay's own
    // sampling noise if larger (cells: Z' from 6 + 6 wells scatters by about 0.1).
    var zNoise = Math.max(noiseSD, def.zNoiseSD || 0.01);
    // Guard rail (cell assays): a second GP models measured viability, and EI is weighted by the
    // probability that a candidate keeps viability above the threshold (constrained EI, as in
    // Gardner et al. 2014 and Gelbart et al. 2014). Nothing about toxicity is given a priori:
    // the boundary is learned from the viability readout, plate by plate.
    var guard = !!(ctx.guard && def.viability), VMIN = def.viability ? def.viability.min : 0.8;
    var vfits = [];
    function viabAt(k) {
      if (vfits[k] !== undefined) return vfits[k];
      var X = [], y = [];
      var nv = [];
      // History (another reporter and inhibitor in this cell line) is trusted less than this campaign.
      warm.forEach(function (w) { if (w.viab != null) { X.push(w.u); y.push(Math.max(-0.2, Math.min(1.2, w.viab))); nv.push(0.15 * 0.15); } });
      campaign.forEach(function (c) { if (c.plate <= k && c.viab != null) { X.push(c.u); y.push(Math.max(-0.2, Math.min(1.2, c.viab))); nv.push(0.05 * 0.05); } });
      // Lengthscales tuned by marginal likelihood with ARD, so the model can learn that toxicity
      // depends on some parameters and not others. Prior mean 0.95: cells are usually fine.
      vfits[k] = X.length >= 10
        ? AC.GP.fit(X, y, nv, { mean: 0.95, ard: true, cat: sp.catDims, sf2s: [0.06, 0.12, 0.25] })
        : AC.GP.fitFixed(X, y, nv, { mean: 0.95, lengthscale: 0.3, sf2: 0.12, cat: sp.catDims });
      return vfits[k];
    }
    function pViable(k, u) {
      var v = viabAt(k).predict(u);
      return AC.GP.normCdf((v.mean - VMIN) / Math.max(1e-6, v.sd));
    }
    var fits = [];           // fits[k] = GP after k plates
    var SLICE_DIMS = def.bo.sliceDims; // the 2-D slice the UI shows (biochem: pH x DTT)
    var tr = TR_INIT, lastIncMean = null; // trust-region half-width (scaled), and its bookkeeping

    function dataset(kPlates) {
      var X = [], y = [], nv = [];
      // Guard rail: a Z' measured on dead cells is not data about assay quality (it is a failed
      // run), so those points train only the viability model, not the Z' model.
      function dead(v) { return guard && v != null && v < VMIN; }
      warm.forEach(function (w) {
        if (dead(w.viab)) return;
        // Historical points: different assay, so their noise variance is inflated (trusted less).
        var sd = gSD(w.z, HIST_NOISE);
        X.push(w.u); y.push(gOfY(AC.zToY(w.z))); nv.push(sd * sd + HIST_EXTRA_SD * HIST_EXTRA_SD);
      });
      campaign.forEach(function (c) {
        if (c.plate > kPlates || dead(c.viab)) return;
        var sd = gSD(c.zObs, zNoise);
        X.push(c.u); y.push(gOfY(AC.zToY(c.zObs))); nv.push(sd * sd + 1e-4);
      });
      var nWarm = warm.filter(function (w) { return !dead(w.viab); }).length;
      return { X: X, y: y, nv: nv, nCampaign: X.length - nWarm };
    }
    function fitAt(k) {
      if (fits[k]) return fits[k];
      var d = dataset(k);
      // Pessimistic prior mean (a low quantile of the data): away from the data the model
      // assumes "probably doesn't work", which is the bench prior for an untried buffer and
      // stops EI from chasing extrapolations off the edge of the space.
      var srt = d.y.slice().sort(function (a, b) { return a - b; });
      var prior = srt.length ? srt[Math.floor(PRIOR_Q * (srt.length - 1))] : 0;
      // Hyperparameters are tuned once the first plate of this campaign is in (with ARD), then
      // frozen. With fixed hyperparameters, more data can only shrink the posterior sd, so the
      // uncertainty the UI shows collapses honestly plate by plate (and it is cheap).
      var prev = k >= 2 ? fitAt(1) : null;
      fits[k] = !d.X.length ? null : prev
        ? AC.GP.fitFixed(d.X, d.y, d.nv, { mean: prior, lengthscale: prev.hyp.lengthscale, sf2: prev.hyp.sf2, cat: sp.catDims })
        : AC.GP.fit(d.X, d.y, d.nv, { mean: prior, ard: d.nCampaign >= PER_PLATE, cat: sp.catDims });
      return fits[k];
    }
    // Incumbent: the evaluated point (this campaign) with the best posterior mean.
    function incumbentAt(k) {
      var gp = fitAt(k), best = null, bm = -Infinity;
      var pool = campaign.filter(function (c) { return c.plate <= k; });
      if (guard) { // only conditions that were MEASURED viable can be the incumbent
        var ok = pool.filter(function (c) { return c.viab == null || c.viab >= VMIN; });
        if (ok.length) pool = ok;
      }
      if (!pool.length) pool = warm.map(function (w) { return { u: w.u }; });
      if (!gp || !pool.length) return { u: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5], mean: 0 };
      pool.forEach(function (c) { var m = gp.predictMean(c.u); if (m > bm) { bm = m; best = c.u; } });
      return { u: best.slice(), mean: bm };
    }

    // Trust-region candidate with categorical dimensions: continuous ones jittered in the box,
    // categorical ones keep the incumbent's level 60% of the time, otherwise a random level.
    function localCand(u0, box) {
      return u0.map(function (x, d) {
        if (!sp.isCat(d)) return clamp01(x + box[d] * (2 * rng.next() - 1));
        var L = sp.params[d].levels.length, r = rng.next();
        return r < 0.6 ? x : rng.int(L) / (L - 1);
      });
    }
    function proposeEI(k) {
      var gp = fitAt(k), inc = incumbentAt(k), best = inc.mean;
      // Candidate pool. Most candidates come from a trust region around the incumbent
      // (TuRBO-style: in 6-D with a handful of plates, a GP is only trustworthy near its data).
      // The box is stretched along dimensions with long lengthscales. A share of global
      // candidates keeps some exploration.
      var ls = gp.hyp.lengthscale, lsMean = ls.reduce(function (a, b) { return a + b; }, 0) / ls.length;
      var box = ls.map(function (l) { return tr * Math.max(0.5, Math.min(2, l / lsMean)); });
      var cands = [], i, j;
      for (i = 0; i < N_CAND; i++) {
        cands.push(sp.catDims.length ? localCand(inc.u, box) : inc.u.map(function (x, d) { return clamp01(x + box[d] * (2 * rng.next() - 1)); }));
      }
      for (i = 0; i < N_GLOBAL; i++) cands.push(randU(rng, sp));
      var mu = new Float64Array(cands.length), sd = new Float64Array(cands.length), ei = new Float64Array(cands.length);
      var Lip = 1e-6;
      for (i = 0; i < cands.length; i++) {
        var p = gp.predict(cands[i]); mu[i] = p.mean; sd[i] = p.sd;
        ei[i] = AC.GP.expectedImprovement(p.mean, p.sd, best, 0);
        if (guard) ei[i] *= pViable(k, cands[i]);
        if (i % 10 === 0) { // Lipschitz constant of the mean, estimated on a subset
          var g = gp.gradMean(cands[i]), gn = 0; for (j = 0; j < NP; j++) gn += g[j] * g[j];
          if (gn > Lip * Lip) Lip = Math.sqrt(gn);
        }
      }
      var M = best;
      for (i = 0; i < cands.length; i++) if (mu[i] > M) M = mu[i];
      // Batch by local penalisation (Gonzalez et al. 2016): after each pick x_j, scale EI by the
      // probability that x lies outside the ball around x_j that cannot hold the maximum.
      // Two extra spacing rules: no near-duplicates in 6-D, and a soft exclusion in the
      // projection onto the slice dimensions (pH x DTT), so the batch's spread is visible there.
      var D0 = SLICE_DIMS[0], D1 = SLICE_DIMS[1];
      function penalise(score, u, mj, sj) {
        for (var i = 0; i < cands.length; i++) {
          if (score[i] <= 0) continue;
          var c = cands[i], r = Math.sqrt(dist2(c, u));
          var phi = AC.GP.normCdf((Lip * r - M + mj) / sj);
          if (r < 0.03) phi = 0;
          var p0 = c[D0] - u[D0], p1 = c[D1] - u[D1], rp2 = p0 * p0 + p1 * p1;
          phi *= 1 - Math.exp(-0.5 * rp2 / (SLICE_SPACING * SLICE_SPACING));
          score[i] *= phi;
        }
      }
      // Pick 'count' points by penalised EI among candidates allowed by mask, after penalising
      // around the points already chosen.
      function select(count, mask, chosen) {
        var score = Float64Array.from(ei), out = [], i;
        if (mask) for (i = 0; i < cands.length; i++) if (!mask[i]) score[i] = -1;
        chosen.forEach(function (c) { penalise(score, c.u, c.mu, c.sd); });
        while (out.length < count) {
          var bi = -1, bs = 0;
          for (i = 0; i < cands.length; i++) if (score[i] > bs) { bs = score[i]; bi = i; }
          if (bi < 0) { // EI exhausted: fall back to the most uncertain remaining candidate
            for (i = 0; i < cands.length; i++) if (score[i] >= 0 && (bi < 0 || sd[i] > sd[bi])) bi = i;
          }
          if (bi < 0) break;
          score[bi] = -1;
          var pick = { u: cands[bi], mu: mu[bi], sd: Math.max(sd[bi], 1e-3) };
          out.push(pick);
          penalise(score, pick.u, pick.mu, pick.sd);
        }
        return out;
      }
      // 1) The batch the optimiser wants. 2) With the constraint layer on, picks the lab cannot
      // run are rejected (logged with reasons) and replaced by the next-best feasible picks.
      var intended = select(PER_PLATE, null, []), rejected = [], screenedOut = 0;
      var picks = intended.map(function (p) { return p.u; });
      if (ctx.constraints) {
        var bad = [], keep = [];
        intended.forEach(function (p, k) {
          var chk = feasible(p.u);
          if (chk.ok) keep.push(p); else bad.push({ k: k, p: p, reasons: chk.reasons });
        });
        if (bad.length) {
          var mask = cands.map(function (c) { return feasible(c).ok; });
          mask.forEach(function (ok) { if (!ok) screenedOut++; });
          var repl = select(bad.length, mask, keep);
          bad.forEach(function (b, j) {
            var r = repl[j] ? repl[j].u : repair(b.p.u);
            picks[b.k] = r;
            rejected.push({ u: b.p.u.slice(), reasons: b.reasons, replacedBy: r.slice() });
          });
        }
      }
      return { picks: picks, rejected: rejected, screenedOut: screenedOut };
    }

    function proposeCold() {
      var picks = [], rejected = [], screenedOut = 0, pts = lhs(PER_PLATE, NP, rng).map(sp.snap);
      for (var i = 0; i < pts.length; i++) {
        var u = pts[i], chk = ctx.constraints ? feasible(u) : { ok: true };
        if (!chk.ok) {
          var v = u, guard = 0; // redraw at random until runnable
          while (guard++ < 200 && !feasible(v).ok) {
            screenedOut++; v = randU(rng, sp);
          }
          rejected.push({ u: u.slice(), reasons: chk.reasons, replacedBy: v.slice() });
          u = v;
        }
        picks.push(u);
      }
      return { picks: picks, rejected: rejected, screenedOut: screenedOut };
    }

    return {
      propose: function (plateNo) {
        var k = plateNo - 1, res, phase;
        if (k === 0 && !warm.length) {
          res = proposeCold();
          phase = 'Cold start: space-filling plate (Latin hypercube)';
        } else {
          res = proposeEI(k);
          phase = k === 0 ? 'Warm start (' + warm.length + ' historical points): EI batch of 16'
            : 'Expected improvement, batch of 16 (local penalisation)';
        }
        return { conditions: res.picks, phase: phase, rejected: res.rejected, screenedOut: res.screenedOut };
      },
      update: function (plate) {
        plate.conditions.forEach(function (c) {
          campaign.push({ u: c.u, zObs: c.zBridged == null ? c.zObs : c.zBridged, viab: c.viabObs, plate: plate.index });
        });
        var inc = incumbentAt(plate.index);
        // Trust region: expand after a plate that moved the incumbent up, shrink after one that didn't.
        if (lastIncMean !== null) tr = inc.mean > lastIncMean + 0.02 ? Math.min(TR_MAX, tr * 1.5) : Math.max(TR_MIN, tr * 0.6);
        lastIncMean = inc.mean;
        var seen = campaign.filter(function (c) { return sameU(c.u, inc.u); });
        return {
          u: inc.u, zPred: AC.yToZ(yOfG(inc.mean)),
          zObsMean: seen.reduce(function (s, c) { return s + c.zObs; }, 0) / seen.length
        };
      },
      isDone: function () { return false; },
      warmStartData: warm,
      // The GP after k plates (k = 0: warm-start data only, or the prior for a cold start).
      // predict() returns Z' units (mean, and sd by the delta method) plus the model-scale y.
      model: function (k) {
        var gp = fitAt(k), inc = incumbentAt(k);
        function predict(u) {
          if (!gp) return { mean: 0, sd: 1, g: 0, gSd: 1 };
          // Back to Z' units: g -> y -> Z'. The sd in Z' units is half the width of the
          // +/-1 sd band, with Z' clipped to [-1, 1] (below -1 every assay is simply unusable),
          // so it stays readable in hopeless regions. gSd is the model-scale sd.
          var p = gp.predict(u);
          var zOf = function (g) { return Math.max(-1, AC.yToZ(yOfG(g))); };
          return { mean: AC.yToZ(yOfG(p.mean)), sd: 0.5 * (zOf(p.mean + p.sd) - zOf(p.mean - p.sd)), g: p.mean, gSd: p.sd };
        }
        return {
          predict: predict, incumbentU: inc.u, guard: guard,
          // Guard rail only: P(viability >= threshold) under the viability GP.
          pViable: guard ? function (u) { return pViable(k, u); } : null,
          slice: { dims: SLICE_DIMS.slice(), fixed: inc.u.slice() },
          nObs: gp ? gp.n : 0, hyp: gp ? gp.hyp : null,
          // Convenience for the UI: an n x n grid over the slice dims (row-major, i over dims[0]).
          // Optional fixedU holds the other dims somewhere else (e.g. the latest incumbent, so
          // successive rounds are drawn through the same plane and the collapse is comparable).
          grid: function (n, fixedU) {
            n = n || 40;
            var base = fixedU || inc.u;
            var mean = new Float64Array(n * n), sd = new Float64Array(n * n), ySd = new Float64Array(n * n);
            var pv = guard ? new Float64Array(n * n) : null;
            for (var a = 0; a < n; a++) for (var b = 0; b < n; b++) {
              var u = base.slice(); u[SLICE_DIMS[0]] = a / (n - 1); u[SLICE_DIMS[1]] = b / (n - 1);
              var p = predict(u); mean[a * n + b] = p.mean; sd[a * n + b] = p.sd; ySd[a * n + b] = p.gSd;
              if (pv) pv[a * n + b] = pViable(k, u);
            }
            var out = { n: n, dims: SLICE_DIMS.slice(), mean: mean, sd: sd, gSd: ySd };
            if (pv) out.pViable = pv;
            return out;
          }
        };
      }
    };
  }

  // ================================================================ race
  var MAKERS = { ofat: makeOFAT, doe: makeDoE, bo: makeBO };

  AC.createRace = function (opts) {
    opts = opts || {};
    var o = {
      seed: opts.seed == null ? AC.DEFAULT_SEED : opts.seed,
      scenario: opts.scenario || 'default',
      noiseSD: opts.noiseSD == null ? 0.03 : opts.noiseSD,
      warmStart: opts.warmStart !== false,
      constraints: !!opts.constraints,
      useEdgeRing: !!opts.useEdgeRing,
      maxPlates: opts.maxPlates || 8,
      strategies: opts.strategies || ['ofat', 'doe', 'bo'],
      type: opts.type || 'biochem',
      guard: !!opts.guard   // viability guard rail (assay types with a viability readout)
    };
    var assay = AC.createAssay({ type: o.type, seed: o.seed, scenario: o.scenario, noiseSD: o.noiseSD, useEdgeRing: o.useEdgeRing });
    var def = assay.def, sp = def.space;
    // Some constraints are physical facts rather than lab inventory (cells: exposure cannot
    // exceed the time in culture), so the definition can switch the layer on permanently.
    if (def.constraints.always) o.constraints = true;
    // Fixed plate budget (cells, def.race.budget): every lane keeps optimising after it first
    // qualifies, because the goal is the best assay the budget buys. That is also what exposes
    // metric gaming: an optimiser told to maximise Z' keeps climbing, wherever Z' leads.
    o.budget = def.race && def.race.budget ? def.race.budget : 0;
    if (o.budget && !opts.maxPlates) o.maxPlates = o.budget;
    var race = { options: o, assay: assay, lanes: {}, done: false, platesRun: 0 };

    o.strategies.forEach(function (key) {
      // Independent streams per strategy: one for its own decisions, one for the bench noise.
      var ctx = {
        seed: o.seed, assay: assay, def: def, noiseSD: o.noiseSD, warmStart: o.warmStart, constraints: o.constraints, guard: o.guard,
        warmShift: opts._warmShift, // internal tuning hook (how far history is from this assay)
        ofat: opts._ofat,           // internal test hook: { order, defaults }
        rng: AC.rng(AC.hashSeed(o.seed, key + ':decide'))
      };
      var strat = MAKERS[key](ctx);
      var lane = {
        key: key, info: AC.STRATEGIES[key],
        plates: [], incumbent: [], best: [], phases: [],
        qualifiedAt: null, finished: false, note: '', rejected: [], screenedOut: 0, phase: '',
        day: 0, days: [],     // calendar: days elapsed when each plate's result is in
        _ref1: null,          // first plate's reference-condition window (for bridging)
        _strat: strat, _benchRng: AC.rng(AC.hashSeed(o.seed, key + ':bench'))
      };
      if (key === 'bo') { lane.model = strat.model; lane.warmStartData = strat.warmStartData; }
      if (key === 'doe') Object.defineProperty(lane, 'analysis', { get: strat.analysis, enumerable: true });
      race.lanes[key] = lane;
    });

    // Per-plate scoring hooks, applied before the strategy sees the plate.
    //  - Bridging (assays with reference-condition controls, i.e. drift): rescale each Z' to the
    //    first plate's induction. 1 - Z' = 3 (sd+ + sd-) / window, and drift scales the window,
    //    so 1 - Z'_bridged = (1 - Z'_obs) x (refWindow_t / refWindow_1).
    //  - Guard rail for OFAT and DoE (BO models viability itself): a desirability-style
    //    penalty, obj = Z' - 3 x max(0, threshold - measured viability).
    function scorePlate(lane, plate) {
      var rw = plate.controls && plate.controls.refWindow;
      if (rw != null) {
        if (lane._ref1 == null) lane._ref1 = rw;
        var ratio = rw / lane._ref1;
        plate.bridge = ratio;
        plate.conditions.forEach(function (c) { c.zBridged = 1 - (1 - c.zObs) * ratio; });
      }
      plate.conditions.forEach(function (c) {
        var base = c.zBridged == null ? c.zObs : c.zBridged;
        if (o.guard && lane.key !== 'bo' && c.viabObs != null) base -= 3 * Math.max(0, def.viability.min - c.viabObs);
        if (base !== c.zObs) c.obj = base;
      });
    }

    function stepLane(lane) {
      var n = lane.plates.length + 1;
      var prop = lane._strat.propose(n);
      if (!prop) { lane.finished = true; lane.note = lane._strat.doneNote || 'Finished'; return; }
      var conds = prop.conditions;
      (prop.rejected || []).forEach(function (r) { r.plate = n; lane.rejected.push(r); });
      lane.screenedOut += prop.screenedOut || 0;
      if (o.constraints && lane.key !== 'bo') {
        conds = conds.map(function (u) {
          var chk = def.constraints.check(sp.toReal(u));
          if (chk.ok) return u;
          var fixed = def.constraints.repair(u);
          lane.rejected.push({ u: u.slice(), reasons: chk.reasons, plate: n, replacedBy: fixed });
          return fixed;
        });
      }
      var plate = assay.runPlate(conds, lane._benchRng, n, { day: lane.day });
      lane.day += def.daysPerPlate(conds);
      lane.days.push(lane.day);
      plate.phase = prop.phase;
      scorePlate(lane, plate);
      if (prop._runIndex) plate._runIndex = prop._runIndex;
      var inc = lane._strat.update(plate);
      var zt = assay.trueZ(inc.u);
      var vt = assay.trueViability ? assay.trueViability(inc.u) : null;
      var meaningless = vt != null && vt < def.viability.min;
      if (o.budget) {
        // Fixed budget: every pick goes onto a confirmation plate, and the lab keeps the best
        // CONFIRMED assay so far (with the guard rail, only viable ones count). A noisy new pick
        // never replaces a better confirmed one. Without the guard rail, "best" means highest Z',
        // dead cells included: exactly how a Z'-only pipeline gets fooled.
        lane.picks = lane.picks || [];
        lane.picks.push({ u: inc.u, zTrue: zt, viability: vt, meaningless: meaningless });
        var eligible = !(o.guard && meaningless), kept = lane._kept;
        if (!kept || (eligible && (zt > kept.zt || (o.guard && kept.meaningless)))) {
          lane._kept = { inc: inc, zt: zt, vt: vt, meaningless: meaningless };
        }
        inc = lane._kept.inc; zt = lane._kept.zt; vt = lane._kept.vt; meaningless = lane._kept.meaningless;
      }
      lane.plates.push(plate);
      lane.phases.push(prop.phase);
      lane.phase = prop.phase;
      lane.incumbent.push({ u: inc.u, zTrue: zt, zObsMean: inc.zObsMean == null ? null : inc.zObsMean,
        zPred: inc.zPred == null ? null : inc.zPred, real: sp.toReal(inc.u) });
      if (vt != null) { var last = lane.incumbent[lane.incumbent.length - 1]; last.viability = vt; last.meaningless = meaningless; }
      lane.best.push(zt);
      // Finish line: confirmed Z' >= 0.5. With the guard rail, the incumbent must also be viable.
      // Without it, a Z'-only pipeline accepts a cell-killing condition: flagged, not hidden.
      var qualifies = zt >= QUALIFY && !(o.guard && meaningless);
      if (o.budget) {
        lane.meaningless = meaningless; // the CURRENT incumbent
        if (qualifies && lane.qualifiedAt == null) { lane.qualifiedAt = n; lane.qualifiedDay = lane.day; lane.qualifiedMeaningless = meaningless; }
        if (n >= o.maxPlates || lane._strat.isDone()) {
          lane.finished = true;
          lane.note = (lane.qualifiedAt ? 'First qualified on plate ' + lane.qualifiedAt + ' (day ' + lane.qualifiedDay + '). ' : 'Never reached Z′ ≥ 0.5. ') +
            'Final: Z′ ' + zt.toFixed(2) + (vt != null ? ', viability ' + Math.round(vt * 100) + '%' : '') +
            (meaningless ? ': the window is cell death' : '');
        }
      } else if (qualifies) {
        lane.qualifiedAt = n; lane.finished = true;
        lane.qualifiedDay = lane.day;
        lane.meaningless = meaningless;
        lane.note = 'Qualified on plate ' + n + ': confirmed Z′ ' + zt.toFixed(2) +
          (meaningless ? ', but viability ' + Math.round(vt * 100) + '%: the window is cell death' : '');
      } else if (lane._strat.isDone()) {
        lane.finished = true; lane.note = lane._strat.doneNote || 'Finished';
      } else if (n >= o.maxPlates) {
        lane.finished = true; lane.note = 'Did not reach Z′ ≥ 0.5 in ' + o.maxPlates + ' plates';
      }
    }

    race.step = function () {
      if (race.done) return true;
      o.strategies.forEach(function (k) { if (!race.lanes[k].finished) stepLane(race.lanes[k]); });
      race.platesRun++;
      race.done = o.strategies.every(function (k) { return race.lanes[k].finished; });
      return race.done;
    };
    race.runToEnd = function () { var g = 0; while (!race.done && g++ < 100) race.step(); return race; };
    return race;
  };
})(window.AC);
