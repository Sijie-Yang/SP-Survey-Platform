import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import {
  previewProblems,
  contentsProblems,
  checkGeneratedPage,
  extractHtml,
  extractReply,
  extractUnusedMedia,
  imageFactsNeedCheck,
  pageImageFacts,
  renamedChoiceValues,
  unaskedFixedFiles,
  writeSpSchemePage,
  asksTextOnly,
  pageRandomCalls,
  asksOwnRandom,
  unbalancedRandomProblems,
  pageShowsMedia,
  lostRandomisation,
  walkProblem,
} from './spSchemeGenerate.mjs';

const GOOD = buildExampleSite().trim();
// The example page plus a script as a model wrote it on production: a function body inside a
// string concatenation whose lines still start with "+".
const BROKEN_SCRIPT = GOOD.replace('</body>', `<script>
var list = ['a', 'b'];
var html = '<select>'
  + list.map(function (c) {
  +   return '<option>' + c + '</option>';
  + }).join('')
  + '</select>';
</script>
</body>`);
const PLAIN = '<!doctype html><html><head><title>x</title></head><body><p>Hello</p></body></html>';
const ROUTE = { apiKey: 'sk', provider: 'deepseek', baseUrl: 'https://x', model: 'deepseek-flash', modelRecord: { maxTokens: 8000 } };

function fakeChat(answers) {
  const calls = [];
  const chat = async (options) => {
    // The writer keeps adding to its message list: keep what this call saw.
    calls.push({ ...options, messages: [...options.messages] });
    return { content: answers[Math.min(calls.length - 1, answers.length - 1)] };
  };
  return { chat, calls };
}

const fenced = (html, note = '') => `${note}\n\`\`\`html\n${html}\n\`\`\``;

