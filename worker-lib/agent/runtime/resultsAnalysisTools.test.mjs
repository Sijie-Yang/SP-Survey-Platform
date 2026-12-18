/**
 * The Assistant's two Results tools: "Generate analysis" for a question and
 * the analysis panel. They run the code the buttons run, with a plan from a
 * stand-in model, and save to the project's metadata.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ADD_PANEL_TOOL,
  ANALYSIS_NOT_MADE_NOTE,
  GENERATE_ANALYSIS_TOOL,
  RESULTS_ANALYSIS_TOOLS,
  addAnalysisPanelForProject,
  createResultsAnalysisTools,
  digestBlocks,
  generateQuestionAnalysisForProject,
  offersGenerateAnalysis,
} from '../resultsAnalysisTools.mjs';
import { applyAssistantModeToTools, getAssistantModePolicy } from './modes.mjs';
import { classifyUserIntent } from './taskIntent.mjs';
import { runToolLoop } from './loop.mjs';
import { createToolRegistry } from './tools.mjs';
import { resolveModelRoute } from './registry.mjs';
import { evaluateAnalysis, readSavedAnalyses, buildAnalysisRecords } from '../../../src/lib/aiQuestionAnalysis.js';
import { evaluatePanel, readSavedPanels, PANEL_MAX_SAVED } from '../../../src/lib/analysisPanels.js';
import { baseEnv, fakeSupabase, projectRow } from '../../mcp/fakePlatform.testkit.mjs';

const IMAGES = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'];

/** 12 people: a custom question recording { photo, safe (1–7), reason }, a rating and gender. */
function study({ rows = 12, metadata = {} } = {}) {
  const questions = [
    { name: 'street_task', type: 'custom', title: 'How safe does this street feel?' },
    { name: 'comfort', type: 'rating', title: 'Comfort', rateMin: 1, rateMax: 5 },
    { name: 'gender', type: 'radiogroup', title: 'Gender', choices: [{ value: 'f', text: 'Female' }, { value: 'm', text: 'Male' }] },
  ];
  const surveyConfig = { title: 'Streets', pages: [{ name: 'p1', elements: questions }], spSite: { html: '<html><script>SPSite.answer("street_task", { photo, safe, reason })</script></html>' } };
  const list = Array.from({ length: rows }, (_, i) => ({
    id: `r${i + 1}`,
    participant_id: `p${i + 1}`,
    created_at: `2026-12-18T00:${String(i).padStart(2, '0')}:00Z`,
    responses: {
      street_task: { type: 'custom', answer: { photo: IMAGES[i % 4], safe: 1 + (i % 7), reason: i % 2 ? 'dark corner' : 'wide pavement' }, shown_images: [] },
      comfort: { type: 'rating', answer: 1 + (i % 5), shown_images: [] },
      gender: { type: 'radiogroup', answer: i % 2 ? 'f' : 'm', shown_images: [] },
    },
    survey_metadata: {},
  }));
  const project = { id: 'proj_1', name: 'Streets', metadata };
  return { project, surveyConfig, questions, rows: list };
}

const PLAN = {
  summary: 'One street photo per answer with a 1–7 safety score and a short reason.',
  fields: [
    { path: 'photo', use: 'image', meaning: 'The street photo shown' },
    { path: 'safe', use: 'score', meaning: 'Perceived safety', measure: 'Safety', range: [1, 7], image: 'photo' },
    { path: 'reason', use: 'text', meaning: 'Why' },
    { path: '@comfort', use: 'skip', why: 'another question' },
    { path: '@gender', use: 'group', meaning: 'Gender' },
  ],
};

function fakeIo(view, { plan = PLAN } = {}) {
  const calls = { analyse: [], saves: 0 };
  const io = {
    loadView: async () => ({ ...view, project: { ...view.project } }),
    analyse: async (body) => { calls.analyse.push(body); return { success: true, provider: 'test', model: 'stand-in', plan: typeof plan === 'function' ? plan(body) : plan }; },
    changeMetadata: async (_id, change) => { view.project.metadata = change({ ...(view.project.metadata || {}) }); calls.saves += 1; return view.project.metadata; },
    taskHtml: async () => '',
  };
  return { io, calls };
}

