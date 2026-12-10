/* Section 1: the problem. Static; talked over, so text is short and large.
 * No statistics are presented as fact: anything quantitative is either definitional (Z', 96 wells)
 * or left out. */
(function (AC) {
  'use strict';
  var h = AC.h;

  var PARAMS = ['pH', 'Salt', 'Enzyme', 'Substrate', 'Reducing agent', 'DMSO tolerance'];

  var TODAY = [
    { lead: 'Many parameters, and they interact', sub: null, chips: true },
    { lead: 'One factor at a time is the default habit', sub: 'Easy to run. Blind to interactions.' },
    { lead: 'Each round is a 96-well plate', sub: 'And plates cost time.' },
    { lead: 'Data lives in plate-reader exports and spreadsheets', sub: 'Copied, pasted, recomputed, every round.' },
    { lead: 'The finish line is Z′ ≥ 0.5', sub: 'A robust assay, ready to screen.' }
  ];

  function zCard() {
    var bands = [
      { cls: 'bad', range: '< 0', label: 'Unusable' },
      { cls: 'warn', range: '0 – 0.5', label: 'Marginal' },
      { cls: 'good', range: '> 0.5', label: 'Excellent' }
    ];
    return h('div', { class: 'card pb-z' },
      h('div', { class: 'pb-label' }, 'The finish line'),
      h('div', { class: 'pb-formula', 'aria-label': 'Z prime equals 1 minus 3 times sigma plus plus sigma minus, over the absolute value of mu plus minus mu minus' },
        h('span', { class: 'pb-zp' }, 'Z′'),
        h('span', null, '= 1 −'),
        h('span', { class: 'pb-frac' },
          h('span', { class: 'pb-num' }, '3(σ', h('sub', null, '+'), ' + σ', h('sub', null, '−'), ')'),
          h('span', { class: 'pb-den' }, '|μ', h('sub', null, '+'), ' − μ', h('sub', null, '−'), '|'))),
      h('p', { class: 'pb-legend muted' },
        'Mean (μ) and standard deviation (σ) of the positive (+) and negative (−) controls.'),
      h('div', { class: 'pb-bands', role: 'list' },
        bands.map(function (b) {
          return h('div', { class: 'pb-band pb-band-' + b.cls, role: 'listitem' },
            h('span', { class: 'pb-band-range num' }, b.range),
            h('span', { class: 'pill ' + b.cls }, b.label));
        })),
      h('p', { class: 'pb-gist' }, 'In words: the controls must sit further apart than their own noise.')
    );
  }

  function build(el) {
    var brief = h('blockquote', { class: 'pb-brief' },
      h('div', { class: 'pb-label' }, 'The brief'),
      h('p', null,
        '“How could AI tools support laboratory scientists who develop or optimise assays? ',
        'A scientist is developing a biochemical assay against target X. ',
        h('strong', null, 'What could you build to help them reach a final, optimised assay faster?'),
        '”'));

    var list = h('ul', { class: 'pb-today' },
      TODAY.map(function (t) {
        return h('li', null,
          h('div', { class: 'pb-lead' }, t.lead),
          t.sub ? h('div', { class: 'pb-sub muted' }, t.sub) : null,
          t.chips ? h('div', { class: 'pb-chips' }, PARAMS.map(function (p) { return h('span', { class: 'pb-chip' }, p); })) : null);
      }));

    var today = h('div', { class: 'pb-today-wrap' },
      h('div', { class: 'pb-label' }, 'Assay optimisation today'),
      list);

    var pointer = h('button', { class: 'pb-next', type: 'button', title: 'Go to section 2',
      onClick: function () { AC.goTo('decisions'); } },
      h('span', { class: 'pb-next-lead' }, 'The answer has three layers'),
      h('span', { class: 'pb-next-items' },
        h('span', null, h('b', null, '1'), ' Data: plain code'),
        h('span', null, h('b', null, '2'), ' Decisions: statistics'),
        h('span', null, h('b', null, '3'), ' Language: an LLM, at the edges')),
      h('span', { class: 'pb-next-arrow', 'aria-hidden': 'true' }, '→'));

    el.appendChild(h('div', { class: 'pb-wrap' },
      brief,
      h('div', { class: 'pb-grid' }, today, zCard()),
      pointer));
  }

  AC.registerSection({
    num: 1,
    id: 'problem',
    title: 'The problem',
    kicker: 'Many interacting parameters, tested one plate at a time.',
    build: build
  });
})(window.AC);
