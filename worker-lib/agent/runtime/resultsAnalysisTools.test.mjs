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
  REMOVE_ANALYSIS_TOOL,
  RESULTS_ANALYSIS_TOOLS,
  addAnalysisPanelForProject,
  createResultsAnalysisTools,
  digestBlocks,
  generateQuestionAnalysisForProject,
  offersGenerateAnalysis,
  orderForModel,
  removeAnalysisForProject,
} from '../resultsAnalysisTools.mjs';
import { applyAssistantModeToTools, getAssistantModePolicy } from './modes.mjs';
import { classifyUserIntent } from './taskIntent.mjs';
import { runToolLoop } from './loop.mjs';
import { createToolRegistry } from './tools.mjs';
import { resolveModelRoute } from './registry.mjs';
import { evaluateAnalysis, readSavedAnalyses, buildAnalysisRecords } from '../../../src/lib/aiQuestionAnalysis.js';
import { evaluatePanel, readSavedPanels, PANEL_MAX_SAVED } from '../../../src/lib/analysisPanels.js';
import { baseEnv, fakeSupabase, projectRow } from '../../mcp/fakePlatform.testkit.mjs';
import { summarizeResponses } from '../resultsHandlers.mjs';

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
    readMetadata: async () => ({ ...(view.project.metadata || {}) }),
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

  // Found live on 2026-12-18: the panel in Results had the table by gender, the result handed to the
  // model listed only a question's first four tables, and the Assistant told the researcher that
  // the panel "does not split the streets by gender".
  it('tells the model the comparison by group of a custom question first, with every group', async () => {
    const streets = ['commercial', 'riverside', 'residential'];
    const reasons = ['lighting', 'people', 'open_view', 'familiar'];
    const view = study();
    view.rows.forEach((row, i) => {
      row.responses.street_task = { type: 'custom', answer: { safest_street: streets[i % 3], main_reason: reasons[i % 4], certainty: 1 + (i % 5) }, shown_images: [] };
      row.responses.gender = { type: 'radiogroup', answer: ['f', 'm', 'f', 'm', 'f', 'x'][i % 6], shown_images: [] };
    });
    view.questions[2].choices.push({ value: 'x', text: 'Other' });
    const plan = { summary: 'Safest street, main reason, certainty.', fields: [
      { path: 'safest_street', use: 'option', meaning: 'Safest street' },
      { path: 'main_reason', use: 'option', meaning: 'Main reason' },
      { path: 'certainty', use: 'score', meaning: 'Certainty', measure: 'Certainty', range: [1, 5] },
      { path: '@comfort', use: 'skip', why: 'another question' },
      // As the model wrote it live: background only. The panel turns it into the comparison.
      { path: '@gender', use: 'group', meaning: 'Gender' },
    ] };
    const { io } = fakeIo(view, { plan });
    const out = await addAnalysisPanelForProject({}, { userId: 'u1' }, 'proj_1', { questionNames: ['street_task', 'gender'], notes: 'do men and women pick different streets?' }, io);
    assert.equal(out.saved, true);
    assert.deepEqual(out.comparedBy, ['gender']);
    const [panel] = readSavedPanels(view.project);
    const shown = await evaluatePanel(panel, { questions: view.questions, rows: view.rows });
    const byGroup = shown.sections[0].blocks.find((b) => b.groupBy && b.type === 'table');
    assert.ok(byGroup, 'the panel in Results compares the custom question by gender');
    assert.ok(shown.sections[0].blocks.filter((b) => b.type !== 'coverage').length > 4, 'more tables than the old digest listed');
    const told = out.questions[0].blocks[0];
    assert.equal(told.title, byGroup.title);
    assert.deepEqual(told.columns, byGroup.table.columns);
    assert.deepEqual(told.rows, byGroup.table.rows);
    assert.equal(told.rows.length, 3);
    assert.ok(told.columns.some((c) => /commercial/.test(c)) && told.columns.some((c) => /riverside/.test(c)));
    assert.match(out.note, /Compared by "gender"/);
    assert.doesNotMatch(out.note, /side by side/);
    assert.ok(JSON.stringify(out).length < 7000);
  });

  it('says plainly when the picked questions are only listed side by side', async () => {
    const { io } = fakeIo(study());
    const out = await addAnalysisPanelForProject({}, { userId: 'u1' }, 'proj_1', { questionNames: ['street_task', 'comfort'] }, io);
    assert.equal(out.saved, true);
    assert.equal(out.comparedBy, undefined);
    assert.match(out.note, /side by side/);
    assert.match(out.note, /cannot be one/);
    const twin = await addAnalysisPanelForProject({}, { userId: 'u1' }, 'proj_1', { questionNames: ['comfort', 'street_task'] }, io);
    assert.equal(twin.alreadyExists, true);
    assert.match(twin.note, /side by side/);
  });

  it('stays small with twelve questions, and counts the tables it leaves to the Results page', async () => {
    const view = study();
    const extra = Array.from({ length: 10 }, (_, i) => ({ name: `task_${i}`, type: 'custom', title: `Street task number ${i} with a rather long title to fill the tables` }));
    view.questions.push(...extra);
    view.surveyConfig.pages[0].elements = view.questions;
    view.rows.forEach((row, i) => {
      extra.forEach((q, k) => { row.responses[q.name] = { type: 'custom', answer: { place: ['north', 'south', 'east', 'west'][(i + k) % 4], mood: ['calm', 'tense', 'lively'][(i + k) % 3], sure: 1 + ((i + k) % 5) }, shown_images: [] }; });
    });
    const plan = (body) => (/"place"|place/.test(JSON.stringify(body.shape || body.sample || body)) && !/photo/.test(JSON.stringify(body.shape || body.sample || ''))
      ? { summary: 'x', fields: [{ path: 'place', use: 'option', meaning: 'Place picked' }, { path: 'mood', use: 'option', meaning: 'Mood' }, { path: 'sure', use: 'score', meaning: 'Sure', measure: 'Sure', range: [1, 5] }] }
      : PLAN);
    const { io } = fakeIo(view, { plan });
    const out = await addAnalysisPanelForProject({}, { userId: 'u1' }, 'proj_1', { questionNames: ['gender', 'comfort', ...extra.map((q) => q.name)] }, io);
    assert.equal(out.saved, true);
    assert.equal(out.questions.length, 11);
    assert.ok(JSON.stringify(out).length < 7600, `result is ${JSON.stringify(out).length} characters`);
    // Every question still leads with its comparison by gender, whole.
    out.questions.filter((q) => q.blocks.length).forEach((q) => {
      assert.match(q.blocks[0].title, /分组/);
      assert.equal(q.blocks[0].rows.length, 2);
    });
    assert.ok(out.questions.filter((q) => q.blocks.length).length >= 8);
    assert.match(out.note, /more tables? than listed here/);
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

  it('are three, act on the bound study, and are kept out of the read-only modes', async () => {
    assert.deepEqual(tools.map((tool) => tool.name), [GENERATE_ANALYSIS_TOOL, ADD_PANEL_TOOL, REMOVE_ANALYSIS_TOOL]);
    assert.deepEqual([...RESULTS_ANALYSIS_TOOLS], [GENERATE_ANALYSIS_TOOL, ADD_PANEL_TOOL, REMOVE_ANALYSIS_TOOL]);
    const readOnly = applyAssistantModeToTools(tools, getAssistantModePolicy('question'));
    assert.equal(readOnly.length, 0);
    const agent = applyAssistantModeToTools(tools, getAssistantModePolicy('agent'));
    assert.equal(agent.length, 3);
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

  it('a request to remove a saved analysis or panel is never a change to the survey', () => {
    // "删掉性别那题的分析" read as a change to the survey would make SP-Scheme mode rewrite the page.
    for (const text of ['删掉性别那题的分析', '把三条街那道题的分析删除', '把那个分析面板删掉', '去掉街道和性别的面板', 'Remove the analysis of street_choice', 'Delete the panel with gender and walking']) {
      for (const mode of ['spscheme', 'agent']) {
        const intent = classifyUserIntent(text, mode);
        assert.equal(intent.draftWrite, false, text);
        assert.equal(intent.write, false, text);
        assert.equal(intent.resultsAnalysis, true, text);
      }
    }
    // Still what they were: a change to the page, the study itself, a question.
    assert.equal(classifyUserIntent('去掉页面上的说明文字').draftWrite, true);
    assert.equal(classifyUserIntent('remove question 3').draftWrite, true);
    assert.deepEqual(classifyUserIntent('删除项目').goals, ['delete']);
    assert.equal(classifyUserIntent('把“分析”两个字删掉，改成“结果”').resultsAnalysis, false);
  });
});

describe('survey_remove_analysis', () => {
  const saved = () => ({
    spSchemeBackups: ['kept'],
    resultsAiAnalyses: { street_task: { plan: PLAN, code: '' }, other_task: { plan: PLAN, code: '' } },
    resultsAiPanels: [
      { id: 'panel_new', questions: ['street_task', 'gender'], ask: 'do women feel less safe?', analyses: {} },
      { id: 'panel_old', questions: ['comfort', 'gender'], ask: '', analyses: {} },
    ],
  });

  it('called with nothing removes nothing and lists what the Results page keeps', async () => {
    const view = study({ metadata: saved() });
    const { io, calls } = fakeIo(view);
    const out = await removeAnalysisForProject({}, {}, 'proj_1', {}, io);
    assert.equal(out.removed, false);
    assert.equal(out.listed, true);
    assert.deepEqual(out.analyses, ['street_task', 'other_task']);
    assert.deepEqual(out.panels, [
      { panelId: 'panel_new', questionNames: ['street_task', 'gender'], notes: 'do women feel less safe?' },
      { panelId: 'panel_old', questionNames: ['comfort', 'gender'] },
    ]);
    assert.equal(calls.saves, 0);
    assert.equal(out.analysisRemoved, undefined);
    const empty = await removeAnalysisForProject({}, {}, 'proj_1', {}, fakeIo(study()).io);
    assert.deepEqual([empty.analyses, empty.panels], [[], []]);
    assert.match(empty.note, /no saved analysis and no panel/);
  });

  it('removes one question\'s saved analysis and nothing else', async () => {
    const view = study({ metadata: saved() });
    const { io, calls } = fakeIo(view);
    const out = await removeAnalysisForProject({}, {}, 'proj_1', { questionName: 'street_task' }, io);
    assert.equal(out.removed, true);
    assert.equal(out.analysisRemoved, true);
    assert.equal(out.summary, 'Analysis of street_task removed');
    assert.deepEqual(out.left, { analyses: 1, panels: 2 });
    assert.equal(calls.saves, 1);
    assert.deepEqual(Object.keys(view.project.metadata.resultsAiAnalyses), ['other_task']);
    assert.equal(view.project.metadata.resultsAiPanels.length, 2);
    assert.deepEqual(view.project.metadata.spSchemeBackups, ['kept']);
  });

  it('a question with no saved analysis: nothing is removed, and what is saved is named', async () => {
    const view = study({ metadata: saved() });
    const { io, calls } = fakeIo(view);
    // "gender" is in the survey and in two panels, but has no analysis of its own.
    const out = await removeAnalysisForProject({}, {}, 'proj_1', { questionName: 'gender' }, io);
    assert.equal(out.removed, false);
    assert.equal(out.notFound, true);
    assert.deepEqual(out.analyses, ['street_task', 'other_task']);
    assert.equal(out.panels.length, 2);
    assert.equal(calls.saves, 0);
    assert.equal(JSON.stringify(view.project.metadata), JSON.stringify(saved()));
  });

  it('removes the panel made of exactly the named questions, in any order, or the one with the id', async () => {
    const view = study({ metadata: saved() });
    const { io } = fakeIo(view);
    const out = await removeAnalysisForProject({}, {}, 'proj_1', { panelQuestionNames: ['gender', 'comfort'] }, io);
    assert.equal(out.removed, true);
    assert.equal(out.analysisRemoved, true);
    assert.equal(out.panelId, 'panel_old');
    assert.equal(out.summary, 'Analysis panel removed (2 questions)');
    assert.deepEqual(view.project.metadata.resultsAiPanels.map((panel) => panel.id), ['panel_new']);
    assert.equal(Object.keys(view.project.metadata.resultsAiAnalyses).length, 2);
    const byId = await removeAnalysisForProject({}, {}, 'proj_1', { panelId: 'panel_new' }, io);
    assert.equal(byId.removed, true);
    assert.deepEqual(byId.left, { analyses: 2, panels: 0 });
    assert.deepEqual(view.project.metadata.resultsAiPanels, []);
  });

  it('some of a panel\'s questions, or a wrong id, removes nothing', async () => {
    const view = study({ metadata: saved() });
    const { io, calls } = fakeIo(view);
    for (const args of [{ panelQuestionNames: ['gender'] }, { panelQuestionNames: ['street_task', 'gender', 'comfort'] }, { panelId: 'panel_gone' }]) {
      const out = await removeAnalysisForProject({}, {}, 'proj_1', args, io);
      assert.equal(out.removed, false, JSON.stringify(args));
      assert.equal(out.notFound, true);
      assert.equal(out.panels.length, 2);
    }
    assert.equal(calls.saves, 0);
    // Two panels of the same questions (made by hand on the page): the id decides.
    const twins = study({ metadata: { resultsAiPanels: [{ id: 'a', questions: ['comfort', 'gender'], analyses: {} }, { id: 'b', questions: ['gender', 'comfort'], analyses: {} }] } });
    const both = await removeAnalysisForProject({}, {}, 'proj_1', { panelQuestionNames: ['comfort', 'gender'] }, fakeIo(twins).io);
    assert.equal(both.removed, false);
    assert.match(both.note, /More than one/);
    assert.equal(twins.project.metadata.resultsAiPanels.length, 2);
  });

  it('one thing per call', async () => {
    const { io } = fakeIo(study({ metadata: saved() }));
    await assert.rejects(
      () => removeAnalysisForProject({}, {}, 'proj_1', { questionName: 'street_task', panelId: 'panel_new' }, io),
      (error) => error.code === 'INVALID_TOOL_ARGUMENTS',
    );
  });

  it('removed elsewhere in the meantime: says so, changes nothing', async () => {
    const view = study({ metadata: saved() });
    const { io } = fakeIo(view);
    const late = { ...io, changeMetadata: async (_id, change) => { const now = { spSchemeBackups: ['kept'], resultsAiAnalyses: {}, resultsAiPanels: [] }; const next = change(now); assert.equal(next, now); return next; } };
    const one = await removeAnalysisForProject({}, {}, 'proj_1', { questionName: 'street_task' }, late);
    assert.equal(one.removed, false);
    assert.equal(one.analysisRemoved, undefined);
    const two = await removeAnalysisForProject({}, {}, 'proj_1', { panelId: 'panel_new' }, late);
    assert.equal(two.removed, false);
  });

  it('in the stored project: only the metadata of the own study is written, the survey and responses stay', async () => {
    const view = study();
    const db = fakeSupabase({
      projects: [projectRow({ survey_config_draft: view.surveyConfig, metadata: saved() }), projectRow({ id: 'proj_2_zzz', user_id: 'u2', metadata: saved() })],
      responses: view.rows.map((row) => ({ ...row, project_id: 'proj_1_abc' })),
    });
    try {
      const env = baseEnv();
      const ctx = { accessToken: null, userId: 'u1', serviceRole: true };
      const tools = createResultsAnalysisTools({ env, ctx, projectIdOf: () => 'proj_1_abc' });
      const remove = tools.find((tool) => tool.name === REMOVE_ANALYSIS_TOOL);
      const before = JSON.stringify(db.tables.projects[0].survey_config_draft);
      const listed = await remove.execute({});
      assert.equal(listed.panels.length, 2);
      assert.equal(db.calls.filter((call) => call.method === 'PATCH').length, 0);
      const out = await remove.execute({ questionName: 'street_task' });
      assert.equal(out.removed, true, JSON.stringify(out).slice(0, 300));
      const panel = await remove.execute({ panelQuestionNames: ['street_task', 'gender'] });
      assert.equal(panel.removed, true);
      const row = db.tables.projects[0];
      assert.deepEqual(Object.keys(row.metadata.resultsAiAnalyses), ['other_task']);
      assert.deepEqual(row.metadata.resultsAiPanels.map((item) => item.id), ['panel_old']);
      assert.deepEqual(row.metadata.spSchemeBackups, ['kept']);
      assert.equal(JSON.stringify(row.survey_config_draft), before);
      assert.equal(db.tables.survey_responses.length, view.rows.length);
      const patches = db.calls.filter((call) => call.method === 'PATCH');
      assert.equal(patches.length, 2);
      assert.ok(patches.every((call) => /id=eq\.proj_1_abc/.test(call.query) && /user_id=eq\.u1/.test(call.query) && Object.keys(call.body).join() === 'metadata'));
      // Someone else's study keeps everything, and is refused.
      assert.equal(JSON.stringify(db.tables.projects[1].metadata), JSON.stringify(saved()));
      const foreign = createResultsAnalysisTools({ env, ctx, projectIdOf: () => 'proj_2_zzz' }).find((tool) => tool.name === REMOVE_ANALYSIS_TOOL);
      await assert.rejects(() => foreign.execute({ questionName: 'street_task' }), (error) => error.code === 'PROJECT_NOT_FOUND');
    } finally {
      db.restore();
    }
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

describe('digest of an analysis for the model', () => {
  const block = (extra) => ({ type: 'table', title: 't', table: { columns: ['a', 'b'], rows: Array.from({ length: 12 }, (_, i) => [`row ${i}`, i]) }, ...extra });

  it('puts comparisons by group first and leaves out the bar that repeats the table', () => {
    const blocks = [
      block({ type: 'coverage', title: 'plan' }),
      block({ title: 'overall' }),
      block({ type: 'bar', title: 'means by gender', groupBy: '@gender' }),
      block({ title: 'by gender', groupBy: '@gender' }),
      block({ type: 'bar', title: 'means by age', groupBy: '@age' }),
      { type: 'note', title: 'n' },
    ];
    assert.deepEqual(orderForModel(blocks).map((b) => b.title), ['by gender', 'means by age', 'plan', 'overall']);
  });

  it('cuts rows before tables, never a group row, and counts what it left out', () => {
    const blocks = [block({ title: 'overall 1' }), block({ title: 'overall 2' }), block({ title: 'overall 3' }), block({ title: 'by gender', groupBy: '@gender', table: { columns: ['group', 'mean'], rows: Array.from({ length: 8 }, (_, i) => [`g${i}`, i]) } })];
    const left = { count: 0 };
    const out = digestBlocks(blocks, { budget: 420, left });
    assert.equal(out[0].title, 'by gender');
    assert.equal(out[0].rows.length, 8);
    assert.equal(out[0].moreRows, undefined);
    assert.ok(out.length < 4);
    assert.equal(left.count, 4 - out.length);
    assert.ok(out.slice(1).every((b) => b.rows.length === 2 && b.moreRows === 10));
    // Roomy budget: everything, ten rows each.
    const all = digestBlocks(blocks, { left: { count: 0 } });
    assert.equal(all.length, 4);
    assert.equal(all[1].rows.length, 10);
  });
});

// Peter 2026-12-22: a study with only a test fill (link filled on the sample pictures) showed that fill on
// the Results page, but the Assistant said "0 responses" and would not make an analysis.
describe('a study with only test fills', () => {
  function testFillIo(view) {
    const empty = { ...view, rows: [] };
    const { io, calls } = fakeIo(view);
    const asked = [];
    io.loadView = async (_id, filters = {}) => {
      asked.push(filters.dataSource || 'human');
      return filters.dataSource === 'practice' ? { ...view, project: view.project } : { ...empty, project: view.project };
    };
    return { io, calls, asked };
  }

  it('makes the analysis on the test fills and says they are test fills', async () => {
    const view = study({ rows: 1 });
    const { io, asked } = testFillIo(view);
    const out = await generateQuestionAnalysisForProject({}, { userId: 'u1' }, 'proj_1', { questionName: 'street_task' }, io);
    assert.equal(out.saved, true);
    assert.equal(out.testFills, 1);
    assert.match(out.note, /test fill/);
    assert.deepEqual(asked, ['human', 'practice']);
  });

  it('makes a panel on the test fills', async () => {
    const view = study({ rows: 1 });
    const { io } = testFillIo(view);
    const out = await addAnalysisPanelForProject({}, { userId: 'u1' }, 'proj_1', { questionNames: ['comfort', 'gender'] }, io);
    assert.equal(out.saved, true);
    assert.equal(out.testFills, 1);
    assert.match(out.note, /^There are no responses yet: this was worked out on the test fill/);
  });

  it('uses real responses when there are any, and says nothing about test fills', async () => {
    const view = study({ rows: 3 });
    const { io } = fakeIo(view);
    const out = await addAnalysisPanelForProject({}, { userId: 'u1' }, 'proj_1', { questionNames: ['comfort', 'gender'] }, io);
    assert.equal(out.saved, true);
    assert.equal(out.testFills, undefined);
  });
});

describe('only a test fill stored (in-memory database)', () => {
  it('the summary and the tools read the test fill and call it one', async () => {
    const view = study({ rows: 1 });
    const stored = view.rows.map((row) => ({ ...row, project_id: 'proj_1_abc', survey_metadata: { survey_revision: 'rev1', practice_mode: true, practice_reason: 'preview_media_library', preview_media_library: true } }));
    const db = fakeSupabase({ projects: [projectRow({ survey_config_draft: view.surveyConfig })], responses: stored });
    try {
      const env = baseEnv();
      const ctx = { accessToken: null, userId: 'u1', serviceRole: true };
      const summary = await summarizeResponses(env, ctx, 'proj_1_abc', {});
      assert.equal(summary.showing, 'test_fills');
      assert.equal(summary.n_test_fills, 1);
      assert.match(summary.note, /test fill/);
      assert.ok(summary.questions.some((q) => q.name === 'comfort' && q.n_answered === 1), JSON.stringify(summary.questions));
      // Asked for real responses on purpose: the answer stays the real (empty) one.
      const human = await summarizeResponses(env, ctx, 'proj_1_abc', { dataSource: 'human' });
      assert.equal(human.showing, undefined);
      assert.equal(human.n_test_fills, 1);
      assert.equal(human.n_in_export, 0);

      const tools = createResultsAnalysisTools({ env, ctx, projectIdOf: () => 'proj_1_abc', io: { analyse: async () => ({ provider: 'test', model: 'stand-in', plan: PLAN }) } });
      const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
      const panel = await byName[ADD_PANEL_TOOL].execute({ questionNames: ['comfort', 'gender'] });
      assert.equal(panel.saved, true, JSON.stringify(panel).slice(0, 400));
      assert.equal(panel.testFills, 1);
    } finally {
      db.restore();
    }
  });
});

describe('what the page recorded along the way', () => {
  const data = {
    progress: [{ participant_id: 'px', is_test: true }, { participant_id: 'p1', is_test: false }],
    records: [
      { id: 1, participant_id: 'px', list: 'gaze', item: { name: 'a.jpg', screen: 'viewing', points: [[0, 0.1, 0.2], [100, 0.3, 0.4]] } },
      { id: 2, participant_id: 'px', list: 'gaze', item: { name: 'b_2.jpg', points: [[0, 0.5, 0.5]] } },
      { id: 3, participant_id: 'px', list: 'marks', item: { mark: 'image_on' } },
      { id: 4, participant_id: 'p1', list: 'track', item: { lat: 1.3, lng: 103.8 } },
      { id: 5, participant_id: 'p1', list: '_files', item: { id: 'f1', name: 'photo.jpg' } },
    ],
  };

  it('counts the test fills\' eye-tracking points by picture, apart from real participants', async () => {
    const { recordedDigest } = await import('../recordedDigest.mjs');
    const tests = recordedDigest(data, { tests: true });
    assert.equal(tests.of, 'test_fills');
    assert.equal(tests.lists.gaze.points, 3);
    assert.equal(tests.lists.gaze.pictures, 2);
    assert.deepEqual(tests.lists.gaze.byPicture[0], { name: 'a.jpg', points: 2, people: 1 });
    assert.equal(tests.lists.marks.items, 1);
    assert.match(tests.note, /3 gaze points on 2 picture\(s\) from 1 test fill/);
    assert.match(tests.note, /sample pictures/);
    const real = recordedDigest(data, { tests: false });
    assert.equal(real.lists.gaze, undefined);
    assert.equal(real.lists.track.items, 1);
    assert.equal(real.files, 1);
    assert.equal(recordedDigest({ progress: [], records: [] }), null);
  });

  it('is told to the model with an analysis made on a test fill', async () => {
    const { recordedDigest } = await import('../recordedDigest.mjs');
    const view = study({ rows: 1 });
    const { io } = fakeIo(view);
    const base = io.loadView;
    io.loadView = async (_id, filters = {}) => (filters.dataSource === 'practice' ? base() : { ...(await base()), rows: [] });
    io.recorded = async (_id, _config, tests) => recordedDigest(data, { tests });
    const out = await addAnalysisPanelForProject({}, { userId: 'u1' }, 'proj_1', { questionNames: ['comfort', 'gender'] }, io);
    assert.equal(out.testFills, 1);
    assert.equal(out.recorded.lists.gaze.points, 3);
    assert.match(out.note, /attention map/);
  });
});

it('a reply that leaves out the recorded gaze points is reminded once and gets the platform line', async () => {
  const { recordedReminder, recordedReplyNote, replyLeavesOutRecorded } = await import('../recordedDigest.mjs');
  const { withRecordedReminder } = await import('./designerChat.mjs');
  const recorded = { of: 'test_fills', people: 1, lists: { gaze: { items: 6, people: 1, points: 193, pictures: 6 }, marks: { items: 1, people: 1 } }, files: 0 };
  const wrong = '还看不到，请先上传图片。';
  assert.equal(replyLeavesOutRecorded(recorded, wrong), true);
  assert.equal(replyLeavesOutRecorded(recorded, '试填记下了 193 个注视点。'), false);
  assert.equal(replyLeavesOutRecorded({ lists: { marks: { items: 1 } } }, wrong), false);
  assert.equal(replyLeavesOutRecorded(null, wrong), false);
  assert.match(recordedReminder(recorded), /193 gaze points on 6 picture/);
  const zh = recordedReplyNote(recorded, wrong);
  assert.match(zh, /^（平台核对：试填.*193 个注视点，在 6 张图上.*不用先上传图片/);
  assert.match(recordedReplyNote(recorded, 'Not yet.'), /^\(Platform check: .*193 gaze points on 6 picture/);
  assert.equal(recordedReplyNote(recorded, '能看到：193 个注视点。'), '');
  const remind = withRecordedReminder(() => recorded, () => '');
  assert.match(remind(wrong, {}), /193 gaze points/);
  assert.equal(remind('193 个注视点已经画在图上。', {}), '');
  assert.equal(withRecordedReminder(() => recorded, () => 'first')(wrong, {}), 'first');
  assert.equal(withRecordedReminder(() => null)(wrong, {}), '');
});