describe('survey_generate_question_analysis', () => {
  it('writes a plan with the model, computes the numbers itself and saves what the Results page reads', async () => {
    const view = study();
    const { io, calls } = fakeIo(view);
    const out = await generateQuestionAnalysisForProject({}, { userId: 'u1' }, 'proj_1', { questionName: 'street_task', notes: '1 = unsafe' }, io);
    assert.equal(out.saved, true);
    assert.equal(out.analysisSaved, true);
    assert.equal(out.records, 12);
    assert.equal(out.summary, 'Analysis of street_task saved');
    // One model call, for the plan, with the researcher's words and the page code.
    assert.equal(calls.analyse.length, 1);
    assert.equal(calls.analyse[0].mode, 'plan');
    assert.equal(calls.analyse[0].instructions, '1 = unsafe');
    assert.equal(calls.analyse[0].projectId, 'proj_1');
    assert.match(calls.analyse[0].pageCode, /SPSite\.answer/);
    // Saved exactly where the button saves, in the same shape.
    const saved = readSavedAnalyses(view.project).street_task;
    assert.ok(saved?.plan?.fields?.length >= 3);
    assert.equal(saved.code, '');
    assert.equal(saved.model, 'stand-in');
    // What the model is told = what the Results page will compute from the saved plan.
    const records = buildAnalysisRecords(view.rows, view.questions[0], { site: false });
    const shown = await evaluateAnalysis(saved, records, async () => ({ ok: false }), { pageHtml: view.surveyConfig.spSite.html });
    assert.equal(shown.ok, true);
    const tables = shown.blocks.filter((b) => b.table?.rows?.length && b.type !== 'coverage');
    assert.ok(tables.length >= 1);
    const told = out.blocks.find((b) => b.title === tables[0].title);
    assert.deepEqual(told.rows[0], tables[0].table.rows[0]);
    assert.ok(JSON.stringify(out).length < 7000, 'the result stays small enough to reach the model whole');
  });

  it('leaves an existing analysis alone unless asked to make it again', async () => {
    const view = study();
    const { io, calls } = fakeIo(view);
    await generateQuestionAnalysisForProject({}, { userId: 'u1' }, 'proj_1', { questionName: 'street_task' }, io);
    const first = readSavedAnalyses(view.project).street_task;
    const again = await generateQuestionAnalysisForProject({}, { userId: 'u1' }, 'proj_1', { questionName: 'street_task' }, io);
    assert.equal(again.saved, false);
    assert.equal(again.alreadyExists, true);
    assert.ok(again.blocks.length >= 1);
    assert.equal(calls.analyse.length, 1);
    assert.equal(calls.saves, 1);
    assert.deepEqual(readSavedAnalyses(view.project).street_task, first);
    const redo = await generateQuestionAnalysisForProject({}, { userId: 'u1' }, 'proj_1', { questionName: 'street_task', regenerate: true }, io);
    assert.equal(redo.saved, true);
    assert.equal(redo.replaced, true);
    assert.equal(calls.analyse.length, 2);
  });

  it('keeps other saved things in the metadata', async () => {
    const view = study({ metadata: { resultsAiAnalyses: { other: { code: 'x' } }, resultsAiPanels: [{ id: 'p', questions: ['comfort'] }], spSchemeBackups: [1] } });
    const { io } = fakeIo(view);
    await generateQuestionAnalysisForProject({}, { userId: 'u1' }, 'proj_1', { questionName: 'street_task' }, io);
    assert.deepEqual(view.project.metadata.resultsAiAnalyses.other, { code: 'x' });
    assert.equal(view.project.metadata.resultsAiPanels.length, 1);
    assert.deepEqual(view.project.metadata.spSchemeBackups, [1]);
  });

  it('says so, and saves nothing, for a question the platform analyses itself', async () => {
    const view = study();
    const { io, calls } = fakeIo(view);
    const out = await generateQuestionAnalysisForProject({}, { userId: 'u1' }, 'proj_1', { questionName: 'comfort' }, io);
    assert.equal(out.saved, false);
    assert.equal(out.notNeeded, true);
    assert.match(out.note, /survey_results_summary/);
    assert.equal(calls.analyse.length, 0);
    assert.equal(calls.saves, 0);
  });

  it('says so when there are no answers, and names the questions when the name is wrong', async () => {
    const empty = study({ rows: 0 });
    const a = fakeIo(empty);
    const none = await generateQuestionAnalysisForProject({}, { userId: 'u1' }, 'proj_1', { questionName: 'street_task' }, a.io);
    assert.equal(none.saved, false);
    assert.equal(none.noAnswers, true);
    assert.equal(a.calls.analyse.length, 0);
    const b = fakeIo(study());
    await assert.rejects(
      () => generateQuestionAnalysisForProject({}, { userId: 'u1' }, 'proj_1', { questionName: 'street' }, b.io),
      (error) => error.code === 'QUESTION_NOT_FOUND' && /street_task \(custom\)/.test(error.message),
    );
  });

  it('saves the plan and names the fields that need the button, when the plan marks a field "custom"', async () => {
    const view = study();
    const plan = { ...PLAN, fields: PLAN.fields.map((e) => (e.path === 'reason' ? { path: 'reason', use: 'custom', meaning: 'Why', why: 'needs coding' } : e)) };
    const { io, calls } = fakeIo(view, { plan });
    const out = await generateQuestionAnalysisForProject({}, { userId: 'u1' }, 'proj_1', { questionName: 'street_task' }, io);
    assert.equal(out.saved, true);
    assert.deepEqual(out.notAnalysed, ['reason']);
    assert.match(out.note, /Results page/);
    // No model call for code: only the plan was asked for.
    assert.ok(calls.analyse.every((body) => body.mode === 'plan'));
    assert.equal(readSavedAnalyses(view.project).street_task.code, '');
  });

  it('sends the researcher to the button when only code could read the answers', async () => {
    // A page imported as it is: nothing but the page's own saved state.
    const view = study();
    view.surveyConfig.spSite.convertedFrom = 'upload';
    view.surveyConfig.spSite.pageQuestions = [{ name: 'page_q', title: 'Page question', pageOnly: true }];
    view.rows.forEach((row) => { row.responses.__sp_page_state = { step: 3 }; });
    const { io, calls } = fakeIo(view);
    const out = await generateQuestionAnalysisForProject({}, { userId: 'u1' }, 'proj_1', { questionName: 'page_q' }, io);
    assert.equal(out.saved, false);
    assert.equal(out.needsResultsPage, true);
    assert.match(out.note, /Generate analysis/);
    assert.equal(calls.saves, 0);
  });

  it('offers the analysis for the same questions as the Results page', () => {
    assert.equal(offersGenerateAnalysis({ type: 'custom' }, {}), true);
    assert.equal(offersGenerateAnalysis({ type: 'skillquestion', skillId: 'sk_mine' }, {}), true);
    assert.equal(offersGenerateAnalysis({ type: 'skillquestion', skillId: 'preset_pairwise' }, {}), false);
    assert.equal(offersGenerateAnalysis({ type: 'rating' }, {}), false);
    assert.equal(offersGenerateAnalysis({ type: 'rating' }, { spSite: { convertedFrom: 'upload' } }), true);
  });
});

