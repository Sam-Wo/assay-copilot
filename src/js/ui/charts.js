/* Shared chart components for the race (section 3) and failure modes (section 5).
 * Hand-rolled SVG/canvas; every SVG is drawn at 1:1 (width/height == viewBox) so text is never scaled below 14px.
 *   AC.charts.race(race, opts)         -> confirmed Z' vs plate, one line per strategy, direct labels
 *   AC.charts.scoreboard(race, opts)   -> plates-to-qualify tiles
 *   AC.charts.plate(plate, opts)       -> 96-well grid of one plate (conditions, controls, empty ring)
 *   AC.charts.gpSlice(lane, k, opts)   -> BO posterior mean + uncertainty over a 2D slice after k plates
 */
(function (AC) {
  'use strict';
  var h = AC.h, s = AC.s;
  var C = AC.charts = {};
  var ORDER = ['bo', 'doe', 'ofat'];
  var COLOR = { bo: '#257de0', doe: '#f47230', ofat: '#00a383' };
  C.COLOR = COLOR;

  // Sequential blue ramp (dataviz reference, steps 100..700), light = low.
  var BLUE = ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'];
  function hex2rgb(x) { return [parseInt(x.slice(1, 3), 16), parseInt(x.slice(3, 5), 16), parseInt(x.slice(5, 7), 16)]; }
  var BLUE_RGB = BLUE.map(hex2rgb);
  function ramp(stops, t) {
    t = Math.max(0, Math.min(1, t)) * (stops.length - 1);
    var i = Math.min(stops.length - 2, Math.floor(t)), f = t - i, a = stops[i], b = stops[i + 1];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  }
  function rgbStr(c) { return 'rgb(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ')'; }
  C.zColor = function (z) { return rgbStr(ramp(BLUE_RGB, (z - Z_LO) / (Z_HI - Z_LO))); };
  var Z_LO = -0.2, Z_HI = 0.85;
  // Uncertainty "fog": white (certain) -> dark grey (uncertain)
  var FOG = [[255, 255, 255], [214, 218, 224], [150, 157, 168], [86, 92, 102]];

  function lanesOf(race) { return ORDER.filter(function (k) { return race.lanes[k]; }).map(function (k) { return race.lanes[k]; }); }

  // Assay definition of a race (biochem when absent) and its parameter space.
  function defOf(race) { return (race && race.assay && race.assay.def) || AC.ASSAY_TYPES.biochem; }
  C.defOf = defOf;
  function condTip(title, u, extra, sp) {
    sp = sp || AC.ASSAY_TYPES.biochem.space;
    var r = sp.toReal(u);
    return h('div', null,
      h('div', { style: { fontWeight: 650, marginBottom: '4px' } }, title),
      sp.params.map(function (p, i) { return h('div', { class: 'num' }, sp.formatValue(i, r[p.key])); }),
      extra || null);
  }
  C.condTip = condTip;
  var BAD = '#b3261e'; // status colour for "dead cells": always paired with a ✕ and a text label

  // ------------------------------------------------------------------ race chart
  C.race = function (race, opts) {
    opts = opts || {};
    var W = opts.width || 860, H = opts.height || 420;
    var M = { l: 64, r: 150, t: 18, b: 58 };
    var maxP = race.options.maxPlates;
    var lanes = lanesOf(race), def = defOf(race), sp = def.space, isCell = def.key === 'cell';
    var ghost = opts.ghost ? lanesOf(opts.ghost) : [];
    var vals = [0.5, race.assay.optima.global.z].concat(race.assay.optima.toxic ? [race.assay.optima.toxic.z] : []);
    lanes.concat(ghost).forEach(function (l) { vals = vals.concat(l.best); });
    var ylo = Math.min(-0.1, Math.floor((Math.min.apply(null, vals) - 0.05) * 10) / 10);
    var yhi = Math.max(0.9, Math.ceil((Math.max.apply(null, vals) + 0.05) * 10) / 10);
    var x = AC.scale([0.6, maxP + 0.4], [M.l, W - M.r]);
    var y = AC.scale([ylo, yhi], [H - M.b, M.t]);
    var svg = s('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, class: 'race-chart', role: 'img',
      'aria-label': 'Confirmed Z prime of each strategy\'s best condition, by plate' });

    // qualified band
    svg.appendChild(s('rect', { x: M.l, y: y(yhi), width: W - M.r - M.l, height: y(0.5) - y(yhi), fill: '#f1f8f2' }));
    // axes
    AC.ticks(ylo, yhi, 6).forEach(function (t) {
      svg.appendChild(s('line', { x1: M.l - 6, x2: M.l, y1: y(t), y2: y(t), class: 'axis-line' }));
      svg.appendChild(s('text', { x: M.l - 10, y: y(t) + 5, 'text-anchor': 'end', class: 'num' }, AC.fmt(t, 1)));
    });
    svg.appendChild(s('line', { x1: M.l, x2: M.l, y1: M.t, y2: H - M.b, class: 'axis-line' }));
    svg.appendChild(s('line', { x1: M.l, x2: W - M.r, y1: H - M.b, y2: H - M.b, class: 'axis-line' }));
    for (var p = 1; p <= maxP; p++) {
      svg.appendChild(s('text', { x: x(p), y: H - M.b + 22, 'text-anchor': 'middle', class: 'num' }, String(p)));
    }
    svg.appendChild(s('text', { x: (M.l + W - M.r) / 2, y: H - 10, 'text-anchor': 'middle' },
      isCell ? 'Plate number (16 conditions per 384-well plate; 3–4 days each, as cells must grow)' : 'Plate number (each plate = 16 conditions, ~1 day)'));
    svg.appendChild(s('text', { x: 16, y: (M.t + H - M.b) / 2, transform: 'rotate(-90 16 ' + (M.t + H - M.b) / 2 + ')', 'text-anchor': 'middle' }, 'Confirmed Z′ of best condition'));

    // reference lines
    function ref(val, label, cls, dash, below, left) {
      svg.appendChild(s('line', { x1: M.l, x2: W - M.r, y1: y(val), y2: y(val), stroke: cls, 'stroke-width': 1.5, 'stroke-dasharray': dash }));
      svg.appendChild(s('text', { x: left ? M.l + 8 : W - M.r - 8, y: below ? y(val) + 19 : y(val) - 7, 'text-anchor': left ? 'start' : 'end', class: 'lbl-ref' }, label));
    }
    // Cell mode: the lanes end near 0.5, so this label is named in the chart subtitle instead.
    ref(0.5, isCell ? '' : 'Qualified: Z′ ≥ 0.5', '#0aac23', '6 4');
    if (opts.showOptima !== false && isCell) {
      var tx = race.assay.optima.toxic.z, gv = race.assay.optima.global.z;
      // Labels on the left: the lanes' end labels sit on the right, near these lines.
      ref(tx, 'Best Z′ if the cells die (not a real assay): ' + AC.fmt(tx, 2), BAD, '2 4', false, true);
      if (Math.abs(gv - 0.5) > 0.05) ref(gv, 'Best real (viable) assay: ' + AC.fmt(gv, 2), '#b8bec8', '2 4', false, true);
    } else if (opts.showOptima !== false) {
      var g = race.assay.optima.global.z, lo = race.assay.optima.local.z;
      if (Math.abs(g - 0.5) > 0.05) ref(g, 'Best achievable on this surface: ' + AC.fmt(g, 2), '#b8bec8', '2 4');
      // Label goes below its line when it sits just under the 0.5 line, so the two labels never collide.
      if (Math.abs(lo - 0.5) > 0.03 && Math.abs(lo - g) > 0.05) ref(lo, 'Local optimum (the trap): ' + AC.fmt(lo, 2), '#b8bec8', '2 4', lo < 0.5 && lo > 0.38);
    }

    // ghost (baseline) lines
    ghost.forEach(function (l) {
      if (!l.best.length) return;
      var d = l.best.map(function (v, i) { return (i ? 'L' : 'M') + x(i + 1) + ' ' + y(v); }).join(' ');
      svg.appendChild(s('path', { d: d, fill: 'none', stroke: COLOR[l.key], 'stroke-opacity': 0.35, 'stroke-width': 2, 'stroke-dasharray': '4 4' }));
    });

    // series
    var endLabels = [];
    lanes.forEach(function (l) {
      var col = COLOR[l.key];
      if (!l.best.length) return;
      var d = l.best.map(function (v, i) { return (i ? 'L' : 'M') + x(i + 1) + ' ' + y(v); }).join(' ');
      svg.appendChild(s('path', { d: d, fill: 'none', stroke: col, 'stroke-width': 2.5, 'stroke-linejoin': 'round' }));
      l.best.forEach(function (v, i) {
        var q = l.qualifiedAt === i + 1;
        var inc = l.incumbent[i], dead = inc.meaningless;
        var c = dead
          ? s('g', null, s('circle', { cx: x(i + 1), cy: y(v), r: 8, fill: '#fff', stroke: BAD, 'stroke-width': 2.5 }),
              s('path', { d: 'M' + (x(i + 1) - 4) + ' ' + (y(v) - 4) + 'l8 8m0 -8l-8 8', stroke: BAD, 'stroke-width': 2.5, 'stroke-linecap': 'round' }))
          : s('circle', { cx: x(i + 1), cy: y(v), r: q ? 8 : 5.5, fill: q ? col : '#fff', stroke: col, 'stroke-width': 2.5 });
        var hit = s('circle', { cx: x(i + 1), cy: y(v), r: 14, fill: 'transparent', style: 'cursor:default' });
        hit.addEventListener('mousemove', function (e) {
          AC.tip.show(e, condTip(l.info.short + ', after plate ' + (i + 1) + (l.days && l.days[i] != null && isCell ? ' (day ' + l.days[i] + ')' : ''), inc.u,
            h('div', { style: { marginTop: '6px' } },
              h('div', null, 'Confirmed Z′ ', h('strong', null, AC.fmt(v, 2))),
              inc.viability != null ? h('div', { style: dead ? { color: BAD, fontWeight: 650 } : null },
                'Viability ' + Math.round(inc.viability * 100) + '%' + (dead ? ' ✕ the window is cell death' : '')) : null,
              inc.zObsMean != null ? h('div', { class: 'muted' }, 'Observed on the plate: ' + AC.fmt(inc.zObsMean, 2)) : null,
              l.phases[i] ? h('div', { class: 'muted' }, l.phases[i]) : null), sp));
        });
        hit.addEventListener('mouseleave', AC.tip.hide);
        svg.appendChild(c); svg.appendChild(hit);
      });
      var last = l.best.length;
      var deadNow = l.incumbent[last - 1] && l.incumbent[last - 1].meaningless;
      endLabels.push({ key: l.key, x: x(last) + 14, y: y(l.best[last - 1]), dead: deadNow,
        text: l.info.short + '  ' + AC.fmt(l.best[last - 1], 2) + (deadNow ? '  ✕ dead' : l.qualifiedAt ? '  ✓' : '') });
    });
    // de-collide end labels (min 22px apart)
    endLabels.sort(function (a, b) { return a.y - b.y; });
    for (var i = 1; i < endLabels.length; i++) if (endLabels[i].y - endLabels[i - 1].y < 22) endLabels[i].y = endLabels[i - 1].y + 22;
    endLabels.forEach(function (e) {
      svg.appendChild(s('rect', { x: e.x - 2, y: e.y - 13, width: e.text.length * 9 + 6, height: 24, fill: '#fff', 'fill-opacity': 0.85 }));
      svg.appendChild(s('circle', { cx: e.x + 4, cy: e.y - 1, r: 5, fill: COLOR[e.key] }));
      svg.appendChild(s('text', { x: e.x + 14, y: e.y + 5, class: 'lbl-strong', style: e.dead ? 'fill:' + BAD : null }, e.text));
    });
    if (!lanes.some(function (l) { return l.best.length; })) {
      svg.appendChild(s('text', { x: (M.l + W - M.r) / 2, y: (M.t + H - M.b) / 2, 'text-anchor': 'middle', class: 'lbl-empty' }, 'Press “Run next plate” to start'));
    }
    return svg;
  };

  // ------------------------------------------------------------------ scoreboard
  C.scoreboard = function (race, opts) {
    opts = opts || {};
    var isCell = defOf(race).key === 'cell';
    return h('div', { class: 'scoreboard' }, lanesOf(race).map(function (l) {
      var started = l.best.length > 0;
      var big, sub, state;
      var lastInc = started ? l.incumbent[l.incumbent.length - 1] : null;
      if (isCell && lastInc && lastInc.meaningless) {
        big = '✕'; state = 'bad';
        sub = 'current pick kills the cells: viability ' + Math.round(lastInc.viability * 100) + '%';
      } else if (isCell && l.qualifiedAt) {
        big = String(l.qualifiedDay); state = 'good';
        sub = 'days to a qualified assay (plate ' + l.qualifiedAt + ')' + (l.finished ? '' : ', still optimising');
      } else if (isCell && l.finished) {
        big = '✕'; state = 'bad'; sub = 'no viable assay in ' + l.plates.length + ' plates (' + l.day + ' days)';
      } else if (isCell && started) {
        big = '…'; state = 'run'; sub = 'running: plate ' + l.plates.length + ', day ' + l.day;
      } else if (l.qualifiedAt) { big = String(l.qualifiedAt); sub = l.qualifiedAt === 1 ? 'plate to qualify' : 'plates to qualify'; state = 'good'; }
      else if (l.finished) { big = '✕'; sub = 'not qualified in ' + l.plates.length + ' plates'; state = 'bad'; }
      else if (started) { big = '…'; sub = 'running, plate ' + l.plates.length; state = 'run'; }
      else { big = '–'; sub = 'not started'; state = 'idle'; }
      var bestNow = started ? l.best[l.best.length - 1] : null;
      return h('div', { class: 'score score-' + state, 'data-lane': l.key },
        h('div', { class: 'score-head' },
          h('span', { class: 'swatch', style: { background: COLOR[l.key] } }),
          h('span', { class: 'score-name' }, l.info.short === 'BO' ? 'Bayesian opt.' : l.info.short === 'DoE' ? 'Design of exp.' : 'One factor at a time'),
          h('span', { class: 'tag ' + (l.info.isAI ? 'tag-ai' : 'tag-noai') }, l.info.isAI ? 'ML' : 'Not ML')),
        h('div', { class: 'score-main' },
          h('span', { class: 'score-big num' }, big),
          h('span', { class: 'score-sub' }, sub)),
        h('div', { class: 'score-foot muted' },
          started ? [isCell ? 'Pick: Z′ ' : 'Best confirmed Z′ ', h('strong', { class: 'num' }, AC.fmt(bestNow, 2)),
            isCell && lastInc ? ' · viability ' + Math.round(lastInc.viability * 100) + '%' : ''] : ' '));
    }));
  };

  // ------------------------------------------------------------------ 384-well cell plate
  // Coloured by RAW well signal (not by condition Z'), so the plate looks like the reader output:
  // the edge gradient, the dead inhibitor wells and each condition's window are all visible.
  function plate384(plate, opts) {
    var cell = opts.cell || 17, lab = 22, top = 22, sp = AC.ASSAY_TYPES.cell.space;
    var W = lab + 24 * cell + 4, H = top + 16 * cell + 4, ROWS = 'ABCDEFGHIJKLMNOP';
    var svg = s('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, class: 'plate-grid', role: 'img', 'aria-label': '384-well plate, raw signal' });
    for (var c = 0; c < 24; c += 2) svg.appendChild(s('text', { x: lab + c * cell + cell / 2, y: 16, 'text-anchor': 'middle', class: 'num' }, String(c + 1)));
    for (var r = 0; r < 16; r += 2) svg.appendChild(s('text', { x: 8, y: top + r * cell + cell / 2 + 5, 'text-anchor': 'middle' }, ROWS[r]));
    if (!plate) {
      for (r = 0; r < 16; r++) for (c = 0; c < 24; c++) svg.appendChild(s('rect', { x: lab + c * cell + 1.5, y: top + r * cell + 1.5, width: cell - 3, height: cell - 3, rx: 2, fill: '#fff', stroke: '#e4e7ec' }));
      return svg;
    }
    var bg = plate.controls.bgMean, hi = 0;
    plate.wells.forEach(function (w) { if ((w.kind === 'pos' || w.kind === 'refPos') && w.signal > hi) hi = w.signal; });
    var boxes = {};
    plate.wells.forEach(function (w) {
      var x0 = lab + w.col * cell, y0 = top + w.row * cell, fill, stroke = 'none', sw = 0, dash = null;
      if (w.kind === 'empty') { fill = '#fff'; stroke = '#c9ced6'; sw = 1; dash = '2 2'; }
      else if (w.kind === 'bg') { fill = '#eceef1'; }
      else {
        fill = rgbStr(ramp(BLUE_RGB, (w.signal - bg) / Math.max(1, hi - bg)));
        if (w.kind === 'refPos' || w.kind === 'refNeg') { stroke = '#191919'; sw = 1.2; }
      }
      if (w.cond != null) {
        var b = boxes[w.cond] || (boxes[w.cond] = { x0: 1e9, y0: 1e9, x1: 0, y1: 0 });
        b.x0 = Math.min(b.x0, x0); b.y0 = Math.min(b.y0, y0); b.x1 = Math.max(b.x1, x0 + cell); b.y1 = Math.max(b.y1, y0 + cell);
      }
      var rect = s('rect', { x: x0 + 1.5, y: y0 + 1.5, width: cell - 3, height: cell - 3, rx: 2, fill: fill, stroke: stroke, 'stroke-width': sw, 'stroke-dasharray': dash });
      rect.addEventListener('mousemove', function (e) {
        var kindTxt = w.kind === 'empty' ? 'empty (outer ring left unused)' : w.kind === 'bg' ? 'no-cell background' :
          w.kind === 'refPos' ? 'reference-condition control: vehicle' : w.kind === 'refNeg' ? 'reference-condition control: inhibitor' :
          'condition ' + (w.cond + 1) + ', ' + (w.kind === 'pos' ? 'vehicle' : 'reference inhibitor');
        var lines = [h('div', { class: 'num muted' }, w.signal != null ? 'Luminescence ' + Math.round(w.signal).toLocaleString('en-GB') + ' RLU' : '')];
        if (w.ring === 1) lines.push(h('div', { style: { color: '#8a5a00', fontWeight: 600 } }, 'Second ring: reads low (evaporation, thermal gradient)'));
        if (w.cond == null) return AC.tip.show(e, h('div', null, h('strong', null, w.id + ' · ' + kindTxt), lines));
        var cd = plate.conditions[w.cond];
        AC.tip.show(e, condTip(w.id + ' · ' + kindTxt, cd.u, h('div', { style: { marginTop: '6px' } },
          h('div', null, 'Observed Z′ ', h('strong', null, AC.fmt(cd.zObs, 2)), '  ·  true ', AC.fmt(cd.zTrue, 2)),
          h('div', { style: cd.viabTrue < 0.8 ? { color: BAD, fontWeight: 650 } : null }, 'Viability (inhibitor vs vehicle) ' + Math.round(cd.viabObs * 100) + '%' + (cd.viabTrue < 0.8 ? ' ✕' : '')),
          lines), sp));
      });
      rect.addEventListener('mouseleave', AC.tip.hide);
      svg.appendChild(rect);
    });
    Object.keys(boxes).forEach(function (k) {
      var b = boxes[k], cd = plate.conditions[k], dead = cd.viabTrue < 0.8;
      svg.appendChild(s('rect', { x: b.x0 + 0.5, y: b.y0 + 0.5, width: b.x1 - b.x0 - 1, height: b.y1 - b.y0 - 1, fill: 'none',
        stroke: dead ? BAD : '#191919', 'stroke-width': dead ? 2 : 1, 'pointer-events': 'none', rx: 3 }));
    });
    return svg;
  }

  // ------------------------------------------------------------------ 96-well plate
  C.plate = function (plate, opts) {
    opts = opts || {};
    if ((plate && plate.layout === 'cell384') || opts.format === 384) return plate384(plate, opts);
    var cell = opts.cell || 34, lab = 26, rWell = cell / 2 - 3;
    var W = lab + 12 * cell + 4, H = lab + 8 * cell + 4;
    var svg = s('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, class: 'plate-grid', role: 'img', 'aria-label': '96-well plate layout' });
    var rows = 'ABCDEFGH';
    for (var c = 0; c < 12; c++) svg.appendChild(s('text', { x: lab + c * cell + cell / 2, y: 18, 'text-anchor': 'middle' }, String(c + 1)));
    for (var r = 0; r < 8; r++) svg.appendChild(s('text', { x: 10, y: lab + r * cell + cell / 2 + 5, 'text-anchor': 'middle' }, rows[r]));
    if (!plate) {
      for (r = 0; r < 8; r++) for (c = 0; c < 12; c++) svg.appendChild(s('circle', { cx: lab + c * cell + cell / 2, cy: lab + r * cell + cell / 2, r: rWell, fill: '#fff', stroke: '#e4e7ec', 'stroke-width': 1.5 }));
      return svg;
    }
    plate.wells.forEach(function (w) {
      var cx = lab + w.col * cell + cell / 2, cy = lab + w.row * cell + cell / 2;
      var g = s('g', null), fill, stroke = 'none', txt = '', txtFill = '#fff', dash = null, sw = 0;
      var cond = w.kind === 'cond' ? plate.conditions[w.cond] : null;
      if (w.kind === 'empty') { fill = '#fff'; stroke = '#c9ced6'; dash = '3 3'; sw = 1.5; }
      else if (w.kind === 'neg') { fill = '#9aa3ae'; txt = '−'; }
      else if (w.kind === 'pos') { fill = '#191919'; txt = '+'; }
      else {
        fill = C.zColor(cond.zObs); txt = String(w.cond + 1);
        txtFill = (cond.zObs - Z_LO) / (Z_HI - Z_LO) > 0.45 ? '#fff' : '#191919';
        if (cond.onEdge) { stroke = '#d97706'; sw = 3; }
      }
      g.appendChild(s('circle', { cx: cx, cy: cy, r: rWell, fill: fill, stroke: stroke, 'stroke-width': sw, 'stroke-dasharray': dash }));
      if (txt) g.appendChild(s('text', { x: cx, y: cy + 5, 'text-anchor': 'middle', class: 'well-txt', style: 'fill:' + txtFill }, txt));
      g.addEventListener('mousemove', function (e) {
        var title = w.id + ' · ' + (w.kind === 'empty' ? 'empty (edge ring left unused)' : w.kind === 'neg' ? 'negative control (no enzyme)' : w.kind === 'pos' ? 'positive reference (standard buffer)' : 'condition ' + (w.cond + 1) + ', replicate ' + ((w.rep || 0) + 1));
        if (!cond) return AC.tip.show(e, h('div', null, h('strong', null, title), w.signal != null ? h('div', { class: 'num muted' }, 'Signal ' + Math.round(w.signal) + ' RFU') : null));
        AC.tip.show(e, condTip(title, cond.u, h('div', { style: { marginTop: '6px' } },
          h('div', null, 'Observed Z′ ', h('strong', null, AC.fmt(cond.zObs, 2)), '  ·  true ', AC.fmt(cond.zTrue, 2)),
          cond.onEdge ? h('div', { style: { color: '#8a5a00', fontWeight: 600 } }, 'On the edge ring: evaporation inflates its signal') : null,
          w.signal != null ? h('div', { class: 'num muted' }, 'This well: ' + Math.round(w.signal) + ' RFU') : null)));
      });
      g.addEventListener('mouseleave', AC.tip.hide);
      svg.appendChild(g);
    });
    return svg;
  };

  C.plateLegend = function (opts) {
    opts = opts || {};
    var grad = 'linear-gradient(90deg,' + BLUE.join(',') + ')';
    if (opts.format === 384) {
      return h('div', { class: 'plate-legend' },
        h('span', { class: 'lg-item' }, h('span', { class: 'lg-grad', style: { background: grad } }), 'raw signal'),
        h('span', { class: 'lg-item' }, h('span', { class: 'lg-sq', style: { border: '1.5px solid #191919' } }), 'condition: 6 vehicle + 6 inhibitor'),
        h('span', { class: 'lg-item' }, h('span', { class: 'lg-sq', style: { border: '2px solid ' + BAD } }), '✕ viability < 80%'),
        h('span', { class: 'lg-item' }, h('span', { class: 'lg-sq', style: { background: '#eceef1' } }), 'no cells'),
        h('span', { class: 'lg-item' }, h('span', { class: 'lg-sq', style: { border: '1.5px dashed #c9ced6' } }), 'empty ring'));
    }
    return h('div', { class: 'plate-legend' },
      h('span', { class: 'lg-item' }, h('span', { class: 'lg-grad', style: { background: grad } }), 'condition, by observed Z′ (', AC.fmt(Z_LO, 1), ' → ', AC.fmt(Z_HI, 2), ')'),
      h('span', { class: 'lg-item' }, h('span', { class: 'lg-dot', style: { background: '#191919' } }), '+ reference'),
      h('span', { class: 'lg-item' }, h('span', { class: 'lg-dot', style: { background: '#9aa3ae' } }), '− no enzyme'),
      opts.edgeRing
        ? h('span', { class: 'lg-item' }, h('span', { class: 'lg-dot', style: { background: '#fff', border: '3px solid #d97706' } }), 'condition on the edge')
        : h('span', { class: 'lg-item' }, h('span', { class: 'lg-dot', style: { background: '#fff', border: '1.5px dashed #c9ced6' } }), 'empty: edge ring'));
  };

  // ------------------------------------------------------------------ GP slice
  // Two maps over the slice dims: posterior mean of Z' (blue) and posterior SD ("fog").
  C.gpSlice = function (lane, k, opts) {
    opts = opts || {};
    var size = opts.size || 250, n = opts.n || 40;
    // Draw every round through the same plane (opts.fixedU: usually the latest incumbent), so rounds compare.
    var model = lane.model(k), fixedU = opts.fixedU || model.slice.fixed, grid = model.grid(n, fixedU), dims = grid.dims;
    var M_LO = -0.6; // the GP mean is unbounded below; clamp the colour scale
    var sp = opts.space || AC.ASSAY_TYPES.biochem.space, P = sp.params;
    function axNum(d, v) { return P[d].thousands ? Math.round(v).toLocaleString('en-GB') : v.toFixed(P[d].digits); }
    var pad = { l: 56, b: 50, t: 8, r: 8 };

    // Points observed up to plate k (and warm-start data), projected onto the slice.
    var seen = [];
    (lane.warmStartData || []).forEach(function (d) { seen.push({ u: d.u, kind: 'hist' }); });
    // Plates before k as dots; plate k itself (the batch BO chose last) as orange crosses, so the
    // batch's diversity is visible and the fog can be seen clearing around it.
    var kk = Math.min(k, lane.plates.length);
    for (var i = 0; i < kk - 1; i++) lane.plates[i].conditions.forEach(function (c) { seen.push({ u: c.u, kind: c.viabTrue != null && c.viabObs < 0.8 ? 'dead' : 'obs', plate: i + 1 }); });
    var next = kk >= 1 ? lane.plates[kk - 1].conditions.map(function (c) { return c.u; }) : [];

    function panel(kind) {
      var canvas = h('canvas', { width: n, height: n, class: 'gp-canvas', style: { width: size + 'px', height: size + 'px', left: pad.l + 'px', top: pad.t + 'px' } });
      var ctx = canvas.getContext('2d'), img = ctx.createImageData(n, n);
      var maxSd = 0.7; // model-scale SD (gSd), fixed scale so rounds are comparable: the fog must visibly clear
      for (var a = 0; a < n; a++) for (var b = 0; b < n; b++) {
        var v = kind === 'mean' ? grid.mean[a * n + b] : grid.gSd[a * n + b];
        var col = kind === 'mean' ? ramp(BLUE_RGB, (v - M_LO) / (Z_HI - M_LO)) : ramp(FOG, Math.min(1, v / maxSd));
        // Guard rail: where the viability model expects dead cells, wash the mean map out (hatched below).
        if (kind === 'mean' && grid.pViable && grid.pViable[a * n + b] < 0.5) col = [col[0] * 0.35 + 253 * 0.65, col[1] * 0.35 + 236 * 0.65, col[2] * 0.35 + 236 * 0.65];
        // dims[0] on x (column a), dims[1] on y (row from bottom)
        var px = a, py = n - 1 - b, o = (py * n + px) * 4;
        img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);

      var W = pad.l + size + pad.r, H = pad.t + size + pad.b;
      var svg = s('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, class: 'gp-overlay' });
      var sx = AC.scale([0, 1], [pad.l, pad.l + size]), sy = AC.scale([0, 1], [pad.t + size, pad.t]);
      svg.appendChild(s('rect', { x: pad.l, y: pad.t, width: size, height: size, fill: 'none', stroke: '#b8bec8' }));
      [0, 0.5, 1].forEach(function (t) {
        var rx = sp.toReal(fill(dims[0], t))[P[dims[0]].key], ry = sp.toReal(fill(dims[1], t))[P[dims[1]].key];
        svg.appendChild(s('text', { x: sx(t), y: pad.t + size + 20, 'text-anchor': t === 0 ? 'start' : t === 1 ? 'end' : 'middle', class: 'num' }, axNum(dims[0], rx)));
        svg.appendChild(s('text', { x: pad.l - 8, y: sy(t) + 5, 'text-anchor': 'end', class: 'num' }, axNum(dims[1], ry)));
      });
      svg.appendChild(s('text', { x: pad.l + size / 2, y: H - 6, 'text-anchor': 'middle' }, P[dims[0]].label + (P[dims[0]].unit ? ' (' + P[dims[0]].unit + ')' : '')));
      svg.appendChild(s('text', { x: 14, y: pad.t + size / 2, 'text-anchor': 'middle', transform: 'rotate(-90 14 ' + (pad.t + size / 2) + ')' }, P[dims[1]].label + (P[dims[1]].unit ? ' (' + P[dims[1]].unit + ')' : '')));
      seen.forEach(function (p) {
        if (p.kind === 'dead') {
          var dx = sx(p.u[dims[0]]), dy = sy(p.u[dims[1]]);
          svg.appendChild(s('path', { d: 'M' + (dx - 4) + ' ' + (dy - 4) + 'l8 8m0 -8l-8 8', stroke: BAD, 'stroke-width': 2.5, 'stroke-linecap': 'round' }));
          return;
        }
        svg.appendChild(s('circle', { cx: sx(p.u[dims[0]]), cy: sy(p.u[dims[1]]), r: p.kind === 'hist' ? 3.5 : 4.5,
          fill: p.kind === 'hist' ? '#fff' : '#191919', stroke: '#191919', 'stroke-width': 1.5, 'fill-opacity': p.kind === 'hist' ? 0.9 : 0.85 }));
      });
      next.forEach(function (u) {
        var cx = sx(u[dims[0]]), cy = sy(u[dims[1]]);
        svg.appendChild(s('path', { d: 'M' + (cx - 6) + ' ' + cy + 'h12M' + cx + ' ' + (cy - 6) + 'v12', stroke: '#d97706', 'stroke-width': 3, 'stroke-linecap': 'round' }));
      });
      var inc = model.incumbentU;
      svg.appendChild(s('circle', { cx: sx(inc[dims[0]]), cy: sy(inc[dims[1]]), r: 9, fill: 'none', stroke: '#0aac23', 'stroke-width': 3 }));
      return h('div', { class: 'gp-panel' },
        h('div', { class: 'gp-title' }, kind === 'mean' ? 'Predicted Z′' : 'Uncertainty (model SD)'),
        h('div', { class: 'gp-stack', style: { width: W + 'px', height: H + 'px' } }, canvas, svg));
    }
    function fill(d, t) { var u = fixedU.slice(); u[d] = t; return u; }

    var fixedTxt = [0, 1, 2, 3, 4, 5].filter(function (d) { return dims.indexOf(d) < 0; }).map(function (d) {
      var v = sp.toReal(fixedU)[P[d].key];
      if (P[d].type === 'cat') return P[d].levels[v];
      if (opts.compact) return sp.formatShort(d, v);
      var unit = P[d].unit === '% v/v' ? '%' : P[d].unit === '× Km' ? '×Km' : P[d].unit;
      return P[d].label + ' ' + axNum(d, v) + (unit ? (unit[0] === '%' || unit[0] === '×' ? '' : ' ') + unit : '');
    }).join(' · ');

    return h('div', { class: 'gp-slice' },
      h('div', { class: 'gp-maps' }, panel('mean'), panel('sd')),
      h('div', { class: 'gp-legend' },
        kk > 1 ? h('span', { class: 'lg-item' }, h('span', { class: 'lg-dot', style: { background: '#191919' } }), 'earlier plates') : null,
        (lane.warmStartData || []).length ? h('span', { class: 'lg-item' }, h('span', { class: 'lg-dot', style: { background: '#fff', border: '1.5px solid #191919' } }), 'historical (' + lane.warmStartData.length + ', ' + (opts.historyLabel || 'same enzyme class') + ')') : null,
        seen.some(function (p) { return p.kind === 'dead'; }) ? h('span', { class: 'lg-item' }, h('span', { class: 'lg-x' }, '✕'), 'measured dead (viability < 80%)') : null,
        grid.pViable ? h('span', { class: 'lg-item' }, h('span', { class: 'lg-sq', style: { background: '#fdecec' } }), 'predicted toxic: masked') : null,
        next.length ? h('span', { class: 'lg-item' }, h('span', { class: 'lg-plus' }, '+'), 'plate ' + kk + ': the 16 conditions BO chose') : null,
        h('span', { class: 'lg-item' }, h('span', { class: 'lg-dot', style: { background: '#fff', border: '3px solid #0aac23' } }), 'current best')),
      h('div', { class: 'gp-fixed muted' }, opts.compact ? 'Slice; others at current best: ' : '2-D slice of 6-D space; others at current best: ', fixedTxt, '.'));
  };
})(window.AC);
