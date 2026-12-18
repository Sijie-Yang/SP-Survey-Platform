import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  RESTORE_VERSION_TOOL,
  restoreFingerprint,
  restorePreview,
  restoreVersion,
} from '../versionRestore.mjs';
import { PUBLISH_TOOL } from '../studyActions.mjs';
import { createDesignerTools } from './designerTools.mjs';
import { createToolRegistry } from './tools.mjs';
import { redactSecrets } from './events.mjs';
import { applyAssistantModeToTools, getAssistantModePolicy } from './modes.mjs';
import { DESIGNER_SYSTEM, SP_SCHEME_DESIGNER_SYSTEM, notDoneReminder } from './designerChat.mjs';
import { classifyUserIntent } from './taskIntent.mjs';
import { classifyUserIntent as classifyInBrowser } from '../../../src/hooks/taskIntent.js';
import { PLATFORM_FACTS } from './studyState.mjs';
import { resultForModel } from './loop.mjs';
import { compactJsonForModel } from './toolArgs.mjs';

const T = (minute) => `2026-12-18T10:${String(minute).padStart(2, '0')}:00.000Z`;
const versions = [
  { version: 3, publishedAt: T(30), restorable: true },
  { version: 2, publishedAt: T(20), restorable: true },
  { version: 1, publishedAt: T(10), restorable: false },
];
// Published v3 at 10:30; `changed` = the draft was saved after that.
const study = ({ changed = false, live = 3 } = {}) => ({
  publishedVersion: live,
  publishedAt: live ? T(30) : null,
  draftUpdatedAt: changed ? T(45) : T(30),
  surveyConfig: { title: 'Now', pages: [] },
  urls: { participant: 'https://sp-survey.org/survey?project=p1' },
});
const io = (state, { rows = versions, calls = [], fail = null } = {}) => ({
  read: async () => state,
  listVersions: async () => rows,
  restore: async (body) => {
    calls.push(body);
    if (fail) throw new Error(fail);
    return { publishedVersion: 4, publishedAt: T(50), draftUpdatedAt: T(50) };
  },
  readAfter: async () => ({ surveyConfig: { title: 'As in v2', pages: [] }, draftUpdatedAt: T(50), urls: state.urls }),
});

describe('what the researcher is asked to confirm', () => {
  it('names the version, when it was published, the number it becomes, and whether unpublished changes go', async () => {
    const preview = await restorePreview({ version: 2 }, io(study({ changed: true })));
    assert.deepEqual(preview, {
      kind: 'restore_version',
      version: 2,
      publishedAt: T(20),
      liveVersion: 3,
      newVersion: 4,
      unpublishedChanges: true,
      fingerprint: restoreFingerprint({ version: 2, live: 3, draftUpdatedAt: T(45) }),
    });
    // Nothing in it is blanked on its way to the confirm box.
    assert.deepEqual(redactSecrets(preview), preview);
    assert.equal((await restorePreview({ version: 'v2' }, io(study()))).unpublishedChanges, false);
  });

  it('nothing to confirm: no version given, no such version, too old, or already what participants get', async () => {
    assert.equal(await restorePreview({}, io(study())), null);
    assert.equal(await restorePreview({ version: 9 }, io(study())), null);
    assert.equal(await restorePreview({ version: 1 }, io(study())), null);
    assert.equal(await restorePreview({ version: 3 }, io(study())), null);
    assert.equal(await restorePreview({ version: 2 }, io(study({ live: 0 }), { rows: [] })), null);
  });

  it('the live version can be restored when the draft was changed after it (the changes are thrown away)', async () => {
    const preview = await restorePreview({ version: 3 }, io(study({ changed: true })));
    assert.equal(preview.version, 3);
    assert.equal(preview.unpublishedChanges, true);
  });

  it('a version that is no number is refused', async () => {
    await assert.rejects(() => restorePreview({ version: 'latest' }, io(study())), (error) => error.code === 'INVALID_RESTORE_VERSION');
    await assert.rejects(() => restoreVersion({ version: 0 }, io(study())), (error) => error.code === 'INVALID_RESTORE_VERSION');
  });
});

describe('listing and refusing change nothing', () => {
  it('no arguments: the versions, newest first, with the one participants get', async () => {
    const calls = [];
    const result = await restoreVersion({}, io(study({ changed: true }), { calls }));
    assert.equal(result.listed, true);
    assert.equal(result.restored, false);
    assert.equal(result.liveVersion, 3);
    assert.equal(result.unpublishedChanges, true);
    assert.deepEqual(result.versions, [
      { version: 3, publishedAt: T(30), participantsGetThis: true },
      { version: 2, publishedAt: T(20) },
      { version: 1, publishedAt: T(10), tooOldToRestore: true },
    ]);
    assert.equal(calls.length, 0);
  });

  it('never published: says so', async () => {
    const result = await restoreVersion({ version: 1 }, io(study({ live: 0 }), { rows: [] }));
    assert.equal(result.notRestored, 'never_published');
    assert.match(result.note, /never published/);
  });

  it('no such version, too old, already live: each says why and lists what exists', async () => {
    const calls = [];
    const missing = await restoreVersion({ version: 9 }, io(study(), { calls }));
    assert.equal(missing.notRestored, 'no_such_version');
    assert.equal(missing.versions.length, 3);
    assert.match(missing.note, /Do not pick one/);
    assert.equal((await restoreVersion({ version: 1 }, io(study(), { calls }))).notRestored, 'too_old');
    assert.equal((await restoreVersion({ version: 3 }, io(study(), { calls }))).notRestored, 'already_live');
    assert.equal(calls.length, 0);
  });

  it('a long history is cut to the newest 20', async () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({ version: index + 1, publishedAt: T(index), restorable: true }));
    const result = await restoreVersion({}, io({ ...study(), publishedVersion: 30 }, { rows }));
    assert.equal(result.versions.length, 20);
    assert.equal(result.versions[0].version, 30);
    assert.equal(result.olderVersionsNotListed, 10);
  });
});