describe('survey_add_analysis_panel', () => {
  it('makes the panel the button makes: a group question splits the others, with no model call for standard types', async () => {
    const view = study();
    const { io, calls } = fakeIo(view);
    const out = await addAnalysisPanelForProject({}, { userId: 'u1' }, 'proj_1', { questionNames: ['comfort', 'gender'] }, io);
    assert.equal(out.saved, true);
    assert.equal(out.analysisSaved, true);
    assert.deepEqual(out.questionNames, ['comfort', 'gender']);
    assert.deepEqual(out.comparedBy, ['gender']);
    assert.equal(out.responses, 12);
    assert.equal(calls.analyse.length, 0);
    const [panel] = readSavedPanels(view.project);
    assert.equal(panel.id, out.panelId);
    assert.equal(panel.analyses.comfort.provider, 'platform');
    // The numbers told to the model are the panel's own.
    const shown = await evaluatePanel(panel, { questions: view.questions, rows: view.rows });
    const section = shown.sections.find((s) => s.name === 'comfort');
    const firstTable = section.blocks.find((b) => b.type !== 'coverage' && b.table?.rows?.length);
    const told = out.questions.find((q) => q.name === 'comfort').blocks.find((b) => b.title === firstTable.title);
    assert.deepEqual(told.rows[0], firstTable.table.rows[0]);
    assert.ok(out.groups?.length >= 1);
    assert.ok(JSON.stringify(out).length < 8000);
  });

  it('asks the model for a plan only for a custom question, and keeps the researcher\'s words', async () => {
    const view = study();
    const { io, calls } = fakeIo(view);
    const out = await addAnalysisPanelForProject({}, { userId: 'u1' }, 'proj_1', { questionNames: ['street_task', 'gender'], notes: 'safety by gender' }, io);
    assert.equal(out.saved, true);
    assert.equal(calls.analyse.length, 1);
    assert.match(calls.analyse[0].instructions, /safety by gender/);
    const [panel] = readSavedPanels(view.project);
    assert.equal(panel.ask, 'safety by gender');
    // The researcher's question is answered by the Assistant itself: no failed "ask" entry is left on the panel.
    assert.equal((panel.failed || []).length, 0);
    assert.equal(panel.extra, undefined);
  });

  it('does not add a second panel of the same questions, and stops at the limit', async () => {
    const view = study();
    const { io, calls } = fakeIo(view);
    await addAnalysisPanelForProject({}, { userId: 'u1' }, 'proj_1', { questionNames: ['comfort', 'gender'] }, io);
    const twin = await addAnalysisPanelForProject({}, { userId: 'u1' }, 'proj_1', { questionNames: ['gender', 'comfort'] }, io);
    assert.equal(twin.saved, false);
    assert.equal(twin.alreadyExists, true);
    assert.ok(twin.questions.length >= 1);
    assert.equal(readSavedPanels(view.project).length, 1);
    assert.equal(calls.saves, 1);
    view.project.metadata.resultsAiPanels = Array.from({ length: PANEL_MAX_SAVED }, (_, i) => ({ id: `p${i}`, questions: [`q${i}`], analyses: {} }));
    const full = await addAnalysisPanelForProject({}, { userId: 'u1' }, 'proj_1', { questionNames: ['comfort'] }, io);
    assert.equal(full.saved, false);
    assert.equal(full.full, true);
    assert.equal(view.project.metadata.resultsAiPanels.length, PANEL_MAX_SAVED);
  });

  it('refuses names that are not in the survey, and says when there is nothing to analyse', async () => {
    const { io } = fakeIo(study());
    await assert.rejects(
      () => addAnalysisPanelForProject({}, { userId: 'u1' }, 'proj_1', { questionNames: ['comfort', 'age'] }, io),
      (error) => error.code === 'QUESTION_NOT_FOUND' && /"age"/.test(error.message) && /gender \(radiogroup\)/.test(error.message),
    );
    await assert.rejects(() => addAnalysisPanelForProject({}, { userId: 'u1' }, 'proj_1', { questionNames: [] }, io), (error) => error.code === 'INVALID_TOOL_ARGUMENTS');
    const empty = fakeIo(study({ rows: 0 }));
    const none = await addAnalysisPanelForProject({}, { userId: 'u1' }, 'proj_1', { questionNames: ['comfort'] }, empty.io);
    assert.equal(none.saved, false);
    assert.equal(none.noAnswers, true);
    assert.equal(empty.calls.saves, 0);
  });
});

