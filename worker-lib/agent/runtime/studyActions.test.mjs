import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PUBLISH_NOT_DONE_NOTE,
  PUBLISH_TOOL,
  SETTINGS_NOT_DONE_NOTE,
  STUDY_ACTION_TOOLS,
  STUDY_SETTINGS_TOOL,
  publishStudy,
  updateStudySettings,
} from '../studyActions.mjs';
import { ANALYSIS_NOT_MADE_NOTE } from '../resultsAnalysisTools.mjs';
import { createDesignerTools } from './designerTools.mjs';
import { applyAssistantModeToTools, getAssistantModePolicy } from './modes.mjs';
import { DESIGNER_SYSTEM, SP_SCHEME_DESIGNER_SYSTEM, notDoneReminder } from './designerChat.mjs';
import { asksToPublishNow, classifyUserIntent } from './taskIntent.mjs';
import { studyStateText } from './studyState.mjs';
import { runToolLoop } from './loop.mjs';
import { resolveModelRoute } from './registry.mjs';
import { createToolRegistry } from './tools.mjs';
import { validateSpSchemePackage, applySpSchemePackage, buildExampleSite, SP_SCHEME_EXAMPLE_PACKAGE } from '../../../src/lib/spScheme.js';

const PAGE = '<!doctype html><html><body><script type="application/json" id="sp-scheme">{}</script><p>page</p></body></html>';
const FOLDER_PAGE = '<!doctype html><html><body><script>var pics = SPSite.getMedia("streets");</script></body></html>';

function study({ config = {}, publishedVersion = 0, name = 'Streets', description = '', library = undefined } = {}) {
  const state = {
    name,
    description,
    config: { title: 'Streets', pages: [{ name: 'p1', elements: [{ type: 'text', name: 'age' }] }], spSite: { id: 'site_1', html: PAGE }, ...config },
    stamp: 't1',
    version: publishedVersion,
    draftSaves: [],
    projectSaves: [],
    publishes: [],
    publishError: null,
  };
  const read = async () => ({
    project: { name: state.name, description: state.description },
    surveyConfig: JSON.parse(JSON.stringify(state.config)),
    draftUpdatedAt: state.stamp,
    publishedVersion: state.version,
    urls: { participant: 'https://sp-survey.org/s/streets' },
    ...(library !== undefined ? { library, mediaPrefix: 'u1/p1/' } : {}),
  });
  return {
    state,
    io: {
      read,
      saveProject: async (fields) => {
        state.projectSaves.push(fields);
        if (fields.name !== undefined) state.name = fields.name;
        if (fields.description !== undefined) state.description = fields.description;
        return { project: { name: state.name, description: state.description } };
      },
      saveDraft: async (body) => {
        assert.equal(body.expectedDraftUpdatedAt, state.stamp, 'saves with the stamp it read');
        state.draftSaves.push(body);
        state.config = body.surveyConfig;
        state.stamp = `t${state.draftSaves.length + 1}`;
        return { draftUpdatedAt: state.stamp, surveyConfig: state.config };
      },
      publish: async (body) => {
        if (state.publishError) throw state.publishError;
        assert.equal(body.expectedDraftUpdatedAt, state.stamp, 'publishes the draft it read');
        state.publishes.push(body);
        state.version += 1;
        return { publishedVersion: state.version, publishedAt: '2026-12-18T10:00:00Z' };
      },
    },
  };
}

