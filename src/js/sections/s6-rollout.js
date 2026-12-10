/* Section 6: ownership and rollout. Static.
 * Staged rollout with explicit gates, success metrics, adoption plan, and what changes for a
 * cell-based lab. Gates are qualitative on purpose: no thresholds are presented as fact. */
(function (AC) {
  'use strict';
  var h = AC.h;

  var STAGES = [
    { v: 'v1', name: 'Plate viewer', what: 'QC, Z′ and curve fits on the file they already export.',
      gateLabel: 'Advance when', gate: 'They use it again, unprompted, and its numbers match their spreadsheet.' },
    { v: 'v2', name: 'DoE designs + override log', what: 'Suggested plate designs, delivered as a plate map and worklist. Every override recorded.',
      gateLabel: 'Advance when', gate: 'Enough logged rounds to compare plates-to-qualified with the historical baseline.' },
    { v: 'v3', name: 'Bayesian suggestions', what: 'Next-plate proposals as a plate map and worklist, with DoE kept as the fall-back.',
      gateLabel: 'Advance when', gate: 'It beats DoE when replayed on past assays, and the guardrail holds.' },
    { v: 'v4', name: 'LLM layer', what: 'Parse new instrument files, retrieve prior conditions, explain flags.',
      gateLabel: 'Keep only if', gate: 'Every answer traces back to computed values. It never makes the QC call.' }
  ];

  var METRICS = [
    { k: 'Primary', v: 'Plates to a qualified assay, against the historical baseline' },
    { k: 'Secondary', v: 'Time from assay request to screening-ready' },
    { k: 'Adoption', v: 'Repeat use, not first use' },
    { k: 'Guardrail', v: 'Assay quality at hand-off must not slip as speed improves' }
  ];

  var ADOPTION = [
    'One scientist, one real assay',
    'v1 is valuable with zero behaviour change',
    'Pair on their own work, instead of writing documentation',
    'Keep the override, and make it one click'
  ];

  var COMPARE = [
    { k: 'Parameters', bio: 'pH, salt, enzyme, substrate, DTT, DMSO', cell: 'Seeding density, serum, passage number, incubation time' },
    { k: 'Edge effects', bio: 'Present', cell: 'Worse' },
    { k: 'QC', bio: 'Z′, control drift', cell: 'Plus cell health and confluence' },
    { k: 'Cycle time', bio: 'Shorter', cell: 'Longer: each plate costs more' },
    { k: 'Plate-to-plate variance', bio: 'Lower', cell: 'Higher: more replicates before trusting the surrogate' }
  ];

  function build(el) {
    var timeline = h('div', { class: 'ro-timeline', role: 'list', 'aria-label': 'Rollout stages' },
      STAGES.map(function (s, i) {
        return h('div', { class: 'ro-stage', role: 'listitem' },
          h('div', { class: 'ro-stage-head' },
            h('span', { class: 'ro-v' }, s.v),
            h('span', { class: 'ro-name' }, s.name)),
          h('div', { class: 'ro-what' }, s.what),
          h('div', { class: 'ro-gate' },
            h('div', { class: 'ro-gate-label' }, s.gateLabel),
            h('div', { class: 'ro-gate-text' }, s.gate)),
          i < STAGES.length - 1 ? h('span', { class: 'ro-arrow', 'aria-hidden': 'true' }, '→') : null);
      }));

    var metrics = h('div', { class: 'card ro-card' },
      h('h3', null, 'Success metrics'),
      h('dl', { class: 'ro-metrics' },
        METRICS.map(function (m, i) {
          return [h('dt', { class: i === 0 ? 'is-primary' : null }, m.k), h('dd', { class: i === 0 ? 'is-primary' : null }, m.v)];
        })));

    var adoption = h('div', { class: 'card ro-card' },
      h('h3', null, 'Adoption'),
      h('ol', { class: 'ro-adopt' }, ADOPTION.map(function (a) { return h('li', null, a); })));

    var table = h('table', { class: 'ro-compare' },
      h('thead', null, h('tr', null,
        h('th', { scope: 'col' }, h('span', { class: 'visually-hidden' }, 'Aspect')),
        h('th', { scope: 'col' }, 'Biochemical (this case)'),
        h('th', { scope: 'col', class: 'ro-cell-col' }, 'Cell-based'))),
      h('tbody', null, COMPARE.map(function (r) {
        return h('tr', null, h('th', { scope: 'row' }, r.k), h('td', null, r.bio), h('td', { class: 'ro-cell-col' }, r.cell));
      })));

    var general = h('div', { class: 'card ro-card' },
      h('h3', null, 'Generalising: what changes in a cell-based lab'),
      table,
      h('p', { class: 'ro-note' }, 'The three layers stay. The parameters, the QC and the bar for trusting the model change.'),
      // Verified against the primary papers; the qualifiers (retrospective, preprint) are part of the claim.
      h('p', { class: 'ro-down' }, h('strong', null, 'The same loop, one step downstream: '),
        'choosing compounds instead of conditions. Iterative screening recovered a median 78% of actives after screening 35% of the library, ',
        h('em', null, 'retrospectively'), ', over six rounds ', h('cite', null, '(Dreiman et al., SLAS Discovery 2021)'),
        '. Active learning raised a whole-cell antibacterial hit rate five-fold, 0.2% → 1.0% ',
        h('cite', null, '(Serrano et al., bioRxiv 2026, preprint)'), '.'));

    el.appendChild(h('div', { class: 'ro-wrap' },
      h('div', null, h('div', { class: 'ro-label' }, 'Rollout: each stage has to earn the next'), timeline),
      h('div', { class: 'ro-grid' }, metrics, adoption, general)));
  }

  AC.registerSection({
    num: 6,
    id: 'rollout',
    title: 'Ownership and rollout',
    kicker: 'Start with one scientist. Advance only when the evidence says so.',
    build: build
  });
})(window.AC);
