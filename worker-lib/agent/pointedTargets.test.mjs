import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import { cleanPointed, describePointed, locatePointed, MAX_POINTED, pointedOutcome, pointedText } from './pointedTargets.mjs';
import { writeSpSchemePage } from './spSchemeGenerate.mjs';
import { createSpSchemePageTool, pointedResult } from './runtime/spSchemePageTool.mjs';
import { pointedForAssistant } from './runtime/designerChat.mjs';
import { BENCH_PROMPTS, changedLineCount } from './modelBench.mjs';

const GOOD = buildExampleSite().trim();
const ROUTE = { apiKey: 'sk', provider: 'deepseek', baseUrl: 'https://x', model: 'deepseek-flash', modelRecord: { maxTokens: 8000 } };
const block = (search, replace) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;
const lineOf = (html, piece) => html.split('\n').findIndex((line) => line.includes(piece)) + 1;

function fakeChat(answers) {
  const calls = [];
  const chat = async (options) => {
    calls.push({ ...options, messages: [...options.messages] });
    return { content: answers[Math.min(calls.length - 1, answers.length - 1)] };
  };
  return { chat, calls };
}

// What Studio sends for a click on the example page's start button, its pair counter and a bare A / B picture button.
const START = { kind: 'button', tag: 'button', text: 'Start', id: 'go', classes: ['btn'], boxId: 'app', boxClasses: ['card'], path: 'main#app > div.card > button#go.btn', open: '<button class="btn" id="go">', screen: 'Street perception study' };
const COUNTER = { kind: 'text', tag: 'div', text: 'Pair 2 of 3', classes: ['count'], boxId: 'app', path: 'main#app > div.count', screen: 'Which street feels safer to walk alone at night?', counter: '2 / 3' };
const PICTURE_BUTTON = { kind: 'button', tag: 'button', text: 'A', classes: [], boxId: 'app', boxClasses: ['duel'], path: 'main#app > div.duel > button' };

describe('what Studio sends for a click', () => {
  it('is cut down to short plain strings, at most twelve things', () => {
    const raw = Array.from({ length: 15 }, (_, i) => ({ kind: 'button', text: `  Go\n ${i}  `, id: 'go', classes: ['btn', 'bad class', 7], extra: { deep: true } }));
    const list = cleanPointed(raw);
    assert.equal(list.length, MAX_POINTED);
    assert.deepEqual(list[0], { kind: 'button', tag: '', text: 'Go 0', near: '', file: '', name: '', id: 'go', classes: ['btn', '7'], boxId: '', boxClasses: [], path: '', open: '', screen: '', counter: '' });
  });

  it('drops what is not a thing, and never trusts a kind, id or counter it does not know', () => {
    assert.deepEqual(cleanPointed(null), []);
    assert.deepEqual(cleanPointed([null, 'x', {}, { text: '' }]), []);
    const [one] = cleanPointed([{ kind: 'script', text: 'x'.repeat(900), id: 'a"><script>', counter: 'DROP TABLE', tag: 'DIV onclick' }]);
    assert.equal(one.kind, 'text');
    assert.equal(one.id, '');
    assert.equal(one.counter, '');
    assert.equal(one.tag, '');
    assert.equal(one.text.length, 300);
  });
});

