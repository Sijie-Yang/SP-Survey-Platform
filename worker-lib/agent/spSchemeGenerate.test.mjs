import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildExampleSite } from '../../src/lib/spScheme.js';
import {
  checkGeneratedPage,
  extractHtml,
  extractReply,
  imageFactsNeedCheck,
  pageImageFacts,
  writeSpSchemePage,
} from './spSchemeGenerate.mjs';

const GOOD = buildExampleSite().trim();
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

  it('stops after the repair rounds and reports what is still wrong', async () => {
    const { chat, calls } = fakeChat([fenced(PLAIN)]);
    const out = await writeSpSchemePage({ chat, route: ROUTE, request: 'x' });
    assert.equal(calls.length, 3);
    assert.equal(out.passed, false);
    assert.ok(out.check.problems.length > 0);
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
      // Seven different images for one participant, three in the library: the facts say so.
      assert.match(calls[1].messages.at(-1).content, /needs 7 different images .* only 3 can be drawn/);
    });

    it('says so when the library is empty, and says nothing when there is no study', async () => {
      const empty = fakeChat([fenced(GOOD)]);
      await writeSpSchemePage({ chat: empty.chat, route: ROUTE, request: 'Rate streets', mediaLibrary: [] });
      assert.match(empty.calls[0].messages[1].content, /media library is empty/);
      const none = fakeChat([fenced(GOOD)]);
      await writeSpSchemePage({ chat: none.chat, route: ROUTE, request: 'Rate streets' });
      assert.equal(none.calls[0].messages[1].content, 'Rate streets');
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
