/* Presentation shell: section registry, keyboard navigation, section indicator, reset.
 *
 * Section contract (each section file calls this once):
 *   AC.registerSection({
 *     num: 3,                       // 1..7, position in the talk
 *     id: 'race',                   // used in the URL hash (#race) and DOM id (s-race)
 *     title: 'The optimisation loop',
 *     kicker: 'Where AI earns its place',   // optional one-line subtitle
 *     build: function (el) {...},   // called ONCE at startup with the section body element
 *     enter: function () {...},     // optional: called each time the section becomes visible
 *     leave: function () {...},     // optional: called when navigating away (stop timers here)
 *     reset: function () {...}      // optional: if present the shell shows a Reset button (and 'R' key)
 *   });
 * All sections are built at startup and stay in the DOM (hidden), so print-to-PDF shows every one.
 */
(function (AC) {
  'use strict';
  var TOTAL = 7;
  var registry = {};
  var order = [];
  var current = 0;
  var els = {};

  // Appendix slides (def.appendix: true) come after the numbered sections. They are outside the
  // timed deck: labelled "A", not counted in "n / 7", reached with the A key or → from section 7.
  var appendix = [];
  AC.registerSection = function (def) { if (def.appendix) appendix.push(def); else registry[def.num] = def; };
  function numLabel(d, k) { return d.appendix ? 'Appendix' : (k + 1) + ' / ' + TOTAL; }

  function isTypingTarget(t) {
    if (!t || !t.tagName) return false;
    var tag = t.tagName.toLowerCase();
    if (tag === 'textarea' || tag === 'select' || t.isContentEditable) return true;
    if (tag === 'input') {
      // Range sliders and text/number inputs own the arrow keys; checkboxes, radios and buttons don't.
      var type = (t.getAttribute('type') || 'text').toLowerCase();
      return !(type === 'checkbox' || type === 'radio' || type === 'button' || type === 'submit' || type === 'reset' || type === 'file');
    }
    return false;
  }

  function placeholder(num) {
    return {
      num: num, id: 's' + num, title: 'Section ' + num,
      build: function (el) { el.appendChild(AC.h('p', { class: 'muted' }, 'Under construction.')); }
    };
  }

  function go(i, opts) {
    i = Math.max(0, Math.min(order.length - 1, i));
    var prev = order[current];
    if (prev && i !== current && prev.leave) { try { prev.leave(); } catch (e) { console.error(e); } }
    current = i;
    order.forEach(function (d, k) {
      d._el.hidden = k !== i;
      els.dots[k].classList.toggle('on', k === i);
      els.dots[k].setAttribute('aria-current', k === i ? 'step' : 'false');
    });
    var d = order[i];
    els.indicator.textContent = numLabel(d, i);
    els.title.textContent = d.title;
    els.prev.disabled = i === 0;
    els.next.disabled = i === order.length - 1;
    AC.tip.hide();
    if (!(opts && opts.noHash)) history.replaceState(null, '', '#' + d.id);
    window.scrollTo(0, 0);
    if (d.enter) { try { d.enter(); } catch (e) { console.error(e); } }
  }
  AC.goTo = function (idOrNum) {
    for (var k = 0; k < order.length; k++) if (order[k].id === idOrNum || order[k].num === idOrNum) return go(k);
  };

  function resetCurrent() {
    var d = order[current];
    if (d && d.reset) { try { d.reset(); } catch (e) { console.error(e); } }
  }

  function boot() {
    for (var n = 1; n <= TOTAL; n++) order.push(registry[n] || placeholder(n));
    appendix.forEach(function (d) { order.push(d); });

    var main = AC.h('main', { id: 'deck' });
    els.dots = [];
    var dotsWrap = AC.h('nav', { class: 'dots', 'aria-label': 'Sections' });
    order.forEach(function (d, k) {
      var lbl = d.appendix ? 'A' : String(k + 1);
      var dot = AC.h('button', { class: 'dot' + (d.appendix ? ' dot-appendix' : ''), title: lbl + '. ' + d.title, 'aria-label': (d.appendix ? 'Appendix: ' : lbl + '. ') + d.title, onClick: function () { go(k); } }, lbl);
      els.dots.push(dot); dotsWrap.appendChild(dot);

      var body = AC.h('div', { class: 'slide-body' });
      var head = AC.h('header', { class: 'slide-head' },
        AC.h('div', { class: 'slide-num' }, d.appendix ? 'A' : (k + 1) + ' / ' + TOTAL),
        AC.h('div', { class: 'slide-titles' },
          AC.h('h1', null, d.title),
          d.kicker ? AC.h('p', { class: 'kicker' }, d.kicker) : null),
        d.reset ? AC.h('button', { class: 'btn btn-ghost reset-btn', title: 'Reset this section (R)', onClick: resetCurrent }, '↺ Reset') : null
      );
      var sec = AC.h('section', { class: 'slide', id: 's-' + d.id, 'data-num': d.num }, head, body);
      d._el = sec;
      main.appendChild(sec);
      try { d.build(body); } catch (e) { console.error('build failed for section ' + d.num, e); body.appendChild(AC.h('pre', { class: 'err' }, String(e && e.stack || e))); }
    });

    els.indicator = AC.h('span', { class: 'indicator' });
    els.title = AC.h('span', { class: 'bar-title' });
    els.prev = AC.h('button', { class: 'btn btn-ghost nav-btn', 'aria-label': 'Previous section', onClick: function () { go(current - 1); } }, '←');
    els.next = AC.h('button', { class: 'btn btn-ghost nav-btn', 'aria-label': 'Next section', onClick: function () { go(current + 1); } }, '→');
    var bar = AC.h('div', { class: 'topbar' },
      AC.h('div', { class: 'brand' }, 'Assay Optimisation Copilot'),
      AC.h('div', { class: 'bar-mid' }, els.indicator, els.title),
      AC.h('div', { class: 'bar-right' }, dotsWrap, els.prev, els.next)
    );
    document.body.appendChild(bar);
    document.body.appendChild(main);

    // Designed at 1920x1080. Smaller screens (e.g. a 1080p laptop at 125% scaling = 1536x864) get the
    // whole deck scaled down uniformly instead of clipped or re-flowed. Tooltips live outside the
    // zoomed elements, so their pointer coordinates stay correct.
    function fit() {
      var z = Math.min(1, window.innerWidth / 1920, window.innerHeight / 1080) * (window.innerHeight < 1080 || window.innerWidth < 1920 ? 0.99 : 1);
      bar.style.zoom = main.style.zoom = z < 0.999 ? String(z) : '';
    }
    window.addEventListener('resize', fit);
    fit();

    // Controls must not keep the keyboard: after a slider/number/select change, give focus back to the
    // page so the arrow keys move between sections again (the presenter drags, then presses ->).
    document.addEventListener('change', function (e) {
      var t = e.target;
      if (t && t.tagName && /^(input|select)$/i.test(t.tagName) && t.type !== 'file') setTimeout(function () { t.blur(); }, 0);
    });
    document.addEventListener('pointerup', function (e) {
      var t = e.target;
      if (t && t.type === 'range') setTimeout(function () { t.blur(); }, 0);
    });

    document.addEventListener('keydown', function (e) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (isTypingTarget(e.target)) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); go(current + 1); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(current - 1); }
      else if (e.key === 'Home') { e.preventDefault(); go(0); }
      else if (e.key === 'End') { e.preventDefault(); go(TOTAL - 1); }
      else if (/^[1-7]$/.test(e.key)) { go(+e.key - 1); }
      else if ((e.key === 'a' || e.key === 'A') && order.length > TOTAL) { go(TOTAL); }
      else if (e.key === 'r' || e.key === 'R') { resetCurrent(); }
    });

    window.addEventListener('hashchange', function () { var id = location.hash.slice(1); if (order[current] && order[current].id !== id) AC.goTo(isNaN(+id) ? id : +id); });

    var hash = (location.hash || '').slice(1), start = 0;
    order.forEach(function (d, k) { if (d.id === hash || String(d.num) === hash) start = k; });
    go(start, { noHash: !hash });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else setTimeout(boot, 0);
})(window.AC);