describe('SP-Scheme page writer', () => {
  it('pulls the page and the note out of an answer', () => {
    assert.equal(extractHtml(fenced(PLAIN, 'Here you go:')), PLAIN);
    assert.equal(extractHtml(`sure ${PLAIN} trailing`), PLAIN);
    assert.equal(extractHtml('no page here'), '');
    assert.equal(extractReply(fenced(PLAIN, 'Added an age question.')), 'Added an age question.');
    assert.equal(extractReply(PLAIN), '');
  });

  it('checks pages with the Studio import check', () => {
    const good = checkGeneratedPage(GOOD);
    assert.equal(good.ok, true);
    assert.equal(good.asIs, false);
    assert.equal(checkGeneratedPage(PLAIN).asIs, true);
  });

  it('rejects an empty request', async () => {
    const { chat } = fakeChat(['']);
    await assert.rejects(writeSpSchemePage({ chat, route: ROUTE, request: '  ' }), /Say what/);
  });

  it('sends problems back and returns the repaired page', async () => {
    const { chat, calls } = fakeChat([fenced(PLAIN, 'Made it.'), fenced(GOOD, 'Fixed.'), 'OK']);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Rate street safety' });
    assert.equal(out.rounds, 3);
    assert.equal(out.repairs, 1);
    assert.equal(out.passed, true);
    assert.equal(out.html, GOOD);
    assert.equal(out.reply, 'Made it.');
    assert.equal(calls[0].model, 'deepseek-flash');
    assert.match(calls[0].messages[0].content, /SP-Scheme/);
    assert.match(calls[1].messages.at(-1).content, /found these problems/);
  });

  it('gives the model one look to follow, the same one the example page shows', async () => {
    const { chat, calls } = fakeChat([fenced(GOOD, 'Made it.'), 'OK']);
    await writeSpSchemePage({ chat, route: ROUTE, request: 'Rate street safety' });
    const rules = calls[0].messages[0].content;
    // The design rules name the colour variables and the accent per topic...
    assert.match(rules, /- Look\. Unless the researcher asks for another look/);
    for (const name of ['--bg', '--card', '--ink', '--muted', '--line', '--accent']) assert.ok(rules.includes(name), name);
    assert.match(rules, /parks, nature and greenery #2f6b5a/);
    // ...and the example page in the same prompt is written with them, so the two never disagree.
    const example = buildExampleSite();
    assert.match(example, /--accent: #24578f/);
    assert.match(example, /background: var\(--accent\)/);
    assert.doesNotMatch(example, /#0284c7|#f8fafc/);
    assert.doesNotMatch(rules, /as in the example page/);
  });

  it('tells the model a plain choice between images is the platform\'s own draw, however the request words the randomness', async () => {
    // Real runs of 2026-12-17: asked for "two pairwise questions, 5 rounds each" the writer declared
    // "imagepicker"; with "random pairs, random sides, no repeats in a question" spelled out (as an
    // Assistant model words the request it passes on) it declared "custom" and drew in the page, so
    // Results had no ranking. With the last sentence in the rules: "imagepicker" again (3 of 3 trials),
    // and pairs named by the researcher (street01_before / _after) stay with the page.
    const { chat, calls } = fakeChat([fenced(GOOD, 'Made it.'), 'OK']);
    await writeSpSchemePage({ chat, route: ROUTE, request: 'Two pairwise questions' });
    const rules = calls[0].messages[0].content;
    assert.match(rules, /A plain choice between images .* is the platform's own draw, never "custom": declare "imagepicker"/);
    assert.match(rules, /"random pairs", "random left and right", "no repeats" in a request are exactly what "imagepicker" does, never a reason for "custom"/);
    assert.match(rules, /only when the researcher says which images belong together or names the files/);
  });

  it('stops after the repair rounds and reports what is still wrong', async () => {
    const { chat, calls } = fakeChat([fenced(PLAIN)]);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'x' });
    assert.equal(calls.length, 3);
    assert.equal(out.passed, false);
    assert.ok(out.check.problems.length > 0);
  });

  it('a page that checks a position or a shared place must let the preview through', () => {
    assert.equal(previewProblems('<script>SPSite.answer("a", 1)</script>').length, 0);
    const stuck = previewProblems('<script>SPSite.location().then(function (p) { if (far(p)) show("too far"); });</script>');
    assert.equal(stuck.length, 1);
    assert.match(stuck[0].message, /SPSite\.isPreview\(\)/);
    assert.equal(previewProblems('<script>SPSite.shared.claim("slots", "a"); if (SPSite.isPreview()) note();</script>').length, 0);
    assert.equal(previewProblems('<script>SPSite.onReady(function (ctx) { var pv = ctx.preview; SPSite.location(); });</script>').length, 0);
  });

  it('a page must give its contents (SPSite.screens) and say which screen is on show (SPSite.showing)', () => {
    const none = contentsProblems('<script>SPSite.answer("a", 1)</script>');
    assert.equal(none.length, 1);
    assert.match(none[0].message, /SPSite\.screens\(list, show\) or SPSite\.showing\(id\)/);
    assert.match(contentsProblems('<script>SPSite.screens([], show);</script>')[0].message, /never calls SPSite\.showing\(id\)\./);
    assert.equal(contentsProblems('<script>SPSite.screens([{ id: "a" }], show); SPSite.showing("a");</script>').length, 0);
    // The spec's own example page gives its contents.
    assert.equal(contentsProblems(buildExampleSite()).length, 0);
    // SPSite.flow keeps the contents and the screen on show for the page.
    assert.equal(contentsProblems('<script>var flow = SPSite.flow([{ id: "a", title: "A", draw: a }]); flow.start();</script>').length, 0);
    const byHand = '<script>SPSite.onReady(function () { SPSite.screens([{ id: "a" }], function () {}); SPSite.answer("consent", true); SPSite.complete(); });</script>';
    const check = checkGeneratedPage(buildExampleSite().replace(/<script>\s*SPSite\.onReady[\s\S]*<\/script>/, byHand));
    assert.equal(check.ok, false);
    assert.match(check.problems[0].message, /SPSite\.showing\(id\)/);
  });

  it('never passes a page whose script has a syntax error, and hands the line back', async () => {
    const check = checkGeneratedPage(BROKEN_SCRIPT);
    assert.equal(check.ok, false);
    assert.equal(check.scriptErrors, 1);
    assert.match(check.problems[0].message, /syntax error at line \d+ of the page/);

    const { chat, calls } = fakeChat([fenced(BROKEN_SCRIPT, 'Made it.'), fenced(GOOD, 'Fixed.'), 'OK']);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Make the age question a dropdown' });
    assert.equal(out.passed, true);
    assert.equal(out.html, GOOD);
    assert.equal(out.repairs, 1);
    const repair = calls[1].messages.at(-1).content;
    assert.match(repair, /found these problems/);
    assert.match(repair, /The line is: `\+ {3}return '<option>' \+ c \+ '<\/option>';`/);
  });

  it('does not save a page that still has the syntax error after the repair rounds', async () => {
    const { chat, calls } = fakeChat([fenced(BROKEN_SCRIPT)]);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'x' });
    assert.equal(calls.length, 3);
    assert.equal(out.passed, false);
    assert.match(out.check.problems[0].message, /syntax error/);
  });

  it('says up front when the current page already cannot run', async () => {
    const { chat, calls } = fakeChat([fenced(GOOD), 'OK']);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Make the button green', currentHtml: BROKEN_SCRIPT });
    assert.equal(out.passed, true);
    const first = calls[0].messages[1].content;
    assert.match(first, /Make the button green/);
    assert.match(first, /cannot run as it is\. Correct this too/);
    assert.match(first, /The line is: `\+ {3}return/);
    // A page that runs gets no such note.
    const fine = fakeChat([fenced(GOOD), 'OK']);
    await writeSpSchemePage({ chat: fine.chat, route: ROUTE, request: 'Make the button green', currentHtml: GOOD });
    assert.doesNotMatch(fine.calls[0].messages[1].content, /cannot run as it is/);
  });

  it('changes the current page when one is given', async () => {
    const { chat, calls } = fakeChat([fenced(GOOD), 'OK']);
    await writeSpSchemePage({ chat, route: ROUTE, request: 'Make the button green', currentHtml: GOOD });
    assert.equal(calls.length, 2);
    assert.match(calls[0].messages[1].content, /current index\.html/);
    assert.match(calls[0].messages[1].content, /Make the button green/);
  });

  describe('the image facts check', () => {
    const NO_NOTE = GOOD.replace(/\s*"imageNote": "[^"]*",/, '');

    it('reads how a page gets its images from the page itself', () => {
      const facts = pageImageFacts(GOOD, []);
      assert.match(facts.lines[0], /"safety_duel".*draws 2 images at random from the media library for each of 3 rounds/);
      assert.match(facts.lines[0], /NOT a fixed pair or set/);
      assert.match(facts.note, /not a fixed pair/);
      assert.equal(imageFactsNeedCheck(facts), true);
      assert.equal(pageImageFacts(PLAIN, []), null);
      assert.equal(imageFactsNeedCheck(pageImageFacts(NO_NOTE, [])), true);
    });

    it('shows the model the facts once; OK keeps the page and is not a repair', async () => {
      const { chat, calls } = fakeChat([fenced(GOOD, 'Made it.'), 'OK']);
      const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Compare two streets, three rounds' });
      assert.equal(calls.length, 2);
      assert.match(calls[1].messages.at(-1).content, /The platform read your page/);
      assert.match(calls[1].messages.at(-1).content, /draws 2 images at random/);
      assert.match(calls[1].messages.at(-1).content, /Your "imageNote" says: Each participant compares two street images/);
      assert.equal(out.html, GOOD);
      assert.equal(out.passed, true);
      assert.equal(out.repairs, 0);
      assert.equal(out.imageCheck, 'ok');
      assert.match(out.check.imagePlan[0], /draws 2 images at random/);
      assert.match(out.check.imageNote, /not a fixed pair/);
    });

    it('takes the page the model corrects after seeing the facts', async () => {
      const PAIRED = GOOD.replace('</body>', "<script>var pairs = SPSite.getMedia('pairs');</script></body>");
      const { chat, calls } = fakeChat([fenced(GOOD, 'Made it.'), fenced(PAIRED, 'Now pairs files by name.')]);
      const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Before and after photos of the same street' });
      assert.equal(calls.length, 2);
      assert.equal(out.html, PAIRED);
      assert.equal(out.imageCheck, 'changed');
      assert.equal(out.repairs, 0);
      assert.match(out.check.imagePlan.join(' '), /The page itself reads folder "pairs"/);
    });

    it('says the note is missing', async () => {
      const { chat, calls } = fakeChat([fenced(NO_NOTE), fenced(GOOD)]);
      const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Compare streets' });
      assert.match(calls[1].messages.at(-1).content, /has no "imageNote" yet/);
      assert.equal(out.html, GOOD);
    });

    it('does not ask when the draw cannot be mistaken, or when the page shows no images', () => {
      const question = (perRound) => ({ how: 'random', perRound });
      const plan = (extra) => ({ usesImages: true, questions: [question(1)], short: false, total: 10, ...extra });
      assert.equal(imageFactsNeedCheck({ plan: plan(), note: 'One image per round, drawn at random.' }), false);
      assert.equal(imageFactsNeedCheck({ plan: plan(), note: '' }), true);
      assert.equal(imageFactsNeedCheck({ plan: plan({ questions: [question(2)] }), note: 'x' }), true);
      assert.equal(imageFactsNeedCheck({ plan: plan({ short: true }), note: 'x' }), true);
      // An empty library is not "too few": the researcher uploads afterwards.
      assert.equal(imageFactsNeedCheck({ plan: plan({ short: true, total: 0 }), note: 'x' }), false);
      assert.equal(imageFactsNeedCheck({ plan: { usesImages: false, questions: [] }, note: '' }), false);
      assert.equal(imageFactsNeedCheck(null), false);
    });
  });

  describe('with the study media library', () => {
    const LIBRARY = [1, 2, 3].map((n) => ({
      url: `https://media.test/u1/p1/streets/IMG_${n}__236a3465-ef58-4c35-9ee7-7e1a3a4fc833.jpg`,
      key: `u1/p1/streets/IMG_${n}__236a3465-ef58-4c35-9ee7-7e1a3a4fc833.jpg`,
      name: `IMG_${n}__236a3465-ef58-4c35-9ee7-7e1a3a4fc833.jpg`,
      folder: 'streets',
    }));
    // Passes the check, but reads a folder and names a file the library does not have.
    const MISFIT = GOOD.replace('</body>', "<script>var extra = SPSite.getMedia('photos'); var first = 'lawnA_1slight.jpg';</script></body>");

    it('tells the model what the library holds, under the names pages use', async () => {
      const { chat, calls } = fakeChat([fenced(GOOD, 'Done.'), 'OK']);
      const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Use my street photos', mediaLibrary: LIBRARY, mediaPrefix: 'u1/p1/' });
      const first = calls[0].messages[1].content;
      assert.match(first, /folder "streets", 3 images: IMG_1\.jpg, IMG_2\.jpg, IMG_3\.jpg/);
      assert.doesNotMatch(first, /236a3465/);
      assert.match(first, /Use my street photos/);
      assert.equal(out.repairs, 0);
      assert.deepEqual(out.check.mediaNotes, []);
      // One question needs six different images, three in the library: the facts say so.
      assert.match(calls[1].messages.at(-1).content, /needs 6 different images .* only 3 can be drawn/);
    });

    it('says so when the library is empty, and says nothing when there is no study', async () => {
      const empty = fakeChat([fenced(GOOD)]);
      await writeSpSchemePage({ chat: empty.chat, route: ROUTE, request: 'Rate streets', mediaLibrary: [] });
      assert.match(empty.calls[0].messages[1].content, /own media library is EMPTY/);
      assert.match(empty.calls[0].messages[1].content, /"exampleFiles"/);
      assert.doesNotMatch(empty.calls[0].messages[1].content, /of the platform/);
      const none = fakeChat([fenced(GOOD)]);
      await writeSpSchemePage({ chat: none.chat, route: ROUTE, request: 'Rate streets' });
      assert.equal(none.calls[0].messages[1].content, 'Rate streets');
    });

    it('tells the writer what the preview shows while the library is empty', async () => {
      const { chat, calls } = fakeChat([fenced(GOOD)]);
      const samples = [
        { url: 'https://media.sp-survey.org/skill-preview/demo_a.jpg', name: 'demo_a.jpg', type: 'image/jpeg' },
        { url: 'https://media.sp-survey.org/skill-preview/demo_b.jpg', name: 'demo_b.jpg', type: 'image/jpeg' },
        { url: 'https://media.sp-survey.org/skill-preview/clip.mp4', name: 'clip.mp4', type: 'video/mp4' },
      ];
      await writeSpSchemePage({ chat, route: ROUTE, request: 'Rate streets', mediaLibrary: [], sampleLibrary: samples });
      const first = calls[0].messages[1].content;
      assert.match(first, /own media library is EMPTY/);
      assert.match(first, /shows 2 sample pictures of the platform[^\n]*demo_a\.jpg, demo_b\.jpg/);
      assert.match(first, /Never fit the page to their names/);
    });

    it('asks for the upload instructions and example names when nothing is uploaded and the page pairs by name', async () => {
      const paired = GOOD
        .replace(/"imageNote"\s*:\s*"[^"]*"/, '"imageNote": "Each participant sees every pair once."')
        .replace('</body>', "<script>function pairs() { return SPSite.getMedia('streets').filter(function (f) { return f.name.endsWith('_before.jpg'); }); }</script></body>");
      assert.equal(checkGeneratedPage(paired).ok, true);
      const facts = pageImageFacts(paired, []);
      assert.equal(facts.awaitsUpload, true);
      assert.deepEqual(facts.emptyFolders, ['streets']);
      assert.equal(facts.uploadNoteMissing, true);
      assert.equal(facts.examplesMissing, true);
      assert.equal(imageFactsNeedCheck(facts), true);

      const fixed = paired
        .replace('"imageNote": "Each participant sees every pair once."', '"imageNote": "Each participant sees every pair once. Upload at least 8 pairs into the folder streets, named like street01_before.jpg and street01_after.jpg.", "exampleFiles": ["street01_before.jpg", "street01_after.jpg", "notes.txt"]');
      const { chat, calls } = fakeChat([fenced(paired, 'Made it.'), fenced(fixed, 'Added what to upload.')]);
      const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Before and after pairs', mediaLibrary: [] });
      assert.equal(calls.length, 2);
      const asked = calls[1].messages.at(-1).content;
      assert.match(asked, /folder "streets" holds no files yet/);
      assert.match(asked, /must end by telling them what to upload: the folder by its name \("streets"\)/);
      assert.match(asked, /has no "exampleFiles"/);
      assert.equal(out.passed, true);
      assert.equal(out.repairs, 0);
      assert.equal(out.imageCheck, 'changed');
      assert.equal(out.check.awaitsUpload, true);
      assert.deepEqual(out.check.emptyFolders, ['streets']);
      assert.deepEqual(out.check.exampleFiles, ['street01_before.jpg', 'street01_after.jpg']);
      // With files in the folder nothing of this is asked.
      const stocked = pageImageFacts(fixed, [{ url: 'https://media.sp-survey.org/u/p/streets/street01_before.jpg', name: 'street01_before.jpg', folder: 'streets', type: 'image/jpeg' }]);
      assert.equal(stocked.awaitsUpload, false);
      assert.equal(stocked.examplesMissing, false);
    });

    it('gives a page that does not fit the library one round to fit it', async () => {
      const { chat, calls } = fakeChat([fenced(MISFIT, 'Made it.'), fenced(GOOD, 'Fitted.'), 'OK']);
      const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Use my street photos', currentHtml: MISFIT, mediaLibrary: LIBRARY });
      assert.equal(checkGeneratedPage(MISFIT).ok, true);
      assert.equal(out.rounds, 3);
      assert.equal(out.repairs, 1);
      assert.match(calls[1].messages.at(-1).content, /media folder "photos"/);
      assert.match(calls[1].messages.at(-1).content, /lawnA_1slight\.jpg/);
      assert.equal(out.html, GOOD);
      assert.equal(out.passed, true);
      assert.deepEqual(out.check.mediaNotes, []);
    });

    it('asks once only, keeps the page and reports what the library lacks', async () => {
      const { chat } = fakeChat([fenced(MISFIT, 'Made it.'), fenced(MISFIT, 'Made it.'), 'OK']);
      const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Add a folder photos for later', mediaLibrary: LIBRARY });
      assert.equal(out.rounds, 3);
      assert.equal(out.repairs, 1);
      assert.equal(out.passed, true);
      assert.equal(out.html, MISFIT);
      assert.equal(out.check.mediaNotes.length, 2);
      assert.match(out.check.mediaNotes[0], /"photos"/);
    });
  });
});