describe('the tools in the Assistant', () => {
  const tools = createResultsAnalysisTools({ env: {}, ctx: { userId: 'u1' }, projectIdOf: () => 'proj_1', io: fakeIo(study()).io });

  it('are two, act on the bound study, and are kept out of the read-only modes', async () => {
    assert.deepEqual(tools.map((tool) => tool.name), [GENERATE_ANALYSIS_TOOL, ADD_PANEL_TOOL]);
    assert.deepEqual([...RESULTS_ANALYSIS_TOOLS], [GENERATE_ANALYSIS_TOOL, ADD_PANEL_TOOL]);
    const readOnly = applyAssistantModeToTools(tools, getAssistantModePolicy('question'));
    assert.equal(readOnly.length, 0);
    const agent = applyAssistantModeToTools(tools, getAssistantModePolicy('agent'));
    assert.equal(agent.length, 2);
    // A run started from the Results tab has the "ask" permission: these still run.
    const registry = createToolRegistry(agent);
    const out = await registry.execute(ADD_PANEL_TOOL, { questionNames: ['comfort', 'gender'] }, { permission: 'ask' });
    assert.equal(out.saved, true);
  });

  it('a request for an analysis is never a change to the survey', () => {
    for (const text of ['给这道题加个AI分析', '为 custom 题生成分析', '选年龄和安全感评分加一个分析面板', 'Generate the analysis for the custom question', 'add an analysis panel for gender and rating']) {
      const intent = classifyUserIntent(text);
      assert.equal(intent.draftWrite, false, text);
      assert.equal(intent.resultsAnalysis, true, text);
    }
    for (const text of ['做一个问卷分析居民对公园的看法', '加一道题，问大家的数据分析经验', '把说明里的“分析”改成“评价”']) {
      const intent = classifyUserIntent(text);
      assert.equal(intent.draftWrite, true, text);
      assert.equal(intent.resultsAnalysis, false, text);
    }
    assert.equal(classifyUserIntent('分析面板是什么').resultsAnalysis, false);
    assert.equal(classifyUserIntent('现在有多少份答卷').resultsAnalysis, false);
  });
});