describe('publishing for the researcher', () => {
  it('publishes the saved draft as the next version and hands back the participant link', async () => {
    const { state, io } = study({ publishedVersion: 2 });
    const before = JSON.stringify(state.config);
    const result = await publishStudy({ changeSummary: '  shorter intro ' }, io);
    assert.equal(result.published, true);
    assert.equal(result.publishedVersion, 3);
    assert.equal(result.previousVersion, 2);
    assert.equal(result.participantUrl, 'https://sp-survey.org/s/streets');
    assert.equal(result.summary, 'Published as version 3');
    assert.equal(result.pageChanged, false);
    assert.equal(result.surveyConfig, undefined, 'publishing is not a change to the draft');
    assert.match(result.note, /give them the participant link/);
    assert.deepEqual(state.publishes, [{ expectedDraftUpdatedAt: 't1', summary: 'shorter intro' }]);
    assert.equal(JSON.stringify(state.config), before, 'the survey is exactly as it was');
  });

  it('a first publish has no earlier version', async () => {
    const { io } = study();
    const result = await publishStudy({}, io);
    assert.equal(result.publishedVersion, 1);
    assert.equal(result.previousVersion, null);
  });

  it('does not publish a study with no survey', async () => {
    const { state, io } = study({ config: { pages: [], spSite: undefined } });
    const result = await publishStudy({}, io);
    assert.equal(result.published, false);
    assert.equal(result.reason, 'empty');
    assert.equal(state.publishes.length, 0);
  });

  it('does not publish while the survey shows images and none is uploaded, and says what to do', async () => {
    const { state, io } = study();
    state.publishError = Object.assign(new Error('The project media library is empty.'), { status: 409, code: 'MEDIA_LIBRARY_EMPTY' });
    const result = await publishStudy({}, io);
    assert.equal(result.published, false);
    assert.equal(result.reason, 'images');
    assert.equal(result.summary, 'Not published: no images uploaded yet');
    assert.match(result.note, /upload their images/);
  });

  it('does not publish when the page reads a folder the media library does not have', async () => {
    const library = [{ key: 'u1/p1/parks/a.jpg', url: 'https://m/u1/p1/parks/a.jpg', name: 'a.jpg' }];
    const { state, io } = study({ config: { spSite: { id: 's', html: FOLDER_PAGE } }, library });
    const result = await publishStudy({}, io);
    assert.equal(result.published, false);
    assert.equal(result.reason, 'folder_missing');
    assert.deepEqual(result.folders, ['streets']);
    assert.equal(state.publishes.length, 0);
    // …and publishes once the folder is there.
    const ok = study({ config: { spSite: { id: 's', html: FOLDER_PAGE } }, library: [{ key: 'u1/p1/streets/a.jpg', url: 'https://m/u1/p1/streets/a.jpg', name: 'a.jpg' }] });
    assert.equal((await publishStudy({}, ok.io)).published, true);
  });

  it('does not publish after a change of the same message that was not saved', async () => {
    const { state, io } = study();
    const result = await publishStudy({}, { ...io, changeFailed: () => true });
    assert.equal(result.published, false);
    assert.equal(result.reason, 'change_not_saved');
    assert.equal(state.publishes.length, 0);
  });

  it('other failures stay errors (a draft that changed meanwhile, a database refusal)', async () => {
    const { state, io } = study();
    state.publishError = Object.assign(new Error('Draft changed'), { status: 409, code: 'CONFLICT' });
    await assert.rejects(() => publishStudy({}, io), /Draft changed/);
  });
});