describe('finding the clicked thing in the page\'s code', () => {
  it('a button with an id: the line that writes it and the line that uses it', () => {
    const where = locatePointed(GOOD, START);
    assert.equal(where.how, 'id');
    assert.equal(where.sure, true);
    assert.deepEqual(where.places.map((p) => p.line), [lineOf(GOOD, 'id="go">Start</button>'), lineOf(GOOD, "getElementById('go')")]);
    assert.ok(where.places[0].code.includes('<button class="btn" id="go">Start</button>'));
  });

  it('words the script puts together ("Pair 2 of 3"): the line with the fixed pieces around the numbers', () => {
    const where = locatePointed(GOOD, COUNTER);
    assert.equal(where.how, 'pieces');
    assert.equal(where.sure, true);
    assert.deepEqual(where.places.map((p) => p.line), [lineOf(GOOD, "Pair ' + (round + 1) + ' of '")]);
  });

  it('the same pieces with other words between them are not the counter', () => {
    const page = '<p>Pair the photos of each street.</p>\n<p>A pair of shoes</p>';
    assert.equal(locatePointed(page, { kind: 'text', text: 'Pair 2 of 3' }).how, '');
  });

  it('a question title kept in the survey JSON is found there', () => {
    const title = 'Which street feels safer to walk alone at night?';
    const where = locatePointed(GOOD, { kind: 'heading', tag: 'h1', text: title });
    assert.equal(where.how, 'words');
    assert.deepEqual(where.places.map((p) => p.line), [lineOf(GOOD, `"title": "${title}"`)]);
  });

  it('reads the code as it reaches the screen: tags, entities and escaped quotes', () => {
    const page = [
      "<p>Fish &amp; chips are <b>very</b> good</p>",
      "var s = 'Don\\'t know';",
      '<img class="shot" alt="A quiet street">',
    ].join('\n');
    assert.deepEqual(locatePointed(page, { text: 'Fish & chips are very good' }).places.map((p) => p.line), [1]);
    assert.deepEqual(locatePointed(page, { text: "Don't know" }).places.map((p) => p.line), [2]);
    assert.deepEqual(locatePointed(page, { kind: 'image', text: 'A quiet street' }).places.map((p) => p.line), [3]);
  });

  it('letters shown in capitals by the style sheet are still found', () => {
    assert.equal(locatePointed('<span class="tag">Street perception</span>', { text: 'STREET PERCEPTION' }).how, 'words');
  });

  it('words too short to mean anything are not looked for; the thing is found by its class instead', () => {
    const page = ['<style>', '.lk { border: 1px solid }', '</style>', "html += '<button class=\"lk\">' + v + '</button>';", '<p>1 2 3 4 5 6 7</p>'].join('\n');
    const where = locatePointed(page, { kind: 'button', text: '4', classes: ['lk'] });
    assert.equal(where.how, 'class');
    assert.equal(where.sure, false);
    // The line that makes it first in weight; both are given, in page order.
    assert.deepEqual(where.places.map((p) => p.line), [2, 4]);
  });

  it('a bare button in a row of buttons: the rarest class of the boxes around it', () => {
    const where = locatePointed(GOOD, PICTURE_BUTTON);
    assert.equal(where.how, 'around');
    assert.equal(where.sure, false);
    assert.ok(where.places.some((p) => p.line === lineOf(GOOD, '<div class="duel"></div>')));
    assert.ok(where.places.length <= 4);
  });

  it('a picture\'s alt text is only looked for where pictures are written', () => {
    const where = locatePointed(GOOD, { kind: 'image', tag: 'img', text: 'Street', classes: ['shot'] });
    assert.ok(where.places.every((p) => /alt|<img/.test(p.code)), JSON.stringify(where.places));
    assert.ok(!where.places.some((p) => p.code.includes('<title>')));
  });

  it('the same words on many lines: the lines that also carry its class', () => {
    const page = [
      ...Array.from({ length: 6 }, (_, i) => `<p>Next section ${i}</p>`),
      '<button class="forward">Next</button>',
    ].join('\n');
    const where = locatePointed(page, { kind: 'button', text: 'Next', classes: ['forward'] });
    assert.deepEqual(where.places.map((p) => p.line), [7]);
    assert.equal(where.total, 1);
  });

  it('a very long line is shown around the match, not from its start', () => {
    const page = `${'x'.repeat(3000)}<h1>Thank you for taking part</h1>${'y'.repeat(3000)}`;
    const [place] = locatePointed(page, { text: 'Thank you for taking part' }).places;
    assert.ok(place.code.length <= 200);
    assert.ok(place.code.includes('Thank you for taking part'));
  });

  it('nothing to go by: not found, and it says so', () => {
    const where = locatePointed(GOOD, { kind: 'image', tag: 'canvas', text: '', classes: [] });
    assert.deepEqual(where, { places: [], total: 0, how: '', sure: false });
  });
});

