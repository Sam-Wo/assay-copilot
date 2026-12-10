/* Tiny DOM/SVG helpers + formatting + scales. Used by every section. */
(function (AC) {
  'use strict';
  var SVGNS = 'http://www.w3.org/2000/svg';

  function append(el, kids) {
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (k === null || k === undefined || k === false) continue;
      if (Array.isArray(k)) { append(el, k); continue; }
      el.appendChild(typeof k === 'object' ? k : document.createTextNode(String(k)));
    }
  }
  function setProps(el, props, isSvg) {
    if (!props) return;
    for (var key in props) {
      var v = props[key];
      if (v === null || v === undefined || v === false) continue;
      if (key === 'class') el.setAttribute('class', v);
      else if (key === 'style' && typeof v === 'object') { for (var s in v) el.style[s] = v[s]; }
      else if (key.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(key.slice(2).toLowerCase(), v);
      else if (key === 'text') el.textContent = v;
      else if (key === 'html') el.innerHTML = v; // only for trusted, static strings authored in this repo
      else if (!isSvg && (key === 'value' || key === 'checked' || key === 'disabled' || key === 'selected')) el[key] = v;
      else el.setAttribute(key, v === true ? '' : v);
    }
  }

  /** AC.h('div', {class:'x', onClick: fn}, child, [children], 'text') -> HTMLElement */
  AC.h = function (tag, props) {
    var el = document.createElement(tag);
    setProps(el, props, false);
    append(el, Array.prototype.slice.call(arguments, 2));
    return el;
  };
  /** AC.s('circle', {cx:1, cy:2, r:3}) -> SVGElement */
  AC.s = function (tag, props) {
    var el = document.createElementNS(SVGNS, tag);
    setProps(el, props, true);
    append(el, Array.prototype.slice.call(arguments, 2));
    return el;
  };
  AC.clear = function (el) { while (el.firstChild) el.removeChild(el.firstChild); return el; };

  /** Linear scale: AC.scale([d0,d1],[r0,r1]) -> fn, with .invert */
  AC.scale = function (domain, range) {
    var d0 = domain[0], d1 = domain[1], r0 = range[0], r1 = range[1];
    var f = function (x) { return r0 + (x - d0) / (d1 - d0 || 1) * (r1 - r0); };
    f.invert = function (y) { return d0 + (y - r0) / (r1 - r0 || 1) * (d1 - d0); };
    f.domain = domain; f.range = range;
    return f;
  };
  /** Log10 scale */
  AC.logScale = function (domain, range) {
    var lin = AC.scale([Math.log10(domain[0]), Math.log10(domain[1])], range);
    var f = function (x) { return lin(Math.log10(x)); };
    f.invert = function (y) { return Math.pow(10, lin.invert(y)); };
    f.domain = domain; f.range = range;
    return f;
  };
  /** "Nice" ticks between lo and hi, about n of them */
  AC.ticks = function (lo, hi, n) {
    n = n || 5;
    var span = hi - lo, step = Math.pow(10, Math.floor(Math.log10(span / n)));
    var err = span / n / step;
    if (err >= 7.5) step *= 10; else if (err >= 3.5) step *= 5; else if (err >= 1.5) step *= 2;
    var out = [], start = Math.ceil(lo / step - 1e-9) * step;
    for (var v = start; v <= hi + step * 1e-9; v += step) out.push(+v.toFixed(10));
    return out;
  };

  AC.fmt = function (x, d) {
    if (x === null || x === undefined || !isFinite(x)) return '–';
    return (+x).toFixed(d === undefined ? 2 : d).replace('-', '−');
  };
  /** Z' verdict per the spec: >0.5 excellent, 0..0.5 marginal, <0 unusable. Qualified = Z' >= 0.5 */
  AC.zVerdict = function (z) {
    if (!isFinite(z)) return { key: 'na', label: 'n/a' };
    if (z >= 0.5) return { key: 'good', label: 'Excellent' };
    if (z >= 0) return { key: 'warn', label: 'Marginal' };
    return { key: 'bad', label: 'Unusable' };
  };

  /** Trigger a client-side file download (works offline / from file://). */
  AC.download = function (filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'text/plain' });
    var a = AC.h('a', { href: URL.createObjectURL(blob), download: filename });
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  };

  /** Shared floating tooltip. AC.tip.show(evt, nodeOrText); AC.tip.hide() */
  AC.tip = (function () {
    var el = null;
    function ensure() { if (!el) { el = AC.h('div', { class: 'tip', role: 'tooltip' }); document.body.appendChild(el); } return el; }
    return {
      show: function (evt, content) {
        var t = ensure(); AC.clear(t);
        append(t, [content]);
        t.style.display = 'block';
        var x = evt.clientX + 16, y = evt.clientY + 16, w = t.offsetWidth, hgt = t.offsetHeight;
        if (x + w > window.innerWidth - 8) x = evt.clientX - w - 16;
        if (y + hgt > window.innerHeight - 8) y = evt.clientY - hgt - 16;
        t.style.left = x + 'px'; t.style.top = y + 'px';
      },
      hide: function () { if (el) el.style.display = 'none'; }
    };
  })();
})(window.AC);