describe('a page that would start over after a refresh', () => {
  // Passes the check but always opens its first screen: it neither lets SPSite.flow continue nor reads the recorded answers.
  const STARTS_OVER = GOOD.replace('  flow.start();', "  flow.start('welcome');");

  it('gets one round to continue where the answers stop', async () => {
    const { chat, calls } = fakeChat([fenced(STARTS_OVER, 'Made it.'), fenced(GOOD, 'Now it continues.'), 'OK']);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Rate street safety' });
    assert.match(calls[1].messages.at(-1).content, /never continues where a participant stopped/);
    assert.equal(out.html, GOOD);
    assert.equal(out.check.resumes, true);
    assert.equal(out.passed, true);
  });

  it('is asked once and still saved when the model does not manage', async () => {
    const { chat, calls } = fakeChat([fenced(STARTS_OVER, 'Made it.'), fenced(STARTS_OVER, 'Same.'), 'OK']);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Rate street safety' });
    assert.equal(calls.filter((c) => /never continues where a participant stopped/.test(c.messages.at(-1).content)).length, 1);
    assert.equal(out.passed, true);
    assert.equal(out.check.resumes, false);
  });
});

describe('library files the page will never show', () => {
  const LIBRARY = ['street01_before.jpg', 'street01_after.jpg', 'street02-before.jpg'].map((name) => ({
    url: `https://media.test/u1/p1/images/${name}`, key: `u1/p1/images/${name}`, name, folder: 'images',
  }));
  // The page finds its images itself in folder "images".
  const PAIRS = GOOD.replace('</body>', "<script>var files = SPSite.getMedia('images');</script></body>");

  it('reads the model\'s UNUSED line', () => {
    assert.deepEqual(extractUnusedMedia('UNUSED: none\nOK'), []);
    assert.deepEqual(extractUnusedMedia('UNUSED: []'), []);
    assert.deepEqual(extractUnusedMedia('UNUSED: ["a.jpg", "images/b.jpg"]\nOK'), ['a.jpg', 'b.jpg']);
    assert.equal(extractUnusedMedia('OK'), null);
    assert.equal(extractUnusedMedia('UNUSED: a.jpg and b.jpg'), null);
  });

  it('asks which files do not fit, keeps the names the library holds and writes them into the page', async () => {
    const { chat, calls } = fakeChat([fenced(PAIRS, 'Done.'), 'UNUSED: ["street02-before.jpg", "made_up.jpg"]\nOK']);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Before and after pairs', mediaLibrary: LIBRARY, mediaPrefix: 'u1/p1/' });
    const asked = calls[1].messages.at(-1).content;
    assert.match(asked, /hold 3 file\(s\) right now:\nstreet01_before\.jpg, street01_after\.jpg, street02-before\.jpg/);
    assert.match(asked, /First line of your answer: UNUSED:/);
    assert.deepEqual(out.check.unusedMedia, ['street02-before.jpg']);
    assert.equal(out.imageCheck, 'ok');
    assert.equal(out.passed, true);
    const saved = checkGeneratedPage(out.html);
    assert.equal(saved.ok, true);
    assert.match(out.html, /"unusedMedia": \[\s*"street02-before\.jpg"\s*\]/);
  });

  it('writes nothing when every file fits', async () => {
    const { chat } = fakeChat([fenced(PAIRS, 'Done.'), 'UNUSED: none\nOK']);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Before and after pairs', mediaLibrary: LIBRARY, mediaPrefix: 'u1/p1/' });
    assert.deepEqual(out.check.unusedMedia, []);
    assert.equal(out.html, PAIRS);
  });
});