describe('with the stored project and responses (in-memory database)', () => {
  it('reads the real answers only, saves into the project\'s metadata and leaves the survey untouched', async () => {
    const view = study();
    const stored = view.rows.map((row) => ({ ...row, project_id: 'proj_1_abc', survey_metadata: { survey_revision: 'rev1', timing: { total_seconds: 200 } } }));
    // A practice run and another study's row must not be counted.
    stored.push({ ...stored[0], id: 'practice', participant_id: 'px', survey_metadata: { survey_revision: 'rev1', practice_mode: true } });
    stored.push({ ...stored[0], id: 'other', project_id: 'proj_2_zzz' });
    const draft = { ...view.surveyConfig, completionCode: 'KEEP' };
    const db = fakeSupabase({
      projects: [projectRow({ survey_config_draft: draft, metadata: { spSchemeBackups: ['kept'] } }), projectRow({ id: 'proj_2_zzz', user_id: 'u2' })],
      responses: stored,
    });
    try {
      const env = baseEnv();
      const analyse = [];
      const tools = createResultsAnalysisTools({
        env,
        ctx: { accessToken: null, userId: 'u1', serviceRole: true },
        projectIdOf: () => 'proj_1_abc',
        io: { analyse: async (body) => { analyse.push(body); return { provider: 'test', model: 'stand-in', plan: PLAN }; } },
      });
      const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
      const before = JSON.stringify(db.tables.projects[0].survey_config_draft);
      const draftStamp = db.tables.projects[0].draft_updated_at;

      const one = await byName[GENERATE_ANALYSIS_TOOL].execute({ questionName: 'street_task' });
      assert.equal(one.saved, true, JSON.stringify(one).slice(0, 400));
      assert.equal(one.records, 12);
      assert.equal(analyse[0].recordCount, 12);
      const panel = await byName[ADD_PANEL_TOOL].execute({ questionNames: ['comfort', 'gender'] });
      assert.equal(panel.saved, true, JSON.stringify(panel).slice(0, 400));
      assert.equal(panel.responses, 12);

      const row = db.tables.projects[0];
      assert.ok(row.metadata.resultsAiAnalyses.street_task.plan.fields.length >= 3);
      assert.equal(row.metadata.resultsAiPanels.length, 1);
      assert.deepEqual(row.metadata.spSchemeBackups, ['kept']);
      assert.equal(JSON.stringify(row.survey_config_draft), before, 'the survey is not changed');
      assert.equal(row.draft_updated_at, draftStamp);
      // Only this user's own study is written.
      const patches = db.calls.filter((call) => call.method === 'PATCH');
      assert.equal(patches.length, 2);
      assert.ok(patches.every((call) => /id=eq\.proj_1_abc/.test(call.query) && /user_id=eq\.u1/.test(call.query) && Object.keys(call.body).join() === 'metadata'));
      assert.deepEqual(db.tables.projects[1].metadata, {});

      // Someone else's study: refused before anything is read or written.
      const foreign = createResultsAnalysisTools({ env, ctx: { accessToken: null, userId: 'u1', serviceRole: true }, projectIdOf: () => 'proj_2_zzz', io: { analyse: async () => ({ plan: PLAN }) } });
      await assert.rejects(() => foreign[0].execute({ questionName: 'street_task' }), (error) => error.code === 'PROJECT_NOT_FOUND');
    } finally {
      db.restore();
    }
  });
});

