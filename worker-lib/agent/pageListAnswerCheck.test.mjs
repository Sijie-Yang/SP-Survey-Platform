import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import { listAnswerProblems, listAnswersToOneChoice } from './pageListAnswerCheck.mjs';
import { checkGeneratedPage } from './spSchemeGenerate.mjs';

const page = (js, extra = {}) => `<!doctype html><html><head><script type="application/json" id="sp-scheme">${JSON.stringify({
  format: 'sp-scheme-package', spScheme: '2.0', survey: { title: 'T', pages: [{ name: 'p', elements: [
    { type: 'imagepicker', name: 'park_pick', title: 'Pick 3', imageCount: 12, ...extra },
    { type: 'radiogroup', name: 'often', title: 'How often', choices: ['a', 'b'] },
    { type: 'checkbox', name: 'why', title: 'Why', choices: ['a', 'b'] },
    { type: 'comment', name: 'note', title: 'Note' },
  ] }] },
})}</script></head><body><main id="app"></main><script>SPSite.onReady(function (ctx) {\n${js}\n});</script></body></html>`;

describe('listAnswerProblems', () => {
  it('finds nothing in the example page', () => {
    assert.deepEqual(listAnswerProblems(buildExampleSite()), []);
  });

  it('names a one-choice picker that is sent a copy of a list (bench 2026-12-24: pick 3 of 12 parks)', () => {
    const html = page(`var selected = [];
      next.onclick = function () { SPSite.answer('park_pick', selected.slice()).then(go); };`);
    assert.deepEqual(listAnswersToOneChoice(html), [{ name: 'park_pick', type: 'imagepicker' }]);
    const [problem] = listAnswerProblems(html);
    assert.match(problem.message, /"park_pick" is declared as "imagepicker", which takes ONE choice/);
    assert.match(problem.message, /"multiSelect": true/);
  });

  it('follows a name the page only ever sets up as a list, and a list written out', () => {
    assert.deepEqual(listAnswersToOneChoice(page(`var chosen = [];
      var values = chosen.map(function (i) { return q.choices[i].value; });
      SPSite.answer('park_pick', values).then(go);
      SPSite.answer("often", [a, b]);`)), [{ name: 'park_pick', type: 'imagepicker' }, { name: 'often', type: 'radiogroup' }]);
    assert.match(listAnswerProblems(page(`SPSite.answer('often', [a]);`))[0].message, /use type "checkbox"/);
  });

  it('follows a chain on a copy of a list (bench 2026-12-25: chosen.slice().sort(…).map(…))', () => {
    assert.deepEqual(listAnswersToOneChoice(page(`var chosen = [];
      go.onclick = function () {
        var values = chosen.slice().sort(function (a, b) { return a - b; }).map(function (i) { return q.choices[i].value; });
        SPSite.answer('park_pick', values).then(next);
      };`)), [{ name: 'park_pick', type: 'imagepicker' }]);
    assert.deepEqual(listAnswersToOneChoice(page(`var all = Array.from(box.children); SPSite.answer('often', all);`)), [{ name: 'often', type: 'radiogroup' }]);
  });

  it('leaves one value, a picker declared for several, other kinds, and a name set up as anything else alone', () => {
    assert.deepEqual(listAnswersToOneChoice(page(`var selected = null;
      function a() { var picked = []; SPSite.answer('why', picked.slice()); }
      function b() { var picked = choice.value; SPSite.answer('park_pick', picked); }
      SPSite.answer('park_pick', selected); SPSite.answer('often', q.choices[0].value);
      SPSite.answer('note', text.slice(0, 500));`)), []);
    assert.deepEqual(listAnswersToOneChoice(page(`var selected = []; SPSite.answer('park_pick', selected.slice());`, { multiSelect: true })), []);
  });

  it('is part of the page writer\'s check', () => {
    const html = buildExampleSite().replace('SPSite.onReady(function', "var __l = function (a, b) { SPSite.answer('safety_duel', [a, b]); };\nSPSite.onReady(function");
    const summary = checkGeneratedPage(html);
    assert.equal(summary.ok, false);
    assert.ok(summary.problems.some((p) => /"safety_duel" is declared as "imagepicker", which takes ONE choice/.test(p.message)));
    assert.equal(checkGeneratedPage(buildExampleSite()).ok, true);
  });
});
