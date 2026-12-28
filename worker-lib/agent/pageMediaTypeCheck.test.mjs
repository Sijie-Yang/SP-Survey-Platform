import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import { mediaTypeProblems, picturelessMediaReads } from './pageMediaTypeCheck.mjs';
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
