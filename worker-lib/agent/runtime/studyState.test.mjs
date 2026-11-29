import test from 'node:test';
import assert from 'node:assert/strict';
import { loadStudyState, studyStateText } from './studyState.mjs';

const file = (folder, name) => ({ url: `https://media.sp-survey.org/u1/p1/${folder}/${name}`, name, folder, type: 'image/jpeg' });

const PAGE = `<!doctype html><html><body><script type="application/json" id="sp-scheme">${JSON.stringify({
  survey: {
    title: 'Streets',
    mediaFolders: ['streets'],
    unusedMedia: ['IMG_2231.jpg', 'gone.jpg'],
    imageNote: 'Each participant sees every before/after pair once, in random order.',
    pages: [{ name: 'p1', elements: [{ type: 'custom', name: 'pair_choice', title: 'Which do you prefer?' }] }],
  },
})}</script><script>SPSite.onReady(function (ctx) { ctx.answers; SPSite.getMedia('streets'); });</script></body></html>`;

function row(extra = {}) {
  return {
    id: 'p1',
    user_id: 'u1',
    name: 'Street makeover',
    published_version: 0,
    preloaded_images: [
      file('streets', 'street01_before.jpg'),
      file('streets', 'street01_after.jpg'),
      file('streets', 'IMG_2231.jpg'),
    ],
    survey_config_draft: {
      title: 'Streets',
      pages: [{ name: 'p1', elements: [{ type: 'custom', name: 'pair_choice', title: 'Which do you prefer?' }] }],
      spSite: { id: 's1', html: PAGE, imageNote: 'Each participant sees every before/after pair once, in random order.', unusedMedia: ['IMG_2231.jpg', 'gone.jpg'] },
    },
    ...extra,
  };
}

test('the assistant is told the survey, the media library by file name and how images are drawn', () => {
  const text = studyStateText(row());
  assert.match(text, /Study: "Street makeover"/);
  assert.match(text, /one SP-Scheme page[^\n]*1 question/);
  assert.match(text, /- pair_choice \(custom\) "Which do you prefer\?"/);
  assert.match(text, /Published: not yet/);
  assert.match(text, /Media library: 3 file\(s\)/);
  assert.match(text, /folder "streets", 3 images: IMG_2231\.jpg, street01_after\.jpg, street01_before\.jpg/);
  assert.match(text, /Note written with the page: Each participant sees every before\/after pair once/);
  assert.match(text, /The page itself reads folder "streets" \(3 files now\)/);
  assert.match(text, /has not confirmed this yet/);
  // Only files the library really holds are named as unused.
  assert.match(text, /Files the page will not show[^\n]*: IMG_2231\.jpg\./);
  assert.doesNotMatch(text, /gone\.jpg/);
  assert.match(text, /never say you cannot see the media library/);
});

test('an empty library, a published study and a classic survey are said plainly', () => {
  const classic = studyStateText({
    id: 'p2',
    user_id: 'u1',
    name: 'Classic',
    published_version: 3,
    published_at: '2026-11-01T00:00:00Z',
    draft_updated_at: '2026-11-02T00:00:00Z',
    preloaded_images: [],
    survey_config_draft: {
      pages: [{ name: 'a', elements: [
        { type: 'html', name: 'intro' },
        { type: 'imagepicker', name: 'pick', title: { default: 'Pick one', zh: '选一张' }, imageCount: 2, trialCount: 5, randomImageSelection: true },
      ] }],
    },
  });
  assert.match(classic, /built question by question \(classic\), 1 page\(s\), 1 question\(s\)/);
  assert.match(classic, /- pick \(imagepicker\) "Pick one"/);
  assert.match(classic, /Published: version 3[^\n]*only after publishing again/);
  assert.match(classic, /Media library: empty/);
  assert.match(classic, /"pick"[^\n]*draws 2 images at random[^\n]*5 rounds/);

  assert.match(studyStateText({ id: 'p3', name: 'New', survey_config_draft: {} }), /Survey: empty, nothing has been made yet/);
  assert.equal(studyStateText(null), '');
});

test('a folder the page reads but the library lacks is named', () => {
  const text = studyStateText(row({ preloaded_images: [file('photos', 'a.jpg')] }));
  assert.match(text, /Does not fit: The page reads the media folder "streets"[^\n]*Its folders are: "photos"/);
});

test('loadStudyState reads the project as the researcher and never stops the run', async () => {
  const calls = [];
  const text = await loadStudyState({}, {
    userId: 'u1',
    projectId: 'p1',
    load: async (env, ctx) => { calls.push(ctx); return row(); },
  });
  assert.match(text, /Study state right now/);
  assert.deepEqual(calls, [{ serviceRole: true, userId: 'u1', projectId: 'p1' }]);
  assert.equal(await loadStudyState({}, { userId: 'u1', projectId: null }), '');
  assert.equal(await loadStudyState({}, { userId: 'u1', projectId: 'p1', load: async () => { throw new Error('gone'); } }), '');
});