describe('what the page writer is told', () => {
  it('one thing: what it is, where it is on screen and the lines of code', () => {
    const text = pointedText(GOOD, [START]);
    assert.match(text, /pointed at this one thing/);
    assert.match(text, /1\. A button with the words "Start", on the screen "Street perception study"\./);
    assert.match(text, new RegExp(`- line ${lineOf(GOOD, 'id="go">Start</button>')}: \`.*<button class="btn" id="go">Start</button>`));
    assert.match(text, /Leave everything they did not point at or name exactly as it is\./);
  });

  it('several things are numbered in the order they were clicked', () => {
    const text = pointedText(GOOD, [START, COUNTER]);
    assert.match(text, /these 2 things/);
    assert.match(text, /2\. A piece of text with the words "Pair 2 of 3", on the screen "Which street feels safer to walk alone at night\?" \(2 \/ 3\)\./);
  });

  it('a thing found only by a class is not called found', () => {
    const text = pointedText(GOOD, [PICTURE_BUTTON]);
    assert.match(text, /these lines make or style things of that kind/);
    assert.doesNotMatch(text, /The platform found it/);
  });

  it('a thing that is nowhere in the code: its element and opening tag, to look for', () => {
    const text = pointedText(GOOD, [{ kind: 'image', tag: 'canvas', path: 'main#app > canvas', open: '<canvas width="300">' }]);
    assert.match(text, /did not find it in the page's code/);
    assert.match(text, /`main#app > canvas`, opening tag `<canvas width="300">`/);
  });

  it('nothing pointed at: no text', () => {
    assert.equal(pointedText(GOOD, []), '');
    assert.equal(pointedText(GOOD, null), '');
  });

  it('the assistant model is told which things, never where in the code', () => {
    const text = pointedForAssistant([START]);
    assert.match(text, /A button with the words "Start"/);
    assert.doesNotMatch(text, /line \d+/);
    assert.match(text, /call sp_scheme_write_page with their request as they said it/);
    assert.equal(pointedForAssistant(null), '');
  });

  it('describes a picture by its file and the words above it', () => {
    assert.equal(
      describePointed({ kind: 'image', text: '', file: 'IMG_4101.jpg', near: 'How safe does this street feel?', screen: '', counter: '3 / 20' }),
      'A picture (the preview showed the file "IMG_4101.jpg" there), under "How safe does this street feel?", on the screen (3 / 20)',
    );
  });
});

describe('saying afterwards whether the pointed place changed', () => {
  const after = GOOD.replace('id="go">Start</button>', 'id="go">Begin</button>');

  it('the line found for the thing is different now: changed', () => {
    assert.deepEqual(pointedOutcome(GOOD, after, [START]), [{ n: 1, located: true, changed: true }]);
  });

  it('something else was changed and the line is as it was: not changed', () => {
    const elsewhere = GOOD.replace('<p>Submitting your answers…</p>', '<p>Sending your answers…</p>');
    assert.deepEqual(pointedOutcome(GOOD, elsewhere, [START, COUNTER]), [{ n: 1, located: true, changed: false }, { n: 2, located: true, changed: false }]);
  });

  it('a thing found only by a class: nothing is claimed either way', () => {
    assert.deepEqual(pointedOutcome(GOOD, after, [PICTURE_BUTTON]), [{ n: 1, located: false, changed: null }]);
  });

  it('the tool tells the model which pointed thing was left as it was', () => {
    const elsewhere = GOOD.replace('<p>Submitting your answers…</p>', '<p>Sending your answers…</p>');
    const result = pointedResult(GOOD, elsewhere, [START]);
    assert.match(result.pointedNote, /is exactly as before/);
    assert.equal(pointedResult(GOOD, after, [START]).pointedNote, undefined);
  });
});

describe('the page writer on a page the researcher pointed at', () => {
  const REQUEST = '把这个按钮上的字改成“开始调查”';
  const FIX = block('<button class="btn" id="go">Start</button>', '<button class="btn" id="go">开始调查</button>');

  it('changes a small page with blocks, tells the model the line, and leaves every other line as it was', async () => {
    const { chat, calls } = fakeChat([`已把按钮改成“开始调查”。\n\n${FIX}`]);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: REQUEST, currentHtml: GOOD, pointed: [START] });
    assert.equal(out.passed, true);
    assert.deepEqual(out.blockEdit, { blocks: 1 });
    assert.equal(out.largePage, undefined);
    assert.equal(out.html, GOOD.replace('id="go">Start</button>', 'id="go">开始调查</button>'));
    assert.equal(changedLineCount(GOOD, out.html), 2);
    assert.match(calls[0].messages[0].content, /## Change this page with SEARCH\/REPLACE blocks/);
    assert.doesNotMatch(calls[0].messages[0].content, /This page is large/);
    const first = calls[0].messages[1].content;
    assert.match(first, /answer with SEARCH\/REPLACE blocks \(not the whole page\)/);
    assert.match(first, /The researcher pointed at this one thing/);
    assert.ok(first.indexOf(REQUEST) < first.indexOf('The researcher pointed at'));
    assert.match(first, new RegExp(`line ${lineOf(GOOD, 'id="go">Start</button>')}: `));
  });

  it('one call to the model: how images are drawn is not asked about again when the change left it alone', async () => {
    const { chat, calls } = fakeChat([FIX]);
    await writeSpSchemePage({ chat, route: ROUTE, request: REQUEST, currentHtml: GOOD, pointed: [START] });
    assert.equal(calls.length, 1);
  });

  it('a pointed change that does touch how images are drawn is shown the image facts, as any other change', async () => {
    const { chat, calls } = fakeChat([block('All 7 images are drawn at random', 'All seven images are drawn at random'), 'OK']);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: '改一下抽图说明', currentHtml: GOOD, pointed: [START] });
    assert.equal(out.passed, true);
    assert.equal(calls.length, 2);
    assert.match(calls[1].messages[calls[1].messages.length - 1].content, /This is how participants will get their images/);
  });

  it('a block that does not fit goes back to the model, as on a large page', async () => {
    const { chat, calls } = fakeChat([block('<button id="go">Start</button>', '<button id="go">开始调查</button>'), FIX]);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: REQUEST, currentHtml: GOOD, pointed: [START] });
    assert.equal(out.passed, true);
    assert.equal(calls.length, 2);
    assert.match(calls[1].messages[calls[1].messages.length - 1].content, /is not in the page/);
  });

  it('a whole page instead of blocks is still taken', async () => {
    const whole = GOOD.replace('id="go">Start</button>', 'id="go">开始调查</button>');
    const { chat } = fakeChat([`改好了。\n\n\`\`\`html\n${whole}\n\`\`\``]);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: REQUEST, currentHtml: GOOD, pointed: [START] });
    assert.equal(out.passed, true);
    assert.deepEqual(out.blockEdit, { blocks: 0 });
    assert.equal(out.html, whole);
  });

  it('nothing pointed at: the page is written again, as before', async () => {
    const { chat, calls } = fakeChat([`\`\`\`html\n${GOOD}\n\`\`\``]);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: REQUEST, currentHtml: GOOD, pointed: [] });
    assert.equal(out.blockEdit, undefined);
    assert.doesNotMatch(calls[0].messages[0].content, /SEARCH\/REPLACE/);
  });

  it('a study with no page yet: pointing changes nothing about how the first page is written', async () => {
    const { chat, calls } = fakeChat([`\`\`\`html\n${GOOD}\n\`\`\``]);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'A street study', currentHtml: '', pointed: [START] });
    assert.equal(out.blockEdit, undefined);
    assert.doesNotMatch(calls[0].messages[1].content, /pointed at/);
  });
});

