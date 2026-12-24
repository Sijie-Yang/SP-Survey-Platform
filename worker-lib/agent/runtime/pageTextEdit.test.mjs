import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { retypeOnce, retypeStudyPageText } from './pageTextEdit.mjs';
import { buildExampleSite } from '../../../src/lib/spScheme.js';
import { cleanWhere } from './studyComments.mjs';

const example = buildExampleSite();

describe('retyping text of the page without the AI', () => {
  it('replaces words that stand in the code exactly once, wherever they stand', () => {
    const page = '<h1>Street survey</h1><button id="go">Start now</button><script>var label = \'Thank you!\'; var t = "A &amp; B";</script>';
    assert.equal(retypeOnce(page, 'Start now', '开始作答').html, page.replace('Start now', '开始作答'));
    assert.equal(retypeOnce(page, 'Thank you!', 'Thanks a lot').html, page.replace('Thank you!', 'Thanks a lot'));
    // Words the screen shows with & stand in the code as &amp;.
    assert.equal(retypeOnce(page, 'A & B', 'A and B').html, page.replace('A &amp; B', 'A and B'));
  });

  it('changes nothing when it is not sure, and says why', () => {
    const page = '<p>Next step</p><button onclick="showNextScreen()">Go on</button><p>Next step</p><script>function onStartClick() {}</script>';
    assert.deepEqual(retypeOnce(page, 'Next step', 'Forward'), { ok: false, reason: 'many' });
    assert.deepEqual(retypeOnce(page, 'Missing words', 'x'), { ok: false, reason: 'notfound' });
    // One bare word can be a name or a stored value of the code: left to the AI.
    assert.deepEqual(retypeOnce(page, 'Start', 'Begin'), { ok: false, reason: 'code' });
    // Words that touch a name of the script are not the words on screen.
    assert.deepEqual(retypeOnce('<script>var my开始 = 1;</script>', '开始', '启动'), { ok: false, reason: 'inside' });
    assert.deepEqual(retypeOnce(page, 'Go on', 'Go on'), { ok: false, reason: 'same' });
    assert.deepEqual(retypeOnce(page, 'Go on', ''), { ok: false, reason: 'empty' });
    for (const bad of ['a <b> c', 'it\'s', 'say "hi"', 'a & b', 'back\\slash', 'two\nlines', 'tick `x`', 'cost ${n}']) {
      assert.deepEqual(retypeOnce(page, 'Go on', bad), { ok: false, reason: 'chars' }, bad);
    }
  });

  it('never takes words from the platform\'s own stand-in', () => {
    // "spsite-ready" stands only in the stand-in and once in the page's own script, if at all.
    const inShim = /KIND = \{ text: 'text'/.test(example);
    assert.equal(inShim, true);
    assert.deepEqual(retypeOnce(example, "KIND = { text: 'text'", 'x'), { ok: false, reason: 'notfound' });
  });

  it('saves the changed page with the same writer mark, only when the check is no worse than before', async () => {
    const title = /<title>([^<]+)<\/title>/.exec(example)?.[1] || '';
    assert.ok(title.length > 3);
    const rows = { p1: { id: 'p1', draft_updated_at: 't1', survey_config_draft: { spSite: { html: example, writtenBy: 'assistant' } } } };
    const saved = [];
    const io = {
      loadOwned: async (env, { projectId }) => rows[projectId],
      importSpScheme: async (env, ctx, args) => { saved.push({ ctx, args }); return { imported: true, draftUpdatedAt: 't2' }; },
    };
    const many = await retypeStudyPageText({}, { accessToken: 'a', userId: 'u' }, { projectId: 'p1', original: title, replacement: 'A new title' }, null, io);
    // The title stands in <title> and usually again on the first screen: then it is the AI's job.
    if (!many.changed) assert.equal(many.reason, 'many');
    const unique = 'A phrase that stands once';
    rows.p1.survey_config_draft.spSite.html = example.replace('</body>', `<p>${unique}</p></body>`);
    const done = await retypeStudyPageText({}, { accessToken: 'a', userId: 'u' }, { projectId: 'p1', original: unique, replacement: '只出现一次的话' }, null, io);
    assert.deepEqual(done, { success: true, changed: true, draftUpdatedAt: 't2' });
    const last = saved[saved.length - 1];
    assert.ok(last.args.html.includes('<p>只出现一次的话</p>'));
    assert.equal(last.args.expectedDraftUpdatedAt, 't1');
    assert.equal(last.args.writtenBy, 'assistant');
    assert.equal(last.ctx.writer.tool, 'text-edit');
    // A change that would break the page is not saved: the check finds a problem that was not there before.
    const before = saved.length;
    rows.p1.survey_config_draft.spSite.html = example;
    assert.equal(example.split('flow.start()').length, 2);
    const broken = await retypeStudyPageText({}, { accessToken: 'a', userId: 'u' }, { projectId: 'p1', original: 'flow.start()', replacement: 'flow.begin()' }, null, io);
    assert.equal(broken.changed, false);
    assert.equal(saved.length, before);
    // An option written as plain text is also the stored value: not renamed here.
    const withPlain = example.replace(/"choices"\s*:\s*\[[^\]]*\]/, '"choices": ["很 安全", "不 安全"]');
    if (withPlain !== example) {
      rows.p1.survey_config_draft.spSite.html = withPlain;
      const value = await retypeStudyPageText({}, { accessToken: 'a', userId: 'u' }, { projectId: 'p1', original: '很 安全', replacement: '非常 安全' }, null, io);
      assert.equal(value.changed, false);
      assert.equal(saved.length, before);
    }
    // No page at all (a classic survey).
    rows.p2 = { id: 'p2', survey_config_draft: {} };
    assert.deepEqual(await retypeStudyPageText({}, { accessToken: 'a', userId: 'u' }, { projectId: 'p2', original: 'a', replacement: 'b' }, null, io), { success: true, changed: false, reason: 'nopage' });
  });
});

describe('where a comment was made', () => {
  it('keeps the screen and round as short plain values', () => {
    assert.deepEqual(cleanWhere({ screenId: 'rate', title: ' Rate  the streets ', round: 4, rounds: 20, extra: 'x' }), { screenId: 'rate', title: 'Rate the streets', round: 4, rounds: 20 });
    assert.deepEqual(cleanWhere({ screenId: 'intro' }), { screenId: 'intro', title: '', round: 0, rounds: 1 });
    // The page inside a round is kept only for a screen that has such pages.
    assert.deepEqual(cleanWhere({ screenId: 'trial', title: 'Trial', round: 1, rounds: 8, step: 7, steps: 3, stepTitle: ' Say  why ' }), { screenId: 'trial', title: 'Trial', round: 1, rounds: 8, step: 2, steps: 3, stepTitle: 'Say why' });
    assert.equal('step' in cleanWhere({ screenId: 'trial', step: 2, steps: 1 }), false);
    assert.deepEqual(cleanWhere({ title: 'T', round: 99, rounds: 3 }), { screenId: '', title: 'T', round: 2, rounds: 3 });
    assert.equal(cleanWhere({}), null);
    assert.equal(cleanWhere('x'), null);
  });
});