describe('the settings window, for the researcher', () => {
  it('renames the study without touching the draft', async () => {
    const { state, io } = study();
    const result = await updateStudySettings({ name: '  夜间街景研究 ' }, io);
    assert.equal(result.saved, true);
    assert.deepEqual(result.changed, { name: '夜间街景研究' });
    assert.deepEqual(result.previous, { name: 'Streets' });
    assert.equal(result.summary, 'Name set to "夜间街景研究"');
    assert.deepEqual(state.projectSaves, [{ name: '夜间街景研究' }]);
    assert.equal(state.draftSaves.length, 0);
    assert.equal(result.surveyConfig, undefined, 'a new name is not a change to the survey');
    assert.equal(result.needsPublish, undefined);
  });

  it('sets the response limit in the draft and nothing else', async () => {
    const { state, io } = study();
    const before = JSON.parse(JSON.stringify(state.config));
    const result = await updateStudySettings({ responseLimit: 200 }, io);
    assert.deepEqual(result.changed, { responseLimit: 200 });
    assert.equal(result.summary, 'Response limit set to 200');
    assert.deepEqual(state.config, { ...before, responseQuota: 200 });
    assert.equal(state.config.spSite.html, PAGE, 'the page is exactly as it was');
    assert.equal(state.draftSaves[0].writer.tool, STUDY_SETTINGS_TOOL);
    assert.equal(state.projectSaves.length, 0);
    assert.ok(result.surveyConfig, 'the run counts it as a saved change');
    assert.equal(result.draftUpdatedAt, 't2');
  });

  it('0 removes the limit; a published study is told it counts after publishing again', async () => {
    const { state, io } = study({ config: { responseQuota: 50 }, publishedVersion: 1 });
    const result = await updateStudySettings({ responseLimit: 0 }, io);
    assert.deepEqual(result.changed, { responseLimit: null });
    assert.deepEqual(result.previous, { responseLimit: 50 });
    assert.equal(state.config.responseQuota, null);
    assert.equal(result.needsPublish, true);
    assert.match(result.note, /publishes again/);
  });

  it('changes several settings in one call and reports each', async () => {
    const { state, io } = study();
    const result = await updateStudySettings({ name: 'Night streets', description: 'Second wave', responseLimit: '120' }, io);
    assert.equal(result.summary, 'Name set to "Night streets"; Description changed; Response limit set to 120');
    assert.deepEqual(state.projectSaves, [{ name: 'Night streets', description: 'Second wave' }]);
    assert.equal(state.config.responseQuota, 120);
    assert.deepEqual(result.settings, { name: 'Night streets', description: 'Second wave', responseLimit: 120 });
  });

  it('saves nothing when everything already is as asked', async () => {
    const { state, io } = study({ config: { responseQuota: 80 } });
    const result = await updateStudySettings({ name: 'Streets', responseLimit: 80 }, io);
    assert.equal(result.settingUnchanged, true);
    assert.equal(state.projectSaves.length + state.draftSaves.length, 0);
  });

  it('refuses what cannot be a setting and changes nothing', async () => {
    const { state, io } = study();
    await assert.rejects(() => updateStudySettings({}, io), (e) => e.code === 'NO_SETTING_GIVEN');
    await assert.rejects(() => updateStudySettings({ name: '   ' }, io), (e) => e.code === 'INVALID_STUDY_NAME');
    await assert.rejects(() => updateStudySettings({ name: 'x'.repeat(161) }, io), (e) => e.code === 'INVALID_STUDY_NAME');
    for (const bad of [-1, 2.5, 'many', 1000001]) {
      await assert.rejects(() => updateStudySettings({ responseLimit: bad }, io), (e) => e.code === 'INVALID_RESPONSE_LIMIT', String(bad));
    }
    assert.equal(state.projectSaves.length + state.draftSaves.length, 0);
  });

  it('writing the page again keeps the limit the researcher set', () => {
    const report = validateSpSchemePackage(JSON.parse(JSON.stringify(SP_SCHEME_EXAMPLE_PACKAGE)), { siteHtml: buildExampleSite() });
    assert.equal(report.ok, true, JSON.stringify(report.errors));
    assert.equal(applySpSchemePackage(report, { baseConfig: { responseQuota: 200 } }).responseQuota, 200);
  });
});

