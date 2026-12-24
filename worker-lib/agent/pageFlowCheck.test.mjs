import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import { flowProblems } from './pageFlowCheck.mjs';
import { checkGeneratedPage, contentsProblems } from './spSchemeGenerate.mjs';
import { pageScriptProblems } from './spSchemeAgent.mjs';

const example = buildExampleSite();
// The example has no closing screen (the platform shows its own); these pages add one.
const THANKS = "{ id: 'scales', title: 'Rating scales', draw: scales },\n    { id: 'thanks', title: 'Thank you', end: true, draw: thanks }";
const withThanks = example.replace("{ id: 'scales', title: 'Rating scales', draw: scales }", THANKS).replace('  function scales() {', "  function thanks() { app.innerHTML = '<h1>Thank you</h1>'; }\n\n  function scales() {");
const swap = (from, to, page = example) => { assert.ok(page.includes(from), from); return page.replace(from, to); };

describe('flowProblems', () => {
  it('finds nothing in the example page', () => {
    assert.deepEqual(flowProblems(example), []);
    assert.equal(checkGeneratedPage(example).ok, true);
  });

  it('names a thank-you screen written without end: true (shown with nothing saved)', () => {
    assert.deepEqual(flowProblems(withThanks), []);
    const page = swap('end: true, draw: thanks', 'draw: thanks', withThanks);
    const found = flowProblems(page);
    assert.deepEqual(found.map((p) => p.deadEnd), ['thanks']);
    assert.match(found[0].message, /end: true/);
    assert.match(found[0].message, /completion page/);
    const check = checkGeneratedPage(page);
    assert.equal(check.ok, false);
    assert.ok(check.problems.some((p) => p.deadEnd === 'thanks'));
  });

  it('names a screen whose button never moves on, and a flow that is never started', () => {
    assert.deepEqual(flowProblems(swap('if (r.ok) flow.next(); else go.disabled = false;', 'go.disabled = false;')).map((p) => p.deadEnd), ['welcome']);
    const unstarted = flowProblems(swap('  flow.start();\n', ''));
    assert.equal(unstarted.length, 1);
    assert.match(unstarted[0].message, /never flow\.start\(\)/);
  });

  it('follows a move through another function, a handler written in a string, and the flow handed to draw', () => {
    const viaString = swap('draw: thanks }', "draw: thanks },\n    { id: 'more', title: 'More', draw: more }", withThanks)
      .replace('  function thanks() {', "  function goOn() { flow.next(); }\n  function more() { app.innerHTML = '<button onclick=\"goOn()\">Go</button>'; }\n  function thanks() {");
    assert.deepEqual(flowProblems(viaString), []);
    const viaArgument = swap('draw: thanks }', "draw: thanks },\n    { id: 'more', title: 'More', draw: function (round, f) { app.onclick = function () { f.next(); }; } }", withThanks);
    assert.deepEqual(flowProblems(viaArgument), []);
  });

  it('says nothing when it cannot see every move', () => {
    const noEnd = swap('end: true, draw: thanks', 'draw: thanks', withThanks);
    // One handler for the whole page.
    assert.deepEqual(flowProblems(noEnd.replace('  flow.start();', "  document.addEventListener('click', function (e) { if (e.target.id === 'n') flow.next(); });\n  flow.start();")), []);
    // The flow object handed on.
    assert.deepEqual(flowProblems(noEnd.replace('  flow.start();', '  setUp(flow);\n  flow.start();')), []);
    // A list that is not written out.
    assert.deepEqual(flowProblems('<script>var list = build(); var flow = SPSite.flow(list); flow.start();</script>'), []);
    // A page kept by hand is not looked at.
    assert.deepEqual(flowProblems('<script>SPSite.screens([{ id: "a", title: "A" }], show); function show() { SPSite.showing("a"); }</script>'), []);
  });

  it('a page may not keep its screens both ways', () => {
    assert.equal(contentsProblems('<script>var flow = SPSite.flow([{ id: "a", title: "A", draw: a }]); flow.start();</script>').length, 0);
    const mixed = contentsProblems('<script>var flow = SPSite.flow([{ id: "a", title: "A", draw: a }]); function a() { SPSite.showing("a"); } flow.start();</script>');
    assert.equal(mixed.length, 1);
    assert.match(mixed[0].message, /Keep ONE way/);
  });

  it('an import over MCP is told what reading the script found', () => {
    assert.deepEqual(pageScriptProblems(example), []);
    assert.deepEqual(pageScriptProblems(''), []);
    const found = pageScriptProblems(swap('end: true, draw: thanks', 'draw: thanks', withThanks));
    assert.equal(found.length, 1);
    assert.match(found[0].message, /Screen "thanks" has no way forward/);
    assert.match(pageScriptProblems('<script>var a = ;</script>')[0].message, /./);
  });
});

describe('the preview stand-in is the platform\'s', async () => {
  const { withPreviewShim, collapsePreviewShim, SP_SITE_PREVIEW_SHIM } = await import('../../src/lib/spScheme.js');
  const { writeSpSchemePage, buildFirstMessage } = await import('./spSchemeGenerate.mjs');

  it('a model\'s copy, the two marker lines alone, or no stand-in at all all end as the current one', () => {
    const bare = collapsePreviewShim(example);
    assert.ok(bare.length < example.length - 15000);
    assert.equal(withPreviewShim(bare), example);
    assert.equal(withPreviewShim(example), example);
    const shortened = example.replace(SP_SITE_PREVIEW_SHIM, SP_SITE_PREVIEW_SHIM.replace(/flow: function[\s\S]*?\n    saveFile:/, 'saveFile:'));
    assert.notEqual(shortened, example);
    assert.equal(withPreviewShim(shortened), example);
    const none = example.replace(`${SP_SITE_PREVIEW_SHIM}\n`, '');
    assert.equal(withPreviewShim(none).includes(SP_SITE_PREVIEW_SHIM), true);
    assert.equal(withPreviewShim('<html><body>no survey here</body></html>'), '<html><body>no survey here</body></html>');
    // Cut off in the middle of the stand-in: left for the checks to report.
    const cut = example.slice(0, example.indexOf('<!-- sp-site-preview:end -->'));
    assert.equal(withPreviewShim(cut), cut);
  });

  it('the writer saves a page with the stand-in although the model wrote only the markers, and shows the model the short form', async () => {
    const bare = collapsePreviewShim(example);
    const calls = [];
    const chat = async (input) => { calls.push(input); return { content: calls.length === 1 ? `Done.\n\`\`\`html\n${bare}\n\`\`\`` : 'OK' }; };
    const out = await writeSpSchemePage({ chat, route: { apiKey: 'sk', provider: 'deepseek', baseUrl: 'https://x', model: 'deepseek-flash', modelRecord: { maxTokens: 8000 } }, request: 'Rate street safety' });
    assert.equal(out.html.trim(), example.trim());
    assert.equal(out.passed, true);
    const shown = buildFirstMessage({ request: 'Make the title bigger', currentHtml: collapsePreviewShim(example) });
    assert.ok(shown.length < example.length - 15000);
    assert.ok(shown.includes('<!-- sp-site-preview:start -->\n<!-- sp-site-preview:end -->'));
  });
});
