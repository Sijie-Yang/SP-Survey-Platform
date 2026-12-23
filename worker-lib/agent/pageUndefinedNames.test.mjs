import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import { undefinedNameProblems } from './pageUndefinedNames.mjs';
import { checkGeneratedPage } from './spSchemeGenerate.mjs';

const page = (code, extra = '') => `<!doctype html>\n<html>\n<head><title>x</title>${extra}</head>\n<body>\n<main id="app"><p>加载中…</p></main>\n<script>\n${code}\n</script>\n</body>\n</html>`;

// What a model wrote on production (2026-12-24 self test): show() indexes a list of screen functions that is never defined.
const NO_SCREENS_LIST = `SPSite.onReady(function (ctx) {
  var app = document.getElementById('app');
  var ids = ['welcome', 'photos'];
  var screen = 0;
  function show(n) { screen = n; SPSite.showing(ids[n]); screens[n](); }
  function next() { if (screen + 1 < screens.length) show(screen + 1); }
  function welcome() { app.innerHTML = '<button id="go">开始</button>'; document.getElementById('go').onclick = next; }
  function photos() { app.innerHTML = '<p>photos</p>'; }
  show(0);
});`;

describe('names a page uses but never defines', () => {
  it('finds nothing in the example page', () => {
    assert.deepEqual(undefinedNameProblems(buildExampleSite()), []);
  });

  it('names the list the page never defines', () => {
    const problems = undefinedNameProblems(page(NO_SCREENS_LIST));
    assert.deepEqual(problems.map((p) => p.undefinedName), ['screens']);
    assert.match(problems[0].message, /ReferenceError: screens is not defined/);
  });

  it('is fine once the list is defined (also after its use, as var is hoisted)', () => {
    const fixed = NO_SCREENS_LIST.replace('  show(0);', '  var screens = [welcome, photos];\n  show(0);');
    assert.deepEqual(undefinedNameProblems(page(fixed)), []);
  });

  it('leaves browser globals, element ids, window.x, typeof checks and object keys alone', () => {
    const code = `window.lib = {};
lib.go = function (e) { e.preventDefault(); localStorage.setItem('k', 1); requestAnimationFrame(function () {}); };
var o = { notAName: 1 }; o.alsoNot = new HTMLInputElement === undefined;
if (typeof ELIG === 'function') ELIG({});
app.textContent = navigator.userAgent + innerWidth + event;
fetch('/x').then(function (r) { return r.json(); }).catch(function (err) { console.log(err, arguments); });
outer: for (const k of Object.keys(o)) { if (k) break outer; }`;
    assert.deepEqual(undefinedNameProblems(page(code)), []);
  });

  it('does not judge a page that loads an outside script', () => {
    assert.deepEqual(undefinedNameProblems(page('THREE.Scene();', '<script src="https://cdn.example.org/three.js"></script>')), []);
  });

  it('leaves a page with a syntax error to the syntax check', () => {
    assert.deepEqual(undefinedNameProblems(page('function (')), []);
  });

  it('makes the page writer check refuse such a page', () => {
    const html = buildExampleSite().replace('SPSite.onReady(', 'missingThing.go(); SPSite.onReady(');
    const summary = checkGeneratedPage(html);
    assert.equal(summary.ok, false);
    assert.ok(summary.problems.some((p) => p.undefinedName === 'missingThing'));
  });
});
