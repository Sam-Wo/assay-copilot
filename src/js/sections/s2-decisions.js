/* Section 2: the solution. Three layers, and the AI decision table.
 * Click a task to reveal its verdict and one-line justification. "Reveal next" and "Reveal all"
 * drive it without hunting for rows; the shell's Reset hides everything again.
 * `?reveal` in the URL query starts with everything revealed (used for screenshots). */
(function (AC) {
  'use strict';
  var h = AC.h;

  // kind: noai | rules | stat | llm  (drives styling and the tally)
  // layer: data | decision | language (from the three-layer diagram)
  var ROWS = [
    { task: '4PL curve fitting', verdict: 'No AI', kind: 'noai', layer: 'data',
      why: 'Deterministic maths with a known answer. An LLM is slower, worse and unreproducible.' },
    { task: 'Normalisation, Z′ and plate QC', verdict: 'No AI', kind: 'noai', layer: 'data',
      why: 'Formulas with agreed thresholds. Deterministic and auditable.' },
    { task: 'DoE design generation', verdict: 'No AI', kind: 'noai', layer: 'decision',
      why: 'Classical experimental design, solved since the 1950s.' },
    { task: 'Outlier flagging', verdict: 'Rules first', kind: 'rules', layer: 'data',
      why: 'Rules catch the known modes; ML only if rules demonstrably miss things.' },
    { task: 'Proposing next conditions', verdict: 'Bayesian optimisation', kind: 'stat', layer: 'decision',
      why: 'Expensive experiments, continuous space, needs sample efficiency and calibrated uncertainty. Not an LLM.' },
    { task: 'Parsing instrument output files', verdict: 'LLM', kind: 'llm', layer: 'language',
      why: 'Heterogeneous, poorly documented, changes between instruments. Deterministic parsers are brittle here.' },
    { task: 'Retrieving prior conditions and literature', verdict: 'LLM / RAG', kind: 'llm', layer: 'language',
      why: 'Unstructured text, fuzzy matching, the input is prose.' },
    { task: 'Asking “what have we tried for this enzyme class”', verdict: 'LLM', kind: 'llm', layer: 'language',
      why: 'Natural-language interface over structured data.' },
    { task: 'Explaining why a plate looks wrong', verdict: 'LLM', kind: 'llm', layer: 'language',
      why: 'Translating computed flags into language a scientist acts on.' },
    { task: 'Deciding QC pass/fail', verdict: 'No AI', kind: 'noai', layer: 'data',
      why: 'Must be deterministic, auditable and identical every time.' },
    { task: 'Patterns across hundreds of plates', verdict: 'Statistics / ML', kind: 'stat', layer: 'data',
      why: 'Mixed models find which lot or operator drives the noise; ML spots recurring plate patterns.' },
    { task: 'Agent: triage a failed plate, set up a campaign', verdict: 'LLM agent + sign-off', kind: 'llm', layer: 'language',
      why: 'Calls the deterministic tools and computes nothing itself. A scientist signs off.' }
  ];

  var LAYERS = [
    { key: 'data', n: 1, name: 'Data layer', what: 'Normalise, QC, Z′, curve fits',
      how: 'Deterministic code', tag: 'No AI', tagClass: 'tag-noai' },
    { key: 'decision', n: 2, name: 'Decision layer', what: 'Propose the next plate',
      how: 'Classical DoE + Bayesian optimisation', tag: 'Statistics, not LLMs', tagClass: 'dt-tag-stat' },
    { key: 'language', n: 3, name: 'Language layer', what: 'Messy input and output',
      how: 'Parse files, retrieve prior work, explain flags', tag: 'LLM', tagClass: 'tag-ai' }
  ];

  var rowEls = [], revealed = [], tallyEl, progressEl, nextBtn, allBtn;

  function setRevealed(i, on) {
    revealed[i] = on;
    var r = rowEls[i];
    r.row.classList.toggle('is-revealed', on);
    r.btn.setAttribute('aria-expanded', on ? 'true' : 'false');
    update();
  }

  function count(pred) { return ROWS.filter(pred).length; }

  function update() {
    var n = revealed.filter(Boolean).length, total = ROWS.length;
    var done = n === total;
    tallyEl.classList.toggle('is-shown', done);
    tallyEl.setAttribute('aria-hidden', done ? 'false' : 'true');
    progressEl.textContent = done ? '' : n + ' of ' + total + ' revealed';
    // Blur before disabling so the shell's arrow keys keep working after the last reveal.
    if (done && (document.activeElement === nextBtn || document.activeElement === allBtn)) document.activeElement.blur();
    nextBtn.disabled = done;
    allBtn.disabled = done;
  }

  function buildTally() {
    var total = ROWS.length;
    var nNoai = count(function (r) { return r.kind === 'noai'; });
    var nRules = count(function (r) { return r.kind === 'rules'; });
    var nStat = count(function (r) { return r.kind === 'stat'; });
    var llm = ROWS.filter(function (r) { return r.kind === 'llm'; });
    var allLang = llm.length > 0 && llm.every(function (r) { return r.layer === 'language'; });

    return h('div', { class: 'dt-tally', 'aria-live': 'polite' },
      // The headline counts every badge that is not an LLM badge, so the audience can check it.
      h('div', { class: 'dt-tally-item dt-tally-noai' },
        h('span', { class: 'dt-tally-num' }, String(total - llm.length)),
        h('span', { class: 'dt-tally-txt' },
          h('strong', null, 'of ' + total + ' tasks: no LLM'),
          h('span', { class: 'muted' }, nNoai + ' plain code, ' + nRules + ' rules first, ' + nStat + ' statistics / ML'))),
      h('div', { class: 'dt-tally-item' },
        h('span', { class: 'dt-tally-num' }, String(llm.length)),
        h('span', { class: 'dt-tally-txt' },
          h('strong', null, 'use an LLM'),
          h('span', { class: 'muted' }, allLang ? 'all at the language boundary' : 'language tasks')))
    );
  }

  function build(el) {
    var queryReveal = /[?&]reveal\b/.test(location.search || '');

    // Three-layer diagram
    var layers = h('div', { class: 'dt-layers' },
      LAYERS.map(function (L) {
        return h('div', { class: 'dt-layer dt-layer-' + L.key },
          h('div', { class: 'dt-layer-top' },
            h('span', { class: 'dt-layer-n' }, String(L.n)),
            h('span', { class: 'dt-layer-name' }, L.name),
            h('span', { class: 'tag ' + L.tagClass }, L.tag)),
          h('div', { class: 'dt-layer-what' }, L.what),
          h('div', { class: 'dt-layer-how muted' }, L.how));
      }));

    // Decision table
    var head = h('div', { class: 'dt-row dt-head', role: 'row' },
      h('div', { role: 'columnheader' }, 'Task'),
      h('div', { role: 'columnheader' }, 'Verdict'),
      h('div', { role: 'columnheader' }, 'Why'));

    var body = h('div', { class: 'dt-body', role: 'rowgroup' });
    ROWS.forEach(function (r, i) {
      var vid = 'dt-v-' + i;
      var btn = h('button', { class: 'dt-task', type: 'button', 'aria-expanded': 'false', 'aria-controls': vid,
        title: 'Reveal or hide the verdict',
        onClick: function () { setRevealed(i, !revealed[i]); } }, r.task);
      var row = h('div', { class: 'dt-row dt-' + r.kind, role: 'row' },
        h('div', { role: 'cell' }, btn),
        h('div', { role: 'cell', class: 'dt-verdict-cell' },
          h('span', { class: 'dt-hidden-mark', 'aria-hidden': 'true' }, '?'),
          h('span', { class: 'dt-verdict', id: vid }, r.verdict)),
        h('div', { role: 'cell', class: 'dt-why' }, r.why));
      rowEls.push({ row: row, btn: btn });
      revealed.push(false);
      body.appendChild(row);
    });
    var table = h('div', { class: 'dt-table', role: 'table', 'aria-label': 'Where AI fits: task, verdict, justification' }, head, body);

    nextBtn = h('button', { class: 'btn', type: 'button', onClick: function () {
      var i = revealed.indexOf(false); if (i >= 0) setRevealed(i, true);
    } }, 'Reveal next');
    allBtn = h('button', { class: 'btn btn-ghost', type: 'button', onClick: function () {
      for (var i = 0; i < ROWS.length; i++) if (!revealed[i]) setRevealed(i, true);
    } }, 'Reveal all');
    progressEl = h('span', { class: 'dt-progress muted' });
    var controls = h('div', { class: 'dt-controls' },
      h('span', { class: 'dt-hint muted' }, 'Click a task to reveal its verdict'),
      progressEl, nextBtn, allBtn);

    tallyEl = buildTally();

    el.appendChild(h('div', { class: 'dt-wrap' }, layers, controls, table, tallyEl));
    update();
    if (queryReveal) for (var k = 0; k < ROWS.length; k++) setRevealed(k, true);
  }

  function reset() {
    for (var i = 0; i < ROWS.length; i++) if (revealed[i]) setRevealed(i, false);
  }

  AC.registerSection({
    num: 2,
    id: 'decisions',
    title: 'The solution: three layers, and where AI does not belong',
    kicker: 'Plain code first, statistics/ML for decisions, LLMs/AI at the edges.',
    build: build,
    reset: reset
  });
})(window.AC);
