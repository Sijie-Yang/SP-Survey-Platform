import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { COPY_STUDY_MAX_FILES, COPY_STUDY_TOOL, copyNameFor, copyStudy } from '../studyCopy.mjs';
import { createDesignerTools } from './designerTools.mjs';
import { redactSecrets } from './events.mjs';
import { applyAssistantModeToTools, getAssistantModePolicy } from './modes.mjs';
import { DESIGNER_SYSTEM, SP_SCHEME_DESIGNER_SYSTEM, notDoneReminder } from './designerChat.mjs';
import { classifyUserIntent } from './taskIntent.mjs';
import { classifyUserIntent as classifyInBrowser } from '../../../src/hooks/taskIntent.js';
import { PLATFORM_FACTS } from './studyState.mjs';

const OWNER = 'owner-uuid';
const BASE = 'https://media.sp-survey.org';
const OLD = `${OWNER}/proj_src/`;
const sourceRow = (extra = {}) => ({
  id: 'proj_src',
  user_id: OWNER,
  name: '夜间散步',
  description: 'desc',
  template_id: 'tpl',
  survey_config: { title: 'old live' },
  survey_config_draft: {
    title: '夜间散步',
    completionCode: 'HX2026',
    recruitment: { platform: 'prolific', completionCode: 'C1A2B3C4' },
    ownResponseSupabase: { url: 'https://x.supabase.co' },
    spSite: { id: 'site-1', html: `<img src="${BASE}/${OLD}streets/a.jpg"><script>SPSite.getMedia('streets')</script>`, mediaFolders: ['streets'] },
    pages: [{ name: 'p1', elements: [{ type: 'image', imageLink: `${BASE}/${OLD}cover%20pic.png` }] }],
  },
  preloaded_images: [
    { name: 'a.jpg', url: `${BASE}/${OLD}streets/a.jpg`, key: `${OLD}streets/a.jpg`, folder: 'streets' },
    { name: 'b.jpg', url: `${BASE}/${OLD}streets/b.jpg`, key: `${OLD}streets/b.jpg`, folder: 'streets' },
    { name: 'shared.jpg', url: `${BASE}/skill-preview/streets/shared.jpg`, key: 'skill-preview/streets/shared.jpg' },
  ],
  preloaded_at: '2026-12-01T00:00:00.000Z',
  preloaded_source: 'upload',
  image_dataset_config: { enabled: true, mediaFolders: ['streets', 'night'] },
  metadata: { author: 'A', resultsAiAnalyses: { q1: { plan: 'x' } }, spBenchTasks: [{ id: 't' }], datasetRelease: { doi: 'd' }, copiedFrom: { projectId: 'older' } },
  release_managed: true,
  published_version: 3,
  survey_config_published: { title: 'published' },
  public_slug: 'night-walk',
  ...extra,
});

function setup({ row = sourceRow(), copy = null, insert = null, userId = OWNER, zh = true, takenNames = null } = {}) {
  const calls = { copies: [], removed: [], inserted: [] };
  const io = {
    userId,
    zh,
    read: async () => row,
    newId: () => 'proj_new',
    now: () => '2026-12-19T01:00:00.000Z',
    copyFiles: async (pairs) => {
      calls.copies.push(pairs);
      return copy ? copy(pairs) : { copied: pairs.map((pair) => pair.to), remaining: 0, error: null };
    },
    removeFiles: async (keys) => { calls.removed.push(keys); },
    ...(takenNames ? { takenNames } : {}),
    insert: async (newRow) => {
      if (insert) await insert(newRow);
      calls.inserted.push(newRow);
    },
  };
  return { io, calls };
}

