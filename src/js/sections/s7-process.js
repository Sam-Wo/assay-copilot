/* Section 7: process, what worked and what did not. Static.
 * The plotting-tool story is kept at the level of method and lesson (IP boundary): the tool is
 * described, not named. */
(function (AC) {
  'use strict';
  var h = AC.h;

  var CHANGED = [
    { lead: 'v1 needs no new habits', sub: 'It reads the file they already export.' },
    { lead: 'The override is one click', sub: 'And every override is logged as signal.' },
    { lead: 'AI only where it earns its place', sub: 'Plain code and statistics everywhere else.' }
  ];

  function build(el) {
    var story = h('div', { class: 'card pr-story' },
      h('div', { class: 'pr-label' }, 'What did not work'),
      h('p', { class: 'pr-built' },
        'I built a no-code plotting tool to standardise figure production. ',
        h('strong', null, 'Scientists kept using GraphPad Prism.')),
      h('div', { class: 'pr-why-label' }, 'Why'),
      h('ol', { class: 'pr-why' },
        h('li', null,
          'It solved ', h('strong', null, 'my'), ' problem (reproducibility), not ',
          h('strong', null, 'theirs'), ' (the last twenty minutes before a meeting).'),
        h('li', null, 'The setup cost arrived before any benefit.')));

    // What worked since (method level only: no names, no company, no specifics; IP boundary).
    var worked = h('div', { class: 'card pr-story pr-worked' },
      h('div', { class: 'pr-label' }, 'What worked since'),
      h('p', { class: 'pr-built' },
        'An internal data hub built around ', h('strong', null, 'the questions scientists already ask'),
        ', not the datasets I wanted to tidy.'),
      h('p', { class: 'pr-worked-sub' },
        'Its language model answers only from computed tables, and every answer cites them: ',
        'the same boundary as the Language layer here.'));

    var changed = h('div', { class: 'panel pr-changed' },
      h('div', { class: 'pr-label' }, 'How it shaped this design'),
      h('ul', { class: 'pr-list' }, CHANGED.map(function (c) {
        return h('li', null, h('div', { class: 'pr-lead' }, c.lead), h('div', { class: 'pr-sub muted' }, c.sub));
      })));

    var closing = h('div', { class: 'pr-closing-wrap' },
      h('p', { class: 'pr-closing' }, h('strong', null, 'Engagement'), ' comes before the build.'),
      h('ul', { class: 'pr-principles' },
        h('li', null, 'Talk to users early on'),
        h('li', null, 'Watch, listen and learn from bench scientists'),
        h('li', null, 'Never mandate, never police, but analyse usage'),
        h('li', null, 'Incremental, stepwise changes over a revolution')));

    // Presenter and links, so interviewers can revisit. LIVE_URL is the GitHub Pages copy.
    // Links are inert anchors: nothing is fetched at runtime.
    var LIVE_URL = 'https://sam-wo.github.io/assay-copilot/'; // GitHub Pages, live once the repo is public
    var REPO_URL = 'https://github.com/Sam-Wo/assay-copilot'; // public after the interview
    function link(url, text) { return h('a', { class: 'pr-link', href: url, target: '_blank', rel: 'noopener noreferrer' }, text); }
    var footer = h('div', { class: 'pr-footer' },
      h('span', { class: 'pr-thanks' }, 'Thank you'),
      h('span', { class: 'pr-sep', 'aria-hidden': 'true' }, '·'),
      h('span', { class: 'pr-thanks muted' }, 'Questions'),
      h('span', { class: 'pr-who' },
        h('strong', null, 'Peter F. Renz'),
        h('span', { class: 'pr-sep', 'aria-hidden': 'true' }, '·'),
        h('span', { class: 'muted' }, 'Code: '), link(REPO_URL, 'github.com/Sam-Wo/assay-copilot'),
        LIVE_URL ? [h('span', { class: 'pr-sep', 'aria-hidden': 'true' }, '·'), h('span', { class: 'muted' }, 'Try it: '),
          link(LIVE_URL, LIVE_URL.replace(/^https?:\/\//, '').replace(/\/$/, ''))] : null));

    el.appendChild(h('div', { class: 'pr-wrap' },
      h('div', { class: 'pr-grid' }, story, worked, changed),
      closing,
      footer));
  }

  AC.registerSection({
    num: 7,
    id: 'process',
    title: 'Process: what worked and what did not',
    kicker: 'A tool I built that scientists did not use, and what it taught me.',
    build: build
  });
})(window.AC);
