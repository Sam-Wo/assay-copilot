/* Four-parameter logistic dose-response fit (no DOM). Runs in the browser and under node:vm.
 *
 * Ported from the author's own pplot (src/lib/nonlinear.ts + src/lib/doseResponse.ts):
 * Levenberg-Marquardt with a central-difference Jacobian, fitted in log10(dose) space.
 *
 * pplot's model:  y = bottom + (top - bottom) / (1 + 10^((logIC50 - X) * hill)),  X = log10(dose)
 * Spec's model:   y = d + (a - d) / (1 + (x / c)^b)
 *
 * (x/c)^b = 10^((X - logc) * b), so the two are the same curve with
 *   a = bottom (asymptote as dose -> 0), d = top (asymptote as dose -> inf), c = 10^logIC50, b = hill.
 * The spec form is symmetric: (a, d, b) and (d, a, -b) describe one curve. We canonicalise to b > 0,
 * so a is ALWAYS the zero-dose response and d the infinite-dose response. An inhibition curve that
 * falls with dose therefore has a > d and b > 0; a rising curve has a < d and b > 0.
 *
 * AC.fit4PL(doses, responses) -> {
 *   a, b, c, d, ic50 (= c), hill (= b), logIC50, ic50CI: [lo, hi] | null, logIC50SE,
 *   r2, sse, n, df, converged, iterations, predict(dose), ok
 * } | null
 */
