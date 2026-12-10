/* Appendix A: deploying it. Static. What the REAL tool (not this demo) would need: data requirements
 * per rollout stage (the same v1-v4 stages as section 6) and a proposed tech stack. Outside the
 * timed deck (see shell.js: appendix slides). A proposal, fitted to the site's existing systems:
 * no company-internal system is named or presumed. */
(function (AC) {
  'use strict';
  var h = AC.h;

  // Data requirements by stage. need / from / start (the minimum to begin that stage).
  var DATA = [
    { v: 'v1', name: 'Plate viewer',
      need: 'Raw plate-reader exports with plate barcodes, the plate map (which wells are controls, samples, doses) and read settings.',
      from: 'The file the scientist already exports, and the plate-map template they already use.',
      start: 'One scientist’s files. No integration.' },
    { v: 'v2', name: 'DoE + override log',
      need: 'Factors with units, ranges and levels. Lab constraints: minimum volumes, stock concentrations, DMSO limit, hard-to-change factors. Each design, what was actually run, and why it changed.',
      from: 'Agreed with the scientist per campaign. Overrides captured in the tool, one click each.',
      start: 'Factor ranges for one assay.' },
    { v: 'v3', name: 'Bayesian suggestions',
      need: 'Well-level results linked to conditions. QC flags and secondary readouts (viability, signal window, reagent cost). Batch covariates: plate, day, reagent lot, cell passage. Past campaigns, failed plates included.',
      from: 'v1–v2 records from now on. Historical campaigns curated once.',
      start: 'Past campaigns recorded well enough to replay against DoE (the v3 gate).' },
    { v: 'v4', name: 'LLM layer',
      need: 'Computed tables and QC flags from v1–v3. Protocols and ELN text. Example files from new instruments.',
      from: 'The tool’s own database. The ELN through its API, with the user’s own access rights.',
      start: 'A governance decision on model and hosting.' }
  ];

  // Metadata: one record per well, linked to its plate and its campaign. Captured automatically
  // wherever possible (barcode scan, instrument file header, sign-on), never retyped.
  var META = [
    { k: 'Per well', items: ['plate barcode + well', 'role: control / sample / blank', 'condition or compound ID',
      'every factor, with units', 'raw and normalised readouts', 'QC and exclusion flags, with reason'] },
    { k: 'Per plate', items: ['plate barcode', 'plate type and lot', 'operator', 'prepared, incubated and read times',
      'instrument, serial, read settings', 'liquid handler + worklist ID', 'reagent lots: enzyme, substrate, buffer',
      'cell line, passage, seeding date', 'temperature, incubator', 'raw file + checksum', 'ELN entry ID'] },
    { k: 'Per campaign', items: ['assay and target', 'assay type and format', 'objective and thresholds',
      'factor ranges and constraints', 'responsible scientist', 'protocol version'] }
  ];

  var STACK = [
    { k: 'Ingest', v: 'Watched instrument folder or LIMS export. Versioned Python parsers. Raw files stored unchanged.' },
    { k: 'Store', v: 'PostgreSQL for wells, campaigns and overrides; object storage for raw files. IDs linked to the ELN and LIMS.' },
    { k: 'Compute', v: 'Python. NumPy and SciPy for Z′ and 4PL, checked against the scientist’s own numbers. BoTorch for BO: batches, constraints, categorical factors, several objectives. Maintained, not hand-rolled.' },
    { k: 'Interface', v: 'Small internal web app: plate heatmaps, the next-plate proposal, one-click override. Dash or Streamlit for v1; a fuller front end only if it earns it.' },
    { k: 'Output', v: 'Per proposed plate: the plate map, and the liquid-handler worklist generated from it. The same map is read back for analysis, so nothing is retyped. QC summary written back to the ELN.' },
    { k: 'LLM', v: 'Enterprise-hosted model inside the company boundary. Retrieval over the ELN and protocols. Reads computed tables only; prompt, model version and output logged.' },
    { k: 'Operations', v: 'Single sign-on. Audit log of every proposal and override. Containers, and CI with golden tests, so no change silently moves a number. The QC code is validated, even pre-GxP.' }
  ];

  function build(el) {
    var table = h('table', { class: 'dp-table' },
      h('thead', null, h('tr', null,
        h('th', { scope: 'col' }, 'Stage'), h('th', { scope: 'col' }, 'Data it needs'),
        h('th', { scope: 'col' }, 'Where it comes from'), h('th', { scope: 'col' }, 'Minimum to start'))),
      h('tbody', null, DATA.map(function (d) {
        return h('tr', null,
          h('th', { scope: 'row' }, h('span', { class: 'dp-v' }, d.v), h('span', { class: 'dp-name' }, d.name)),
          h('td', null, d.need), h('td', null, d.from), h('td', { class: 'dp-start' }, d.start));
      })));

    var data = h('div', { class: 'card dp-card' },
      h('h3', null, 'Data requirements, by rollout stage'),
      table);

    var meta = h('div', { class: 'card dp-meta' },
      h('div', { class: 'dp-meta-head' },
        h('h3', null, 'Metadata: one record per well, linked to its plate and campaign'),
        h('span', { class: 'muted' }, 'Captured from barcode scans, instrument file headers and sign-on; never retyped.')),
      h('div', { class: 'dp-meta-grid' }, META.map(function (g) {
        return h('div', { class: 'dp-meta-col' },
          h('div', { class: 'dp-meta-k' }, g.k),
          h('div', { class: 'dp-chips' }, g.items.map(function (t) { return h('span', { class: 'dp-chip' }, t); })));
      })));

    var stack = h('div', { class: 'card dp-card' },
      h('h3', null, 'Tech stack (proposed)'),
      h('dl', { class: 'dp-stack' }, STACK.map(function (s) { return [h('dt', null, s.k), h('dd', null, s.v)]; })));

    el.appendChild(h('div', { class: 'dp-grid' }, data, stack));
    el.appendChild(meta);
    el.appendChild(h('p', { class: 'dp-foot' },
      h('strong', null, 'Fitted to the site, not imposed. '),
      'The first two weeks map where the files actually live and which systems already exist; the stack bends to those.'));
  }

  AC.registerSection({
    appendix: true,
    num: 'A',
    id: 'deploy',
    title: 'Deploying it: data and tech stack',
    kicker: 'What the real tool would need, stage by stage. Not this demo: the production version.',
    build: build
  });
})(window.AC);
