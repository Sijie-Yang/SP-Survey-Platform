import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { walkScreenCode, walkScreenCodeBlock, WHOLE_PAGE_CHARS, EXCERPT_CHARS } from './walkScreenCode.mjs';

const SCHEME = '<script type="application/json" id="sp-scheme">{"format":"sp-scheme-package","survey":{"title":"T","pages":[{"name":"check","elements":[{"type":"text","name":"check_word"}]}]}}</script>';
const SMALL = `<!doctype html><html><head>${SCHEME}</head><body><div id="app"></div><script>
SPSite.onReady(function () {
  var WORD = '蓝天';
  app.innerHTML = '<h2>输入验证词</h2><p>请输入这两个字：<b>' + WORD + '</b></p><input id="word"><button id="next" disabled>下一步</button>';
  box.addEventListener('input', function () { next.disabled = box.value.trim() !== WORD; });
});
</script></body></html>`;

test('a short page is handed over whole, without the survey JSON', () => {
  const found = walkScreenCode(SMALL, { stoppedAt: '输入验证词' });
  assert.equal(found.whole, true);
  assert.match(found.text, /var WORD = '蓝天'/);
  assert.match(found.text, /next\.disabled = box\.value\.trim\(\) !== WORD/);
  assert.doesNotMatch(found.text, /sp-scheme-package/);
  assert.match(found.text, /id="sp-scheme"/);
});

test('the block tells the model to judge from the code', () => {
  const block = walkScreenCodeBlock(SMALL, { stoppedAt: '输入验证词' });
  assert.match(block, /<page-code>/);
  assert.match(block, /Judge the screen from this code, not from the list of questions/);
  assert.equal(walkScreenCodeBlock('', { stoppedAt: 'x' }), '');
  assert.equal(walkScreenCodeBlock(null, {}), '');
});

function longPage() {
  const filler = (tag) => Array.from({ length: 900 }, (_, i) => `  function ${tag}${i}() { return document.getElementById('${tag}-${i}'); }`).join('\n');
  return `<!doctype html><html><head>${SCHEME}</head><body><script>
${filler('before')}
  function check() {
    var WORD = '蓝天';
    app.innerHTML = '<h2>输入验证词</h2>' + '<button id="next" disabled>下一步</button>';
    box.addEventListener('input', function () { next.disabled = box.value.trim() !== WORD; });
  }
${filler('middle')}
  function comment() {
    SPSite.answer('late_comment', box.value);
  }
${filler('after')}
</script></body></html>`;
}

test('a long page: the lines around the screen, the button and the questions never recorded', () => {
  const page = longPage();
  assert.ok(page.length > WHOLE_PAGE_CHARS);
  const found = walkScreenCode(page, { stoppedAt: '输入验证词', neverRecorded: ['late_comment'] });
  assert.equal(found.whole, false);
  assert.match(found.text, /--- lines \d+-\d+ of \d+ ---/);
  assert.match(found.text, /var WORD = '蓝天'/);
  assert.match(found.text, /SPSite\.answer\('late_comment'/);
  assert.ok(found.text.length <= EXCERPT_CHARS + 200);
  assert.doesNotMatch(found.text, /before0\b/);
});

test('a long page where nothing is found gives no code (the model is then told to read the draft)', () => {
  assert.equal(walkScreenCode(longPage(), { stoppedAt: 'A screen that is not there at all' }), null);
  assert.equal(walkScreenCode(longPage(), {}), null);
});

test('data the page carries is left out', () => {
  const rows = JSON.stringify(Array.from({ length: 2000 }, (_, i) => ({ id: i, name: `place ${i}`, km: i * 1.5 })));
  const page = SMALL.replace("var WORD = '蓝天';", `var WORD = '蓝天'; var TABLE = ${rows};`);
  assert.ok(page.length > WHOLE_PAGE_CHARS);
  const found = walkScreenCode(page, { stoppedAt: '输入验证词' });
  assert.equal(found.whole, true);
  assert.match(found.text, /\[\[SP-DATA-1\]\]/);
  assert.doesNotMatch(found.text, /place 1999/);
});

test('words kept in a table of texts: the lines where that key is used come too', () => {
  const filler = (tag) => Array.from({ length: 900 }, (_, i) => `  function ${tag}${i}() { return document.getElementById('${tag}-${i}'); }`).join('\n');
  const page = `<!doctype html><html><head>${SCHEME}</head><body><script>
  var T = {
    rateTitle: 'Please rate this nighttime street scene',
    next: 'Next photo'
  };
${filler('a')}
  function rate() {
    app.innerHTML = '<h2>' + t.rateTitle + '</h2><div class="ticks" role="group">' + ticks + '</div>';
  }
${filler('b')}
</script></body></html>`;
  const found = walkScreenCode(page, { stoppedAt: 'Please rate this nighttime street scene' });
  assert.equal(found.whole, false);
  assert.match(found.text, /rateTitle: 'Please rate/);
  assert.match(found.text, /class="ticks" role="group"/);
});
