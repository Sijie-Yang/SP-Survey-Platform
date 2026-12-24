import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import { kindProblems, mistakenKinds } from './pageKindCheck.mjs';
import { checkGeneratedPage } from './spSchemeGenerate.mjs';

const page = (js) => `<!doctype html><html><head><script type="application/json" id="sp-scheme">${JSON.stringify({
  format: 'sp-scheme-package', spScheme: '2.0', survey: { title: 'T', pages: [{ name: 'p', elements: [{ type: 'comment', name: 'note', title: 'Note' }, { type: 'radiogroup', name: 'age', title: 'Age', choices: ['a', 'b'] }] }] },
})}</script></head><body><main id="app"></main><script>SPSite.onReady(function (ctx) {\n${js}\n});</script></body></html>`;

describe('kindProblems', () => {
  it('finds nothing in the example page', () => {
    assert.deepEqual(kindProblems(buildExampleSite()), []);
  });

  it('names a kind compared with a type of another kind (bench 2026-12-24: q.kind === "comment", then q.choices.forEach on it)', () => {
    const html = page(`ctx.questions.forEach(function (q) {
      if (q.kind === 'comment') { box(q); } else { q.choices.forEach(function (c) { row(c); }); }
    });`);
    assert.deepEqual(mistakenKinds(html), [{ value: 'comment', kind: 'text' }]);
    const [problem] = kindProblems(html);
    assert.match(problem.message, /"comment"/);
    assert.match(problem.message, /a "comment" question has kind "text"/);
    assert.match(problem.message, /q\.type === "comment"/);
  });

  it('reads the comparison either way round and with !=', () => {
    assert.deepEqual(mistakenKinds(page(`if ('radiogroup' == q.kind || item.q.kind !== "checkbox") go();`)), [
      { value: 'checkbox', kind: 'multiChoice' }, { value: 'radiogroup', kind: 'choice' },
    ]);
  });

  it('leaves real kinds, types that are their own kind, and the page\'s own words alone', () => {
    assert.deepEqual(mistakenKinds(page(`if (q.kind === 'text' || q.kind === 'multiChoice' || q.kind === 'rating' || q.kind === 'display') go();
      if (file.kind === 'photo' || step.kind === 'intro') show();
      if (q.type === 'comment') box(q);`)), []);
  });

  it('is part of the page writer\'s check, so the model is asked to put it right', () => {
    const html = buildExampleSite().replace('SPSite.onReady(function', "var __k = function (q) { return q.kind === 'comment'; };\nSPSite.onReady(function");
    const summary = checkGeneratedPage(html);
    assert.equal(summary.ok, false);
    assert.ok(summary.problems.some((p) => /kind "text"/.test(p.message)));
    assert.equal(checkGeneratedPage(buildExampleSite()).ok, true);
  });
});
