/* Global namespace + seeded RNG. Classic script (no ES modules: they do not load from file://).
 * Every file is wrapped as (function (AC) { ... })(window.AC) and attaches to AC. */
(function (root) {
  'use strict';
  var AC = (root.AC = root.AC || {});

  // mulberry32: small, fast, deterministic. Same seed -> same stream on every browser.
  AC.rng = function (seed) {
    var a = (seed >>> 0) || 1;
    var spare = null;
    function next() {
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    function normal() {
      if (spare !== null) { var s = spare; spare = null; return s; }
      var u, v, q;
      do { u = next() * 2 - 1; v = next() * 2 - 1; q = u * u + v * v; } while (q >= 1 || q === 0);
      var m = Math.sqrt(-2 * Math.log(q) / q);
      spare = v * m;
      return u * m;
    }
    return {
      next: next,
      normal: normal,
      uniform: function (lo, hi) { return lo + (hi - lo) * next(); },
      int: function (n) { return Math.floor(next() * n); },
      // Derive an independent child stream (e.g. one per strategy) from this one.
      fork: function (salt) { return AC.rng(((next() * 4294967296) ^ (salt || 0x9e3779b9)) >>> 0); }
    };
  };

  // Stable string -> 32-bit hash, for deriving per-strategy seeds from (seed, name).
  AC.hashSeed = function (seed, str) {
    var h = (seed >>> 0) ^ 0x811c9dc5;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  };
})(typeof window !== 'undefined' ? window : globalThis);
