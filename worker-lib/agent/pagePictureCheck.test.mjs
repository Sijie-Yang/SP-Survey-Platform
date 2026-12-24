import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import { drawnQuestions, pictureProblems } from './pagePictureCheck.mjs';

const question = (type, name, more = {}) => ({ type, name, title: name, ...more });
const page = (elements, js) => `<!doctype html><html><head><script type="application/json" id="sp-scheme">${JSON.stringify({
  format: 'sp-scheme-package', spScheme: '2.0', survey: { title: 'T', pages: [{ name: 'p', elements }] },
})}</script></head><body><main id="app"></main><script>SPSite.onReady(function (ctx) {\n${js}\n});</script></body></html>`;

const CLICK = question('imageannotation', 'spot', { imageCount: 1, trialCount: 4 });
const DRAWN = { imageCount: 1, trialCount: 4, imageSelectionMode: 'huggingface_random', randomImageSelection: true };
const SAFE = question('imagerating', 'safe', DRAWN);
const PLAIN = question('rating', 'calm', { trialCount: 4 });
const FLOW = `var flow = SPSite.flow([
  { id: 'hello', title: 'Hello', draw: hello },
  { id: 'street', title: 'Street', rounds: 4, steps: [{ title: 'Click', draw: click }, { title: 'Rate', draw: rate }] },
  { id: 'last', title: 'Last', draw: last }
]);
function hello() { app.onclick = function () { flow.next(); }; }
function last() { app.onclick = function () { flow.next(); }; }
flow.start();`;

