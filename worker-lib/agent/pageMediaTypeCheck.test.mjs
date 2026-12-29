import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import { mediaTypeProblems, oneRoundTrialsReads, picturelessMediaReads } from './pageMediaTypeCheck.mjs';
import { checkGeneratedPage } from './spSchemeGenerate.mjs';

const page = (element, js) => `<!doctype html><html><head><script type="application/json" id="sp-scheme">${JSON.stringify({
  format: 'sp-scheme-package', spScheme: '2.0', survey: { title: 'T', pages: [{ name: 'p', elements: [element] }] },
})}</script></head><body><main id="app"></main><script>SPSite.onReady(function (ctx) {\n${js}\n});</script></body></html>`;

const point = (type) => ({ type, name: 'attention_point', title: 'Click', imageCount: 1, trialCount: 4 });

describe('mediaTypeProblems', () => {
  it('finds nothing in the example page', () => {
    assert.deepEqual(mediaTypeProblems(buildExampleSite()), []);
  });

  it('names a custom question with imageCount whose pictures the page reads (self test 2026-12-29)', () => {
    const html = page(point('custom'), `var media = SPSite.getQuestion('attention_point').trials[0].media[0]; app.innerHTML = media.url;`);
    assert.deepEqual(picturelessMediaReads(html), ['attention_point']);
    const [problem] = mediaTypeProblems(html);
    assert.match(problem.message, /declared as "custom" with "imageCount"/);
    assert.match(problem.message, /imageannotation/);
    assert.equal(checkGeneratedPage(html).ok, false);
  });

  it('follows a variable holding the question', () => {
    const html = page(point('rating'), `var q = SPSite.getQuestion("attention_point");\nvar m = q.trials[1].media;`);
    assert.deepEqual(picturelessMediaReads(html), ['attention_point']);
  });

  it('leaves image types alone', () => {
    const html = page(point('imageannotation'), `var media = SPSite.getQuestion('attention_point').trials[0].media[0];`);
    assert.deepEqual(picturelessMediaReads(html), []);
  });

  it('leaves a custom question with imageCount alone when the page never reads its pictures', () => {
    const html = page(point('custom'), `SPSite.answer('attention_point', {x: 1}, { trial: 0 });`);
    assert.deepEqual(picturelessMediaReads(html), []);
  });
});

describe('oneRoundTrialsReads', () => {
  const rank = { type: 'imageranking', name: 'park_rank', title: 'Pick 3', imageCount: 12, maxSelectedChoices: 3 };

  it('names a one-round question whose rounds the page reads (self test 2026-12-30)', () => {
    const html = page(rank, `var q = SPSite.getQuestion('park_rank');\nvar trial = q.trials[0];\nvar media = trial.media || [];`);
    assert.deepEqual(oneRoundTrialsReads(html), ['park_rank']);
    const [problem] = mediaTypeProblems(html);
    assert.match(problem.message, /declared with one round/);
    assert.equal(checkGeneratedPage(html).ok, false);
  });

  it('leaves a question with trialCount above 1 alone', () => {
    const html = page({ ...rank, trialCount: 3 }, `var trial = SPSite.getQuestion('park_rank').trials[0];`);
    assert.deepEqual(oneRoundTrialsReads(html), []);
  });

  it('leaves a page alone that tests .trials first or also reads .media', () => {
    assert.deepEqual(oneRoundTrialsReads(page(rank, `var q = SPSite.getQuestion('park_rank'); var m = q.trials ? q.trials[0].media : q.media;`)), []);
    assert.deepEqual(oneRoundTrialsReads(page(rank, `var q = SPSite.getQuestion('park_rank'); var m = (q.media || []).concat(q.trials && q.trials[0] ? [] : []);`)), []);
  });

  it('does not mix up a reused variable name', () => {
    const two = `<!doctype html><html><head><script type="application/json" id="sp-scheme">${JSON.stringify({
      format: 'sp-scheme-package', spScheme: '2.0', survey: { title: 'T', pages: [{ name: 'p', elements: [
        { type: 'consent', name: 'consent', title: 'OK' }, { type: 'imagepicker', name: 'duel', imageCount: 2, trialCount: 5 },
      ] }] },
    })}</script></head><body><main id="app"></main><script>SPSite.onReady(function () {
function a() { var q = SPSite.getQuestion('consent'); app.textContent = q.title; }
function b() { var q = SPSite.getQuestion('duel'); app.textContent = q.trials[0].media.length; }
});</script></body></html>`;
    assert.deepEqual(oneRoundTrialsReads(two), []);
  });

  it('finds nothing in the example page', () => {
    assert.deepEqual(oneRoundTrialsReads(buildExampleSite()), []);
  });
});
