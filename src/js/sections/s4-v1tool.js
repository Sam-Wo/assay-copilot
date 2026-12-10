/* Section 4: What I would ship first. A deliberately unglamorous plate-reader data viewer.
 * No AI anywhere in this section: parsing, Z', 4PL and QC are deterministic code.
 * Engine: AC.generatePlate / AC.parsePlateCSV / AC.analysePlate (platefile.js), AC.fit4PL (fit4pl.js).
 * Dev aids (harmless): index.html?autoload#v1 loads a generated file at startup; ?autoload=all also
 * switches every artefact on. */
(function (AC) {
  'use strict';
  var h = AC.h, s = AC.s;

  var DEFAULTS = { seed: 7, edge: true, rowEffect: false, drift: false };
  var st, ui = {};

  // geometry (SVG width/height == viewBox, so text renders at its stated size)
  var PITCH = 44, HM_L = 30, HM_T = 26;
  var HM_W = HM_L + 12 * PITCH + 4, HM_H = HM_T + 8 * PITCH + 4;
  var CH_W = 570, CH_H = 272, CM = { l: 52, r: 16, t: 34, b: 50 };
  var RAMP = ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'];

  function freshState() {
    return { seed: DEFAULTS.seed, edge: DEFAULTS.edge, rowEffect: DEFAULTS.rowEffect, drift: DEFAULTS.drift, gen: null, loaded: null };
  }

  /* ---------- formatting ---------- */
  function n0(x) { return isFinite(x) ? Math.round(x).toLocaleString('en-GB') : '–'; }
  function kb(bytes) { return bytes < 1024 ? bytes + ' B' : (bytes / 1024).toFixed(1) + ' KB'; }
  function sig(x) { var v = +x.toPrecision(3); return v >= 100 ? Math.round(v).toString() : String(v); }
  function doseLabel(um) { return um >= 1 ? sig(um) + ' µM' : sig(um * 1000) + ' nM'; }
  function ciLabel(ic, ci) {
    if (!ci) return 'CI n/a';
    var f = ic >= 1 ? 1 : 1000, u = ic >= 1 ? ' µM' : ' nM';
    return sig(ci[0] * f) + '–' + sig(ci[1] * f) + u;
  }
  function hexToRgb(hx) { var n = parseInt(hx.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
  function rampColor(t) {
    t = Math.max(0, Math.min(1, t));
    var x = t * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(x)), f = x - i;
    var a = hexToRgb(RAMP[i]), b = hexToRgb(RAMP[i + 1]);
    return 'rgb(' + [0, 1, 2].map(function (k) { return Math.round(a[k] + (b[k] - a[k]) * f); }).join(',') + ')';
  }
  function lum(t) { return t > 0.45; } // dark well -> white text

  /* ---------- build ---------- */
  function build(el) {
    st = freshState();
    el.classList.add('v1');

    // Column 1: the flow a scientist already has
    ui.genBtn = h('button', { class: 'btn', onClick: generate }, 'Generate export');
    ui.chip = h('div', { class: 'v1-chipwrap' });
    ui.loadBtn = h('button', { class: 'btn', disabled: true, onClick: loadGenerated }, 'Load the generated file');
    ui.fileInput = h('input', { type: 'file', accept: '.csv,.txt,.tsv,text/csv,text/plain', class: 'v1-file', id: 'v1-file', onChange: onFilePicked });
    ui.drop = h('label', { class: 'v1-drop', for: 'v1-file' },
      h('span', { class: 'v1-drop-main' }, 'Drop a plate-reader CSV here'),
      h('span', { class: 'muted' }, 'or click to choose a file'));
    ui.status = h('div', { class: 'v1-status', 'aria-live': 'polite' });
    ['dragenter', 'dragover'].forEach(function (ev) { ui.drop.addEventListener(ev, function (e) { e.preventDefault(); ui.drop.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { ui.drop.addEventListener(ev, function () { ui.drop.classList.remove('over'); }); });
    ui.drop.addEventListener('drop', function (e) { e.preventDefault(); e.stopPropagation(); takeFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]); });
    // A file dropped anywhere else must not make the browser navigate away from the deck.
    document.addEventListener('dragover', function (e) { e.preventDefault(); });
    document.addEventListener('drop', function (e) {
      e.preventDefault();
      if (!el.closest('.slide').hidden) takeFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]);
    });

    var col1 = h('div', { class: 'v1-col' },
      h('div', { class: 'v1-noai' }, h('span', { class: 'tag tag-noai' }, 'No AI'),
        h('span', null, 'Deterministic code: the same file always gives the same numbers.')),
      h('div', { class: 'card v1-step' },
        h('div', { class: 'v1-step-h' }, h('span', { class: 'v1-stepnum' }, '1'), h('h3', null, 'Generate a plate-reader export')),
        h('p', { class: 'muted small' }, 'Stands in for the CSV your reader already writes.'),
        ui.genBtn, ui.chip),
      h('div', { class: 'card v1-step' },
        h('div', { class: 'v1-step-h' }, h('span', { class: 'v1-stepnum' }, '2'), h('h3', null, 'Drop it in')),
        ui.loadBtn, ui.drop, ui.fileInput, ui.status)
    );

    // Artefact controls (for Q&A: make each QC flag fire)
    ui.cbEdge = h('input', { type: 'checkbox', onChange: function () { st.edge = ui.cbEdge.checked; ui.cbEdge.blur(); artefactsChanged(); } });
    ui.cbRow = h('input', { type: 'checkbox', onChange: function () { st.rowEffect = ui.cbRow.checked; ui.cbRow.blur(); artefactsChanged(); } });
    ui.cbDrift = h('input', { type: 'checkbox', onChange: function () { st.drift = ui.cbDrift.checked; ui.cbDrift.blur(); artefactsChanged(); } });
    ui.seed = h('input', { type: 'number', min: 1, max: 99999, step: 1, class: 'v1-seed', 'aria-label': 'Seed', onChange: function () {
      var v = Math.max(1, Math.min(99999, Math.round(+ui.seed.value) || DEFAULTS.seed)); ui.seed.value = v; st.seed = v; ui.seed.blur(); artefactsChanged();
    } });
    var bar = h('div', { class: 'v1-bar' },
      h('span', { class: 'v1-bar-h' }, 'Simulated artefacts'),
      h('label', { class: 'toggle' }, ui.cbEdge, 'Edge effect'),
      h('label', { class: 'toggle' }, ui.cbRow, 'Row effect (dispenser channel)'),
      h('label', { class: 'toggle' }, ui.cbDrift, 'Control drift'),
      h('label', { class: 'toggle' }, 'Seed', ui.seed));

    // Column 2: plate + Z'
    ui.heat = h('div', { class: 'v1-heat' });
    ui.heatNote = h('div', { class: 'v1-legend' });
    ui.zbox = h('div', { class: 'v1-z' });
    ui.exportBtn = h('button', { class: 'btn btn-ghost', disabled: true, onClick: exportResult }, '⤓ Export processed result');
    var col2 = h('div', { class: 'v1-col' },
      h('div', { class: 'card v1-card' }, h('div', { class: 'v1-card-h' }, h('h4', null, 'Plate heatmap'), h('span', { class: 'muted small' }, 'raw signal, RFU')), ui.heat, ui.heatNote),
      h('div', { class: 'card v1-card v1-zcard' }, ui.zbox, ui.exportBtn));

    // Column 3: 4PL + QC flags
    ui.fitStats = h('div', { class: 'v1-stats' });
    ui.chart = h('div', { class: 'v1-chart' });
    ui.flags = h('ul', { class: 'v1-flags' });
    var T = AC.QC_THRESHOLDS;
    var col3 = h('div', { class: 'v1-col' },
      h('div', { class: 'card v1-card' }, h('div', { class: 'v1-card-h' }, h('h4', null, 'Dose–response, 4PL fit'), h('span', { class: 'muted small' }, 'every replicate, normalised to controls')), ui.fitStats, ui.chart),
      h('div', { class: 'card v1-card' }, h('div', { class: 'v1-card-h' }, h('h4', null, 'QC flags')), ui.flags,
        h('p', { class: 'v1-thresh' }, 'Fixed thresholds: Z′ < ' + T.z + ' · edge ≥ ' + T.edgePct + '% (' + T.edgeZ + ' SE) · row ≥ ' + T.rowPct +
          '% (' + T.rowZ + ' SE) · drift ≥ ' + T.driftPct + '% (|t| ≥ ' + T.driftT + ')')));

    el.appendChild(h('div', { class: 'v1-layout' }, col1, h('div', { class: 'v1-results' }, bar, h('div', { class: 'v1-res-grid' }, col2, col3))));

    syncControls();
    renderAll();

    // PDF fallback: a printed copy should show a loaded plate, not the empty pre-load state.
    window.addEventListener('beforeprint', function () { if (!st.loaded) { generate(); loadGenerated(); } });

    var m = /[?&]autoload(=([^&#]*))?/.exec(location.search);
    if (m) {
      if (m[2] === 'all') { st.rowEffect = true; st.drift = true; syncControls(); }
      generate(); loadGenerated();
    }
  }

  function syncControls() {
    ui.cbEdge.checked = st.edge; ui.cbRow.checked = st.rowEffect; ui.cbDrift.checked = st.drift; ui.seed.value = st.seed;
  }

  /* ---------- actions ---------- */
  function generate() {
    st.gen = AC.generatePlate({ seed: st.seed, edge: st.edge, rowEffect: st.rowEffect, drift: st.drift });
    renderChip();
    ui.loadBtn.disabled = false;
    ui.loadBtn.textContent = 'Load ' + st.gen.filename;
  }
  function loadGenerated() {
    if (!st.gen) return;
    ingest(st.gen.csv, st.gen.filename, 'generated');
  }
  function artefactsChanged() {
    if (!st.gen) return;                       // nothing generated yet: options apply to the next Generate
    generate();
    if (st.loaded && st.loaded.source === 'generated') loadGenerated();
  }
  function onFilePicked() { ui.fileInput.blur(); takeFile(ui.fileInput.files && ui.fileInput.files[0]); }
  function takeFile(file) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { showError(file.name + ' is ' + kb(file.size) + ': too large for a 96-well export.'); return; }
    var reader = new FileReader();
    reader.onload = function () { ingest(String(reader.result), file.name, 'upload'); ui.fileInput.value = ''; };
    reader.onerror = function () { showError('Could not read ' + file.name + '.'); };
    reader.readAsText(file);
  }
  function ingest(text, name, source) {
    var parsed = AC.parsePlateCSV(text);
    if (!parsed.ok) { showError(name + ': ' + parsed.error); return; }
    var analysis = AC.analysePlate(parsed.values);
    st.loaded = { name: name, source: source, parsed: parsed, analysis: analysis, size: text.length };
    AC.clear(ui.status);
    var w = parsed.warnings.length;
    ui.status.appendChild(h('div', { class: 'v1-ok' },
      h('strong', null, '✓ Read ' + name), h('br'),
      'Found an 8 × 12 ' + (parsed.format === 'matrix' ? 'block' : 'well list') + ', ' + parsed.delimiter + '-separated' +
      (w ? '; ' + w + ' cell' + (w > 1 ? 's' : '') + ' not numeric (left out).' : '.'),
      h('span', { class: 'muted' }, source === 'upload'
        ? ' Read with the standard plate map: high/low controls in columns 1 and 12, a 10-point 1:3 series in 2–11. Other layouts will give odd numbers.'
        : ' Standard plate map applied.')));
    renderAll();
  }
  function showError(msg) {
    AC.clear(ui.status);
    ui.status.appendChild(h('div', { class: 'v1-errmsg' }, h('strong', null, '✕ Not loaded. '), msg));
  }
  function exportResult() {
    if (!st.loaded) return;
    var base = st.loaded.name.replace(/\.[^.]+$/, '');
    AC.download(base + '_processed.csv', AC.processedCSV(st.loaded.analysis, st.loaded.parsed.meta), 'text/csv');
  }

  /* ---------- rendering ---------- */
  function renderAll() {
    AC.tip.hide();
    renderChip();
    var a = st.loaded && st.loaded.analysis;
    renderHeat(a);
    renderZ(a);
    renderFit(a);
    renderFlags(a);
    ui.exportBtn.disabled = !a;
  }

  function renderChip() {
    AC.clear(ui.chip);
    var g = st.gen;
    if (!g) return;
    var lines = g.csv.split('\r\n');
    var mi = lines.indexOf('Results (RFU)');
    var peek = lines.slice(2, 4).concat(['…'], lines.slice(mi + 1, mi + 3), ['…']).join('\n');
    ui.chip.appendChild(h('div', { class: 'v1-chip' },
      h('span', { class: 'v1-fileicon', 'aria-hidden': 'true' }, 'CSV'),
      h('span', { class: 'v1-chip-txt' }, h('span', { class: 'v1-fname' }, g.filename), h('span', { class: 'muted small' }, kb(g.csv.length) + ' · ' + lines.length + ' lines')),
      h('button', { class: 'btn btn-ghost v1-dl', title: 'Download this file', onClick: function () { AC.download(g.filename, g.csv, 'text/csv'); } }, '⤓')));
    ui.chip.appendChild(h('pre', { class: 'v1-peek', 'aria-label': 'First lines of the file' }, peek));
    ui.chip.appendChild(h('button', { class: 'v1-link', onClick: function () { AC.download(g.mapFilename, g.mapCsv, 'text/csv'); } }, '⤓ Plate map (well roles)'));
  }

  function renderHeat(a) {
    AC.clear(ui.heat); AC.clear(ui.heatNote);
    var layout = a ? a.layout : AC.plateLayout();
    var svg = s('svg', { width: HM_W, height: HM_H, viewBox: '0 0 ' + HM_W + ' ' + HM_H, role: 'img', 'aria-label': 'Plate heatmap, 96 wells' });
    var c, r;
    for (c = 0; c < 12; c++) svg.appendChild(s('text', { x: HM_L + c * PITCH + PITCH / 2, y: 17, 'text-anchor': 'middle' }, String(c + 1)));
    for (r = 0; r < 8; r++) svg.appendChild(s('text', { x: 12, y: HM_T + r * PITCH + PITCH / 2 + 5, 'text-anchor': 'middle' }, 'ABCDEFGH'.charAt(r)));
    var lo = Infinity, hi = -Infinity;
    if (a) a.values.forEach(function (v) { if (isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } });
    layout.wells.forEach(function (w) {
      var cx = HM_L + w.col * PITCH + PITCH / 2, cy = HM_T + w.row * PITCH + PITCH / 2, v = a ? a.values[w.idx] : NaN;
      var t = isFinite(v) ? (v - lo) / (hi - lo || 1) : null;
      var g = s('g', { class: 'v1-well' });
      g.appendChild(s('circle', { cx: cx, cy: cy, r: PITCH / 2 - 3, fill: t === null ? '#fff' : rampColor(t),
        stroke: t === null ? 'var(--axis)' : 'none', 'stroke-width': 1, 'stroke-dasharray': a && t === null ? '3 3' : null }));
      if (w.role !== 'cmpd') {
        g.appendChild(s('text', { x: cx, y: cy + 5, 'text-anchor': 'middle', class: 'v1-wl', style: 'fill:' + (t !== null && lum(t) ? '#fff' : 'var(--ink)') }, w.role === 'high' ? 'H' : 'L'));
      }
      if (a) {
        g.addEventListener('mousemove', function (e) {
          AC.tip.show(e, h('div', null, h('strong', null, w.id), h('div', null, AC.roleLabel(w)),
            h('div', null, isFinite(v) ? n0(v) + ' RFU · ' + Math.round(a.activity[w.idx]) + '% activity' : 'missing value'),
            w.edge ? h('div', { class: 'muted' }, 'Outer well') : null));
        });
        g.addEventListener('mouseleave', AC.tip.hide);
      }
      svg.appendChild(g);
    });
    if (a) {
      a.rows.forEach(function (o) {
        if (!o.flagged) return;
        svg.appendChild(s('rect', { x: HM_L + 1, y: HM_T + o.row * PITCH + 1, width: 12 * PITCH - 2, height: PITCH - 2, rx: PITCH / 2,
          fill: 'none', stroke: 'var(--ink)', 'stroke-width': 2.5, 'stroke-dasharray': '7 5', 'pointer-events': 'none' }));
      });
    } else {
      svg.appendChild(s('rect', { x: HM_L + 6 * PITCH - 110, y: HM_T + 4 * PITCH - 21, width: 220, height: 42, rx: 8, fill: '#fff', stroke: 'var(--line)' }));
      svg.appendChild(s('text', { x: HM_L + 6 * PITCH, y: HM_T + 4 * PITCH + 6, 'text-anchor': 'middle', class: 'v1-empty-svg' }, 'No file loaded yet'));
    }
    ui.heat.appendChild(svg);

    // legend: ramp + control markers, all direct text
    var bar = h('span', { class: 'v1-ramp', style: { background: 'linear-gradient(90deg,' + RAMP.join(',') + ')' } });
    ui.heatNote.appendChild(h('span', { class: 'v1-leg-item' }, h('span', { class: 'num' }, a ? n0(lo) : 'low'), bar, h('span', { class: 'num' }, a ? n0(hi) + ' RFU' : 'high')));
    ui.heatNote.appendChild(h('span', { class: 'v1-leg-item' }, h('b', null, 'H'), ' high control · ', h('b', null, 'L'), ' low control'));
    var badRow = a && a.rows.some(function (o) { return o.flagged; });
    if (badRow) ui.heatNote.appendChild(h('span', { class: 'v1-leg-item' }, h('span', { class: 'v1-dash' }), 'flagged row'));
  }

  function renderZ(a) {
    AC.clear(ui.zbox);
    if (!a) {
      ui.zbox.appendChild(h('div', { class: 'stat-label' }, 'Z′ from the 16 control wells'));
      ui.zbox.appendChild(h('div', { class: 'v1-zrow' }, h('span', { class: 'hero v1-hero muted' }, '–')));
      return;
    }
    var v = AC.zVerdict(a.z), C = a.controls;
    ui.zbox.appendChild(h('div', { class: 'stat-label' }, 'Z′ from the 16 control wells'));
    ui.zbox.appendChild(h('div', { class: 'v1-zrow' }, h('span', { class: 'hero v1-hero' }, AC.fmt(a.z, 2)), h('span', { class: 'pill ' + v.key }, v.label)));
    ui.zbox.appendChild(h('div', { class: 'muted small num' },
      'High ' + n0(C.highMean) + ' (CV ' + AC.fmt(100 * C.highCV, 1) + '%) · Low ' + n0(C.lowMean) + ' · S/B ' + AC.fmt(C.sb, 1)));
  }

  function renderFit(a) {
    AC.clear(ui.fitStats); AC.clear(ui.chart);
    var f = a && a.fit;
    function stat(label, val, sub) { return h('div', { class: 'v1-stat' }, h('div', { class: 'stat-label' }, label), h('div', { class: 'v1-statv num' }, val), sub ? h('div', { class: 'muted small num' }, sub) : null); }
    ui.fitStats.appendChild(stat('IC50 (c)', f ? doseLabel(f.ic50) : '–', f ? '95% CI ' + ciLabel(f.ic50, f.ic50CI) + ' (shaded)' : '95% CI'));
    ui.fitStats.appendChild(stat('Hill slope (b)', f ? f.b.toFixed(2) : '–', f ? (f.falling ? 'a > d: activity falls with dose' : 'a < d: activity rises with dose') : ''));
    ui.fitStats.appendChild(stat('R²', f ? f.r2.toFixed(3) : '–', f ? 'n = ' + f.n + ' wells' : ''));

    var W = CH_W, H = CH_H, x0 = CM.l, x1 = W - CM.r, y0 = H - CM.b, y1 = CM.t;
    var svg = s('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Dose-response chart with 4PL fit' });
    var x = AC.logScale([0.0002, 30], [x0, x1]);
    var ymin = -10, ymax = 125;
    if (a) a.layout.wells.forEach(function (w) { if (w.role === 'cmpd') { var v = a.activity[w.idx]; if (isFinite(v)) { ymin = Math.min(ymin, v - 5); ymax = Math.max(ymax, v + 5); } } });
    var y = AC.scale([ymin, ymax], [y0, y1]);

    // axes (recessive), references at 0% and 100% (the two control levels)
    svg.appendChild(s('line', { x1: x0, x2: x1, y1: y0, y2: y0, class: 'axis-line' }));
    svg.appendChild(s('line', { x1: x0, x2: x0, y1: y0, y2: y1, class: 'axis-line' }));
    [0, 100].forEach(function (v) { svg.appendChild(s('line', { x1: x0, x2: x1, y1: y(v), y2: y(v), class: 'grid-line', 'stroke-dasharray': '4 4' })); });
    [0, 50, 100].forEach(function (v) {
      svg.appendChild(s('line', { x1: x0 - 5, x2: x0, y1: y(v), y2: y(v), class: 'axis-line' }));
      svg.appendChild(s('text', { x: x0 - 9, y: y(v) + 5, 'text-anchor': 'end' }, v + '%'));
    });
    [[0.001, '1 nM'], [0.01, '10 nM'], [0.1, '100 nM'], [1, '1 µM'], [10, '10 µM']].forEach(function (t) {
      svg.appendChild(s('line', { x1: x(t[0]), x2: x(t[0]), y1: y0, y2: y0 + 5, class: 'axis-line' }));
      svg.appendChild(s('text', { x: x(t[0]), y: y0 + 21, 'text-anchor': 'middle' }, t[1]));
    });
    svg.appendChild(s('text', { x: (x0 + x1) / 2, y: H - 6, 'text-anchor': 'middle' }, 'Inhibitor concentration (log scale)'));
    svg.appendChild(s('text', { x: 4, y: 18 }, '% activity (100% = high control)'));

    if (!a) {
      svg.appendChild(s('text', { x: (x0 + x1) / 2, y: (y0 + y1) / 2 + 20, 'text-anchor': 'middle', class: 'v1-empty-svg' }, 'Fit appears when a file is loaded'));
      ui.chart.appendChild(svg);
      return;
    }

    if (f && f.ic50CI) {
      var cl = Math.max(x0, x(f.ic50CI[0])), cr = Math.min(x1, x(f.ic50CI[1]));
      svg.appendChild(s('rect', { x: cl, y: y1, width: Math.max(2, cr - cl), height: y0 - y1, fill: 'var(--accent-wash)' }));
    }
    // points: every replicate; hollow = outer row (A/H), so an edge effect is visible in the curve too
    a.layout.wells.forEach(function (w) {
      if (w.role !== 'cmpd') return;
      var v = a.activity[w.idx]; if (!isFinite(v)) return;
      var jitter = (w.row - 3.5) * 1.6;
      var outer = w.row === 0 || w.row === 7;
      var dot = s('circle', { cx: x(w.dose) + jitter, cy: y(v), r: 5, class: outer ? 'v1-pt v1-pt-outer' : 'v1-pt' });
      dot.addEventListener('mousemove', function (e) {
        AC.tip.show(e, h('div', null, h('strong', null, w.id + ' · ' + doseLabel(w.dose)), h('div', null, Math.round(v) + '% activity (' + n0(a.values[w.idx]) + ' RFU)'), outer ? h('div', { class: 'muted' }, 'Outer row') : null));
      });
      dot.addEventListener('mouseleave', AC.tip.hide);
      svg.appendChild(dot);
    });
    if (f) {
      var d = '', k;
      for (k = 0; k <= 160; k++) {
        var lx = Math.log10(0.0002) + k / 160 * (Math.log10(30) - Math.log10(0.0002)), xv = Math.pow(10, lx);
        var yy = Math.max(y1 - 4, Math.min(y0 + 4, y(f.predict(xv))));
        d += (k ? 'L' : 'M') + x(xv).toFixed(1) + ',' + yy.toFixed(1);
      }
      svg.appendChild(s('path', { d: d, class: 'v1-curve' }));
      var xi = x(f.ic50), yi = y(f.predict(f.ic50));
      if (xi >= x0 && xi <= x1) {
        svg.appendChild(s('line', { x1: xi, x2: xi, y1: y0, y2: yi, class: 'v1-ic50line' }));
        svg.appendChild(s('circle', { cx: xi, cy: yi, r: 6, class: 'v1-ic50dot' }));
        var right = xi < x1 - 200;
        svg.appendChild(s('text', { x: xi + (right ? 12 : -12), y: yi - 10, 'text-anchor': right ? 'start' : 'end', class: 'lbl-strong v1-ann' }, 'IC50 ' + doseLabel(f.ic50)));
      }
      svg.appendChild(s('text', { x: x1, y: 18, 'text-anchor': 'end' }, '○ outer rows A, H   ● interior'));
    }
    ui.chart.appendChild(svg);
  }

  function renderFlags(a) {
    AC.clear(ui.flags);
    if (!a) {
      [['Assay window', 'Z′ from the 16 control wells.'],
       ['Edge effect', 'Outer vs interior wells, same dose.'],
       ['Row / column effect', 'Each row and dose column vs the rest.'],
       ['Control drift', 'High controls, column 1 vs column 12.']].forEach(function (p) {
        ui.flags.appendChild(h('li', null, h('span', { class: 'pill v1-idle' }, 'Waiting'), h('div', null, h('strong', null, p[0] + '. '), h('span', { class: 'muted' }, p[1]))));
      });
      return;
    }
    a.flags.forEach(function (fl) {
      ui.flags.appendChild(h('li', null, h('span', { class: 'pill ' + fl.status }, fl.label), h('div', null, h('strong', null, fl.title + '. '), fl.text)));
    });
  }

  function reset() {
    st = freshState();
    ui.fileInput.value = '';
    AC.clear(ui.status);
    ui.loadBtn.disabled = true;
    ui.loadBtn.textContent = 'Load the generated file';
    syncControls();
    renderAll();
    AC.tip.hide();
  }

  AC.registerSection({
    num: 4, id: 'v1', title: 'What I would ship first',
    kicker: 'Unglamorous on purpose: it works on the file you already have',
    build: build,
    leave: function () { AC.tip.hide(); },
    reset: reset
  });
})(window.AC);