describe('the write tool with something pointed at', () => {
  const row = { user_id: 'u1', survey_config_draft: { spSite: { html: GOOD } }, draft_updated_at: 't0', preloaded_images: [] };
  const io = (saved) => ({
    loadOwned: async () => row,
    importSpScheme: async (env, ctx, args) => { saved.push(args.html); return { imported: true, draftUpdatedAt: 't1' }; },
    getDraft: async () => ({ draftUpdatedAt: 't1', surveyConfig: {} }),
    loadSampleLibrary: async () => null,
    renameProject: async () => null,
  });

  it('saves the change and reports the pointed thing as changed', async () => {
    const saved = [];
    const { chat } = fakeChat([`好了。\n\n${block('id="go">Start</button>', 'id="go">开始调查</button>')}`]);
    const tool = createSpSchemePageTool({ env: {}, userId: 'u1', getProjectId: () => 'p1', route: ROUTE, chat, io: io(saved), pointed: [START] });
    const result = await tool.execute({ request: '把这个按钮改成“开始调查”' });
    assert.equal(result.saved, true);
    assert.deepEqual(result.pointed, [{ n: 1, located: true, changed: true }]);
    assert.equal(result.pointedNote, undefined);
    assert.equal(saved.length, 1);
    assert.ok(saved[0].includes('id="go">开始调查</button>'));
  });

  it('a change made somewhere else: saved, and the model is told the pointed place is as before', async () => {
    const saved = [];
    const { chat } = fakeChat([`好了。\n\n${block('<p>Submitting your answers…</p>', '<p>Sending your answers…</p>')}`]);
    const tool = createSpSchemePageTool({ env: {}, userId: 'u1', getProjectId: () => 'p1', route: ROUTE, chat, io: io(saved), pointed: [START] });
    const result = await tool.execute({ request: '把这个按钮改成“开始调查”' });
    assert.deepEqual(result.pointed, [{ n: 1, located: true, changed: false }]);
    assert.match(result.pointedNote, /exactly as before/);
  });

  it('nothing pointed at: the result says nothing about pointing', async () => {
    const saved = [];
    const whole = GOOD.replace('<p>Submitting your answers…</p>', '<p>Sending your answers…</p>');
    const { chat } = fakeChat([`\`\`\`html\n${whole}\n\`\`\``]);
    const tool = createSpSchemePageTool({ env: {}, userId: 'u1', getProjectId: () => 'p1', route: ROUTE, chat, io: io(saved) });
    const result = await tool.execute({ request: 'Say Thanks at the end' });
    assert.equal(result.saved, true);
    assert.equal('pointed' in result, false);
  });
});

