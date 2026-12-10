/* Assay kit: what every assay type shares.
 *
 * An assay TYPE is a definition object registered in AC.ASSAY_TYPES (see assay-biochem.js and
 * assay-cell.js). The optimisers (strategies.js), the plate abstraction and the charts only talk
 * to a definition through the fields documented in CONTRACT.md, so a new assay type changes the
 * parameter space, the noise model and the scoring, and nothing else.
 *
 * This file holds the shared machinery:
 *  - the parameter space (continuous lin/log dimensions, plus categorical ones such as a plate
 *    coating) and its mapping to and from the optimiser's [0,1]^d unit cube;
 *  - the Z' modelling scale used by DoE and BO;
 *  - small statistics helpers and a compass search for locating the true optima;
 *  - createAssay, which dispatches to the chosen type.
 */
(function (AC) {
  'use strict';

  AC.ASSAY_TYPES = AC.ASSAY_TYPES || {};

  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  AC.clamp01 = clamp01;

  // ---------------------------------------------------------------- parameter space
  // params: [{ key, label, min, max, unit, scale: 'lin'|'log', digits }] or, for a categorical
  // dimension, { key, label, type: 'cat', levels: [...] }. A categorical level i of L is stored
  // in u as i/(L-1); the optimisers snap that dimension to a level (space.snap).
  AC.makeSpace = function (params) {
    var P = params, n = P.length, cat = [];
    for (var i = 0; i < n; i++) if (P[i].type === 'cat') cat.push(i);
    function level(i, x) { var L = P[i].levels.length; return Math.round(clamp01(x) * (L - 1)); }
    var sp = {
      params: P, n: n, catDims: cat,
      isCat: function (i) { return P[i].type === 'cat'; },
      toReal: function (u) {
        var r = {};
        for (var i = 0; i < n; i++) {
          var p = P[i], x = clamp01(u[i]);
          if (p.type === 'cat') { r[p.key] = level(i, x); continue; }
          r[p.key] = p.scale === 'log' ? p.min * Math.pow(p.max / p.min, x) : p.min + x * (p.max - p.min);
        }
        return r;
      },
      toUnit: function (real) {
        var u = new Array(n);
        for (var i = 0; i < n; i++) {
          var p = P[i], v = real[p.key];
          if (p.type === 'cat') { u[i] = p.levels.length > 1 ? v / (p.levels.length - 1) : 0; continue; }
          u[i] = clamp01(p.scale === 'log' ? Math.log(v / p.min) / Math.log(p.max / p.min) : (v - p.min) / (p.max - p.min));
        }
        return u;
      },
      // Snap categorical dimensions to their nearest level (continuous ones are only clamped).
      snap: function (u) {
        if (!cat.length) return u;
        var v = u.slice();
        for (var k = 0; k < cat.length; k++) { var d = cat[k], L = P[d].levels.length; v[d] = level(d, v[d]) / (L - 1); }
        return v;
      },
      // Value only, with units: "5,000 cells/well", "2.0 %", "Collagen I".
      formatShort: function (i, v) {
        var p = P[i];
        if (p.type === 'cat') return p.levels[v];
        var s = p.thousands ? Math.round(v).toLocaleString('en-GB') : v.toFixed(p.digits);
        if (!p.unit) return s;
        return s + (p.unit === '× Km' || p.unit === '%' ? '' : ' ') + p.unit;
      },
      formatValue: function (i, v) {
        var p = P[i];
        if (p.type === 'cat') return p.label + ': ' + p.levels[v];
        var s = v.toFixed(p.digits);
        if (p.thousands) s = Math.round(v).toLocaleString('en-GB');
        if (!p.unit) return p.label + ' ' + s;
        if (p.unit === '× Km') return p.label + ' ' + s + '× Km';
        return p.label + ' ' + s + ' ' + p.unit;
      },
      formatCondition: function (u) {
        var r = sp.toReal(u), out = [];
        for (var i = 0; i < n; i++) out.push(sp.formatValue(i, r[P[i].key]));
        return out.join(' · ');
      }
    };
    return sp;
  };

  // ---------------------------------------------------------------- modelling scale
  // Z' = 1 - 3(sd_pos+sd_neg)/window is bounded above by 1 and plunges towards -infinity as the
  // window closes, so it is a poor response for a regression or a GP. DoE and BO both model
  // y = -ln(1 - Z') = ln(window / (3 x (sd_pos + sd_neg))), the log of the separation-band ratio
  // that Z' is built from. y is smooth everywhere, roughly quadratic near an optimum, and
  // monotone in Z'. Z' 0.5 corresponds to y = ln 2 (0.69), and Z' 0 to y = 0.
  // Measured Z' is capped at 0.9 before transforming, so one lucky noisy value can't dominate.
  AC.Z_CAP = 0.9;
  AC.zToY = function (z) { return -Math.log(1 - Math.min(z, AC.Z_CAP)); };
  AC.yToZ = function (y) { return 1 - Math.exp(-y); };
  // Noise SD on y for a given noise SD on Z' (delta method): dy = dz / (1 - z).
  AC.ySD = function (z, zSD) { return zSD / (1 - Math.min(z, AC.Z_CAP)); };

  // ---------------------------------------------------------------- statistics helpers
  // Draw n values with EXACT sample mean m and sample SD s (n-1 denominator).
  function exactSample(n, m, s, rng) {
    var x = [], mean = 0, i;
    for (i = 0; i < n; i++) { x.push(rng.normal()); mean += x[i]; }
    mean /= n;
    var ss = 0;
    for (i = 0; i < n; i++) { x[i] -= mean; ss += x[i] * x[i]; }
    var sd = Math.sqrt(ss / (n - 1)) || 1;
    for (i = 0; i < n; i++) x[i] = m + s * x[i] / sd;
    return x;
  }
  function meanSd(x) {
    var m = 0, i; for (i = 0; i < x.length; i++) m += x[i]; m /= x.length;
    var v = 0; for (i = 0; i < x.length; i++) v += (x[i] - m) * (x[i] - m);
    return { mean: m, sd: Math.sqrt(v / Math.max(1, x.length - 1)) };
  }
  // Z' of two populations given as {mean, sd}.
  function zFrom(a, b) {
    return 1 - 3 * (a.sd + b.sd) / Math.max(1e-9, Math.abs(a.mean - b.mean));
  }
  AC.assayStats = { exactSample: exactSample, meanSd: meanSd, zFrom: zFrom };

  // Compass search for a local maximum of f from u0. 'skip' lists dimensions held fixed
  // (categorical ones: the caller enumerates their levels).
  AC.climb = function (f, u0, skip) {
    var u = u0.slice(), fu = f(u), step = 0.08;
    while (step > 1e-4) {
      var improved = false;
      for (var i = 0; i < u.length; i++) {
        if (skip && skip.indexOf(i) >= 0) continue;
        for (var sgn = -1; sgn <= 1; sgn += 2) {
          var v = u.slice(); v[i] = clamp01(v[i] + sgn * step);
          var fv = f(v);
          if (fv > fu + 1e-12) { u = v; fu = fv; improved = true; }
        }
      }
      if (!improved) step *= 0.5;
    }
    return { u: u, z: fu };
  };

  // ---------------------------------------------------------------- dispatch
  // opts.type: 'biochem' (default) or 'cell'. Each type's create(opts) returns an assay with the
  // shared plate interface: { def, seed, scenario, noiseSD, components(u), trueZ(u),
  // measure(u, rng), runPlate(conditions, rng, index, plateCtx), optima, layout, reference }.
  AC.createAssay = function (opts) {
    opts = opts || {};
    var def = AC.ASSAY_TYPES[opts.type || 'biochem'];
    if (!def) throw new Error('Unknown assay type: ' + opts.type);
    var a = def.create(opts);
    a.def = def; a.type = def.key;
    return a;
  };
})(window.AC);
