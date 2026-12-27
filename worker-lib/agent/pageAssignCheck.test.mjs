import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import { assignProblems, undeclaredAssignments } from './pageAssignCheck.mjs';
import { checkGeneratedPage } from './spSchemeGenerate.mjs';

const page = (js, extra = []) => `<!doctype html><html><head><script type="application/json" id="sp-scheme">${JSON.stringify({
  format: 'sp-scheme-package', spScheme: '2.0', survey: { title: 'T', pages: [{ name: 'p', elements: [
    { type: 'rating', name: 'score', title: 'Score', rateMin: 1, rateMax: 7 },
    ...extra,
  ] }] },
})}</script></head><body><main id="app"></main><script>SPSite.onReady(function (ctx) {\n${js}\n});</script></body></html>`;

describe('assignProblems', () => {
  it('finds nothing in the example page', () => {
    assert.deepEqual(assignProblems(buildExampleSite()), []);
  });

  it('names a group given with SPSite.assign that no question declares (self test 2026-12-28)', () => {
    const html = page(`var group = SPSite.assign('park_group', ['A', 'B', 'C', 'D']);`);
    assert.deepEqual(undeclaredAssignments(html), ['park_group']);
    const [problem] = assignProblems(html);
    assert.match(problem.message, /declares no question "park_group"/);
    assert.match(problem.message, /"type": "radiogroup", "name": "park_group"/);
    assert.equal(checkGeneratedPage(html).ok, false);
  });

  it('leaves a declared group alone, of any type', () => {
    const js = `var g = SPSite.assign("condition_group", ['A', 'B'], { weights: [7, 3] });`;
    assert.deepEqual(undeclaredAssignments(page(js, [{ type: 'radiogroup', name: 'condition_group', title: 'G', choices: ['A', 'B'] }])), []);
    assert.deepEqual(undeclaredAssignments(page(js, [{ type: 'custom', name: 'condition_group', title: 'G' }])), []);
  });

  it('ignores a page without SPSite.assign', () => {
    assert.deepEqual(undeclaredAssignments(page(`SPSite.answer('score', 3);`)), []);
  });
});