describe('restoring', () => {
  it('without the yes nothing is restored', async () => {
    const calls = [];
    const result = await restoreVersion({ version: 2 }, io(study(), { calls }));
    assert.equal(result.notRestored, 'not_confirmed');
    assert.equal(calls.length, 0);
  });

  it('after the yes: that version, with the draft as it was when they were asked', async () => {
    const calls = [];
    const state = study({ changed: true });
    const confirmed = await restorePreview({ version: 2 }, io(state));
    const result = await restoreVersion({ version: 2 }, { ...io(state, { calls }), confirmed });
    assert.deepEqual(calls, [{ version: 2, expectedDraftUpdatedAt: T(45) }]);
    assert.equal(result.restored, true);
    assert.equal(result.restoredVersion, 2);
    assert.equal(result.publishedVersion, 4);
    assert.equal(result.previousVersion, 3);
    assert.equal(result.replacedUnpublishedChanges, true);
    assert.equal(result.draftUpdatedAt, T(50));
    assert.deepEqual(result.surveyConfig, { title: 'As in v2', pages: [] });
    assert.match(result.summary, /Restored version 2; it is published as version 4/);
    assert.match(result.note, /Do not call survey_publish/);
  });

  it('the study changed between the question and the yes: nothing is restored', async () => {
    const calls = [];
    const confirmed = await restorePreview({ version: 2 }, io(study()));
    // Something was saved in between.
    const saved = await restoreVersion({ version: 2 }, { ...io(study({ changed: true }), { calls }), confirmed });
    assert.equal(saved.notRestored, 'study_changed');
    // Something was published in between.
    const published = await restoreVersion({ version: 2 }, { ...io({ ...study(), publishedVersion: 4 }, { calls, rows: [{ version: 4, publishedAt: T(40), restorable: true }, ...versions] }), confirmed });
    assert.equal(published.notRestored, 'study_changed');
    // Another version than the one confirmed.
    const other = await restoreVersion({ version: 3 }, { ...io(study({ changed: true }), { calls }), confirmed });
    assert.equal(other.notRestored, 'study_changed');
    assert.equal(calls.length, 0);
  });

  it('the platform refuses (changed just now / too old): reported, not thrown', async () => {
    const state = study();
    const confirmed = await restorePreview({ version: 2 }, io(state));
    const conflict = await restoreVersion({ version: 2 }, { ...io(state, { fail: 'conflict: refresh the draft before releasing' }), confirmed });
    assert.equal(conflict.notRestored, 'study_changed');
    const old = await restoreVersion({ version: 2 }, { ...io(state, { fail: 'This historical snapshot has no media manifest and cannot be restored as a complete release.' }), confirmed });
    assert.equal(old.notRestored, 'too_old');
    await assert.rejects(() => restoreVersion({ version: 2 }, { ...io(state, { fail: 'database is down' }), confirmed }), /database is down/);
  });
});

describe('the Assistant has the tool where it may change the study', () => {
  it('in SP-Scheme and Classic mode, always asking first, and not in a mode that only answers', () => {
    for (const mode of ['spscheme', 'agent']) {
      const made = createDesignerTools({ assistantMode: mode }).find((item) => item.name === RESTORE_VERSION_TOOL);
      assert.ok(made, mode);
      assert.equal(made.risk, 'publish');
      assert.equal(typeof made.approvalPreview, 'function');
      assert.match(made.description, /presses the button/);
    }
    const policy = getAssistantModePolicy('question');
    const offered = applyAssistantModeToTools(createDesignerTools({ assistantMode: 'question' }), policy).map((item) => item.name);
    assert.equal(offered.includes(RESTORE_VERSION_TOOL), false);
  });

  it('the registry asks with the preview, and runs without a question when there is nothing to confirm', async () => {
    const calls = [];
    const asked = [];
    const registry = createToolRegistry([{
      name: RESTORE_VERSION_TOOL,
      description: 'x',
      minPermission: 'edit_draft',
      risk: 'publish',
      parameters: { type: 'object', properties: {} },
      approvalPreview: async (args) => (args.version ? { kind: 'restore_version', version: args.version, fingerprint: 'f' } : null),
      execute: async (args, ctx) => { calls.push({ args, confirmed: ctx.confirmed || null }); return { ok: true }; },
    }]);
    const ctx = {
      permission: 'edit_draft',
      toolCallId: 'c1',
      approvedToolCalls: new Set(),
      approvalGate: async (request) => { asked.push(request); throw Object.assign(new Error('wait'), { code: 'APPROVAL_REQUIRED' }); },
    };
    await registry.execute(RESTORE_VERSION_TOOL, {}, ctx);
    assert.equal(asked.length, 0);
    await assert.rejects(() => registry.execute(RESTORE_VERSION_TOOL, { version: 2 }, ctx), (error) => error.code === 'APPROVAL_REQUIRED');
    assert.deepEqual(asked[0].preview, { kind: 'restore_version', version: 2, fingerprint: 'f' });
    assert.equal(calls.length, 1);
  });

  it('both prompts, the mode text and the platform facts name it', () => {
    assert.match(DESIGNER_SYSTEM, /survey_restore_version/);
    assert.match(SP_SCHEME_DESIGNER_SYSTEM, /survey_restore_version/);
    assert.match(getAssistantModePolicy('spscheme').systemPrompt, /survey_restore_version/);
    assert.match(PLATFORM_FACTS, /Version history:.*survey_restore_version/);
  });
});