describe('a page whose image question is declared as hand-picked files', () => {
  // Seen on a real study: the model wrote "huggingface_manual" with nothing picked, so no image was ever shown.
  const MANUAL = GOOD.replace(/"imageSelectionMode":\s*"huggingface_random"/g, '"imageSelectionMode": "huggingface_manual"');

  it('is checked as a random draw, so the facts name the question and the images it needs', async () => {
    assert.notEqual(MANUAL, GOOD);
    const facts = pageImageFacts(MANUAL, []);
    assert.ok(facts.plan.questions.length > 0);
    assert.ok(facts.plan.questions.every((q) => q.how !== 'manual'));
    const { chat } = fakeChat([fenced(MANUAL, 'Made it.'), 'OK']);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Rate street safety' });
    assert.equal(out.passed, true);
    assert.ok(out.check.imagePlan.some((line) => /draws/.test(line)));
    assert.ok(!out.check.imagePlan.some((line) => /by hand/.test(line)));
  });
});

describe('a page that fixes files the media library does not hold', () => {
  const FIXED = GOOD.replace('</body>', '<img src="streets/street_01.jpg" alt=""></body>');

  it('is told so; files the researcher never named must go, files they named must be asked for', async () => {
    assert.deepEqual(pageImageFacts(FIXED, []).namedMissing, ['streets/street_01.jpg']);
    assert.equal(imageFactsNeedCheck(pageImageFacts(FIXED, [])), true);
    assert.deepEqual(unaskedFixedFiles(['streets/street_01.jpg'], 'Rate street safety'), ['streets/street_01.jpg']);
    assert.deepEqual(unaskedFixedFiles(['streets/street_01.jpg'], 'Show STREET_01.jpg first'), []);

    const invented = fakeChat([fenced(FIXED, 'Made it.'), fenced(GOOD, 'Draws now.')]);
    const out = await writeSpSchemePage({ chat: invented.chat, route: ROUTE, request: 'Rate street safety', mediaLibrary: [] });
    const told = invented.calls[1].messages.at(-1).content;
    assert.match(told, /fixes 1 file\(s\) by name that the study's media library does not hold: streets\/street_01\.jpg/);
    assert.match(told, /The researcher did not name these files: do not fix files there/);
    assert.match(told, /for every question that shows images, whether its images are drawn at random/);
    assert.equal(out.imageCheck, 'changed');
    assert.equal(out.html, GOOD);

    const asked = fakeChat([fenced(FIXED, 'Made it.'), 'OK']);
    await writeSpSchemePage({ chat: asked.chat, route: ROUTE, request: 'Show street_01.jpg on the first screen', mediaLibrary: [] });
    assert.match(asked.calls[1].messages.at(-1).content, /The researcher named these files themselves: keep them/);
  });

  it('a fixed file the library holds raises nothing', () => {
    const pool = [{ name: 'street_01.jpg', url: 'https://m/u/p/streets/street_01.jpg', folder: 'streets' }];
    assert.deepEqual(pageImageFacts(FIXED, pool).namedMissing, []);
  });
});

describe('an answer that runs out of room', () => {
  const WITH_DAY = (value) => GOOD.replace('"elements": [', `"elements": [{"type":"radiogroup","name":"day","title":"Day","choices":[{"value":"${value}","text":"22 Dec"}]},`);
  // A whole page cut off in the middle of its last script, as DeepSeek returned on 2026-12-20.
  const CUT = GOOD.slice(0, GOOD.lastIndexOf('</script>') - 40);
  const block = (search, replace) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;

  function chatWith(answers) {
    const calls = [];
    const chat = async (options) => {
      calls.push({ ...options, messages: [...options.messages] });
      return answers[Math.min(calls.length - 1, answers.length - 1)];
    };
    return { chat, calls };
  }

  it('the check refuses a page that stops inside a script', () => {
    const summary = checkGeneratedPage(CUT);
    assert.equal(summary.ok, false);
    assert.ok(summary.problems.some((p) => /The page is cut off/.test(p.message)));
  });

  it('changes the page with blocks when the whole page was cut off, instead of asking for it whole again', async () => {
    const { chat, calls } = chatWith([
      { content: fenced(CUT, 'Made it three languages.'), stopReason: 'length' },
      { content: `Added a language note.\n${block('<title>', '<title>Lang · ')}`, stopReason: 'stop' },
      { content: 'OK', stopReason: 'stop' },
    ]);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Add English and Dutch', currentHtml: GOOD });
    assert.equal(out.passed, true);
    assert.equal(out.cutOffWholePage, true);
    assert.ok(out.html.includes('<title>Lang · '));
    assert.match(calls[1].messages[0].content, /change it with SEARCH\/REPLACE blocks/);
    // The first answer is not sent back for a repair of the whole page.
    assert.ok(!calls.slice(1).some((c) => c.messages.some((m) => m.role === 'assistant' && m.content.includes(CUT.slice(-30)))));
  });

  it('asks for the rest when a block answer is cut off, keeping the blocks already applied', async () => {
    const big = GOOD + '\n'.repeat(1) + `<!-- ${'x'.repeat(81000)} -->`;
    const { chat, calls } = chatWith([
      { content: `Part one.\n${block('<title>', '<title>A · ')}\n<<<<<<< SEARCH\n</bo`, stopReason: 'length' },
      { content: `Part two.\n${block('<title>A · ', '<title>A · B · ')}`, stopReason: 'stop' },
      { content: 'OK', stopReason: 'stop' },
    ]);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Translate', currentHtml: big });
    assert.equal(out.passed, true);
    assert.ok(out.html.includes('<title>A · B · '));
    assert.match(calls[1].messages.at(-1).content, /cut off before it ended/);
  });

  it('does not let a change rename the stored value of an existing option', async () => {
    assert.equal(renamedChoiceValues(WITH_DAY('12-22'), WITH_DAY('2025-12-22')).length, 1);
    assert.equal(renamedChoiceValues(WITH_DAY('12-22'), WITH_DAY('12-22')).length, 0);
    const { chat, calls } = chatWith([
      { content: fenced(WITH_DAY('2025-12-22')), stopReason: 'stop' },
      { content: fenced(WITH_DAY('12-22')), stopReason: 'stop' },
      { content: 'OK', stopReason: 'stop' },
    ]);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Add Dutch', currentHtml: WITH_DAY('12-22') });
    assert.equal(out.passed, true);
    assert.ok(out.html.includes('"value":"12-22"'));
    assert.match(calls[1].messages.at(-1).content, /Question "day" stores different values now: "12-22" became "2025-12-22"/);
  });
});

// A new study written as a plain questionnaire: the page passes every check but shows no images.
const TEXT_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Walk</title>
<script type="application/json" id="sp-scheme">{"format":"sp-scheme-package","spScheme":"2.0","survey":{"title":"Walk","pages":[{"name":"p1","elements":[{"type":"rating","name":"comfort","title":"How comfortable was your last walk?","isRequired":true,"rateMin":1,"rateMax":5,"minRateDescription":"Not at all","maxRateDescription":"Very"}]}]}}</script>
</head><body><main id="app"></main><script>
SPSite.onReady(function (ctx) {
  var app = document.getElementById('app');
  function show(id) {
    SPSite.showing(id);
    if (id === 'end') { app.innerHTML = '<p>Thanks</p>'; return; }
    app.innerHTML = '<p>How comfortable?</p><button id="b">5</button>';
    var b = document.getElementById('b');
    b.onclick = function () { b.disabled = true; SPSite.answer('comfort', 5).then(function (r) { if (!r.ok) { b.disabled = false; return; } SPSite.complete(); show('end'); }); };
  }
  SPSite.screens([{ id: 'q', title: 'Question' }, { id: 'end', title: 'End' }], show);
  show(ctx.answers && ctx.answers.comfort != null ? 'end' : 'q');
});
</script></body></html>`;

describe('images come first in a new study', () => {
  it('tells pages with images from text-only ones, and a request for no images', () => {
    assert.equal(checkGeneratedPage(TEXT_PAGE).ok, true);
    assert.equal(pageShowsMedia(TEXT_PAGE), false);
    assert.equal(pageShowsMedia(GOOD), true);
    for (const t of ['做一个纯文字问卷', '不要图片，只要问卷', 'A plain questionnaire, no images please', 'text-only survey']) assert.equal(asksTextOnly(t), true, t);
    for (const t of ['我想做一个高密度历史街区游客感知的研究', 'How safe do streets feel?']) assert.equal(asksTextOnly(t), false, t);
  });

  it('a new study written without images gets one round to make images the main tasks', async () => {
    const { chat, calls } = fakeChat([fenced(TEXT_PAGE, '做好了纯文字问卷。'), fenced(GOOD, '现在以看图评分为主，请上传照片。')]);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: '我想做一个高密度历史街区游客感知的研究' });
    assert.equal(out.imagesFirst, 'added');
    assert.equal(out.html, GOOD);
    assert.match(out.reply, /看图/);
    assert.match(calls[1].messages.at(-1).content, /shows participants no images/);
    assert.match(calls[0].messages[0].content, /images come first/);
  });

  it('keeps a text-only study when the researcher asked for one, and asks only once', async () => {
    const asked = fakeChat([fenced(TEXT_PAGE)]);
    const plain = await writeSpSchemePage({ chat: asked.chat, route: ROUTE, request: '做一个纯文字问卷，不要图片' });
    assert.equal(asked.calls.length, 1);
    assert.equal(plain.imagesFirst, undefined);
    const stubborn = fakeChat([fenced(TEXT_PAGE)]);
    const kept = await writeSpSchemePage({ chat: stubborn.chat, route: ROUTE, request: 'How do people feel walking in old towns?' });
    assert.equal(kept.imagesFirst, 'kept-text');
    assert.equal(kept.passed, true);
    assert.equal(stubborn.calls.length, 2);
  });

  it('never asks when an existing page is changed', async () => {
    const { chat, calls } = fakeChat([fenced(TEXT_PAGE)]);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'Change the title', currentHtml: TEXT_PAGE });
    assert.equal(out.imagesFirst, undefined);
    assert.equal(calls.length, 1);
  });
});

describe('pages pick with SPSite.draw / SPSite.assign, not Math.random', () => {
  const page = (js) => `<html><head><script type="application/json" id="sp-scheme">{"note":"Math.random() in text"}</script></head><body><script>${js}</script></body></html>`;

  it('counts Math.random calls in the page scripts only', () => {
    assert.equal(pageRandomCalls(page('var g = G[Math.floor(Math.random() * 3)]; var h = Math . random();')), 2);
    assert.equal(pageRandomCalls(page('SPSite.assign("group", G)')), 0);
  });

  it('a new page that picks with Math.random is sent back; a change only when it adds calls', () => {
    const random = page('var g = G[Math.floor(Math.random() * 3)];');
    assert.equal(unbalancedRandomProblems(random).length, 1);
    assert.match(unbalancedRandomProblems(random)[0].message, /SPSite\.assign/);
    assert.deepEqual(unbalancedRandomProblems(page('SPSite.draw("images", 5)')), []);
    // The researcher's own page already had it: an unrelated change does not rewrite their design.
    assert.deepEqual(unbalancedRandomProblems(random, random), []);
    assert.equal(unbalancedRandomProblems(page('Math.random(); Math.random();'), random).length, 1);
  });

  it('the writer asks once to pick in balance, and never refuses the page for it', async () => {
    const RANDOM = GOOD.replace('SPSite.onReady(', 'var jitter = Math.random(); SPSite.onReady(');
    assert.notEqual(RANDOM, GOOD);
    const fixed = fakeChat([fenced(RANDOM), fenced(GOOD)]);
    const out = await writeSpSchemePage({ chat: fixed.chat, route: ROUTE, request: 'Rate street images' });
    assert.equal(out.html, GOOD);
    assert.match(fixed.calls[1].messages.at(-1).content, /SPSite\.assign/);
    // The model keeps it (an id, an animation): asked once, the page is still saved.
    const kept = fakeChat([fenced(RANDOM)]);
    const same = await writeSpSchemePage({ chat: kept.chat, route: ROUTE, request: 'Rate street images' });
    assert.equal(same.passed, true);
    assert.equal(same.html, RANDOM);
    // The researcher asked for pure random: not asked at all.
    const own = fakeChat([fenced(RANDOM)]);
    await writeSpSchemePage({ chat: own.chat, route: ROUTE, request: 'Rate street images, each person purely at random' });
    assert.ok(own.calls.every((c) => !/not balanced across participants/.test(c.messages.at(-1).content)));
  });

  it('keeps the researcher\'s own way of randomising', () => {
    const random = page('var g = G[Math.floor(Math.random() * 3)];');
    for (const t of ['每个人纯随机分组', '按 7:3 的比例分到两组', '不要均衡，完全随机', 'Assign each person purely at random', 'weighted 70/30 split']) {
      assert.equal(asksOwnRandom(t), true, t);
      assert.deepEqual(unbalancedRandomProblems(random, '', t), [], t);
    }
    for (const t of ['做一个街景两两比较实验，随机分成 4 组', 'Rate 30 street images']) assert.equal(asksOwnRandom(t), false, t);
  });
});

describe('pictures declared once per round', () => {
  // The example page with a second question with pictures asked in the same round of the comparison.
  const TWO = GOOD
    .replace('"choices": [],\n            "isRequired": true\n          }', '"choices": [],\n            "isRequired": true\n          },\n          { "type": "imagerating", "name": "safety_sure", "title": "How sure are you?", "imageCount": 1, "trialCount": 3, "imageSelectionMode": "huggingface_random", "randomImageSelection": true, "rateMin": 1, "rateMax": 5 }')
    .replace("var pair = q.trials[round];", "var pair = q.trials[round];\n    var sure = SPSite.getQuestion('safety_sure');");

  it('the writer asks once to keep one picture per round, and never refuses the page for it', async () => {
    assert.notEqual(TWO, GOOD);
    assert.equal(checkGeneratedPage(TWO).ok, true);
    const fixed = fakeChat([fenced(TWO), fenced(GOOD)]);
    const out = await writeSpSchemePage({ chat: fixed.chat, route: ROUTE, request: 'Compare street images' });
    assert.equal(out.html, GOOD);
    assert.match(fixed.calls[1].messages.at(-1).content, /One round of "pairs" is about one picture, but "safety_duel", "safety_sure"/);
    // The model keeps it: asked once, and the page is saved as it was until now.
    const kept = fakeChat([fenced(TWO)]);
    const same = await writeSpSchemePage({ chat: kept.chat, route: ROUTE, request: 'Compare street images' });
    assert.equal(same.passed, true);
    assert.equal(same.html, TWO);
    assert.equal(kept.calls.filter((c) => /is about one picture/.test(c.messages.at(-1).content)).length, 1);
  });

  it('a change to a page that already had it is not asked to redo the researcher\'s design', async () => {
    const changed = TWO.replace('Street perception study', 'Street study');
    const edit = fakeChat([fenced(changed)]);
    const out = await writeSpSchemePage({ chat: edit.chat, route: ROUTE, request: 'Shorten the title', currentHtml: TWO });
    assert.equal(out.html, changed);
    assert.ok(edit.calls.every((c) => !/is about one picture/.test(c.messages.at(-1).content)));
  });
});

describe('a change that drops the page\'s own draw', () => {
  const drawn = "var files = SPSite.getMedia('streets');\nvar chosen = SPSite.draw(files, 4);";
  const inOrder = "var files = SPSite.getMedia('streets');\nvar chosen = files.slice(0, 4);";
  it('is sent back when nobody asked for it (production 2026-12-24)', () => {
    const found = lostRandomisation(drawn, inOrder, '请按下面 2 条批注修改页面。① 下一步按钮改名叫“继续”。');
    assert.equal(found.length, 1);
    assert.match(found[0].message, /SPSite\.draw/);
  });
  it('stands when the request speaks of the order, when the draw is kept, and when the platform draws', () => {
    assert.deepEqual(lostRandomisation(drawn, inOrder, '按文件夹顺序取前 4 张'), []);
    assert.deepEqual(lostRandomisation(drawn, inOrder, 'show the same pictures to everyone, in a fixed order'), []);
    assert.deepEqual(lostRandomisation(drawn, drawn.replace('4', '6'), '改成 6 轮'), []);
    assert.deepEqual(lostRandomisation(inOrder, inOrder, '改个标题'), []);
    assert.deepEqual(lostRandomisation(drawn, "var q = SPSite.getQuestion('rate');", '改成平台题型'), []);
  });
});

describe('the server\'s walk of a page that passed the reading checks', () => {
  const FIXED = GOOD.replace('</body>', '<!-- fixed --></body>');
  const brokenWalk = { ran: true, verdict: 'broken', kind: 'mismatch', screen: 'Pick 3', position: 2, total: 4, error: 'park_pick: Expected one of image_0, image_1', ms: 900, browserMs: 3000 };
  const walker = (verdicts) => {
    const seen = [];
    return { seen, walk: async (html) => { seen.push(html); const v = verdicts[Math.min(seen.length - 1, verdicts.length - 1)]; if (v instanceof Error) throw v; return v; } };
  };

  it('is not asked for unless the caller gives a walk', async () => {
    const { chat } = fakeChat([fenced(GOOD)]);
    const written = await writeSpSchemePage({ chat, route: ROUTE, request: 'A study', mediaLibrary: [] });
    assert.equal(written.walkCheck, 'none');
    assert.equal(written.walk, undefined);
  });

  it('keeps a page the walk passes, with one walk and no extra round', async () => {
    const { chat, calls } = fakeChat([fenced(GOOD)]);
    const base = await writeSpSchemePage({ chat: fakeChat([fenced(GOOD)]).chat, route: ROUTE, request: 'A study', mediaLibrary: [] });
    const w = walker([{ ran: true, verdict: 'passed', ms: 800, browserMs: 2500 }]);
    const written = await writeSpSchemePage({ chat, route: ROUTE, request: 'A study', mediaLibrary: [], walk: w.walk });
    assert.equal(written.walkCheck, 'passed');
    assert.equal(w.seen.length, 1);
    assert.equal(w.seen[0], written.html);
    assert.equal(calls.length, base.rounds);
    assert.deepEqual(written.walk, { ran: true, verdict: 'passed', ms: 800, browserMs: 2500 });
  });

  it('gives a proven fault one round, says where and why, and keeps the corrected page when the walk no longer proves it', async () => {
    const base = await writeSpSchemePage({ chat: fakeChat([fenced(GOOD)]).chat, route: ROUTE, request: 'A study', mediaLibrary: [] });
    const answers = [...Array(base.rounds).fill(fenced(GOOD)), fenced(FIXED)];
    const { chat, calls } = fakeChat(answers);
    const w = walker([brokenWalk, { ran: true, verdict: 'passed', ms: 700, browserMs: 2000 }]);
    const written = await writeSpSchemePage({ chat, route: ROUTE, request: 'A study', mediaLibrary: [], walk: w.walk });
    assert.equal(written.walkCheck, 'fixed');
    assert.ok(written.html.includes('<!-- fixed -->'));
    assert.equal(written.passed, true);
    assert.equal(w.seen.length, 2);
    assert.equal(calls.length, base.rounds + 1);
    const last = calls[calls.length - 1].messages;
    assert.equal(last[last.length - 2].role, 'assistant');
    assert.match(last[last.length - 1].content, /opened your page in a real browser and went through it like a participant on the screen "Pick 3" \(screen 2 of 4\)/);
    assert.match(last[last.length - 1].content, /Expected one of image_0/);
    assert.match(last[last.length - 1].content, /never make a forward button always clickable/);
    assert.equal(written.walk.verdict, 'passed');
    assert.equal(written.walk.repairedFrom.kind, 'mismatch');
  });

  it('keeps the first page when the correction fails the reading checks or the walk still proves a fault', async () => {
    const base = await writeSpSchemePage({ chat: fakeChat([fenced(GOOD)]).chat, route: ROUTE, request: 'A study', mediaLibrary: [] });
    const bad = fakeChat([...Array(base.rounds).fill(fenced(GOOD)), fenced(PLAIN)]);
    const w1 = walker([brokenWalk]);
    const first = await writeSpSchemePage({ chat: bad.chat, route: ROUTE, request: 'A study', mediaLibrary: [], walk: w1.walk });
    assert.equal(first.walkCheck, 'broken');
    assert.equal(first.html, base.html);
    assert.equal(first.passed, true);
    assert.equal(w1.seen.length, 1);
    const still = fakeChat([...Array(base.rounds).fill(fenced(GOOD)), fenced(FIXED)]);
    const w2 = walker([brokenWalk, brokenWalk]);
    const second = await writeSpSchemePage({ chat: still.chat, route: ROUTE, request: 'A study', mediaLibrary: [], walk: w2.walk });
    assert.equal(second.walkCheck, 'broken');
    assert.equal(second.html, base.html);
    assert.equal(second.walk.kind, 'mismatch');
  });

  it('changes nothing for an unsure stop, a page that was not walked, no browser, or a walk that throws', async () => {
    const base = await writeSpSchemePage({ chat: fakeChat([fenced(GOOD)]).chat, route: ROUTE, request: 'A study', mediaLibrary: [] });
    const cases = [
      [{ ran: true, verdict: 'unsure', kind: 'stays', screen: 'Record' }, 'unsure'],
      [{ ran: true, verdict: 'not_walked', reason: 'needs files' }, 'not_walked'],
      [{ ran: false, reason: 'no_browser' }, 'skipped'],
      [new Error('429'), 'skipped'],
    ];
    for (const [verdict, expected] of cases) {
      const { chat, calls } = fakeChat([fenced(GOOD)]);
      const written = await writeSpSchemePage({ chat, route: ROUTE, request: 'A study', mediaLibrary: [], walk: walker([verdict]).walk });
      assert.equal(written.walkCheck, expected);
      assert.equal(written.html, base.html);
      assert.equal(calls.length, base.rounds);
    }
  });

  it('asks about a new page the walk only got through by going past a screen, and keeps a correction that records more', async () => {
    const base = await writeSpSchemePage({ chat: fakeChat([fenced(GOOD)]).chat, route: ROUTE, request: 'A study', mediaLibrary: [] });
    const over = { ran: true, verdict: 'unsure', kind: 'passed_over', neverRecorded: ['top3', 'reason'] };
    // The model says the page is right: nothing changes, one walk.
    const ok = fakeChat([...Array(base.rounds).fill(fenced(GOOD)), 'OK']);
    const w1 = walker([over]);
    const kept = await writeSpSchemePage({ chat: ok.chat, route: ROUTE, request: 'A study', mediaLibrary: [], walk: w1.walk });
    assert.equal(kept.walkCheck, 'unsure');
    assert.equal(kept.html, base.html);
    assert.equal(w1.seen.length, 1);
    const asked = ok.calls[ok.calls.length - 1].messages;
    assert.match(asked[asked.length - 1].content, /never recorded: top3, reason\./);
    assert.match(asked[asked.length - 1].content, /answer with only: OK/);
    // A correction after which fewer questions go unrecorded is kept.
    const better = fakeChat([...Array(base.rounds).fill(fenced(GOOD)), fenced(FIXED)]);
    const w2 = walker([over, { ran: true, verdict: 'passed' }]);
    const fixed = await writeSpSchemePage({ chat: better.chat, route: ROUTE, request: 'A study', mediaLibrary: [], walk: w2.walk });
    assert.equal(fixed.walkCheck, 'fixed');
    assert.ok(fixed.html.includes('<!-- fixed -->'));
    // One that records no more, or that the walk now proves broken, is not.
    for (const second of [over, brokenWalk]) {
      const same = fakeChat([...Array(base.rounds).fill(fenced(GOOD)), fenced(FIXED)]);
      const out = await writeSpSchemePage({ chat: same.chat, route: ROUTE, request: 'A study', mediaLibrary: [], walk: walker([over, second]).walk });
      assert.equal(out.walkCheck, 'unsure');
      assert.equal(out.html, base.html);
    }
  });

  it('does not ask about a page that is being changed, nor about another unsure stop', async () => {
    const over = { ran: true, verdict: 'unsure', kind: 'passed_over', neverRecorded: ['top3'] };
    const edit = fakeChat([fenced(GOOD.replace('</body>', '<!-- edited --></body>'))]);
    const changed = await writeSpSchemePage({ chat: edit.chat, route: ROUTE, request: 'Change the title', currentHtml: GOOD, mediaLibrary: [], walk: walker([over]).walk });
    assert.equal(changed.walkCheck, 'unsure');
    assert.ok(!edit.calls.some((c) => /never recorded/.test(c.messages[c.messages.length - 1].content)));
    const stays = fakeChat([fenced(GOOD)]);
    await writeSpSchemePage({ chat: stays.chat, route: ROUTE, request: 'A study', mediaLibrary: [], walk: walker([{ ran: true, verdict: 'unsure', kind: 'stays', neverRecorded: ['top3'] }]).walk });
    assert.ok(!stays.calls.some((c) => /never recorded/.test(c.messages[c.messages.length - 1].content)));
  });

  it('never walks a page that did not pass the reading checks', async () => {
    const { chat } = fakeChat([fenced(PLAIN)]);
    const w = walker([brokenWalk]);
    const written = await writeSpSchemePage({ chat, route: ROUTE, request: 'A study', mediaLibrary: [], walk: w.walk });
    assert.equal(written.passed, false);
    assert.equal(w.seen.length, 0);
    assert.equal(written.walkCheck, 'none');
  });

  it('words each kind of proven fault', () => {
    assert.match(walkProblem({ kind: 'unshown', questions: ['safety', 'beauty'] }).message, /pictures it never read.*Questions: safety, beauty\./);
    assert.match(walkProblem({ kind: 'something_new' }).message, /the page cannot be finished/);
  });
});
