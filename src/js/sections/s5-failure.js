/* Section 5: production, trade-offs and failure.
 * Left: a failure lab. Each toggle re-runs the whole race instantly on the same seed, drawn over the
 * default run (dashed) so the damage is visible. Right: the static arguments (cost/latency, metric
 * gaming, the override log). */
(function (AC) {
  'use strict';
  var h = AC.h;
  var DEFAULT_SEED = AC.DEFAULT_SEED || 111;
  var NOISE_DEFAULT = 0.03, NOISE_MAX = 0.30;

  var st, ui = {};
  function fresh() { return { seed: DEFAULT_SEED, cold: false, deceptive: false, edge: false, constraints: false, noise: NOISE_DEFAULT }; }

  var TOGGLES = [
    { key: 'cold', label: 'Cold start', hint: 'No historical data' },
    { key: 'deceptive', label: 'Deceptive surface', hint: 'Narrow, distant optimum' },
    { key: 'edge', label: 'Use the outer ring', hint: 'Ignore the edge-effect lesson' },
    { key: 'constraints', label: 'Lab constraints', hint: 'Reject what cannot be run' }
  ];

  function opts(o) {
    return { seed: o.seed != null ? o.seed : (st ? st.seed : DEFAULT_SEED), warmStart: !o.cold, scenario: o.deceptive ? 'deceptive' : 'default', noiseSD: o.noise,
      useEdgeRing: o.edge, constraints: o.constraints };
  }
  function run(o) { return AC.createRace(opts(o)).runToEnd(); }

  function build(el) {
    st = fresh();
    ui.toggles = TOGGLES.map(function (t) {
      var cb = h('input', { type: 'checkbox', onChange: function () { st[t.key] = cb.checked; render(); } });
      return { key: t.key, cb: cb, el: h('label', { class: 'toggle fl-toggle' }, cb, h('span', null, h('strong', null, t.label), h('span', { class: 'muted' }, t.hint))) };
    });
    ui.noise = h('input', { type: 'range', min: 0.01, max: NOISE_MAX, step: 0.01, value: st.noise, 'aria-label': 'Measurement noise',
      onInput: function () { st.noise = +ui.noise.value; render(); } });
    ui.noiseVal = h('span', { class: 'num fl-noise-val' });
    ui.seed = h('input', { type: 'number', value: st.seed, min: 1, class: 'seed-input', 'aria-label': 'Seed',
      onChange: function () { st.seed = Math.max(1, parseInt(ui.seed.value, 10) || DEFAULT_SEED); render(); } });

    ui.chart = h('div');
    ui.score = h('div');
    ui.explain = h('div', { class: 'fl-explain' });

    var lab = h('div', { class: 'fl-lab' },
      h('div', { class: 'fl-controls' },
        h('div', { class: 'fl-toggles' }, ui.toggles.map(function (t) { return t.el; })),
        h('div', { class: 'fl-noise' },
          h('label', null, h('strong', null, 'Measurement noise'), ' σ on Z′ ', ui.noiseVal),
          ui.noise,
          h('label', { class: 'fl-seed' }, 'Seed ', ui.seed))),
      h('div', { class: 'card fl-chart-card' },
        h('div', { class: 'card-head' }, h('h3', null, 'Same race, broken on purpose'),
          h('span', { class: 'muted small' }, 'Solid: with the failure. Dashed: the default run.')),
        ui.chart),
      ui.score,
      ui.explain);

    var side = h('div', { class: 'fl-side' },
      h('div', { class: 'card fl-card' },
        h('h3', null, 'Cost and latency'),
        h('table', { class: 'fl-table' },
          h('thead', null, h('tr', null, h('th', null, ''), h('th', null, 'Plain code'), h('th', null, 'LLM call'))),
          h('tbody', null,
            h('tr', null, h('td', null, 'Speed'), h('td', null, 'Milliseconds'), h('td', null, 'Seconds')),
            h('tr', null, h('td', null, 'Cost per run'), h('td', null, 'Effectively zero'), h('td', null, 'Per token, every time')),
            h('tr', null, h('td', null, 'Same input, same output'), h('td', null, h('span', { class: 'pill good' }, 'Always')), h('td', null, h('span', { class: 'pill warn' }, 'Not guaranteed'))),
            h('tr', null, h('td', null, 'Audit trail'), h('td', null, 'The code'), h('td', null, 'Prompt, model version, output')))),
        h('p', { class: 'fl-small muted' }, 'So the LLM only sits where the input is language: never inside the QC or the maths.')),
      h('div', { class: 'card fl-card' },
        h('h3', null, 'When the metric gets gamed'),
        h('p', { class: 'fl-small' }, 'An optimiser told to maximise Z′ will find assays that score well and are useless: substrate burnt through in minutes, DMSO the compound library can’t tolerate, reagents too costly to screen with.'),
        h('p', { class: 'fl-small' }, h('strong', null, 'Guard rails: '), 'hard constraints, extra objectives (linearity, cost, DMSO tolerance at screening concentration) and a scientist’s sign-off before hand-off.')),
      h('div', { class: 'card fl-card fl-override' },
        h('h3', null, 'The override log'),
        h('p', { class: 'fl-small' }, 'When a scientist ignores a suggestion, that is signal, not noise. One click to override, one line to say why, and it feeds back in.'),
        h('table', { class: 'fl-table fl-log' },
          h('thead', null, h('tr', null, h('th', null, 'Suggested'), h('th', null, 'Ran instead, because…'), h('th', null, 'Fed back as'))),
          h('tbody', null,
            h('tr', null, h('td', null, 'pH 8.6'), h('td', null, 'pH 8.0: “this enzyme lot precipitates above 8.2”'), h('td', null, h('span', { class: 'tag tag-noai' }, 'Constraint'))),
            h('tr', null, h('td', null, 'DMSO 0.2 %'), h('td', null, 'DMSO 1 %: “the library is dispensed at 1 %”'), h('td', null, h('span', { class: 'tag tag-noai' }, 'Constraint'))),
            h('tr', null, h('td', null, 'NaCl 40 mM'), h('td', null, 'NaCl 150 mM: “match the cell assay”'), h('td', null, h('span', { class: 'tag tag-ai' }, 'Preference'))))),
        h('p', { class: 'fl-small muted' }, 'Illustrative entries. Repeated overrides of one kind are the roadmap.')));

    el.appendChild(h('div', { class: 'fl' }, lab, side));
    // Dev aid (harmless): ?fail=cold,edge,deceptive,constraints&noise=0.2 presets the toggles.
    var m = /[?&]fail=([a-z,]+)/.exec(location.search), mn = /[?&]noise=([0-9.]+)/.exec(location.search);
    if (m) m[1].split(',').forEach(function (k) { if (k in st) st[k] = true; });
    if (mn) st.noise = Math.min(NOISE_MAX, +mn[1]);
    render();
  }

  function render() {
    ui.toggles.forEach(function (t) { t.cb.checked = st[t.key]; });
    ui.noise.value = st.noise; ui.seed.value = st.seed;
    ui.noiseVal.textContent = st.noise.toFixed(2) + (Math.abs(st.noise - NOISE_DEFAULT) < 1e-9 ? ' (default)' : '');

    var race = run(st);
    var base = run({ cold: false, deceptive: false, edge: false, constraints: false, noise: NOISE_DEFAULT });
    var isDefault = !st.cold && !st.deceptive && !st.edge && !st.constraints && Math.abs(st.noise - NOISE_DEFAULT) < 1e-9;
    AC.clear(ui.chart).appendChild(AC.charts.race(race, { width: 900, height: 280, ghost: isDefault ? null : base }));
    var sb = AC.charts.scoreboard(race);
    ui.score.replaceWith(sb); ui.score = sb;
    renderExplain(race, base, isDefault);
  }

  function q(l) { return l.qualifiedAt ? l.qualifiedAt + (l.qualifiedAt === 1 ? ' plate' : ' plates') : 'not qualified'; }

  // Every sentence is conditional on this run's results: interviewers will change the seed, and the
  // text must never contradict the chart next to it. Exported as AC._failureExplain for tests.
  function explain(st, L, B, isDefault) {
    var items = [];
    function qual(k) { return !!(L[k] && L[k].qualifiedAt); }
    if (isDefault) {
      items.push({ t: 'Pick a failure above.', b: 'Each toggle re-runs all three strategies on the same seed. The dashed lines keep the default run for comparison.' });
    }
    if (st.cold) {
      var c1 = L.bo.best[0], w1 = B.bo.best[0];
      items.push({ t: 'Cold start', b: 'Without history, BO’s first plate is a space-filling guess: confirmed Z′ ' + AC.fmt(c1, 2) +
        ' after plate 1, against ' + AC.fmt(w1, 2) + ' when warm-started. ' +
        (qual('bo') ? 'It then needs ' + q(L.bo) + (B.bo.qualifiedAt ? ' instead of ' + q(B.bo) : '') + '. ' : 'It does not qualify in this run. '),
        fix: 'Warm-start from past assays of the same enzyme class. Until that history exists, DoE is just as good.' });
    }
    if (st.deceptive) {
      var boQ = qual('bo'), doeQ = qual('doe');
      var b = 'The real optimum is narrow and far from where history points. ' +
        (!boQ ? 'BO commits to what history said and stalls below the line. '
              : 'BO gets there this time, in ' + q(L.bo) + '; on most seeds it stalls. ') +
        (doeQ ? 'DoE qualifies in ' + q(L.doe) + '. ' : 'DoE does not qualify either. ');
      items.push({ t: 'Deceptive surface', b: b,
        fix: 'No optimiser is safe here. Keep a classical screen as a check on what the model believes, and treat disagreement with history as a reason to explore.' });
    }
    if (st.edge) {
      // A pick counts as flattered if the chosen condition sat on the edge on any plate run so far.
      var flattered = 0, picks = 0, byLane = {};
      ['ofat', 'doe', 'bo'].forEach(function (k) {
        var l = L[k]; if (!l) return; byLane[k] = 0;
        l.incumbent.forEach(function (inc, i) {
          picks++;
          var hit = l.plates.slice(0, i + 1).some(function (p) { return p.conditions.some(function (c) { return c.onEdge && dist(c.u, inc.u) < 1e-9; }); });
          if (hit) { flattered++; byLane[k]++; }
        });
      });
      var slower = ['ofat', 'doe', 'bo'].filter(function (k) {
        var a = L[k], z = B[k]; if (!a || !z) return false;
        return (z.qualifiedAt && !a.qualifiedAt) || (z.qualifiedAt && a.qualifiedAt && a.qualifiedAt > z.qualifiedAt) ||
          (!z.qualifiedAt && !a.qualifiedAt && a.best[a.best.length - 1] < z.best[z.best.length - 1] - 0.02);
      }).map(function (k) { return AC.STRATEGIES[k].short; });
      items.push({ t: 'Outer ring in use', b: 'Edge wells evaporate and read high, so edge conditions look better than they are. ' +
        (flattered ? flattered + ' of ' + picks + ' picks were edge conditions flattered by the artefact. ' : 'No pick landed on the edge in this run. ') +
        (slower.length ? 'Worse than the default run: ' + slower.join(', ') + '. ' : 'No strategy did worse than the default run on this seed. ') +
        (byLane.doe === 0 && L.doe ? 'DoE’s randomised run order turns the edge bias into scatter rather than a false lead. ' : ''),
        fix: 'Leave the ring empty. The v1 QC flag catches this: the plain-code layer protects the AI layer.' });
    }
    if (Math.abs(st.noise - NOISE_DEFAULT) > 1e-9) {
      var nq = ['ofat', 'doe', 'bo'].filter(function (k) { return qual(k); }).length, nTot = ['ofat', 'doe', 'bo'].filter(function (k) { return L[k]; }).length;
      var gBest = AC.fmt(race0.assay.optima.global.z, 2);
      if (st.noise < NOISE_DEFAULT) {
        items.push({ t: 'Noise σ ' + st.noise.toFixed(2), b: 'Quieter than the default. ' + nq + ' of ' + nTot + ' strategies qualify.',
          fix: 'A better assay helps every strategy; it is the cheapest optimisation there is.' });
      } else {
        items.push({ t: 'Noise σ ' + st.noise.toFixed(2), b: nq + ' of ' + nTot + ' strategies qualify. Well-to-well scatter shrinks the window: the best achievable Z′ on this assay is now ' + gBest + '. ',
          fix: st.noise >= 0.15 ? 'Below a certain signal-to-noise no optimiser helps: fix the assay (reagents, dispensing, read time), not the algorithm.' : 'Replicates and confirmation plates absorb modest noise.' });
      }
    }
    if (st.constraints) {
      var rej = [];
      ['bo', 'doe', 'ofat'].forEach(function (k) { if (L[k]) L[k].rejected.forEach(function (r) { rej.push({ k: k, r: r }); }); });
      items.push({ t: 'Lab constraints', b: rej.length ? rej.length + ' intended pick' + (rej.length === 1 ? ' was' : 's were') + ' rejected before reaching the bench, and replaced with runnable ones. '
        : 'Nothing proposed in this run broke a rule. ',
        fix: 'The constraint layer is plain code: the optimiser proposes, the rules decide what is runnable.',
        log: rej.slice(0, 1) });
    }
    return items;
  }
  var race0 = null;
  AC._failureExplain = function (o) { var r = run(o), bse = run({ seed: o.seed, noise: NOISE_DEFAULT }); race0 = r; return explain(o, r.lanes, bse.lanes, false); };

  function renderExplain(race, base, isDefault) {
    race0 = race;
    var items = explain(st, race.lanes, base.lanes, isDefault);
    AC.clear(ui.explain);
    items.forEach(function (it) {
      ui.explain.appendChild(h('div', { class: 'fl-item' },
        h('div', { class: 'fl-item-t' }, it.t),
        h('div', { class: 'fl-item-b' }, it.b, it.fix ? h('strong', null, it.fix) : null),
        it.log && it.log.length ? h('ul', { class: 'fl-rej' }, it.log.map(function (x) {
          return h('li', null, h('span', { class: 'tag ' + (x.k === 'bo' ? 'tag-ai' : 'tag-noai') }, AC.STRATEGIES[x.k].short + ' · plate ' + x.r.plate), ' ', x.r.reasons[0]);
        })) : null));
    });
  }
  function dist(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += (a[i] - b[i]) * (a[i] - b[i]); return s; }

  AC.registerSection({
    num: 5, id: 'failure', title: 'Production: trade-offs and failure',
    kicker: 'Break it on purpose, and say what we would do about it',
    build: build,
    leave: function () { AC.tip.hide(); },
    reset: function () { st = fresh(); render(); }
  });
})(window.AC);