describe('a request to go back to a published version is never read as a change to the survey or a publish', () => {
  const asks = [
    '退回到第 2 版',
    '恢复上一个版本',
    '把问卷恢复到 v2',
    '回到之前发布的那个版本',
    '改坏了，回到上一版吧',
    '撤销刚才的发布',
    '把 v3 恢复回来',
    '恢复 v2 并发布',
    '还是用回旧版吧',
    '回滚到上个版本',
    'Roll back to version 2',
    'restore v1',
    'Please revert to the previous version',
    'go back to the last published version',
    'unpublish it',
  ];
  const others = [
    '有哪些历史版本？',
    '怎么恢复以前的版本？',
    '帮我发布',
    '发布一个新版本',
    '把标题改成夜间散步',
    '不要恢复上一版',
    '把第二题的选项恢复成五个',
    '为什么要回到上一版',
    '把说明改回原来的写法',
    '恢复默认的主题颜色',
    '做一个问卷，问大家对旧版和新版街道的看法',
    'How do I restore a version?',
    'What versions are there?',
    "Don't roll back to version 2",
  ];
  for (const classify of [classifyUserIntent, classifyInBrowser]) {
    it(`asks (${classify === classifyUserIntent ? 'worker' : 'browser'})`, () => {
      for (const text of asks) {
        const intent = classify(text, 'spscheme');
        assert.equal(intent.versionRestore, true, text);
        assert.equal(intent.draftWrite, false, text);
        assert.equal(intent.publishNow, false, text);
        assert.equal(intent.publish, false, text);
      }
    });
    it(`other requests (${classify === classifyUserIntent ? 'worker' : 'browser'})`, () => {
      for (const text of others) assert.equal(classify(text, 'spscheme').versionRestore, false, text);
    });
  }

  it('asked and answered without the tool: told once that nothing was restored', () => {
    const remind = notDoneReminder({ intent: classifyUserIntent('退回到第 2 版'), hasStudyTools: true });
    assert.match(remind('好的，已经恢复到第 2 版。', { succeeded: [] }), /survey_restore_version was not called/);
    assert.equal(remind('已恢复。', { succeeded: [RESTORE_VERSION_TOOL] }), '');
    // A publish does not stand in for it.
    assert.match(remind('已发布。', { succeeded: [PUBLISH_TOOL] }), /nothing was restored/);
    assert.equal(notDoneReminder({ intent: classifyUserIntent('退回到第 2 版'), hasStudyTools: false }), null);
  });
});

describe('what the model reads after a restore', () => {
  it('the facts, not the restored survey (a long survey would push them out)', async () => {
    const state = study({ changed: true });
    const confirmed = await restorePreview({ version: 2 }, io(state));
    const big = { title: 'Big', pages: Array.from({ length: 60 }, (_, i) => ({ name: `p${i}`, elements: [{ type: 'rating', name: `q${i}`, title: 'x'.repeat(200) }] })) };
    const result = await restoreVersion({ version: 2 }, { ...io(state), readAfter: async () => ({ surveyConfig: big, draftUpdatedAt: T(50) }), confirmed });
    // The editor gets the survey.
    assert.equal(result.surveyConfig.pages.length, 60);
    const read = JSON.parse(compactJsonForModel(resultForModel(result)));
    assert.equal(read.restored, true);
    assert.equal(read.restoredVersion, 2);
    assert.equal(read.publishedVersion, 4);
    assert.match(read.note, /Do not call survey_publish/);
    assert.equal('surveyConfig' in read, false);
    assert.equal(read.truncated, undefined);
  });

  it('other results are handed on as they are', () => {
    const saved = { saved: true, surveyConfig: { pages: [] } };
    assert.equal(resultForModel(saved), saved);
    assert.equal(resultForModel('text'), 'text');
    assert.equal(resultForModel(null), null);
  });
});