(function (AC) {
  'use strict';

  // Gaussian elimination with partial pivoting. Solves A x = b (n x n). null if singular.
  function solve(A, b) {
    var n = b.length, M = [], i, r, c, col;
    for (i = 0; i < n; i++) M.push(A[i].slice().concat([b[i]]));
    for (col = 0; col < n; col++) {
      var piv = col;
      for (r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
      if (Math.abs(M[piv][col]) < 1e-15) return null;
      var tmp = M[col]; M[col] = M[piv]; M[piv] = tmp;
      for (r = 0; r < n; r++) {
        if (r === col) continue;
        var f = M[r][col] / M[col][col];
        for (c = col; c <= n; c++) M[r][c] -= f * M[col][c];
      }
    }
    var out = [];
    for (i = 0; i < n; i++) out.push(M[i][n] / M[i][i]);
    return out;
  }

  function invert(A) {
    var n = A.length, cols = [], i, j;
    for (j = 0; j < n; j++) {
      var e = []; for (i = 0; i < n; i++) e.push(i === j ? 1 : 0);
      var x = solve(A, e);
      if (!x) return null;
      cols.push(x);
    }
    var inv = [];
    for (i = 0; i < n; i++) { inv.push([]); for (j = 0; j < n; j++) inv[i].push(cols[j][i]); }
    return inv;
  }

  function jacobian(xs, model, p) {
    var np = p.length, n = xs.length, J = [], i, j;
    for (i = 0; i < n; i++) { J.push([]); for (j = 0; j < np; j++) J[i].push(0); }
    for (j = 0; j < np; j++) {
      var h = Math.max(1e-7, Math.abs(p[j]) * 1e-6);
      var pu = p.slice(), pd = p.slice();
      pu[j] += h; pd[j] -= h;
      for (i = 0; i < n; i++) J[i][j] = (model(xs[i], pu) - model(xs[i], pd)) / (2 * h);
    }
    return J;
  }

  function jtj(J, np) {
    var A = [], a, b, i;
    for (a = 0; a < np; a++) { A.push([]); for (b = 0; b < np; b++) A[a].push(0); }
    for (i = 0; i < J.length; i++) for (a = 0; a < np; a++) for (b = 0; b < np; b++) A[a][b] += J[i][a] * J[i][b];
    return A;
  }

  /** Levenberg-Marquardt nonlinear least squares (straight port of pplot's levenbergMarquardt). */
  function levenbergMarquardt(xs, ys, model, init, opts) {
    opts = opts || {};
    var maxIter = opts.maxIter || 300, tol = opts.tol || 1e-10;
    var np = init.length, n = xs.length, p = init.slice();
    function residuals(pp) { var r = []; for (var i = 0; i < n; i++) r.push(ys[i] - model(xs[i], pp)); return r; }
    function sse(r) { var s = 0; for (var i = 0; i < r.length; i++) s += r[i] * r[i]; return s; }

    var r = residuals(p), cost = sse(r), lambda = 1e-3, converged = false, iter = 0;
    for (; iter < maxIter; iter++) {
      var J = jacobian(xs, model, p);
      var JtJ = jtj(J, np), Jtr = [], a, i;
      for (a = 0; a < np; a++) { Jtr.push(0); for (i = 0; i < n; i++) Jtr[a] += J[i][a] * r[i]; }
      var stepped = false;
      for (var attempt = 0; attempt < 14; attempt++) {
        var A = JtJ.map(function (row, ai) { return row.map(function (v, bi) { return ai === bi ? v * (1 + lambda) : v; }); });
        var delta = solve(A, Jtr);
        if (!delta) { lambda *= 10; continue; }
        var pn = p.map(function (v, k) { return v + delta[k]; });
        var rn = residuals(pn), cn = sse(rn);
        if (cn < cost) {
          var improved = cost - cn;
          p = pn; r = rn; cost = cn;
          lambda = Math.max(lambda / 3, 1e-12);
          stepped = true;
          if (improved < tol * (1 + cost)) converged = true;
          break;
        }
        lambda *= 3;
      }
      if (!stepped || converged) { if (!stepped) converged = true; break; }
    }
    var ybar = 0, k; for (k = 0; k < n; k++) ybar += ys[k]; ybar /= n;
    var sstot = 0; for (k = 0; k < n; k++) sstot += (ys[k] - ybar) * (ys[k] - ybar);
    return { params: p, sse: cost, r2: sstot > 0 ? 1 - cost / sstot : 0, iterations: iter, converged: converged };
  }

  // pplot's model in log-dose space.
  function fourPLlog(X, top, bottom, logIC50, hill) {
    return bottom + (top - bottom) / (1 + Math.pow(10, (logIC50 - X) * hill));
  }

  /** The spec's model, evaluated at a real (linear) dose. */
  AC.logistic4 = function (x, a, b, c, d) {
    if (x <= 0) return b > 0 ? a : d;
    return d + (a - d) / (1 + Math.pow(x / c, b));
  };

  /** Two-sided 97.5% Student t quantile (Cornish-Fisher expansion; < 0.5% error for df >= 3). */
  AC.t975 = function (df) {
    if (!(df > 0)) return NaN;
    var z = 1.959963985, z3 = z * z * z, z5 = z3 * z * z, z7 = z5 * z * z;
    return z + (z3 + z) / (4 * df) + (5 * z5 + 16 * z3 + 3 * z) / (96 * df * df) +
      (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / (384 * df * df * df);
  };

  AC.fit4PL = function (doses, responses) {
    var X = [], Y = [], i, n = Math.min(doses.length, responses.length);
    for (i = 0; i < n; i++) {
      var dd = doses[i], yy = responses[i];
      if (dd > 0 && isFinite(dd) && isFinite(yy)) { X.push(Math.log10(dd)); Y.push(yy); }
    }
    if (X.length < 5) return null;
    var m = X.length;
    var ymin = Math.min.apply(null, Y), ymax = Math.max.apply(null, Y);
    var xmin = Math.min.apply(null, X), xmax = Math.max.apply(null, X);
    var mx = 0, my = 0;
    for (i = 0; i < m; i++) { mx += X[i]; my += Y[i]; }
    mx /= m; my /= m;
    var sxy = 0;
    for (i = 0; i < m; i++) sxy += (X[i] - mx) * (Y[i] - my);
    var increasing = sxy >= 0;
    // pplot init: with hill = +1 the curve already runs the right direction.
    var init = [increasing ? ymax : ymin, increasing ? ymin : ymax, (xmin + xmax) / 2, 1];
    var model = function (x, p) { return fourPLlog(x, p[0], p[1], p[2], p[3]); };

    var res = levenbergMarquardt(X, Y, model, init);
    var top = res.params[0], bottom = res.params[1], logIC50 = res.params[2], hill = res.params[3];
    if (!isFinite(top) || !isFinite(bottom) || !isFinite(logIC50) || !isFinite(hill)) return null;

    // 95% CI of logIC50 from the asymptotic covariance s^2 (J'J)^-1 at the solution.
    var df = m - 4, se = NaN, ci = null;
    if (df > 0) {
      var cov = invert(jtj(jacobian(X, model, res.params), 4));
      if (cov && cov[2][2] > 0) {
        se = Math.sqrt(res.sse / df * cov[2][2]);
        var t = AC.t975(df);
        ci = [Math.pow(10, logIC50 - t * se), Math.pow(10, logIC50 + t * se)];
      }
    }

    // Convert to the spec's (a, b, c, d) and canonicalise to b > 0.
    var a = bottom, d = top, b = hill;
    if (b < 0) { var sw = a; a = d; d = sw; b = -b; }
    var c = Math.pow(10, logIC50);
    return {
      a: a, b: b, c: c, d: d,
      ic50: c, hill: b, logIC50: logIC50, logIC50SE: se, ic50CI: ci,
      r2: res.r2, sse: res.sse, n: m, df: df,
      converged: res.converged, iterations: res.iterations,
      falling: a > d,
      ic50InRange: logIC50 >= xmin && logIC50 <= xmax,
      predict: function (x) { return AC.logistic4(x, a, b, c, d); },
      ok: isFinite(res.r2)
    };
  };

  // Exposed for tests.
  AC._fitInternals = { levenbergMarquardt: levenbergMarquardt, fourPLlog: fourPLlog, solve: solve, invert: invert };
})(window.AC);