describe('copy this study: what the copy holds', () => {
  it('makes a new unpublished study with the survey, the settings, the folders and its own image files', async () => {
    const { io, calls } = setup();
    const original = JSON.stringify(sourceRow());
    const result = await copyStudy({}, io);
    assert.equal(result.studyCopied, true);
    assert.deepEqual(result.copy, { id: 'proj_new', name: '夜间散步（副本）' });
    assert.equal(result.filesCopied, 3);
    assert.equal(result.libraryFiles, 3);
    assert.deepEqual(result.notCarried, ['responses', 'published versions', 'short link', 'collaborators', 'the setting that sends responses to the researcher\'s own database']);
    assert.equal(result.copyIsPublished, false);

    // The files named anywhere: the two in the list and the cover the classic page names (URL-encoded in the text).
    assert.deepEqual(calls.copies[0].map((pair) => pair.from).sort(), [`${OLD}cover pic.png`, `${OLD}streets/a.jpg`, `${OLD}streets/b.jpg`]);
    assert.ok(calls.copies[0].every((pair) => pair.to.startsWith(`${OWNER}/proj_new/`)));

    const [row] = calls.inserted;
    assert.equal(row.id, 'proj_new');
    assert.equal(row.user_id, OWNER);
    assert.equal(row.name, '夜间散步（副本）');
    // The editor's survey, in both columns: a study that was never published shows its draft.
    assert.equal(row.survey_config.title, '夜间散步');
    assert.deepEqual(row.survey_config, row.survey_config_draft);
    assert.equal(row.survey_config.completionCode, 'HX2026');
    assert.deepEqual(row.survey_config.recruitment, { platform: 'prolific', completionCode: 'C1A2B3C4' });
    // Like "Duplicate" in the classic editor: the researcher's own response database is not carried over.
    assert.equal('ownResponseSupabase' in row.survey_config, false);
    // Every reference to the original's files now names the copy's own files; a shared file is left as it is.
    const text = JSON.stringify(row);
    assert.equal(text.includes(OLD), false);
    assert.match(row.survey_config.spSite.html, new RegExp(`${OWNER}/proj_new/streets/a\\.jpg`));
    assert.equal(row.survey_config.pages[0].elements[0].imageLink, `${BASE}/${OWNER}/proj_new/cover%20pic.png`);
    assert.deepEqual(row.preloaded_images.map((entry) => [entry.name, entry.folder, entry.key]), [
      ['a.jpg', 'streets', `${OWNER}/proj_new/streets/a.jpg`],
      ['b.jpg', 'streets', `${OWNER}/proj_new/streets/b.jpg`],
      ['shared.jpg', undefined, 'skill-preview/streets/shared.jpg'],
    ]);
    assert.deepEqual(row.image_dataset_config, { enabled: true, mediaFolders: ['streets', 'night'] });
    // Nothing of the original's publishing, link or responses.
    ['release_managed', 'published_version', 'survey_config_published', 'public_slug', 'published_media'].forEach((key) => assert.equal(key in row, false, key));
    assert.equal(row.metadata.author, 'A');
    assert.deepEqual(row.metadata.resultsAiAnalyses, { q1: { plan: 'x' } });
    assert.equal('spBenchTasks' in row.metadata, false);
    assert.equal('datasetRelease' in row.metadata, false);
    assert.deepEqual(row.metadata.copiedFrom, { projectId: 'proj_src', projectName: '夜间散步', ownerId: OWNER, by: OWNER, at: '2026-12-19T01:00:00.000Z' });
    // The original is only read.
    assert.equal(JSON.stringify(sourceRow()), original);
    assert.deepEqual(calls.removed, []);
  });

  it('takes the name the researcher gave, and names the copy in the language of the page otherwise', async () => {
    const named = setup();
    assert.equal((await copyStudy({ name: '  夜间散步   B ' }, named.io)).copy.name, '夜间散步 B');
    const english = setup({ zh: false, row: sourceRow({ name: 'Night walk' }) });
    assert.equal((await copyStudy({}, english.io)).copy.name, 'Night walk (copy)');
    assert.equal(copyNameFor('', { zh: true }), '未命名研究（副本）');
    assert.equal(copyNameFor('x'.repeat(200), { zh: false }), `${'x'.repeat(140)} (copy)`);
  });

  it('a second copy is numbered, so two copies can be told apart in the list', async () => {
    const second = setup({ takenNames: async () => ['夜间散步', '夜间散步（副本）', '别的研究'] });
    assert.equal((await copyStudy({}, second.io)).copy.name, '夜间散步（副本 2）');
    const fourth = setup({ takenNames: async () => ['夜间散步（副本）', ' 夜间散步（副本 2） ', '夜间散步（副本 3）'] });
    assert.equal((await copyStudy({}, fourth.io)).copy.name, '夜间散步（副本 4）');
    const english = setup({ zh: false, row: sourceRow({ name: 'Night walk' }), takenNames: async () => ['Night walk (copy)'] });
    assert.equal((await copyStudy({}, english.io)).copy.name, 'Night walk (copy 2)');
    // A name the researcher gave is taken as it is, and the list is not read for it.
    let read = 0;
    const named = setup({ takenNames: async () => { read += 1; return ['夜间散步 B']; } });
    assert.equal((await copyStudy({ name: '夜间散步 B' }, named.io)).copy.name, '夜间散步 B');
    assert.equal(read, 0);
    // The list cannot be read: the copy is still made.
    const unread = setup({ takenNames: async () => { throw new Error('list refused'); } });
    assert.equal((await copyStudy({}, unread.io)).copy.name, '夜间散步（副本）');
    assert.equal(copyNameFor('x'.repeat(200), { zh: true, taken: [] }).length <= 160, true);
  });

  it('without the images: no file is copied, the list keeps only shared files, the folders stay', async () => {
    const { io, calls } = setup();
    const result = await copyStudy({ withImages: false }, io);
    assert.equal(result.studyCopied, true);
    assert.equal(result.withoutImages, true);
    assert.equal(result.imagesLeftOut, 2);
    assert.equal(result.filesCopied, 0);
    assert.deepEqual(calls.copies, []);
    assert.deepEqual(calls.inserted[0].preloaded_images.map((entry) => entry.name), ['shared.jpg']);
    assert.deepEqual(calls.inserted[0].image_dataset_config.mediaFolders, ['streets', 'night']);
    assert.match(result.note, /image library is empty/);
  });

  it('a study with no images and never published', async () => {
    const { io, calls } = setup({ row: sourceRow({ preloaded_images: [], survey_config_draft: { title: 't', pages: [] }, release_managed: false, published_version: null, public_slug: null }) });
    const result = await copyStudy({}, io);
    assert.equal(result.studyCopied, true);
    assert.deepEqual(result.notCarried, ['responses', 'collaborators']);
    assert.deepEqual(calls.copies, []);
    assert.equal(calls.inserted[0].preloaded_at, null);
  });
});