describe('the bench description for pointing', () => {
  it('points at the example page\'s start button, which the platform finds by its id', () => {
    const prompt = BENCH_PROMPTS.find((p) => p.id === 'pointed-zh');
    const where = locatePointed(prompt.currentHtml(), prompt.pointed[0]);
    assert.equal(where.sure, true);
    // A round of notes: both things are found for sure, each on its own line.
    const notes = BENCH_PROMPTS.find((p) => p.id === 'notes-zh');
    const found = notes.pointed.map((target) => locatePointed(notes.currentHtml(), target));
    assert.deepEqual(found.map((w) => w.sure), [true, true]);
    assert.notEqual(found[0].places[0].line, found[1].places[0].line);
    assert.equal(changedLineCount('a\nb\nc', 'a\nB\nc'), 2);
    assert.equal(changedLineCount('a\nb', 'a\nb'), 0);
  });
});

describe('a clicked box of several things', () => {
  const page = (button) => [
    '<script>',
    'function attention() {',
    "  app.innerHTML = '<div class=\"card\"><img id=\"pic\">'",
    "    + '<p class=\"note\" id=\"hint\">点击图片任意位置即可标记。</p>'",
    `    + '<button class="btn" id="go" disabled>${button}</button></div>'`,
    '}',
    'function ratings() {',
    "  app.innerHTML = '<div class=\"card\"><div id=\"scales\"></div>'",
    "    + '<button class=\"btn\" id=\"go\" disabled>下一步</button></div>'",
    '}',
    '</script>',
  ].join('\n');
  const box = { kind: 'text', tag: 'div', text: '点击图片任意位置即可标记。 下一步', classes: ['card'] };
  it('counts as changed when the part the platform did not find by is changed (production 2026-12-24)', () => {
    assert.deepEqual(pointedOutcome(page('下一步'), page('继续'), [box]), [{ n: 1, located: true, changed: true }]);
  });
  it('stays unchanged when nothing of the box changed', () => {
    const after = page('下一步').replace('<div id=\\"scales\\"></div>', '<div id=\\"scales\\" class=\\"wide\\"></div>');
    assert.deepEqual(pointedOutcome(page('下一步'), after, [box]), [{ n: 1, located: true, changed: false }]);
  });
});
