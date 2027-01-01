import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import { listAnswerProblems, listAnswersToOneChoice, objectAnswersToOneValue, requiredNeverAnswered } from './pageListAnswerCheck.mjs';
import { checkGeneratedPage } from './spSchemeGenerate.mjs';

const page = (js, extra = {}) => `<!doctype html><html><head><script type="application/json" id="sp-scheme">${JSON.stringify({
  format: 'sp-scheme-package', spScheme: '2.0', survey: { title: 'T', pages: [{ name: 'p', elements: [
    { type: 'imagepicker', name: 'park_pick', title: 'Pick 3', imageCount: 12, ...extra },
    { type: 'radiogroup', name: 'often', title: 'How often', choices: ['a', 'b'] },
    { type: 'checkbox', name: 'why', title: 'Why', choices: ['a', 'b'] },
    { type: 'comment', name: 'note', title: 'Note' },
    { type: 'rating', name: 'score', title: 'Score', rateMin: 1, rateMax: 7 },
    { type: 'rating', name: 'label', title: 'Label', rateValues: [{ value: 'lo', text: 'Low' }, { value: 'hi', text: 'High' }] },
    { type: 'custom', name: 'extra', title: 'Extra' },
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

describe('objectAnswersToOneValue', () => {
  it('names a 1–7 rating sent an object (bench 2026-12-29: { value: rating, played: true })', () => {
    const html = page(`SPSite.answer('score', { value: rating, played: true }, { trial: round, key: file.name, shown: [file.name] });`);
    assert.deepEqual(objectAnswersToOneValue(html), [{ name: 'score', type: 'rating', kind: 'rating' }]);
    const problem = listAnswerProblems(html).find((p) => /"score"/.test(p.message));
    assert.match(problem.message, /"score" is declared as "rating", which takes a number on its scale, but the page sends an object/);
  });

  it('follows a name only ever set up as an object, and covers text', () => {
    assert.deepEqual(objectAnswersToOneValue(page(`var rec = { text: t, at: Date.now() }; SPSite.answer('note', rec);`)), [{ name: 'note', type: 'comment', kind: 'text' }]);
  });

  it('leaves plain values, custom questions and ratings with their own values alone', () => {
    assert.deepEqual(objectAnswersToOneValue(page(`SPSite.answer('score', Number(v), { trial: 0 });
      var rec = 3; rec = { a: 1 }; SPSite.answer('score', rec);
      SPSite.answer('extra', { a: 1 });
      SPSite.answer('label', { value: 'hi' });
      SPSite.answer('often', { value: 'a' });`)), []);
    assert.deepEqual(objectAnswersToOneValue(buildExampleSite()), []);
  });

  it('names a one-choice picker sent an object with no choice value (bench 2026-12-30: { order: [...] })', () => {
    const html = page(`var order = [];
      media.forEach(function (m, i) { var value = 'image_' + i; tile(value); });
      next.onclick = function () { var value = { order: order.slice() }; SPSite.answer('park_pick', value, { shown: shown }).then(go); };`);
    assert.deepEqual(objectAnswersToOneValue(html), [{ name: 'park_pick', type: 'imagepicker', kind: 'choice' }]);
    const problem = listAnswerProblems(html).find((p) => /"park_pick"/.test(p.message));
    assert.match(problem.message, /takes ONE of its choices, but the page sends an object/);
    assert.match(problem.message, /"multiSelect": true/);
    assert.deepEqual(objectAnswersToOneValue(page(`SPSite.answer('often', { picked: 'a' });`)), [{ name: 'often', type: 'radiogroup', kind: 'choice' }]);
  });

  it('leaves choice objects the platform reads alone (value, text, name)', () => {
    assert.deepEqual(objectAnswersToOneValue(page(`SPSite.answer('park_pick', { name: file.name });
      var c = { value: v, at: 1 }; SPSite.answer('often', c);
      SPSite.answer('often', { text: 'a' });
      SPSite.answer('park_pick', { value });
      var v2 = { order: [] }; var v2 = 'image_1'; SPSite.answer('often', v2);`)), []);
  });

  it('is part of the page writer\'s check', () => {
    const summary = checkGeneratedPage(page(`SPSite.answer('score', { value: 3, played: true });`));
    assert.equal(summary.ok, false);
    assert.ok(summary.problems.some((p) => /"score" is declared as "rating", which takes a number on its scale, but the page sends an object/.test(p.message)));
  });
});

describe('requiredNeverAnswered', () => {
  const rated = (js) => page(js, { isRequired: true });

  it('names a required question the page only reads for its pictures (bench 2027-01-01: rate 30 streets on four scales)', () => {
    const html = rated(`var steps = [{ rounds: SPSite.getQuestion('park_pick').trialCount }];
      var q = SPSite.getQuestion('park_pick');
      show(q.trials[0].media[0].url, q.title);
      SCALES.forEach(function (s) { SPSite.answer(s.name, picked[s.name], { trial: 0 }); });`);
    assert.deepEqual(requiredNeverAnswered(html), [{ name: 'park_pick', type: 'imagepicker' }]);
    const found = listAnswerProblems(html).find((p) => /only reads it/.test(p.message));
    assert.match(found.message, /"park_pick" \("imagepicker"\) is required/);
    assert.match(found.message, /"isRequired": false/);
  });

  it('leaves alone a question that is answered by its name', () => {
    assert.deepEqual(requiredNeverAnswered(rated(`var q = SPSite.getQuestion('park_pick'); SPSite.answer('park_pick', 'image_0');`)), []);
  });

  it('leaves alone a question answered through the object it read', () => {
    assert.deepEqual(requiredNeverAnswered(rated(`var q = SPSite.getQuestion('park_pick'); SPSite.answer(q.name, 'image_0');`)), []);
    assert.deepEqual(requiredNeverAnswered(rated(`var q = SPSite.getQuestion('park_pick'); renderPick(q);`)), []);
    assert.deepEqual(requiredNeverAnswered(rated(`var q = SPSite.getQuestion('park_pick'); var task = { question: q };`)), []);
  });

  it('leaves alone a name written anywhere else, or not at all', () => {
    assert.deepEqual(requiredNeverAnswered(rated(`var NAMES = ['park_pick']; NAMES.forEach(function (n) { SPSite.answer(n, 'image_0'); });`)), []);
    assert.deepEqual(requiredNeverAnswered(rated(`SPSite.questions().forEach(function (q) { SPSite.answer(q.name, 1); });`)), []);
  });

  it('leaves alone a question that is not required', () => {
    assert.deepEqual(requiredNeverAnswered(page(`var q = SPSite.getQuestion('park_pick'); show(q.trials[0]);`)), []);
  });
});