describe('copy this study: when no copy is made', () => {
  it('images that cannot all be copied: what was copied is removed and no study is made', async () => {
    const stopped = setup({ copy: (pairs) => ({ copied: [pairs[0].to], remaining: pairs.length - 1, error: null }) });
    const result = await copyStudy({}, stopped.io);
    assert.equal(result.studyCopied, false);
    assert.equal(result.notCopied, 'images_failed');
    assert.deepEqual(stopped.calls.inserted, []);
    assert.equal(stopped.calls.removed.length, 1);
    assert.equal(stopped.calls.removed[0].length, 1);

    const failed = setup({ copy: () => ({ copied: [], remaining: 3, error: 'x: 500' }) });
    assert.equal((await copyStudy({}, failed.io)).notCopied, 'images_failed');
    assert.deepEqual(failed.calls.removed, []);

    const noStorage = setup({ copy: (pairs) => ({ configured: false, copied: [], remaining: pairs.length, error: 'storage is not configured' }) });
    assert.equal((await copyStudy({}, noStorage.io)).notCopied, 'images_failed');
  });

  it('more files than one copy can carry: nothing is started', async () => {
    const many = Array.from({ length: COPY_STUDY_MAX_FILES + 1 }, (_, i) => ({ name: `s${i}.jpg`, url: `${BASE}/${OLD}s${i}.jpg`, key: `${OLD}s${i}.jpg` }));
    const { io, calls } = setup({ row: sourceRow({ preloaded_images: many, survey_config_draft: { title: 't' } }) });
    const result = await copyStudy({}, io);
    assert.equal(result.notCopied, 'too_many_images');
    assert.equal(result.images, COPY_STUDY_MAX_FILES + 1);
    assert.deepEqual(calls.copies, []);
    assert.deepEqual(calls.inserted, []);
    // Without the images it goes through.
    assert.equal((await copyStudy({ withImages: false }, io)).studyCopied, true);
  });

  it('a study of someone else is not copied', async () => {
    const { io, calls } = setup({ userId: 'collaborator-uuid' });
    const result = await copyStudy({}, io);
    assert.equal(result.notCopied, 'not_owner');
    assert.deepEqual(calls.copies, []);
    assert.deepEqual(calls.inserted, []);
  });

  it('the study cannot be saved: the copied files are removed and the error is passed on', async () => {
    const { io, calls } = setup({ insert: async () => { throw new Error('insert refused'); } });
    await assert.rejects(() => copyStudy({}, io), /insert refused/);
    assert.equal(calls.removed.length, 1);
    assert.equal(calls.removed[0].length, 3);
  });

  it('wrong arguments are refused before anything is read', async () => {
    const { io, calls } = setup();
    await assert.rejects(() => copyStudy({ name: 5 }, io), (error) => error.code === 'INVALID_COPY_STUDY' && error.path === 'name');
    await assert.rejects(() => copyStudy({ withImages: 'no' }, io), (error) => error.code === 'INVALID_COPY_STUDY');
    assert.deepEqual(calls.inserted, []);
  });

  it('the result survives the secrets filter (no field is blanked)', async () => {
    const { io } = setup();
    const result = await copyStudy({}, io);
    assert.deepEqual(redactSecrets(result), result);
  });
});

