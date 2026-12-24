import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import { applyEditBlocks, heldDataText, holdPageData, parseEditBlocks, restorePageData } from './spSchemeLargePage.mjs';
import { benchDistanceTable, largePageWithData } from './modelBench.mjs';
import { checkGeneratedPage, EDIT_MODE_CHARS, MAX_CURRENT_HTML_CHARS, writeSpSchemePage } from './spSchemeGenerate.mjs';

const GOOD = buildExampleSite().trim();
const TABLE = benchDistanceTable();
const LARGE = largePageWithData();
const ROUTE = { apiKey: 'sk', provider: 'deepseek', baseUrl: 'https://x', model: 'deepseek-flash', modelRecord: { maxTokens: 8000 } };
const BASE64 = 'iVBORw0KGgo'.repeat(400);

function fakeChat(answers) {
  const calls = [];
  const chat = async (options) => {
    calls.push({ ...options, messages: [...options.messages] });
    return { content: answers[Math.min(calls.length - 1, answers.length - 1)] };
  };
  return { chat, calls };
}

const block = (search, replace) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;

describe('setting a page\'s data aside', () => {
  it('cuts out large JSON and base64 and puts them back character for character', () => {
    const page = LARGE.replace('<main id="app">', `<img src="data:image/png;base64,${BASE64}"><main id="app">`);
    const { page: slim, held } = holdPageData(page);
    assert.deepEqual(held.map((h) => h.kind), ['base64', 'json']);
    assert.equal(held[1].text, TABLE);
    assert.ok(slim.length < 32000, `slim page is ${slim.length} characters`);
    assert.ok(slim.includes('var CITY_DISTANCES = [[SP-DATA-2]];'));
    assert.ok(slim.includes('src="data:image/png;base64,[[SP-DATA-1]]"'));
    assert.deepEqual(restorePageData(slim, held), { html: page });
  });

  it('never sets the survey JSON aside, and leaves a page without data whole', () => {
    const { page, held } = holdPageData(GOOD);
    assert.equal(held.length, 0);
    assert.equal(page, GOOD);
    const big = holdPageData(LARGE);
    assert.ok(big.page.includes('"format": "sp-scheme-package"'));
  });

  it('takes the data that parses when the stretch around it does not', () => {
    // An object literal with unquoted keys is not JSON; the two arrays inside it are.
    const a = JSON.stringify(Array.from({ length: 900 }, (_, i) => ({ id: i, name: `row ${i}` })));
    const b = JSON.stringify(Array.from({ length: 2000 }, (_, i) => i * 1.5));
    const page = `<html><body><script>var D = {rows: ${a}, values: ${b}};</script></body></html>`;
    const { page: slim, held } = holdPageData(page);
    assert.deepEqual(held.map((h) => h.text), [a, b]);
    assert.deepEqual(held.map((h) => h.shape), ['a list of 900 items (the first is an object with 2 keys)', 'a list of 2000 items (the first is a number)']);
    assert.equal(slim, '<html><body><script>var D = {rows: [[SP-DATA-1]], values: [[SP-DATA-2]]};</script></body></html>');
    assert.equal(restorePageData(slim, held).html, page);
  });

  it('does not take code for data', () => {
    const code = Array.from({ length: 400 }, (_, i) => `function f${i}(a) { return [a, "x${i}", {"k": ${i}}]; }`).join('\n');
    const page = `<html><body><script>${code}</script></body></html>`;
    assert.equal(holdPageData(page).held.length, 0);
  });

  it('refuses a page that lost a marker or holds one twice', () => {
    const { page: slim, held } = holdPageData(LARGE);
    assert.match(restorePageData(slim.replace('[[SP-DATA-1]]', '{}'), held).problems[0].message, /is gone/);
    assert.match(restorePageData(slim.replace('[[SP-DATA-1]]', '[[SP-DATA-1]] [[SP-DATA-1]]'), held).problems[0].message, /2 times/);
  });

  it('puts data back as it is, also when it holds "$" patterns', () => {
    const data = JSON.stringify(Array.from({ length: 600 }, () => "$& $1 $' $$"));
    const page = `<script>var X = ${data};</script>`;
    const { page: slim, held } = holdPageData(page);
    assert.equal(held.length, 1);
    assert.equal(restorePageData(slim, held).html, page);
  });

  it('tells the model what each marker stands for', () => {
    const text = heldDataText(holdPageData(LARGE).held);
    assert.match(text, /\[\[SP-DATA-1\]\]: [\d,]+ characters of JSON data, an object with 130 keys: city_001 \(object with 129 keys\), .*, …\. It starts: \{"city_001":\{"city_002":/);
    assert.equal(heldDataText([]), '');
  });
});

describe('SEARCH/REPLACE blocks', () => {
  it('reads blocks out of an answer, fenced or not', () => {
    const answer = `Changed the title.\n\n\`\`\`\n${block('<h1>Old</h1>', '<h1>New</h1>')}\n\`\`\`\n\n${block('  <p>gone</p>', '')}`;
    assert.deepEqual(parseEditBlocks(answer), [
      { search: '<h1>Old</h1>', replace: '<h1>New</h1>' },
      { search: '  <p>gone</p>', replace: '' },
    ]);
    assert.deepEqual(parseEditBlocks('no blocks'), []);
  });

  it('applies blocks in order, each to what the earlier ones left', () => {
    const out = applyEditBlocks('<h1>A</h1>\n<p>one</p>', [
      { search: '<h1>A</h1>', replace: '<h1>B</h1>' },
      { search: '<h1>B</h1>\n<p>one</p>', replace: '<h1>B</h1>\n<p>two</p>' },
    ]);
    assert.equal(out.page, '<h1>B</h1>\n<p>two</p>');
  });

  it('finds text whose white space differs, and keeps "$" in the new text', () => {
    const out = applyEditBlocks('function a() {\n    return   1;\n}', [{ search: 'function a() {\n  return 1;\n}', replace: 'var cost = "$1";' }]);
    assert.equal(out.page, 'var cost = "$1";');
  });

  it('applies nothing when one block does not fit', () => {
    const out = applyEditBlocks('<p>x</p><p>x</p><h1>A</h1>', [
      { search: '<h1>A</h1>', replace: '<h1>B</h1>' },
      { search: '<p>x</p>', replace: '' },
      { search: '<p>missing</p>', replace: '' },
      { search: '  ', replace: 'x' },
    ]);
    assert.equal(out.page, undefined);
    assert.match(out.problems[0].message, /No block of your last answer was applied/);
    assert.match(out.problems[1].message, /block 2: .*more than once/);
    assert.match(out.problems[2].message, /block 3: .*is not in the page/);
    assert.match(out.problems[3].message, /block 4: the SEARCH part is empty/);
  });
});

describe('the page writer on a large page', () => {
  const REQUEST = 'Add one sentence to the welcome text. Change nothing else.';

  it('shows the model the page without its data and saves the change with the data back in', async () => {
    assert.ok(LARGE.length > MAX_CURRENT_HTML_CHARS);
    const answer = `Added the sentence.\n\n${block('<title>Street perception study</title>', '<title>Street perception study (5 minutes)</title>')}`;
    const { chat, calls } = fakeChat([answer, 'OK']);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: REQUEST, currentHtml: LARGE });
    assert.equal(out.passed, true);
    assert.equal(out.reply, 'Added the sentence.');
    assert.equal(out.html, LARGE.replace('<title>Street perception study</title>', '<title>Street perception study (5 minutes)</title>'));
    assert.ok(out.html.includes(`var CITY_DISTANCES = ${TABLE};`));
    assert.deepEqual(out.largePage, { blocks: 1, dataKept: 1, dataChars: TABLE.length });
    const first = calls[0].messages[1].content;
    assert.ok(first.length < 34000, `the model was sent ${first.length} characters`);
    assert.ok(first.includes('var CITY_DISTANCES = [[SP-DATA-1]];'));
    assert.ok(first.includes('answer with SEARCH/REPLACE blocks'));
    assert.match(calls[0].messages[0].content, /change it with SEARCH\/REPLACE blocks/);
  });

  it('sends a block that does not fit back, and applies the corrected one', async () => {
    const wrong = block('<title>Street study</title>', '<title>New</title>');
    const right = block('<title>Street perception study</title>', '<title>New</title>');
    const { chat, calls } = fakeChat([`Done.\n${wrong}`, right, 'OK']);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: REQUEST, currentHtml: LARGE });
    assert.equal(out.passed, true);
    assert.equal(out.repairs, 1);
    assert.ok(out.html.includes('<title>New</title>'));
    assert.ok(out.html.includes(TABLE));
    const repair = calls[1].messages[calls[1].messages.length - 1].content;
    assert.match(repair, /No block of your last answer was applied/);
    assert.match(repair, /is not in the page/);
    assert.ok(!repair.includes('```html block'));
    assert.ok(!repair.includes('not SP-Scheme yet'));
    assert.match(repair, /answer with SEARCH\/REPLACE blocks/);
  });

  it('saves nothing when the model drops the data marker', async () => {
    const drop = block('var CITY_DISTANCES = [[SP-DATA-1]];', 'var CITY_DISTANCES = {};');
    const { chat } = fakeChat([`Done.\n${drop}`]);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: REQUEST, currentHtml: LARGE });
    assert.equal(out.passed, false);
    assert.equal(out.html, '');
    assert.match(out.check.problems[0].message, /\[\[SP-DATA-1\]\] is gone/);
  });

  it('checks the whole page: a change that breaks the survey JSON is not passed', async () => {
    const broken = block('"format": "sp-scheme-package",', '"format": "sp-scheme-package"');
    const { chat } = fakeChat([`Done.\n${broken}`]);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: REQUEST, currentHtml: LARGE });
    assert.equal(out.passed, false);
  });

  it('takes a whole page too when every marker is still in it', async () => {
    const slim = holdPageData(LARGE).page.replace('<title>Street perception study</title>', '<title>Whole</title>');
    const { chat } = fakeChat([`Rewrote it.\n\`\`\`html\n${slim}\n\`\`\``, 'OK']);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: REQUEST, currentHtml: LARGE });
    assert.equal(out.passed, true);
    assert.equal(out.html, LARGE.replace('<title>Street perception study</title>', '<title>Whole</title>'));
  });

  it('still refuses a page whose code alone is too long', async () => {
    const code = `<script>\n${Array.from({ length: 9000 }, (_, i) => `function helper${i}(a) { return a + ${i}; }`).join('\n')}\n</script>`;
    const page = GOOD.replace('</body>', `${code}\n</body>`);
    assert.ok(page.length > MAX_CURRENT_HTML_CHARS);
    const { chat } = fakeChat(['']);
    await assert.rejects(writeSpSchemePage({ chat, route: ROUTE, request: REQUEST, currentHtml: page }), /too large/);
  });

  it('leaves a page of ordinary size to be written again, as before', async () => {
    assert.ok(GOOD.length < EDIT_MODE_CHARS);
    const { chat, calls } = fakeChat([`Same.\n\`\`\`html\n${GOOD}\n\`\`\``, 'OK']);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: REQUEST, currentHtml: GOOD });
    assert.equal(out.largePage, undefined);
    assert.ok(!calls[0].messages[0].content.includes('SEARCH/REPLACE'));
    assert.ok(calls[0].messages[1].content.includes('answer with the complete updated index.html'));
  });

  it('the large example page passes the check as it is', () => {
    assert.equal(checkGeneratedPage(LARGE).ok, true);
  });
});
