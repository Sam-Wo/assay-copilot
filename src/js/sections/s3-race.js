/* Section 3: the strategy race. OFAT vs DoE vs BO on the same hidden surface and seed.
 * Two assay types share everything here: biochemical (96-well, ~1 day per plate) and cell-based
 * (384-well, 3-4 days per plate, viability readout, optional guard rail).
 * Keys while this section is showing: Space or N = run next plate, E = run to completion,
 * C = switch assay type, G = guard rail (cell-based only). */
(function (AC) {
  'use strict';
  var h = AC.h;
  var DEFAULT_SEED = AC.DEFAULT_SEED || 111; // seed 111: a clean textbook race (see tests/engine.test.mjs)
  // Each assay type has its own default seed, chosen by tests/seedsearch-cell.mjs for cells: the
  // typical story (Z'-only BO walks into cell death on plate 3; with the guard rail BO qualifies first).
  var TYPE_SEED = { biochem: DEFAULT_SEED, cell: (AC.ASSAY_TYPES.cell && AC.ASSAY_TYPES.cell.defaultSeed) || 130 };
  var ORDER = ['bo', 'doe', 'ofat'];

  var st, ui = {}, root, active = false;

  function fresh() {
    return { seed: DEFAULT_SEED, seeds: { biochem: TYPE_SEED.biochem, cell: TYPE_SEED.cell }, use: { ofat: true, doe: true, bo: true }, laneView: 'bo', gpK: null, race: null, type: 'biochem', guard: false };
  }
  function newRace() {
    var keys = ['ofat', 'doe', 'bo'].filter(function (k) { return st.use[k]; });
    st.race = AC.createRace({ seed: st.seed, strategies: keys, type: st.type, guard: st.type === 'cell' && st.guard });
    if (!st.use[st.laneView]) st.laneView = keys[keys.length - 1] || 'bo';
    st.gpK = null;
  }

  function step() { if (!st.race.done) { st.race.step(); st.gpK = null; render(); } releaseFocus(); }
  function runAll() { st.race.runToEnd(); st.gpK = null; render(); releaseFocus(); }
  // After a click, drop focus from the (possibly now disabled) button so Space/N/arrows keep working.
  function setType(t) { if (st.type === t) return; st.seeds[st.type] = st.seed; st.type = t; st.seed = st.seeds[t]; newRace(); render(); releaseFocus(); }
  // Guard rail: re-run the race to the same number of plates, so the effect is visible in place.
  function setGuard(on) {
    var n = Math.max.apply(null, Object.keys(st.race.lanes).map(function (k) { return st.race.lanes[k].plates.length; }));
    st.guard = on; newRace();
    for (var i = 0; i < n && !st.race.done; i++) st.race.step();
    render(); releaseFocus();
  }
  function releaseFocus() { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); }

  function build(el) {
    root = el;
    st = fresh();

    ui.seed = h('input', { type: 'number', value: st.seed, min: 1, max: 99999, class: 'seed-input', 'aria-label': 'Seed',
      onChange: function () { st.seed = Math.max(1, parseInt(ui.seed.value, 10) || DEFAULT_SEED); newRace(); render(); } });
    ui.chips = ['ofat', 'doe', 'bo'].map(function (k) {
      var cb = h('input', { type: 'checkbox', checked: true, onChange: function () {
        st.use[k] = cb.checked;
        if (!st.use.ofat && !st.use.doe && !st.use.bo) { st.use[k] = true; cb.checked = true; }
        newRace(); render();
      } });
      return { key: k, cb: cb, el: h('label', { class: 'toggle chip' }, cb, h('span', { class: 'swatch', style: { background: AC.charts.COLOR[k] } }), AC.STRATEGIES[k].short) };
    });
    ui.next = h('button', { class: 'btn', onClick: step, title: 'Space or N' }, 'Run next plate');
    ui.all = h('button', { class: 'btn btn-ghost', onClick: runAll, title: 'E' }, 'Run to completion');
    ui.counter = h('span', { class: 'race-counter num' });
    ui.assaySeg = h('div', { class: 'seg assay-seg', role: 'group', 'aria-label': 'Assay type' });
    ui.guard = h('input', { type: 'checkbox', onChange: function () { setGuard(ui.guard.checked); } });
    ui.guardWrap = h('label', { class: 'toggle chip', title: 'G' }, ui.guard, 'Guard rail: viability ≥ 80%');
    ui.typeSep = h('span', { class: 'tb-sep' });

    var toolbar = h('div', { class: 'toolbar race-toolbar' },
      ui.assaySeg, ui.guardWrap,
      h('span', { class: 'tb-sep' }),
      ui.chips.map(function (c) { return c.el; }),
      h('span', { class: 'tb-sep' }),
      h('label', { class: 'tb-label' }, 'Seed ', ui.seed),
      h('span', { class: 'tb-sep' }),
      ui.next, ui.all, ui.counter);

    ui.chart = h('div', { class: 'race-chart-wrap' });
    ui.score = h('div');
    ui.plateHead = h('div', { class: 'card-head' });
    ui.plate = h('div', { class: 'plate-wrap' });
    ui.plateInfo = h('div', { class: 'plate-info' });
    ui.gpHead = h('div', { class: 'card-head' });
    ui.gp = h('div');

    ui.chartSub = h('span', { class: 'muted small' });
    ui.evidence = h('div', { class: 'cell-note' });
    var left = h('div', { class: 'race-left' },
      h('div', { class: 'card race-card' },
        h('div', { class: 'card-head' }, ui.chartTitle = h('h3', null, 'Best condition so far, confirmed'), ui.chartSub),
        ui.chart),
      ui.score, ui.evidence);
    var right = h('div', { class: 'race-right' },
      h('div', { class: 'card' }, ui.plateHead, h('div', { class: 'plate-row' }, ui.plate, ui.plateInfo), ui.plateLegend = h('div')),
      h('div', { class: 'card gp-card' }, ui.gpHead, ui.gp));

    el.appendChild(h('div', { class: 'race' }, toolbar, h('div', { class: 'race-grid' }, left, right)));
    // Dev aid (harmless): ?assay=cell and ?guard=1 start in cell mode / with the guard rail.
    if (/[?&]assay=cell/.test(location.search)) { st.type = 'cell'; st.seed = st.seeds.cell; }
    if (/[?&]guard=1/.test(location.search)) st.guard = true;
    newRace();
    // Dev aid (harmless): ?steps=2 runs two plates at startup, ?steps=all runs to completion.
    var m = /[?&]steps=(\w+)/.exec(location.search);
    if (m) { if (m[1] === 'all') st.race.runToEnd(); else for (var i = 0; i < +m[1]; i++) st.race.step(); }
    render();

    document.addEventListener('keydown', function (e) {
      if (!active || e.altKey || e.ctrlKey || e.metaKey) return;
      var t = e.target, tag = t && t.tagName ? t.tagName.toLowerCase() : '';
      if (tag === 'input' && (t.type === 'number' || t.type === 'text' || t.type === 'range')) return;
      // Space on a focused button/checkbox is that control's own click: don't also run a plate.
      if (e.key === ' ' && (tag === 'button' || tag === 'input' || tag === 'select')) return;
      if (e.key === ' ' || e.key === 'n' || e.key === 'N') { e.preventDefault(); step(); }
      else if (e.key === 'e' || e.key === 'E') { e.preventDefault(); runAll(); }
      else if (e.key === 'c' || e.key === 'C') { e.preventDefault(); setType(st.type === 'cell' ? 'biochem' : 'cell'); }
      else if ((e.key === 'g' || e.key === 'G') && st.type === 'cell') { e.preventDefault(); setGuard(!st.guard); }
    });
  }

  function laneTabs() {
    return h('div', { class: 'seg' }, ORDER.filter(function (k) { return st.race.lanes[k]; }).map(function (k) {
      return h('button', { class: 'seg-btn' + (st.laneView === k ? ' on' : ''), onClick: function () { st.laneView = k; render(); } },
        h('span', { class: 'swatch', style: { background: AC.charts.COLOR[k] } }), AC.STRATEGIES[k].short);
    }));
  }

  function render() {
    var race = st.race, lanes = race.lanes, def = race.assay.def, sp = def.space, isCell = def.key === 'cell';
    var maxPlates = race.options.maxPlates;
    AC.clear(ui.assaySeg);
    [['biochem', 'Biochemical'], ['cell', 'Cell-based']].forEach(function (t) {
      ui.assaySeg.appendChild(h('button', { class: 'seg-btn' + (st.type === t[0] ? ' on' : ''), title: 'C', 'aria-pressed': String(st.type === t[0]),
        onClick: function () { setType(t[0]); } }, t[1]));
    });
    ui.guardWrap.style.display = isCell ? '' : 'none';
    ui.guard.checked = !!st.guard;
    ui.chartTitle.textContent = isCell ? (st.guard ? 'Best condition so far: Z′ with a viability guard rail' : 'Best condition so far: optimising Z′ alone') : 'Best condition so far, confirmed';
    ui.chartSub.textContent = isCell
      ? 'Budget ' + maxPlates + ' plates; lanes keep optimising after qualifying. Line: best confirmed pick (true Z′). Green dashes: Z′ ≥ 0.5.'
      : 'Same simulated assay for all three. Plotted: the true Z′ of each strategy’s pick, as a confirmation plate would measure it.';
    renderEvidence(isCell);
    // The subtitle says what is being optimised: which assay, and that the search is six-dimensional.
    var kick = root.closest('section') && root.closest('section').querySelector('.kicker');
    if (kick) {
      AC.clear(kick);
      kick.appendChild(h('span', null, 'Simulated ', h('strong', null, isCell ? 'cell-based reporter assay' : 'biochemical enzyme assay'),
        isCell ? ', six settings: seeding density, serum, exposure, duration, DMSO, coating. '
               : ', six interacting settings: pH, NaCl, enzyme, substrate, DTT, DMSO. ',
        'Three ways to search that 6-D space.'));
    }
    var platesDone = Math.max.apply(null, Object.keys(lanes).map(function (k) { return lanes[k].plates.length; }));
    ui.counter.textContent = race.done ? 'Finished after ' + platesDone + ' plate' + (platesDone === 1 ? '' : 's') : 'Plate ' + platesDone + ' of ' + maxPlates;
    ui.next.disabled = race.done; ui.all.disabled = race.done;
    ui.chips.forEach(function (c) { c.cb.checked = st.use[c.key]; });
    ui.seed.value = st.seed;

    AC.clear(ui.chart).appendChild(AC.charts.race(race, { width: 880, height: 350 }));
    var sb = AC.charts.scoreboard(race);
    ui.score.replaceWith(sb); ui.score = sb;

    // Plate view for the selected lane
    var lane = lanes[st.laneView];
    var plate = lane.plates[lane.plates.length - 1] || null;
    AC.clear(ui.plateHead).appendChild(h('h3', null, plate ? 'Plate ' + plate.index : 'The plate'));
    ui.plateHead.appendChild(laneTabs());
    AC.clear(ui.plate);
    ui.plate.appendChild(AC.charts.plate(plate, isCell ? { cell: 16, format: 384 } : { cell: 28 }));
    AC.clear(ui.plateLegend).appendChild(AC.charts.plateLegend(isCell ? { format: 384 } : { edgeRing: race.options.useEdgeRing }));
    AC.clear(ui.plateInfo);
    ui.plateInfo.appendChild(h('div', { class: 'pi-block' },
      h('div', { class: 'pi-label' }, AC.STRATEGIES[lane.key].label, ' ',
        h('span', { class: 'tag ' + (lane.info.isAI ? 'tag-ai' : 'tag-noai') }, lane.info.isAI ? 'ML' : 'Not ML')),
      h('div', { class: 'pi-phase' }, plate ? plate.phase : phaseHint(lane.key, def)),
      plate && isCell ? h('div', { class: 'pi-phase muted', title: 'Reference-condition controls on every plate bridge it back to plate 1' },
        'Day ' + plate.day + ' · passage +' + plate.passage + ' · bridged ×' + AC.fmt(plate.bridge, 2)) : null,
      plate && isCell ? edgeLine(plate) : null));
    var inc = lane.incumbent[lane.incumbent.length - 1];
    if (inc) {
      ui.plateInfo.appendChild(h('div', { class: 'pi-block' },
        h('div', { class: 'pi-label' }, 'Current pick'),
        isCell
          ? h('div', { class: 'pi-cond-line num' }, sp.params.map(function (p, i) {
              return sp.formatShort(i, inc.real[p.key]) + (p.key === 'exposure' ? ' exposure' : p.key === 'duration' ? ' assay' : p.key === 'DMSO' ? ' DMSO' : '');
            }).join(' · '))
          : h('div', { class: 'pi-cond' }, sp.params.map(function (p, i) { return h('div', { class: 'num' }, sp.formatValue(i, inc.real[p.key])); })),
        h('div', { class: 'pi-z' }, 'Confirmed Z′ ', h('strong', { class: 'num' }, AC.fmt(inc.zTrue, 2)), ' ',
          inc.meaningless
            ? h('span', { class: 'pill bad' }, 'viability ' + Math.round(inc.viability * 100) + '%: cell death')
            : h('span', { class: 'pill ' + AC.zVerdict(inc.zTrue).key }, AC.zVerdict(inc.zTrue).label))));
    }
    if (lane.note && lane.finished && !lane.qualifiedAt && !isCell) ui.plateInfo.appendChild(h('div', { class: 'pi-note' }, lane.note));
    if (lane.key === 'doe' && lane.analysis && lane.analysis.effects) ui.plateInfo.appendChild(doeEffects(lane.analysis));

    renderGP();
  }

  function phaseHint(k, def) {
    return k === 'ofat' ? def.ofat.note
      : k === 'doe' ? 'Plate 1: a 16-run fractional factorial screen of all six factors.'
      : 'Plate 1 is chosen from historical data (' + def.bo.historyLabel + ', warm start).';
  }

  // Edge effect measured on this plate. Within each condition block that touches row B or M,
  // compare its vehicle wells on that row with its inner vehicle wells: same condition, same
  // column span, so position is the only difference. The vehicle reference wells count as one more block.
  function edgeStats(plate) {
    var groups = {};
    plate.wells.forEach(function (w) {
      var key = w.kind === 'pos' ? 'c' + w.cond : w.kind === 'refPos' ? 'ref' : null;
      if (key == null) return;
      var g = groups[key] || (groups[key] = { edge: [], inner: [] });
      (w.row === 1 || w.row === 14 ? g.edge : g.inner).push(w.signal);
    });
    var m = function (x) { return x.reduce(function (p, q) { return p + q; }, 0) / x.length; };
    var logs = [], n = 0;
    Object.keys(groups).forEach(function (k) {
      var g = groups[k];
      if (g.edge.length && g.inner.length && m(g.inner) > 0) { logs.push(Math.log(m(g.edge) / m(g.inner))); n += g.edge.length; }
    });
    return logs.length ? { d: Math.exp(m(logs)) - 1, n: n } : null;
  }
  function edgeLine(plate) {
    var e = edgeStats(plate);
    if (!e) return null;
    return h('div', { class: 'pi-phase muted', title: 'Vehicle wells on rows B and M vs inner vehicle wells of the same condition (' + e.n + ' edge wells)' },
      'Edge rows B, M: ' + (e.d >= 0 ? '+' : '−') + Math.abs(Math.round(e.d * 100)) + '% signal vs inner');
  }
  AC._edgeStats = edgeStats;

  // Published evidence, shown under the scoreboard. Verified against the primary papers.
  function renderEvidence(isCell) {
    AC.clear(ui.evidence);
    if (!isCell) return;
    ui.evidence.appendChild(h('div', null,
      h('strong', null, 'Grounding. '),
      'BO for assay conditions: on an NCATS papain assay, replayed simulations found the optimum in 11–21 trials on average, a 7–13× saving over the full sweep ',
      h('cite', null, '(Elder et al., SLAS Technology 2021)'), '. BO on real cell-culture conditions: 143 conditions in 111 days ',
      h('cite', null, '(Kanda et al., eLife 2022)'), '. Cell assays often sit at Z′ 0–0.5 ',
      h('cite', null, '(Bar & Zweifach, SLAS Discovery 2020)'), '. Rates and sizes here are illustrative, not from a real cell line.'));
  }

  function doeEffects(an) {
    // Top two main effects plus the largest interaction, so the resolution-IV aliasing is always on screen.
    var sorted = an.effects.slice().sort(function (a, b) { return Math.abs(b.estimate) - Math.abs(a.estimate); });
    var mains = sorted.filter(function (e) { return !/×/.test(e.name); }).slice(0, 2);
    var inter = sorted.filter(function (e) { return /×/.test(e.name); }).slice(0, 1);
    var eff = mains.concat(inter);
    var max = Math.max.apply(null, eff.map(function (e) { return Math.abs(e.estimate); })) || 1;
    return h('div', { class: 'pi-block' },
      h('div', { class: 'pi-label' }, 'Screen: largest effects'),
      eff.map(function (e) {
        return h('div', { class: 'eff-row' },
          h('span', { class: 'eff-name' }, e.name),
          h('span', { class: 'eff-bar' }, h('span', { style: { width: Math.round(100 * Math.abs(e.estimate) / max) + '%' } })),
          // Aliasing matters for interactions (resolution IV): show it there, not for main effects.
          /×/.test(e.name) && e.aliases && e.aliases.length ? h('span', { class: 'eff-alias muted' }, '= ' + e.aliases[0] + ' (aliased)') : null);
      }));
  }

  function renderGP() {
    var bo = st.race.lanes.bo;
    AC.clear(ui.gpHead); AC.clear(ui.gp);
    if (!bo) {
      ui.gpHead.appendChild(h('h3', null, 'Inside Bayesian optimisation'));
      ui.gp.appendChild(h('p', { class: 'muted' }, 'Tick BO above to see its model.'));
      return;
    }
    var n = bo.plates.length, k = st.gpK == null ? n : st.gpK;
    var prev = h('button', { class: 'btn btn-ghost btn-sm', disabled: k <= 0, 'aria-label': 'Earlier round', onClick: function () { st.gpK = Math.max(0, k - 1); renderGP(); } }, '‹');
    var next = h('button', { class: 'btn btn-ghost btn-sm', disabled: k >= n, 'aria-label': 'Later round', onClick: function () { st.gpK = Math.min(n, k + 1); renderGP(); } }, '›');
    ui.gpHead.appendChild(h('h3', null, 'Inside BO: the model ', k === 0 ? 'before plate 1' : 'after plate ' + k));
    ui.gpHead.appendChild(h('div', { class: 'gp-step' }, prev, h('span', { class: 'num' }, 'round ' + k + ' / ' + n), next));
    var latest = bo.incumbent.length ? bo.incumbent[bo.incumbent.length - 1].u : bo.model(0).incumbentU;
    var def = st.race.assay.def;
    ui.gp.appendChild(AC.charts.gpSlice(bo, k, { size: def.key === 'cell' ? 160 : 190, compact: def.key === 'cell', n: 40, fixedU: latest, space: def.space, historyLabel: def.bo.historyLabel }));
    // (The warm start is named in the slice legend: "24 historical results, same enzyme class".)
  }

  AC.registerSection({
    num: 3, id: 'race', title: 'The optimisation loop',
    kicker: 'Three ways to choose the next plate, on the same simulated assay',
    build: build,
    enter: function () { active = true; },
    leave: function () { active = false; AC.tip.hide(); },
    reset: function () { var t = st.type; st = fresh(); st.type = t; st.seed = st.seeds[t]; ui.chips.forEach(function (c) { c.cb.checked = true; }); newRace(); render(); }
  });
})(window.AC);