describe('the assistant and the study\'s own buttons', () => {
  const names = (mode) => createDesignerTools({ assistantMode: mode }).map((tool) => tool.name);

  it('offers both in SP-Scheme and Classic mode, and not where nothing may be written', () => {
    for (const tool of STUDY_ACTION_TOOLS) {
      assert.ok(names('spscheme').includes(tool), tool);
      assert.ok(names('agent').includes(tool), tool);
      assert.equal(names('generate').includes(tool), false);
      const question = applyAssistantModeToTools(createDesignerTools({ assistantMode: 'agent' }), getAssistantModePolicy('question', {}));
      assert.equal(question.some((item) => item.name === tool), false);
    }
  });

  it('is always offered: a message that does not say "publish" does not take the tool away', () => {
    const policy = getAssistantModePolicy('spscheme', {});
    assert.equal(policy.denyPublish, false);
    assert.ok(applyAssistantModeToTools(createDesignerTools({ assistantMode: 'spscheme' }), policy).some((tool) => tool.name === PUBLISH_TOOL));
  });

  it('the model fills nothing it could get wrong: no project id, no time stamp, no confirm flag', () => {
    const publish = createDesignerTools({ assistantMode: 'spscheme' }).find((tool) => tool.name === PUBLISH_TOOL);
    assert.deepEqual(Object.keys(publish.parameters.properties), ['changeSummary']);
    assert.equal(publish.parameters.required, undefined);
    const settings = createDesignerTools({ assistantMode: 'spscheme' }).find((tool) => tool.name === STUDY_SETTINGS_TOOL);
    assert.deepEqual(Object.keys(settings.parameters.properties), ['name', 'description', 'responseLimit']);
  });

  it('a bad setting comes back as a message the model can act on', async () => {
    const tool = createDesignerTools({ assistantMode: 'spscheme', projectId: 'p1' }).find((item) => item.name === STUDY_SETTINGS_TOOL);
    await assert.rejects(() => tool.execute({ responseLimit: -5 }), (error) => error.code === 'INVALID_TOOL_ARGUMENTS' && /whole number/.test(error.message));
  });

  it('publishing asks for a button press unless the gate says the researcher asked for it', async () => {
    const asked = [];
    const ctx = () => ({ permission: 'edit_draft', toolCallId: 'c1', approvalGate: async (ask) => { asked.push(ask); throw Object.assign(new Error('Approval required'), { code: 'APPROVAL_REQUIRED' }); } });
    const make = (direct) => createToolRegistry([{
      ...createDesignerTools({ assistantMode: 'spscheme', projectId: 'p1', publishGate: { risk: () => (direct ? null : 'publish') } }).find((tool) => tool.name === PUBLISH_TOOL),
      execute: async () => ({ published: true }),
    }]);
    await assert.rejects(() => make(false).execute(PUBLISH_TOOL, {}, ctx()), (error) => error.code === 'APPROVAL_REQUIRED');
    assert.equal(asked.length, 1);
    assert.equal(asked[0].risk, 'publish');
    assert.deepEqual(await make(true).execute(PUBLISH_TOOL, {}, ctx()), { published: true });
    assert.equal(asked.length, 1, 'asked for in so many words: no second question');
    // Without a gate (any other caller) it always asks.
    const plain = createDesignerTools({ assistantMode: 'agent' }).find((tool) => tool.name === PUBLISH_TOOL);
    assert.equal(plain.risk, 'publish');
  });

  it('both prompts say what the two actions are and that they never change the survey', () => {
    for (const prompt of [DESIGNER_SYSTEM, SP_SCHEME_DESIGNER_SYSTEM]) {
      assert.match(prompt, /survey_publish publishes the study/);
      assert.match(prompt, /survey_update_settings changes its name, its description or its response limit/);
      assert.match(prompt, /never rewrite the page or the questions for such a request/);
      assert.match(prompt, /Publish only when the researcher asks for it/);
    }
    assert.match(getAssistantModePolicy('spscheme', {}).systemPrompt, /survey_publish or survey_update_settings/);
  });

  it('the study state tells the limit, the description and what the link shows before the first publish', () => {
    const row = (config, extra = {}) => ({ id: 'p1', user_id: 'u1', name: 'Streets', survey_config_draft: { pages: [], ...config }, ...extra });
    assert.match(studyStateText(row({ responseQuota: 200 })), /Response limit: 200 \(the survey closes by itself/);
    assert.match(studyStateText(row({})), /Response limit: none\./);
    assert.match(studyStateText(row({}, { description: 'Second wave' })), /Description \(the researcher's own note, only they see it\): Second wave/);
    assert.match(studyStateText(row({})), /Published: not yet\. The participant link already works and shows the latest saved survey/);
    assert.match(studyStateText(row({}, { published_version: 2 })), /Published: version 2\./);
  });
});

describe('what counts as asking to publish, or for a setting', () => {
  it('a plain request to publish is one, in Chinese and English', () => {
    for (const text of ['发布', '发布吧', '帮我发布', '帮我发布问卷', '帮我把问卷发布一下', '可以发布了', '重新发布', '发布新版本', '好的，发布', '发布并把链接给我', '发布，谢谢', '仍然发布', 'Publish it', 'please publish the survey', 'ok publish', 'Can you publish?', 'republish']) {
      assert.equal(asksToPublishNow(text), true, text);
      const intent = classifyUserIntent(text);
      assert.equal(intent.publishNow, true, text);
      assert.equal(intent.publish, true, text);
      assert.equal(intent.draftWrite, false, text);
    }
  });

  it('a question about publishing, or "not yet", is not', () => {
    for (const text of ['发布后参与者能看到吗', '怎么发布', '先不要发布', '不要发布', '别发布', '发布了吗', '发布之前帮我检查一下', '可以发布吗', '还没发布吧', '发布按钮在哪', '发布，不对，等一下', '把按钮上的字改成“发布”', 'what happens after I publish', 'do not publish', 'don\'t publish yet', 'how do I publish', 'is it published?', 'publish it, no wait']) {
      assert.equal(asksToPublishNow(text), false, text);
      assert.equal(classifyUserIntent(text).publishNow, false, text);
    }
  });

  it('a change and "publish" in one message is both', () => {
    for (const text of ['把标题改成“夜间街景”，然后发布', '把标题改成X，发布', 'Change the title to X and publish it']) {
      const intent = classifyUserIntent(text);
      assert.equal(intent.draftWrite, true, text);
      assert.equal(intent.publishNow, true, text);
      assert.deepEqual(intent.goals, ['draft_edit', 'publish'], text);
    }
  });

  it('the study\'s name, description and response limit are settings, never a change to the survey', () => {
    for (const text of ['把研究名称改成“夜间街景”', '把问卷名称改成 Night Streets', '改名为 夜间街景研究', '重命名为 X', '把答卷上限设成 200', '答卷上限 200', '最多收 200 份', '收满300份就自动关闭', '取消答卷上限', '把研究简介改成：第二轮', 'rename the study to Night Streets', 'set the response limit to 200', 'limit responses to 150', 'change the project name to X', 'stop after 200 responses', 'remove the response limit']) {
      const intent = classifyUserIntent(text);
      assert.equal(intent.projectMeta, true, text);
      assert.equal(intent.draftWrite, false, text);
    }
  });

  it('what participants read stays a change to the survey, and a question stays a question', () => {
    for (const text of ['把问卷标题改成“夜间街景”', '把第一题的选项上限改成3']) {
      const intent = classifyUserIntent(text);
      assert.equal(intent.draftWrite, true, text);
      assert.equal(intent.projectMeta, false, text);
    }
    for (const text of ['答卷上限现在是多少', '每人最多选 3 张']) {
      assert.equal(classifyUserIntent(text).projectMeta, false, text);
    }
  });
});

describe('a reply that says "done" without the call', () => {
  const reminder = (intent, tools = {}) => notDoneReminder({ intent, hasAnalysisTools: true, hasStudyTools: true, ...tools });

  it('nothing of the kind asked: no reminder at all', () => {
    assert.equal(reminder(classifyUserIntent('这份问卷有几道题')), null);
    assert.equal(reminder(classifyUserIntent('帮我发布'), { hasStudyTools: false }), null);
  });

  it('asked to publish: reminded once, and not after the call', () => {
    const fn = reminder(classifyUserIntent('帮我发布'));
    assert.equal(fn('已发布。', { succeeded: [] }), PUBLISH_NOT_DONE_NOTE);
    assert.equal(fn('已发布。', { succeeded: [PUBLISH_TOOL] }), '');
  });

  it('asked for a setting: reminded, and not after the call', () => {
    const fn = reminder(classifyUserIntent('把答卷上限设成 200'));
    assert.equal(fn('好的，已设为 200。', { succeeded: [] }), SETTINGS_NOT_DONE_NOTE);
    assert.equal(fn('好的，已设为 200。', { succeeded: [STUDY_SETTINGS_TOOL] }), '');
  });

  it('asked for an analysis: as before', () => {
    const fn = reminder(classifyUserIntent('给这道题生成分析'));
    assert.equal(fn('做好了', { succeeded: [] }), ANALYSIS_NOT_MADE_NOTE);
    assert.equal(fn('做好了', { succeeded: ['survey_generate_question_analysis'] }), '');
  });

  it('"check only" holds everything: no reminder to call', () => {
    const fn = reminder(classifyUserIntent('帮我发布'), { held: () => true });
    assert.equal(fn('我先不动。', { succeeded: [] }), '');
  });
});

describe('a run that only changes a setting or publishes', () => {
  const stream = (delta, finish) => new Response(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  const call = (name, args) => stream({ tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls');

  async function run({ message, turns, tools, requireDraftChange = false }) {
    const route = resolveModelRoute('qwen-dashscope', 'qwen3.6-flash');
    const originalFetch = globalThis.fetch;
    let turn = 0;
    globalThis.fetch = async () => turns[Math.min(turn++, turns.length - 1)]();
    const notes = [];
    let pageWrites = 0;
    try {
      const registry = createToolRegistry([
        { name: 'sp_scheme_write_page', minPermission: 'ask', parameters: { type: 'object', properties: { request: { type: 'string' } } }, execute: async () => { pageWrites += 1; return { saved: true, surveyConfig: {}, draftUpdatedAt: 'x' }; } },
        ...tools,
      ]);
      const intent = classifyUserIntent(message);
      const result = await runToolLoop({
        apiKey: 'test-key',
        provider: 'qwen-dashscope',
        baseUrl: route.baseUrl,
        model: route.model.id,
        modelRecord: route.model,
        protocol: route.protocol,
        compat: route.model.compat,
        messages: [{ role: 'user', content: message }],
        registry,
        ctx: { permission: 'edit_draft' },
        requireCapabilities: false,
        requireDraftChange: requireDraftChange || intent.draftWrite,
        writeTools: ['sp_scheme_write_page', STUDY_SETTINGS_TOOL],
        onEvent: async () => {},
        platformWrite: () => ({ name: 'sp_scheme_write_page', args: { request: 'x' } }),
        replyWithoutChange: (text, { succeeded = [] } = {}) => {
          if (succeeded.some((name) => STUDY_ACTION_TOOLS.includes(name))) return text;
          notes.push(text);
          return `${text} (unchanged)`;
        },
        beforeFinalReply: notDoneReminder({ intent, hasStudyTools: true }),
      });
      return { result, notes, pageWrites, turnsUsed: turn };
    } finally {
      globalThis.fetch = originalFetch;
    }
  }

  it('renaming the study never calls the page writer and gets no "nothing was saved" note', async () => {
    const { state, io } = study();
    const out = await run({
      message: '把研究名称改成“夜间街景”',
      turns: [() => call(STUDY_SETTINGS_TOOL, { name: '夜间街景' }), () => stream({ content: '名称已改为“夜间街景”。' }, 'stop')],
      tools: [{ name: STUDY_SETTINGS_TOOL, minPermission: 'ask', parameters: { type: 'object', properties: {} }, execute: (args) => updateStudySettings(args, io) }],
    });
    assert.equal(state.name, '夜间街景');
    assert.equal(out.pageWrites, 0);
    assert.equal(out.result.content, '名称已改为“夜间街景”。');
    assert.deepEqual(out.notes, []);
  });

  it('a model that says "published" without the call is told once, then publishes', async () => {
    const { state, io } = study();
    const out = await run({
      message: '帮我发布',
      turns: [
        () => stream({ content: '已发布。' }, 'stop'),
        () => call(PUBLISH_TOOL, {}),
        () => stream({ content: '已发布，链接是 https://sp-survey.org/s/streets' }, 'stop'),
      ],
      tools: [{ name: PUBLISH_TOOL, minPermission: 'ask', parameters: { type: 'object', properties: {} }, execute: (args) => publishStudy(args, io) }],
    });
    assert.equal(state.version, 1);
    assert.equal(out.pageWrites, 0, 'publishing never rewrites the page');
    assert.match(out.result.content, /链接是/);
    assert.equal(out.turnsUsed, 3);
  });
});