describe('digestBlocks', () => {
  it('shows fewer rows of each table until the result fits', () => {
    const big = Array.from({ length: 6 }, (_, b) => ({ type: 'table', title: `T${b}`, table: { columns: ['image', 'mean', 'n'], rows: Array.from({ length: 80 }, (_, i) => [`street_photo_number_${i}.jpg`, 3.1234, 12]) } }));
    const out = digestBlocks(big, { budget: 2500 });
    assert.ok(JSON.stringify(out).length <= 2500);
    assert.equal(out.length, 6);
    assert.ok(out[0].rows.length >= 2);
    assert.equal(out[0].moreRows, 80 - out[0].rows.length);
  });
});

describe('a model that answers a request for an analysis without a call', () => {
  const sse = (delta, finish) => new Response(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  const says = (content) => () => sse({ content }, 'stop');
  const calls = (name, args) => () => sse({ tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls');
  const analysisTool = (log) => ({ name: ADD_PANEL_TOOL, description: '', minPermission: 'ask', parameters: { type: 'object', properties: { questionNames: { type: 'array', items: { type: 'string' } } } }, execute: async (args) => { log.push(args); return { summary: 'Analysis panel saved (2 questions)', saved: true, analysisSaved: true }; } });
  const reminder = (content, { succeeded = [] } = {}) => (succeeded.includes(ADD_PANEL_TOOL) ? '' : ANALYSIS_NOT_MADE_NOTE);

  async function run(turns, log, extra = {}) {
    const route = resolveModelRoute('qwen-dashscope', 'qwen3.6-flash');
    const originalFetch = globalThis.fetch;
    const sent = [];
    let turn = 0;
    globalThis.fetch = async (_url, init) => {
      sent.push(JSON.parse(init.body).messages);
      const reply = turns[Math.min(turn, turns.length - 1)];
      turn += 1;
      return reply();
    };
    try {
      const result = await runToolLoop({
        apiKey: 'test-key',
        provider: 'qwen-dashscope',
        baseUrl: route.baseUrl,
        model: route.model.id,
        modelRecord: route.model,
        protocol: route.protocol,
        compat: route.model.compat,
        messages: [{ role: 'user', content: '加一个分析面板' }],
        registry: createToolRegistry([analysisTool(log)]),
        ctx: { permission: 'ask' },
        requireCapabilities: false,
        onEvent: async () => {},
        beforeFinalReply: reminder,
        ...extra,
      });
      return { result, sent };
    } finally {
      globalThis.fetch = originalFetch;
    }
  }

  it('is reminded once, and its call then goes through', async () => {
    const log = [];
    const notes = [];
    const { result, sent } = await run([
      says('已为你添加分析面板。'),
      calls(ADD_PANEL_TOOL, { questionNames: ['comfort', 'gender'] }),
      says('面板已保存到结果页。'),
    ], log, { replyWithoutChange: (text, { succeeded = [] } = {}) => { notes.push(succeeded); return text; } });
    assert.equal(log.length, 1);
    assert.equal(result.content, '面板已保存到结果页。');
    assert.ok(sent[1].some((m) => m.role === 'user' && m.content === ANALYSIS_NOT_MADE_NOTE));
    // The final-reply check is told which tools worked, so "saved" about the analysis gets no "nothing was saved" note.
    assert.deepEqual(notes.at(-1), [ADD_PANEL_TOOL]);
  });

  it('is not asked a second time', async () => {
    const { result, sent } = await run([says('这个研究没有可以这样分析的题。')], []);
    assert.equal(sent.length, 2);
    assert.equal(result.content, '这个研究没有可以这样分析的题。');
  });
});
