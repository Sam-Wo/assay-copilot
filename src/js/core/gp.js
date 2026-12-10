/* Gaussian-process regression, hand-rolled (no libraries).
 *
 * Kernel: squared exponential (RBF) over the normalised [0,1]^6 space, with a lengthscale per
 * dimension (ARD):  k(x, x') = sf2 * exp(-sum_i (x_i - x'_i)^2 / (2 l_i^2)).
 * Noise: a per-observation variance, so the noise term matches the measurement noise exactly.
 * Historical (warm-start) data can be given a larger variance, so it is trusted less.
 * Fit: Cholesky decomposition of K + diag(noise). Hyperparameters (lengthscales, signal
 * variance) are lightly tuned by picking the best log marginal likelihood on small grids:
 * no gradient optimiser, deterministic, and cheap with fewer than ~200 points.
 * Prior mean: a constant, the data mean by default (BO passes a pessimistic one).
 * Categorical dimensions (hyp.cat / opts.cat, e.g. a plate coating) use an overlap kernel:
 * they contribute (1/l)^2 to the squared distance when the levels differ and 0 when they match,
 * so "poly-D-lysine" is not treated as lying between two other coatings.
 */
(function (AC) {
  'use strict';

  // Normal pdf/cdf for Expected Improvement (cdf via Abramowitz-Stegun 7.1.26 erf, |err| < 1.5e-7).
  function normPdf(z) { return Math.exp(-0.5 * z * z) / 2.5066282746310002; }
  function erf(x) {
    var s = x < 0 ? -1 : 1; x = Math.abs(x);
    var t = 1 / (1 + 0.3275911 * x);
    var y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return s * y;
  }
  function normCdf(z) { return 0.5 * (1 + erf(z / Math.SQRT2)); }

  // Expected Improvement over 'best' for a Gaussian prediction (mean, sd). xi is a small margin.
  function expectedImprovement(mean, sd, best, xi) {
    xi = xi || 0;
    var d = mean - best - xi;
    if (sd < 1e-12) return Math.max(0, d);
    var z = d / sd;
    return d * normCdf(z) + sd * normPdf(z);
  }

  // Squared distance scaled per dimension by 1/lengthscale (ARD).
  function sqdistW(a, b, w) {
    var s = 0;
    for (var i = 0; i < a.length; i++) { var d = (a[i] - b[i]) * w[i]; s += d * d; }
    return s;
  }

  // In-place Cholesky of an n x n row-major matrix (lower triangle). Returns false if not PD.
  function cholesky(A, n) {
    for (var j = 0; j < n; j++) {
      var jj = j * n, s = A[jj + j];
      for (var k = 0; k < j; k++) s -= A[jj + k] * A[jj + k];
      if (s <= 0) return false;
      var d = Math.sqrt(s);
      A[jj + j] = d;
      for (var i = j + 1; i < n; i++) {
        var ii = i * n, t = A[ii + j];
        for (k = 0; k < j; k++) t -= A[ii + k] * A[jj + k];
        A[ii + j] = t / d;
      }
    }
    return true;
  }

  // Solve L x = b (forward) in place into out.
  function forward(L, n, b, out) {
    for (var i = 0; i < n; i++) {
      var s = b[i], ii = i * n;
      for (var k = 0; k < i; k++) s -= L[ii + k] * out[k];
      out[i] = s / L[ii + i];
    }
    return out;
  }
  // Solve L^T x = b (backward) in place into out.
  function backward(L, n, b, out) {
    for (var i = n - 1; i >= 0; i--) {
      var s = b[i];
      for (var k = i + 1; k < n; k++) s -= L[k * n + i] * out[k];
      out[i] = s / L[i * n + i];
    }
    return out;
  }

  /* Fit a GP with fixed hyperparameters.
   *   X: array of points (arrays), y: targets, noiseVar: number or per-point array
   *   hyp: { lengthscale (number, or one per dimension), sf2, mean }
   *   (mean defaults to the mean of y)  */
  function fitFixed(X, y, noiseVar, hyp) {
    var n = X.length, d = n ? X[0].length : (hyp.lengthscale.length || 6);
    var ls = typeof hyp.lengthscale === 'number' ? new Array(d).fill(hyp.lengthscale) : hyp.lengthscale.slice();
    var w = ls.map(function (l) { return 1 / l; }), sf2 = hyp.sf2;
    var cat = hyp.cat && hyp.cat.length ? hyp.cat.slice() : null;
    var isCat = new Array(d).fill(false); if (cat) cat.forEach(function (c) { isCat[c] = true; });
    var dist = cat ? function (a, b) {
      var s = 0;
      for (var i = 0; i < a.length; i++) {
        if (isCat[i]) { if (Math.abs(a[i] - b[i]) > 1e-9) s += w[i] * w[i]; continue; }
        var q = (a[i] - b[i]) * w[i]; s += q * q;
      }
      return s;
    } : function (a, b) { return sqdistW(a, b, w); };
    var m0 = hyp.mean;
    if (m0 == null) { m0 = 0; for (var i = 0; i < n; i++) m0 += y[i]; m0 = n ? m0 / n : 0; }
    var K = new Float64Array(n * n);
    for (i = 0; i < n; i++) {
      for (var j = 0; j <= i; j++) {
        var kv = sf2 * Math.exp(-0.5 * dist(X[i], X[j]));
        K[i * n + j] = kv; K[j * n + i] = kv;
      }
      K[i * n + i] += (typeof noiseVar === 'number' ? noiseVar : noiseVar[i]) + 1e-8;
    }
    if (!cholesky(K, n)) return null;
    var r = new Float64Array(n);
    for (i = 0; i < n; i++) r[i] = y[i] - m0;
    var tmp = forward(K, n, r, new Float64Array(n));
    var alpha = backward(K, n, tmp, new Float64Array(n));
    // log marginal likelihood = -0.5 r^T alpha - sum log diag(L) - n/2 log 2pi
    var lml = 0;
    for (i = 0; i < n; i++) lml += -0.5 * r[i] * alpha[i] - Math.log(K[i * n + i]);
    lml -= 0.5 * n * Math.log(2 * Math.PI);

    // Flatten training inputs for a fast inner loop.
    var Xf = new Float64Array(n * d);
    for (i = 0; i < n; i++) for (j = 0; j < d; j++) Xf[i * d + j] = X[i][j] * w[j];
    var kbuf = new Float64Array(n), vbuf = new Float64Array(n), us = new Float64Array(d);
    var cont = []; for (j = 0; j < d; j++) if (!isCat[j]) cont.push(j);

    function kvec(u) {
      if (cat) {
        for (var jj = 0; jj < d; jj++) us[jj] = u[jj] * w[jj];
        for (var ii = 0; ii < n; ii++) {
          var sc = 0, oo = ii * d;
          for (var cj = 0; cj < cont.length; cj++) { var c0 = cont[cj], qq = us[c0] - Xf[oo + c0]; sc += qq * qq; }
          for (cj = 0; cj < cat.length; cj++) { var c1 = cat[cj]; if (Math.abs(us[c1] - Xf[oo + c1]) > 1e-9) sc += w[c1] * w[c1]; }
          kbuf[ii] = sf2 * Math.exp(-0.5 * sc);
        }
        return kbuf;
      }
      for (var j = 0; j < d; j++) us[j] = u[j] * w[j];
      for (var i = 0; i < n; i++) {
        var s = 0, o = i * d;
        for (j = 0; j < d; j++) { var q = us[j] - Xf[o + j]; s += q * q; }
        kbuf[i] = sf2 * Math.exp(-0.5 * s);
      }
      return kbuf;
    }
    function predict(u) {
      if (!n) return { mean: m0, sd: Math.sqrt(sf2) };
      var k = kvec(u), mu = m0;
      for (var i = 0; i < n; i++) mu += k[i] * alpha[i];
      forward(K, n, k, vbuf);
      var v = sf2;
      for (i = 0; i < n; i++) v -= vbuf[i] * vbuf[i];
      return { mean: mu, sd: Math.sqrt(Math.max(v, 1e-12)) };
    }
    function predictMean(u) {
      if (!n) return m0;
      var k = kvec(u), mu = m0;
      for (var i = 0; i < n; i++) mu += k[i] * alpha[i];
      return mu;
    }
    // Gradient of the posterior mean (used for the Lipschitz estimate in local penalisation).
    function gradMean(u) {
      var g = new Array(d).fill(0);
      if (!n) return g;
      var k = kvec(u);
      for (var i = 0; i < n; i++) {
        var a = k[i] * alpha[i], o = i * d;
        // d/du_j of exp(-0.5 sum((u-x)w)^2) = -(u_j - x_j) w_j^2 k; Xf holds x_j w_j.
        for (var j = 0; j < d; j++) if (!isCat[j]) g[j] += a * (Xf[o + j] - us[j]) * w[j];
      }
      return g;
    }
    return {
      n: n, hyp: { lengthscale: ls, sf2: sf2, mean: m0, cat: cat }, lml: lml,
      predict: predict, predictMean: predictMean, gradMean: gradMean
    };
  }

  /* Fit with light hyperparameter tuning, by maximum log marginal likelihood on small grids:
   * first a shared lengthscale x signal variance, then (opts.ard) one sweep of per-dimension
   * multipliers {0.5, 2, 4} (automatic relevance determination: a parameter that barely
   * matters gets a long lengthscale). Deterministic, ~30 Cholesky fits. */
  function fit(X, y, noiseVar, opts) {
    opts = opts || {};
    var ells = opts.lengthscales || [0.15, 0.2, 0.27, 0.35, 0.45];
    var vy = 0, my = 0, n = y.length, i;
    for (i = 0; i < n; i++) my += y[i];
    my = n ? my / n : 0;
    for (i = 0; i < n; i++) vy += (y[i] - my) * (y[i] - my);
    vy = n > 1 ? vy / (n - 1) : 1;
    var sf2s = opts.sf2s || [0.5 * vy, vy, 2 * vy].map(function (v) { return Math.max(v, 0.02); });
    var best = null;
    for (var a = 0; a < ells.length; a++) for (var b = 0; b < sf2s.length; b++) {
      var g = fitFixed(X, y, noiseVar, { lengthscale: ells[a], sf2: sf2s[b], mean: opts.mean, cat: opts.cat });
      if (g && (!best || g.lml > best.lml)) best = g;
    }
    if (best && opts.ard && n >= 10) {
      var d = X[0].length;
      for (var dim = 0; dim < d; dim++) {
        [0.5, 2, 4].forEach(function (mult) {
          var ls = best.hyp.lengthscale.slice(); ls[dim] = Math.min(1.5, ls[dim] * mult);
          var g = fitFixed(X, y, noiseVar, { lengthscale: ls, sf2: best.hyp.sf2, mean: opts.mean, cat: opts.cat });
          if (g && g.lml > best.lml) best = g;
        });
      }
    }
    return best || fitFixed(X, y, noiseVar, { lengthscale: 0.3, sf2: Math.max(vy, 0.02), mean: opts.mean, cat: opts.cat });
  }

  AC.GP = {
    fit: fit, fitFixed: fitFixed,
    expectedImprovement: expectedImprovement, normPdf: normPdf, normCdf: normCdf
  };
})(window.AC);