describe('pictureProblems', () => {
  it('finds nothing in the example page', () => {
    assert.deepEqual(drawnQuestions(buildExampleSite()).map((q) => q.name), ['safety_duel', 'scene_scales']);
    assert.deepEqual(pictureProblems(buildExampleSite()), []);
  });

  it('names two questions with pictures asked in one round (bench 2026-12-24: click, then rate "the same picture")', () => {
    const twoDraws = page([CLICK, SAFE, PLAIN], `${FLOW}
function click(round) { var q = SPSite.getQuestion('spot'); show(q.trials[round].media[0]); SPSite.answer('spot', {}, { trial: round }).then(function () { flow.next(); }); }
function rate(round) { var q = SPSite.getQuestion('safe'); show(q.trials[round].media[0]); SPSite.answer('safe', 3, { trial: round }).then(function () { flow.next(); }); }
function show(file) { app.innerHTML = '<img src="' + file.url + '">'; }`);
    const found = pictureProblems(twoDraws);
    assert.equal(found.length, 1);
    assert.deepEqual(found[0].pictures, ['spot', 'safe']);
    assert.match(found[0].message, /One round of "street" is about one picture/);
    assert.match(found[0].message, /Keep the picture on ONE question, "spot", and declare "safe" as plain question/);
    // The names kept in a list beside the functions (var SCALES = [...]) are read too.
    const listed = page([SAFE, question('imagerating', 'lively', DRAWN)], `var SCALES = ['safe', 'lively'];
var flow = SPSite.flow([{ id: 'rate', title: 'Rate', rounds: 4, draw: rate }]);
function rate(round) {
  var qs = SCALES.map(function (n) { return SPSite.getQuestion(n); });
  app.innerHTML = '<img src="' + qs[0].trials[round].media[0].url + '">';
  qs.forEach(function (q) { SPSite.answer(q.name, 3, { trial: round }).then(function () { flow.next(); }); });
}
flow.start();`);
    assert.deepEqual(pictureProblems(listed)[0].pictures, ['safe', 'lively']);
  });

  it('is content with one picture per round, and with two questions with pictures in two entries', () => {
    const onePicture = page([CLICK, question('rating', 'safe', { trialCount: 4 }), PLAIN], `${FLOW}
function click(round) { var q = SPSite.getQuestion('spot'); app.innerHTML = q.trials[round].media[0].url; SPSite.answer('spot', {}, { trial: round }).then(function () { flow.next(); }); }
function rate(round) { ['safe', 'calm'].forEach(function (n) { SPSite.answer(n, 3, { trial: round }); }); flow.next(); }`);
    assert.deepEqual(pictureProblems(onePicture), []);
    const twoEntries = page([CLICK, SAFE], `var flow = SPSite.flow([
  { id: 'click', title: 'Click', rounds: 4, draw: click },
  { id: 'rate', title: 'Rate', rounds: 4, draw: rate }
]);
function click(round) { var q = SPSite.getQuestion('spot'); app.innerHTML = q.trials[round].media[0].url; SPSite.answer('spot', {}, { trial: round }).then(function () { flow.next(); }); }
function rate(round) { var q = SPSite.getQuestion('safe'); app.innerHTML = q.trials[round].media[0].url; SPSite.answer('safe', 3, { trial: round }).then(function () { flow.next(); }); }
flow.start();`);
    assert.deepEqual(pictureProblems(twoEntries), []);
  });

  it('says nothing about code two entries share, or a helper of the same name inside another screen', () => {
    const shared = page([CLICK, SAFE], `var flow = SPSite.flow([
  { id: 'click', title: 'Click', rounds: 4, draw: task },
  { id: 'rate', title: 'Rate', rounds: 4, draw: task }
]);
function task(round) { var name = flow.id() === 'click' ? 'spot' : 'safe'; var q = SPSite.getQuestion(name); app.innerHTML = q.trials[round].media[0].url; SPSite.answer(name, 3, { trial: round }).then(function () { flow.next(); }); }
flow.start();`);
    assert.deepEqual(pictureProblems(shared), []);
    const sameName = page([CLICK, SAFE], `var flow = SPSite.flow([
  { id: 'click', title: 'Click', rounds: 4, draw: click },
  { id: 'rate', title: 'Rate', draw: rate }
]);
function click(round) { function refresh() { app.title = 'spot'; } var q = SPSite.getQuestion('spot'); app.innerHTML = q.trials[round].media[0].url; refresh(); SPSite.answer('spot', {}, { trial: round }).then(function () { flow.next(); }); }
function rate() { function refresh() { app.title = 'safe'; } var q = SPSite.getQuestion('safe'); app.innerHTML = q.media[0].url; refresh(); SPSite.answer('safe', 3).then(function () { flow.next(); }); }
flow.start();`);
    assert.deepEqual(pictureProblems(sameName), []);
  });

  it('names a question with pictures on a page that draws its own and never reads the platform\'s (production 2026-12-24)', () => {
    const own = (options) => page([question('custom', 'spot', { trialCount: 4 }), SAFE, PLAIN], `var files = SPSite.draw('streets', 4);
var flow = SPSite.flow([{ id: 'street', title: 'Street', rounds: 4, draw: street }]);
function street(round) {
  var file = files[round];
  app.innerHTML = '<img src="' + file.url + '">';
  [{ name: 'safe' }, { name: 'calm' }].forEach(function (item) { SPSite.answer(item.name, 3, ${options}).then(function () { flow.next(); }); });
}
flow.start();`);
    const found = pictureProblems(own('{ trial: round }'));
    assert.equal(found.length, 1);
    assert.deepEqual(found[0].pictures, ['safe']);
    assert.match(found[0].message, /never reads those pictures/);
    assert.match(found[0].message, /shown: \[file\.name\]/);
    // The page says what it showed: that is what is stored (the walk-through passes it too).
    assert.deepEqual(pictureProblems(own('{ trial: round, shown: [file.name] }')), []);
    assert.deepEqual(pictureProblems(own('{ key: file.name }')), []);
  });

  it('leaves a page without pictures from the platform, with a script from another file, or one that does not parse', () => {
    assert.deepEqual(pictureProblems(page([PLAIN], "SPSite.answer('calm', 3, { trial: 0 });")), []);
    const broken = page([SAFE], "SPSite.answer('safe', 3, { trial: 0 }); function (");
    assert.deepEqual(pictureProblems(broken), []);
    const outside = page([SAFE], "SPSite.answer('safe', 3, { trial: 0 });").replace('<main', '<script src="https://example.org/a.js"></script><main');
    assert.deepEqual(pictureProblems(outside), []);
    assert.deepEqual(pictureProblems(''), []);
  });
});