describe('copy this study: where the Assistant has it', () => {
  it('SP-Scheme and Classic have the tool, with no confirm box; a guest of the run without a user does not', () => {
    ['spscheme', 'agent'].forEach((mode) => {
      const made = createDesignerTools({ assistantMode: mode, userId: OWNER }).find((item) => item.name === COPY_STUDY_TOOL);
      assert.ok(made, mode);
      assert.equal(made.risk, undefined);
      assert.equal(made.parameters.additionalProperties, false);
    });
    assert.equal(createDesignerTools({ assistantMode: 'agent' }).some((item) => item.name === COPY_STUDY_TOOL), false);
    const policy = getAssistantModePolicy('question');
    const offered = applyAssistantModeToTools(createDesignerTools({ assistantMode: 'question', userId: OWNER }), policy).map((item) => item.name);
    assert.equal(offered.includes(COPY_STUDY_TOOL), false);
  });

  it('both prompts, the mode text and the platform facts name it', () => {
    assert.match(DESIGNER_SYSTEM, /survey_copy_study/);
    assert.match(SP_SCHEME_DESIGNER_SYSTEM, /survey_copy_study/);
    assert.match(getAssistantModePolicy('spscheme').systemPrompt, /survey_copy_study/);
    assert.match(PLATFORM_FACTS, /A copy of a study:.*survey_copy_study/);
  });
});

describe('copy this study: reading the request', () => {
  const asks = [
    '帮我把这个研究复制一份', '复制一份这个问卷，我想改成英文版', '把这个项目克隆一个', '再做一份一样的', '帮我做个副本',
    '这个问卷另存一份', '复制一份，不要带图片', '复制一份不带图片的', '复制这个研究，名字叫 夜间散步 B',
    'duplicate this study', 'Can you make a copy of this survey for me', 'clone the project please', 'I need another copy',
    'duplicate this study without the images',
  ];
  const others = [
    '复制链接', '帮我复制一下参与者链接', '把第 2 题复制一份放到最后', '复制这道题', '把这一页复制一份', '把这张图片复制一份',
    '怎么复制一个研究', '不要复制这个研究', '把图片复制到 night 文件夹', '把题目改成走路', '帮我发布',
    'duplicate question 3', 'copy the link', 'copy the completion code', 'copy these images to the night folder', "don't duplicate the study",
  ];
  it('a copy of the study is asked for (server and browser read it alike)', () => {
    asks.forEach((message) => {
      [classifyUserIntent, classifyInBrowser].forEach((classify) => {
        const intent = classify(message, 'spscheme');
        assert.equal(intent.studyCopy, true, message);
        assert.equal(intent.draftWrite, false, message);
      });
    });
  });
  it('a link, a question, a page or an image copied is something else', () => {
    others.forEach((message) => {
      [classifyUserIntent, classifyInBrowser].forEach((classify) => assert.equal(classify(message, 'spscheme').studyCopy, false, message));
    });
  });
  it('a reply with no copy made gets one reminder; with the copy made, none', () => {
    const remind = notDoneReminder({ intent: classifyUserIntent('帮我把这个研究复制一份'), hasStudyTools: true });
    assert.match(remind('已经复制好了', { succeeded: [] }), /survey_copy_study/);
    assert.equal(remind('已经复制好了', { succeeded: [COPY_STUDY_TOOL] }), '');
    assert.equal(notDoneReminder({ intent: classifyUserIntent('帮我把这个研究复制一份'), hasStudyTools: false }), null);
  });
});
