import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import { rankingAnswerProblems, rankingAnswerSlips } from './pageRankingAnswerCheck.mjs';
import { checkGeneratedPage } from './spSchemeGenerate.mjs';

const page = (js, extra = {}, more = []) => `<!doctype html><html><head><script type="application/json" id="sp-scheme">${JSON.stringify({
  format: 'sp-scheme-package', spScheme: '2.0', survey: { title: 'T', pages: [{ name: 'p', elements: [
    { type: 'imageranking', name: 'top3', title: 'Pick your 3 favourite parks and order them', imageCount: 12, ...extra },
    { type: 'comment', name: 'note', title: 'Note' },
    ...more,
  ] }] },
})}</script></head><body><main id="app"></main><script>SPSite.onReady(function (ctx) {\n${js}\n});</script></body></html>`;

describe('rankingAnswerProblems', () => {
  it('finds nothing in the example page', () => {
    assert.deepEqual(rankingAnswerProblems(buildExampleSite()), []);
  });

  it('names a top-3 of 12 declared without maxSelectedChoices (bench 2026-12-25)', () => {
    const html = page(`var chosen = [];
      next.disabled = chosen.length !== 3;
      next.onclick = function () {
        if (chosen.length !== 3) return;
        var value = chosen.map(function (i) { return q.choices[i].value; });
        SPSite.answer('top3', value, { shown: shown }).then(go);
      };`);
    assert.deepEqual(rankingAnswerSlips(html).map((s) => [s.name, s.problem, s.n, s.items]), [['top3', 'top', 3, 12]]);
    const [problem] = rankingAnswerProblems(html);
    assert.match(problem.message, /declare "maxSelectedChoices": 3 on "top3"/);
    assert.match(problem.message, /Rank all 12 items/);
  });

  it('leaves a top-3 declared with maxSelectedChoices: 3, and a full ranking, alone', () => {
    const js = `var chosen = [];
      if (chosen.length === 3) SPSite.answer('top3', chosen.slice());`;
    assert.deepEqual(rankingAnswerSlips(page(js, { maxSelectedChoices: 3 })), []);
    assert.deepEqual(rankingAnswerSlips(page(`var order = [];
      if (order.length === 12) SPSite.answer('top3', order.slice());`)), []);
    // Two different numbers: not read as one top-N.
    assert.deepEqual(rankingAnswerSlips(page(`var picked = [];
      if (picked.length < 3 || picked.length > 5) return; SPSite.answer('top3', picked);`)), []);
  });

  it('leaves a top-3 page alone whose only number is a "more than 1" test (bench 2026-12-29)', () => {
    // The count comes from SPSite.getQuestion(name).rankCount; `order.length > 1` only shows a swap button.
    const html = page(`var maxPick = q.rankCount || 3; var order = [];
      if (order.length > 1) controls.appendChild(up);
      nextBtn.disabled = order.length !== maxPick;
      nextBtn.onclick = function () { if (order.length !== maxPick) return; SPSite.answer('top3', order.slice()); };`, { maxSelectedChoices: 3 });
    assert.deepEqual(rankingAnswerSlips(html), []);
    // The same test next to a real top-3 without the declaration is still named.
    assert.deepEqual(rankingAnswerSlips(page(`var order = [];
      if (order.length > 1) controls.appendChild(up);
      if (order.length !== 3) return; SPSite.answer('top3', order.slice());`)).map((s) => [s.problem, s.n]), [['top', 3]]);
  });

  it('names each place sent as its own keyed answer (bench 2026-12-27)', () => {
    const html = page(`var order = [];
      var calls = order.map(function (v, i) {
        return SPSite.answer('top3', v, { key: 'rank_' + (i + 1), shown: shownNames });
      });`, { maxSelectedChoices: 3 });
    assert.deepEqual(rankingAnswerSlips(html).map((s) => [s.name, s.problem]), [['top3', 'keyed']]);
    assert.match(rankingAnswerProblems(html)[0].message, /Send the whole order in one call/);
    assert.deepEqual(rankingAnswerSlips(page(`SPSite.answer('top3', order[0], { key: 'first' });`, { maxSelectedChoices: 3 })).map((s) => s.problem), ['keyed']);
  });

  it('leaves a list keyed by something other than a place alone (one ranking per landscape)', () => {
    assert.deepEqual(rankingAnswerSlips(page(`function done(p) { SPSite.answer('top3', p, { key: L, shown: names }); }`)), []);
    assert.deepEqual(rankingAnswerSlips(page(`var order = [];
      SPSite.answer('top3', order, { key: 'set_' + (k + 1) });`)), []);
  });

  it('sends the page back from the page writer check', () => {
    const html = page(`var chosen = [];
      if (chosen.length !== 3) return;
      SPSite.answer('top3', chosen.slice());`);
    const summary = checkGeneratedPage(html);
    assert.equal(summary.ok, false);
    assert.ok((summary.problems || []).some((p) => /maxSelectedChoices/.test(p.message)));
  });
});
