/**
 * The things a researcher does with a press on the Results page, done for
 * them by the Assistant (or any agent over MCP):
 *
 *  - survey_generate_question_analysis: "Generate analysis" on the card of a
 *    question the platform does not analyse by itself (a custom question of an
 *    SP-Scheme page, an advanced custom task, a page imported as it is);
 *  - survey_add_analysis_panel: "Analysis panel" for picked questions;
 *  - survey_remove_analysis: "Remove" on a saved analysis or on a saved panel
 *    (called with nothing, it lists what is saved).
 *
 * The first two run the very code the buttons run (src/lib/aiQuestionAnalysis.js,
 * src/lib/analysisPanels.js) and save to the same place (the project's
 * metadata), so what the Assistant makes is what the Results page then shows:
 * the model only writes a PLAN (what each stored field means), and every number
 * is computed by the platform from that plan.
 *
 * One limit, stated in every result it touches: the buttons can also have the
 * model write code for fields no plan can express, and run it in the browser's
 * sandbox. A Worker cannot run model-written code, so that step is left to the
 * button on the Results page.
 */
import { supabaseRest } from '../supabaseUserClient.mjs';
import { questionTitleMap } from '../../src/lib/pairwiseRecords.js';
import { buildAnalysisRecords, evaluateAnalysis, generateQuestionAnalysis, hasPlannableAnswers, readSavedAnalyses, savedParts } from '../../src/lib/aiQuestionAnalysis.js';
import {
  PANEL_ASK,
  PANEL_MAX_QUESTIONS,
  PANEL_MAX_SAVED,
  evaluatePanel,
  generatePanel,
  makePanel,
  panelQuestions,
  questionTitle,
  readSavedPanels,
} from '../../src/lib/analysisPanels.js';
import { loadRecordedDigest, loadResultsView } from './resultsHandlers.mjs';
import { handleResultsAiAnalysis } from './resultsAiAnalysis.mjs';
import { getSkill } from './skillHandlers.mjs';

export const GENERATE_ANALYSIS_TOOL = 'survey_generate_question_analysis';
export const ADD_PANEL_TOOL = 'survey_add_analysis_panel';
export const REMOVE_ANALYSIS_TOOL = 'survey_remove_analysis';
/** Tools that change what the Results page keeps and leave the survey itself alone. */
export const RESULTS_ANALYSIS_TOOLS = Object.freeze([GENERATE_ANALYSIS_TOOL, ADD_PANEL_TOOL, REMOVE_ANALYSIS_TOOL]);

export const GENERATE_ANALYSIS_DESCRIPTION = 'Results page, "Generate analysis" on one question, done for the researcher. For a question the platform does not chart by itself: a custom question of an SP-Scheme page (type "custom"), an advanced custom task, or any question of a page imported as it is. The platform reads the stored answers, has the model write a plan (what each recorded field means), computes every number itself from that plan, and saves the analysis: the researcher then sees it on that question\'s card in Results. Pass questionName exactly as in the survey; notes (optional) are the researcher\'s own words on how to read the answers. The result holds the plan and the computed tables: report from these numbers only. A question of an ordinary type (rating, choice, image rating…) needs none: the platform analyses it already, read it with survey_results_summary. When an analysis already exists it is returned as it is; pass regenerate: true only when the researcher asks to make it again. This changes nothing in the survey or the page.';

export const GENERATE_ANALYSIS_PARAMETERS = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['questionName'],
  properties: {
    questionName: { type: 'string', description: 'The question\'s name, exactly as in the survey.' },
    notes: { type: 'string', description: 'Optional: what the researcher said about how to read this question\'s answers.' },
    regenerate: { type: 'boolean', description: 'true only when the researcher asks to make an existing analysis again.' },
  },
});

export const ADD_PANEL_DESCRIPTION = `Results page, "Analysis panel", done for the researcher: analyse several picked questions together and save the panel, which then shows in Results. Pass questionNames (1 to ${PANEL_MAX_QUESTIONS}, exactly as in the survey). A picked question that everyone answers with one of a few options (gender, condition) becomes a group, and the other picked questions are compared by it; several choice questions alone are shown against each other. The platform computes every number; the result holds the tables: report from these numbers only, and answer what the researcher asked from them yourself. notes (optional) are the researcher's own words on what they want to see. Up to ${PANEL_MAX_SAVED} panels are kept. This changes nothing in the survey or the page.`;

export const ADD_PANEL_PARAMETERS = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['questionNames'],
  properties: {
    questionNames: { type: 'array', minItems: 1, maxItems: PANEL_MAX_QUESTIONS, items: { type: 'string' }, description: 'Names of the questions to analyse together, exactly as in the survey.' },
    notes: { type: 'string', description: 'Optional: what the researcher wants to see, in their words.' },
  },
});

export const REMOVE_ANALYSIS_DESCRIPTION = `Results page, "Remove" on a saved analysis or on a saved analysis panel, done for the researcher. Called with nothing it removes nothing and lists what is saved: the questions that have a saved analysis, and each panel with its questions. To remove one question's saved analysis pass questionName (exactly as in the survey). To remove a panel pass panelQuestionNames: all the questions of that panel and no others (or panelId from the list). One thing per call; call again for the next. Use it only when the researcher asks to remove that analysis or panel; when it is not clear which one they mean, list first and ask. The responses, the survey and the page are not touched, and what was removed can be made again with ${GENERATE_ANALYSIS_TOOL} or ${ADD_PANEL_TOOL}.`;

export const REMOVE_ANALYSIS_PARAMETERS = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    questionName: { type: 'string', description: 'Remove the saved analysis of this question (its name, exactly as in the survey).' },
    panelQuestionNames: { type: 'array', maxItems: PANEL_MAX_QUESTIONS, items: { type: 'string' }, description: 'Remove the saved panel made of exactly these questions.' },
    panelId: { type: 'string', description: 'Remove the saved panel with this id (from the list this tool gives when called with nothing).' },
  },
});

/** One paragraph for the Assistant's instructions (both modes). */
export const RESULTS_ACTIONS_RULE = `The researcher can ask you to do what the buttons on the Results page do. For a question the platform does not chart by itself (type "custom", or an advanced custom task) call ${GENERATE_ANALYSIS_TOOL} with its name: that is the "Generate analysis" button (生成分析). To look at several questions together, for example ratings compared by gender, call ${ADD_PANEL_TOOL} with their names: that is the "Analysis panel" (分析面板). Both save to the Results page and change nothing in the survey or the page, so never use a tool that changes the survey for such a request. Afterwards say in plain words what the numbers in the result show and that it is now on the Results page (结果页); when the result says nothing was saved, say why in plain words. Never say an analysis was made unless one of these two tools returned saved: true in this turn. To take a saved analysis or a saved panel off the Results page ("Remove" there; 删除分析, 删除面板) call ${REMOVE_ANALYSIS_TOOL}; called with nothing it lists what is saved. Never say one was removed unless that tool returned removed: true in this turn.`;

/** Said once to a model that answered a request for an analysis without reading or making anything. */
export const ANALYSIS_NOT_MADE_NOTE = `[Platform] Nothing was read from the responses and no analysis was made or saved in this turn. If the researcher asked for an analysis to be made ("Generate analysis" on a question, or an analysis panel of several questions), call ${GENERATE_ANALYSIS_TOOL} or ${ADD_PANEL_TOOL} now. If they asked to remove a saved analysis or panel, call ${REMOVE_ANALYSIS_TOOL} now. If they asked what the answers show, call survey_results_summary. If none applies, give your answer again, and do not say that an analysis was made, saved or removed.`;

const CODE_ONLY_ON_PAGE = 'Fields that need model-written code are analysed only by the button on the Results page (the code runs in the browser).';
const MAX_RESULT_CHARS = 5200;

function fail(message, code, extra = {}) {
  return Object.assign(new Error(message), { status: 400, code, ...extra });
}

const isCustomTask = (question) => question?.type === 'skillquestion' && !String(question?.skillId || '').startsWith('preset_');

/** Does the Results page offer "Generate analysis" on this question? (same rule as ResultsAnalysis.js) */
export function offersGenerateAnalysis(question, surveyConfig) {
  return Boolean(surveyConfig?.spSite?.convertedFrom) || question?.type === 'custom' || isCustomTask(question);
}

/** A computed block as the model reads it: its table, cut to a few rows. */
function blockDigest(block, maxRows) {
  const table = block?.table;
  const out = { type: block?.type, title: String(block?.title || '').slice(0, 120) };
  if (block?.type === 'coverage') {
    if (block.summary) out.summary = String(block.summary).slice(0, 300);
    if (block.note) out.note = String(block.note).slice(0, 240);
  } else if (block?.note) out.note = String(block.note).slice(0, 160);
  if (Number.isFinite(block?.n)) out.n = block.n;
  if (Number.isFinite(block?.matchCount)) out.comparisons = block.matchCount;
  if (block?.kendall?.w != null) out.kendallW = block.kendall.w;
  if (table?.rows?.length) {
    // One row per group (at most 8): a comparison with a group cut off would mislead.
    if (block.groupBy) maxRows = Math.max(maxRows, 8);
    out.columns = table.columns;
    out.rows = table.rows.slice(0, maxRows).map((row) => row.map((cell) => (typeof cell === 'string' && cell.length > 80 ? `${cell.slice(0, 80)}…` : cell)));
    if (table.rows.length > maxRows) out.moreRows = table.rows.length - maxRows;
  }
  return out;
}

/**
 * The order the model reads blocks in. A comparison by group is what the researcher asked for when
 * they picked a group, and the analysis lists it last: it goes first here, so a short digest never
 * drops it. The bar of group means repeats the first score column of the group table and is left out
 * when that table is there.
 */
export function orderForModel(blocks) {
  const list = (blocks || []).filter((b) => b && b.type !== 'note');
  const tables = new Set(list.filter((b) => b.groupBy && b.type === 'table').map((b) => b.groupBy));
  const kept = list.filter((b) => !(b.groupBy && b.type === 'bar' && tables.has(b.groupBy)));
  return [...kept.filter((b) => b.groupBy), ...kept.filter((b) => !b.groupBy)];
}

/**
 * Blocks for a tool result, kept under `budget` characters: fewer rows of each first, then fewer
 * blocks from the end (comparisons by group are first, see orderForModel). What was left out is
 * counted in `left`, so the caller can say that Results shows more.
 */
export function digestBlocks(blocks, { budget = MAX_RESULT_CHARS, maxBlocks = 8, left = null } = {}) {
  const all = orderForModel(blocks);
  let list = all.slice(0, maxBlocks);
  let out = [];
  for (const rows of [10, 6, 4, 2]) {
    out = list.map((b) => blockDigest(b, rows));
    if (JSON.stringify(out).length <= budget) break;
  }
  while (out.length > 1 && JSON.stringify(out).length > budget) {
    list = list.slice(0, -1);
    out = out.slice(0, -1);
  }
  if (left && all.length > out.length) left.count = (left.count || 0) + all.length - out.length;
  return out;
}

const planFields = (plan) => (plan?.fields || []).slice(0, 24).map((e) => ({
  field: e.path,
  use: e.use,
  ...(e.meaning ? { meaning: String(e.meaning).slice(0, 100) } : {}),
}));

async function readMetadata(env, ctx, projectId) {
  const scope = ctx.serviceRole ? `&user_id=eq.${encodeURIComponent(ctx.userId)}` : '';
  const rows = await supabaseRest(env, {
    path: '/rest/v1/projects',
    accessToken: ctx.accessToken,
    serviceRole: ctx.serviceRole,
    query: `?id=eq.${encodeURIComponent(projectId)}${scope}&select=metadata`,
  });
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) throw Object.assign(new Error('Project not found'), { status: 404, code: 'PROJECT_NOT_FOUND' });
  return row.metadata && typeof row.metadata === 'object' ? { ...row.metadata } : {};
}

/** Read the metadata again, change it, write it: another tab's analysis saved meanwhile is not lost. */
async function changeMetadata(env, ctx, projectId, change) {
  const metadata = change(await readMetadata(env, ctx, projectId));
  const scope = ctx.serviceRole ? `&user_id=eq.${encodeURIComponent(ctx.userId)}` : '';
  const rows = await supabaseRest(env, {
    path: '/rest/v1/projects',
    method: 'PATCH',
    accessToken: ctx.accessToken,
    serviceRole: ctx.serviceRole,
    query: `?id=eq.${encodeURIComponent(projectId)}${scope}&select=id`,
    body: { metadata },
    prefer: 'return=representation',
  });
  if (!Array.isArray(rows) || !rows.length) throw Object.assign(new Error('The analysis could not be saved.'), { status: 409, code: 'ANALYSIS_NOT_SAVED' });
  return metadata;
}

function defaultIo(env, ctx) {
  return {
    loadView: (projectId, filters = {}) => loadResultsView(env, ctx, projectId, filters),
    // What the page recorded along the way (eye tracking, lists, marks), counted; the study's owner was checked by loadView.
    recorded: (projectId, surveyConfig, tests) => loadRecordedDigest(env, projectId, surveyConfig, { tests }),
    // The same model call as the button: the researcher's own Assistant model, or the platform's free one.
    analyse: (body) => handleResultsAiAnalysis(env, ctx.userId, body),
    readMetadata: (projectId) => readMetadata(env, ctx, projectId),
    changeMetadata: (projectId, change) => changeMetadata(env, ctx, projectId, change),
    taskHtml: async (question) => {
      const got = await getSkill(env, ctx, question.skillId, question.skillRevision || null).catch(() => null);
      return got?.skill?.sourceHtml || '';
    },
  };
}

/**
 * The responses to analyse. No responses yet but test fills on the sample pictures: those, as the Results
 * page shows them, so an analysis can be made and checked before real data comes in.
 */
function testFillIo(io, seen) {
  return {
    ...io,
    loadView: async (projectId) => {
      const view = await io.loadView(projectId);
      seen.surveyConfig = view.surveyConfig;
      if (view.rows.length) return view;
      const tests = await io.loadView(projectId, { dataSource: 'practice' });
      if (!tests?.rows?.length) return view;
      seen.testFills = tests.rows.length;
      return tests;
    },
  };
}

/** The result as the model gets it: says when it stands on test fills, and what the page recorded besides the answers. */
async function withStudyNotes(out, seen, io, projectId) {
  if (!out || typeof out !== 'object') return out;
  let next = out;
  if (seen.testFills) next = { ...next, testFills: seen.testFills, note: `${TEST_FILL_NOTE} ${next.note || ''}`.trim() };
  const recorded = seen.surveyConfig && io.recorded ? await Promise.resolve(io.recorded(projectId, seen.surveyConfig, Boolean(seen.testFills))).catch(() => null) : null;
  if (recorded) next = { ...next, recorded, note: `${next.note || ''} ${recorded.note}`.trim() };
  return next;
}

const TEST_FILL_NOTE = 'There are no responses yet: this was worked out on the test fill(s) made through the link on the platform\'s sample pictures, which the Results page shows as a preview (switch to "practice and test fills"). Real responses will be analysed the same way.';

/** The page code the model reads field meanings from: the task's own HTML for a custom task, else the study's page. */
function pageHtmlFor(view, io) {
  const cache = new Map();
  const page = typeof view.surveyConfig?.spSite?.html === 'string' ? view.surveyConfig.spSite.html : '';
  return async (question) => {
    if (!isCustomTask(question)) return page;
    const key = `${question.skillId}@${question.skillRevision || ''}`;
    if (!cache.has(key)) cache.set(key, Promise.resolve(io.taskHtml(question)).catch(() => ''));
    return cache.get(key);
  };
}

/** `request` for the shared generators: plans come from the model; a call for code gets none. */
function planOnlyRequest(io, projectId, state) {
  return async (body) => {
    if (body?.mode !== 'plan') {
      state.codeAsked = true;
      return { code: '', provider: '', model: '' };
    }
    state.modelCalls += 1;
    return io.analyse({ ...body, projectId });
  };
}

// Model-written code never runs in the Worker.
const noRunner = async () => ({ ok: false, error: 'Model-written code runs only on the Results page.' });

function questionList(questions) {
  return questions.slice(0, 60).map((q) => `${q.name} (${q.type || 'question'})`).join(', ');
}

function findQuestion(view, name) {
  const wanted = String(name || '').trim();
  const pool = [...view.questions, ...(view.surveyConfig?.spSite?.convertedFrom && Array.isArray(view.surveyConfig?.spSite?.pageQuestions) ? view.surveyConfig.spSite.pageQuestions : [])];
  const found = pool.find((q) => q?.name === wanted);
  if (!found) {
    throw fail(`No question is named "${wanted}". Questions of this survey: ${questionList(pool) || '(none)'}.`, 'QUESTION_NOT_FOUND', { retryAction: 'repair_args' });
  }
  return found;
}

/**
 * "Generate analysis" for one question.
 * @param {object} ctx { accessToken, userId, serviceRole }
 * @param {{ questionName: string, notes?: string, regenerate?: boolean }} args
 */
async function generateQuestionAnalysisOnView(env, ctx, projectId, args = {}, io = defaultIo(env, ctx)) {
  const view = await io.loadView(projectId);
  const question = findQuestion(view, args.questionName);
  const title = questionTitle(question);
  if (!offersGenerateAnalysis(question, view.surveyConfig)) {
    return {
      summary: `${question.name}: the platform analyses this question by itself`,
      saved: false,
      notNeeded: true,
      questionName: question.name,
      note: `"${question.name}" is a ${question.type || 'standard'} question: the Results page already shows its analysis, and there is no "Generate analysis" for it. Read its numbers with survey_results_summary (view "question", questionName "${question.name}"). To look at it together with other questions, use ${ADD_PANEL_TOOL}.`,
    };
  }
  const site = Boolean(view.surveyConfig?.spSite?.convertedFrom);
  const records = buildAnalysisRecords(view.rows, question, { site, titles: questionTitleMap(view.surveyConfig) });
  if (!records.length) {
    return {
      summary: `${question.name}: no answers yet`,
      saved: false,
      noAnswers: true,
      questionName: question.name,
      responses: view.rows.length,
      note: view.rows.length
        ? `None of the ${view.rows.length} responses holds an answer to "${question.name}", so there is nothing to analyse yet.`
        : 'The study has no responses yet and no test fills yet, so there is nothing to analyse. Nothing was saved.',
    };
  }
  const htmlOf = pageHtmlFor(view, io);
  const pageHtml = await htmlOf(question);
  const existing = readSavedAnalyses(view.project)[question.name];
  if (existing && args.regenerate !== true) {
    const run = await evaluateAnalysis(existing, records, noRunner, { pageHtml });
    const { plan, code } = savedParts(existing);
    const existingLeft = { count: 0 };
    return {
      summary: `${question.name}: an analysis already exists`,
      saved: false,
      alreadyExists: true,
      questionName: question.name,
      questionTitle: title,
      records: records.length,
      madeAt: existing.createdAt || existing.savedAt || null,
      ...(plan ? { plan: { summary: String(plan.summary || '').slice(0, 300), fields: planFields(plan) } } : {}),
      blocks: digestBlocks(run.platformBlocks, { left: existingLeft }),
      note: `This question already has a saved analysis; it is shown on its card in Results and was not changed.${moreNote(existingLeft.count, 'That card')} ${code ? 'Part of it is model-written code whose tables are shown only on the Results page. ' : ''}Make it again (regenerate: true) only when the researcher asks for that.`,
    };
  }
  const state = { modelCalls: 0, codeAsked: false };
  const result = await generateQuestionAnalysis({
    question,
    records,
    otherQuestions: question.pageOnly ? (view.surveyConfig?.spSite?.pageQuestions || []) : view.questions,
    pageHtml,
    instructions: String(args.notes || '').trim().slice(0, 2000),
    request: planOnlyRequest(io, projectId, state),
    runner: noRunner,
  });
  const plan = result.plan;
  const usable = result.ok && plan && (result.platformBlocks || []).length > 0;
  if (!usable) {
    return {
      summary: `${question.name}: could not be analysed here`,
      saved: false,
      needsResultsPage: true,
      questionName: question.name,
      records: records.length,
      note: `${hasPlannableAnswers(records) ? 'The model\'s plan gave nothing the platform could compute.' : 'This question\'s answers are kept only in the page\'s own saved state, which needs model-written code to read.'} ${CODE_ONLY_ON_PAGE} Tell the researcher to open Results, find the card of "${title || question.name}" and press "Generate analysis" there. Nothing was saved.`,
      ...(result.problems?.length ? { problems: result.problems.slice(0, 5).map((p) => String(p).slice(0, 200)) } : {}),
    };
  }
  await io.changeMetadata(projectId, (metadata) => {
    const analyses = metadata.resultsAiAnalyses && typeof metadata.resultsAiAnalyses === 'object' ? { ...metadata.resultsAiAnalyses } : {};
    analyses[question.name] = result.saved;
    return { ...metadata, resultsAiAnalyses: analyses };
  });
  const customFields = plan.fields.filter((e) => e.use === 'custom').map((e) => e.path);
  const left = { count: 0 };
  return {
    summary: `Analysis of ${question.name} saved`,
    saved: true,
    analysisSaved: true,
    ...(existing ? { replaced: true } : {}),
    questionName: question.name,
    questionTitle: title,
    records: records.length,
    model: result.saved?.model || '',
    plan: { summary: String(plan.summary || '').slice(0, 300), fields: planFields(plan) },
    blocks: digestBlocks(result.platformBlocks, { left }),
    ...(customFields.length ? { notAnalysed: customFields.slice(0, 12) } : {}),
    ...(result.problems?.length ? { problems: result.problems.slice(0, 5).map((p) => String(p).slice(0, 200)) } : {}),
    note: `Saved. The researcher sees it in Results, on the card of "${title || question.name}"; nothing in the survey or the page was changed. The numbers above were computed by the platform from ${records.length} response${records.length === 1 ? '' : 's'}: report only these.${moreNote(left.count, 'That card')}${customFields.length ? ` Not analysed here: ${customFields.slice(0, 12).join(', ')}. ${CODE_ONLY_ON_PAGE} Say so, and that "Regenerate" on that card adds them.` : ''}`,
  };
}

const sameSet = (a, b) => a.length === b.length && a.every((name) => b.includes(name));

/** Hard size of a panel's tables in a tool result: the loop cuts a result at 8,000 characters. */
const PANEL_HARD_CHARS = 6200;

/**
 * A panel as the model reads it. The parts shared by the panel come first, and the questions share
 * what is left; `left.count` says how many tables Results shows beyond these.
 */
function panelDigest(evaluated, left = { count: 0 }) {
  const sections = (evaluated.sections || []).map((s) => ({ name: s.name, title: s.title, ...(s.error ? { error: String(s.error).slice(0, 200) } : {}), blocks: s.blocks }));
  const groups = evaluated.groups?.length ? digestBlocks(evaluated.groups, { budget: 700, maxBlocks: 3, left }) : [];
  const together = evaluated.cross?.length ? digestBlocks(evaluated.cross, { budget: 1100, maxBlocks: 3, left }) : [];
  const scale = evaluated.scale?.blocks?.length ? digestBlocks(evaluated.scale.blocks, { budget: 700, maxBlocks: 2, left }) : [];
  const used = JSON.stringify([groups, together, scale]).length;
  const budget = Math.max(350, Math.floor((MAX_RESULT_CHARS - used) / Math.max(1, sections.length)));
  const questions = sections.map((s) => ({ ...s, blocks: digestBlocks(s.blocks.filter((b) => b.type !== 'coverage'), { budget, maxBlocks: 6, left }) }));
  // Many questions with wide tables: shorten the longest lists first, a question's first table (its comparison by group, when it has one) last.
  const size = () => JSON.stringify(questions).length + used;
  while (size() > PANEL_HARD_CHARS) {
    const longest = questions.reduce((best, q) => (q.blocks.length > (best?.blocks.length || 1) ? q : best), null);
    if (!longest) break;
    longest.blocks = longest.blocks.slice(0, -1);
    left.count += 1;
  }
  for (let i = questions.length - 1; i >= 0 && size() > PANEL_HARD_CHARS; i -= 1) {
    left.count += questions[i].blocks.length;
    questions[i].blocks = [];
  }
  return {
    ...(groups.length ? { groups } : {}),
    questions,
    ...(together.length ? { together } : {}),
    ...(scale.length ? { scale } : {}),
  };
}

/** Said when Results shows more tables than the result lists, so a table not listed is never reported as missing. */
const moreNote = (count, where) => (count > 0 ? ` ${where} shows ${count} more table${count === 1 ? '' : 's'} than listed here: never tell the researcher that something is missing from it only because it is not listed here.` : '');

/** What a saved panel compares by, in words the model can pass on. */
function comparisonNote(roles) {
  if (roles.groups.length) {
    return ` Compared by ${roles.groups.map((q) => `"${q.name}"`).join(', ')}: each other question's first table is its results per group.`;
  }
  if (roles.outcomes.length > 1) {
    return ' None of the picked questions is a group (a question that everyone answers with one of a few options, such as gender), so the questions are shown side by side and not split by one another. A panel takes its groups only from such questions: a field recorded inside a custom question cannot be one, so do not offer a panel grouped by such a field.';
  }
  return '';
}

/**
 * "Analysis panel" for picked questions.
 * @param {{ questionNames: string[], notes?: string }} args
 */
async function addAnalysisPanelOnView(env, ctx, projectId, args = {}, io = defaultIo(env, ctx), { zh = true } = {}) {
  const names = [...new Set((Array.isArray(args.questionNames) ? args.questionNames : [args.questionNames]).map((n) => String(n || '').trim()).filter(Boolean))];
  if (!names.length) throw fail('questionNames is required: the names of the questions to analyse together.', 'INVALID_TOOL_ARGUMENTS', { retryAction: 'repair_args' });
  if (names.length > PANEL_MAX_QUESTIONS) throw fail(`A panel takes at most ${PANEL_MAX_QUESTIONS} questions; ${names.length} were given.`, 'INVALID_TOOL_ARGUMENTS', { retryAction: 'repair_args' });
  const view = await io.loadView(projectId);
  if (view.surveyConfig?.spSite?.convertedFrom) {
    return {
      summary: 'Analysis panels are not offered for a page imported as it is',
      saved: false,
      notAvailable: true,
      note: `This study is a page imported as it is: the platform does not know its questions, and Results offers no analysis panel for it. Use ${GENERATE_ANALYSIS_TOOL} on one question at a time instead.`,
    };
  }
  const unknown = names.filter((name) => !view.questions.some((q) => q.name === name));
  if (unknown.length) {
    throw fail(`No question is named ${unknown.map((n) => `"${n}"`).join(', ')}. Questions of this survey: ${questionList(view.questions) || '(none)'}.`, 'QUESTION_NOT_FOUND', { retryAction: 'repair_args' });
  }
  if (!view.rows.length) {
    return {
      summary: 'No responses yet',
      saved: false,
      noAnswers: true,
      note: 'The study has no responses yet and no test fills yet, so a panel would be empty. Nothing was saved.',
    };
  }
  const htmlOf = pageHtmlFor(view, io);
  const saved = readSavedPanels(view.project);
  const settings = { questions: view.questions, rows: view.rows, site: false, pageHtmlOf: htmlOf, runner: noRunner, zh };
  const twin = saved.find((p) => sameSet(p.questions, names));
  if (twin) {
    const evaluated = await evaluatePanel(twin, settings);
    const twinLeft = { count: 0 };
    return {
      summary: 'A panel of these questions already exists',
      saved: false,
      alreadyExists: true,
      panelId: twin.id,
      questionNames: twin.questions,
      responses: view.rows.length,
      ...panelDigest(evaluated, twinLeft),
      note: `Results already shows a panel of exactly these questions; it was not changed and no second one was added. Its numbers are above: report from them.${comparisonNote(panelQuestions(twin, view.questions, view.rows))}${moreNote(twinLeft.count, 'The panel in Results')}`,
    };
  }
  if (saved.length >= PANEL_MAX_SAVED) {
    return {
      summary: `${PANEL_MAX_SAVED} panels are already saved`,
      saved: false,
      full: true,
      note: `Results keeps at most ${PANEL_MAX_SAVED} panels and all are used. Ask the researcher to remove one there ("Remove" on a panel), then try again. Nothing was saved.`,
    };
  }
  const state = { modelCalls: 0, codeAsked: false };
  const notes = String(args.notes || '').trim().slice(0, 2000);
  const made = await generatePanel({
    questions: view.questions,
    picked: names,
    rows: view.rows,
    site: false,
    ask: notes,
    pageHtmlOf: htmlOf,
    request: planOnlyRequest(io, projectId, state),
    runner: noRunner,
    // The researcher's own question is answered by the Assistant from the numbers below, not by model code.
    answer: async () => ({ ok: false, error: 'skipped' }),
    zh,
  });
  if (!made.ok) {
    const none = made.error === 'no answers' || (made.failed || []).every((f) => f.error === 'no answers');
    return {
      summary: none ? 'The picked questions have no answers yet' : 'The panel could not be made',
      saved: false,
      ...(none ? { noAnswers: true } : { failed: (made.failed || []).slice(0, 6) }),
      note: none
        ? 'None of the responses holds an answer to the picked questions. Nothing was saved.'
        : `None of the picked questions could be analysed (${String(made.error || 'failed').slice(0, 200)}). ${CODE_ONLY_ON_PAGE} Nothing was saved.`,
    };
  }
  const failed = (made.panel.failed || []).filter((f) => f.name !== PANEL_ASK);
  const panel = makePanel({ questions: made.panel.questions, ask: notes, analyses: made.panel.analyses, failed, model: made.panel.model });
  const evaluated = await evaluatePanel(panel, settings);
  let full = false;
  await io.changeMetadata(projectId, (metadata) => {
    const current = Array.isArray(metadata.resultsAiPanels) ? metadata.resultsAiPanels : [];
    if (current.length >= PANEL_MAX_SAVED) { full = true; return metadata; }
    return { ...metadata, resultsAiPanels: [panel, ...current].slice(0, PANEL_MAX_SAVED) };
  });
  if (full) {
    return { summary: `${PANEL_MAX_SAVED} panels are already saved`, saved: false, full: true, note: `Results keeps at most ${PANEL_MAX_SAVED} panels and all are used. Nothing was saved.` };
  }
  const roles = panelQuestions(panel, view.questions, view.rows);
  const left = { count: 0 };
  const digest = panelDigest(evaluated, left);
  return {
    summary: `Analysis panel saved (${panel.questions.length} question${panel.questions.length === 1 ? '' : 's'})`,
    saved: true,
    analysisSaved: true,
    panelId: panel.id,
    questionNames: panel.questions,
    ...(roles.groups.length ? { comparedBy: roles.groups.map((q) => q.name) } : {}),
    responses: view.rows.length,
    ...digest,
    ...(failed.length ? { failed: failed.slice(0, 6) } : {}),
    note: `Saved. The researcher sees the panel in Results, under "Analysis panel"; nothing in the survey or the page was changed. The numbers above were computed by the platform from ${view.rows.length} response${view.rows.length === 1 ? '' : 's'}: report only these, and answer what the researcher asked from them.${comparisonNote(roles)}${moreNote(left.count, 'The panel in Results')}${failed.length ? ` Not analysed: ${failed.map((f) => f.name).join(', ')}. ${CODE_ONLY_ON_PAGE}` : ''}`,
  };
}

/** What the Results page keeps: the questions with a saved analysis, and the saved panels (newest first). */
function savedOnResults(metadata) {
  const project = { metadata };
  return {
    analyses: Object.keys(readSavedAnalyses(project)),
    panels: readSavedPanels(project).map((panel) => ({
      panelId: panel.id,
      questionNames: panel.questions,
      ...(panel.ask ? { notes: String(panel.ask).slice(0, 160) } : {}),
    })),
  };
}

/**
 * "Remove" on a saved analysis or a saved panel. Exactly what is named is removed, or nothing:
 * a question without a saved analysis, or a set of questions no panel is made of, removes nothing
 * and returns what is saved, so the model can ask the researcher which one they mean.
 */
export async function removeAnalysisForProject(env, ctx, projectId, args = {}, io = defaultIo(env, ctx)) {
  const questionName = String(args.questionName || '').trim();
  const panelId = String(args.panelId || '').trim();
  const panelNames = [...new Set((Array.isArray(args.panelQuestionNames) ? args.panelQuestionNames : []).map((n) => String(n || '').trim()).filter(Boolean))];
  const wantsPanel = Boolean(panelId || panelNames.length);
  if (questionName && wantsPanel) {
    throw fail('Name one thing to remove per call: either questionName (a question\'s saved analysis) or a panel (panelQuestionNames or panelId).', 'INVALID_TOOL_ARGUMENTS', { retryAction: 'repair_args' });
  }
  const before = savedOnResults(await io.readMetadata(projectId));
  if (!questionName && !wantsPanel) {
    const none = !before.analyses.length && !before.panels.length;
    return {
      summary: 'Saved analyses listed',
      removed: false,
      listed: true,
      ...before,
      note: none
        ? 'The Results page keeps no saved analysis and no panel for this study. Nothing was removed.'
        : 'Nothing was removed. These are the saved analyses (by question name) and panels on the Results page. To remove one, call again with questionName, or with panelQuestionNames / panelId.',
    };
  }
  if (questionName) {
    if (!before.analyses.includes(questionName)) {
      return {
        summary: `${questionName}: no saved analysis`,
        removed: false,
        notFound: true,
        ...before,
        note: `No analysis is saved for a question named "${questionName}". Nothing was removed. Questions with a saved analysis: ${before.analyses.map((n) => `"${n}"`).join(', ') || '(none)'}. A panel is removed with panelQuestionNames or panelId.`,
      };
    }
    let gone = false;
    const metadata = await io.changeMetadata(projectId, (current) => {
      const analyses = { ...readSavedAnalyses({ metadata: current }) };
      if (!(questionName in analyses)) return current;
      delete analyses[questionName];
      gone = true;
      return { ...current, resultsAiAnalyses: analyses };
    });
    const after = savedOnResults(metadata);
    return {
      summary: gone ? `Analysis of ${questionName} removed` : `${questionName}: no saved analysis`,
      removed: gone,
      ...(gone ? { analysisRemoved: true, questionName } : { notFound: true }),
      left: { analyses: after.analyses.length, panels: after.panels.length },
      note: gone
        ? `Removed: the card of "${questionName}" in Results no longer shows a saved analysis. The responses, the survey and the page were not touched. It can be made again with ${GENERATE_ANALYSIS_TOOL}.`
        : 'It was no longer there (removed elsewhere meanwhile). Nothing was changed.',
    };
  }
  const matches = before.panels.filter((panel) => (panelId ? panel.panelId === panelId : sameSet(panel.questionNames, panelNames)));
  if (matches.length !== 1) {
    return {
      summary: matches.length ? 'More than one panel of these questions' : 'No saved panel of these questions',
      removed: false,
      notFound: !matches.length,
      ...before,
      note: matches.length
        ? 'More than one saved panel is made of exactly these questions. Nothing was removed. Pass panelId of the one to remove (ask the researcher which when it is not clear).'
        : `No saved panel ${panelId ? `has the id "${panelId}"` : 'is made of exactly these questions'}. Nothing was removed. The saved panels are listed above with their questions: pass all the questions of one panel and no others, or its panelId.`,
    };
  }
  const target = matches[0];
  let gone = false;
  const metadata = await io.changeMetadata(projectId, (current) => {
    const list = Array.isArray(current.resultsAiPanels) ? current.resultsAiPanels : [];
    const kept = list.filter((panel) => panel?.id !== target.panelId);
    if (kept.length === list.length) return current;
    gone = true;
    return { ...current, resultsAiPanels: kept };
  });
  const after = savedOnResults(metadata);
  const count = target.questionNames.length;
  return {
    summary: gone ? `Analysis panel removed (${count} question${count === 1 ? '' : 's'})` : 'No saved panel of these questions',
    removed: gone,
    ...(gone ? { analysisRemoved: true, panelId: target.panelId, questionNames: target.questionNames } : { notFound: true }),
    left: { analyses: after.analyses.length, panels: after.panels.length },
    note: gone
      ? `Removed: Results no longer shows the panel of ${target.questionNames.map((n) => `"${n}"`).join(', ')}. The responses, the survey and the page were not touched. A panel of the same questions can be made again with ${ADD_PANEL_TOOL}.`
      : 'It was no longer there (removed elsewhere meanwhile). Nothing was changed.',
  };
}

/** The tools, for the built-in Assistant and for MCP. `projectIdOf(args)` gives the study they act on. */
export function createResultsAnalysisTools({ env, ctx, projectIdOf, language = '', io = null }) {
  const zh = !/^en/i.test(String(language || ''));
  const scoped = (args) => {
    const projectId = projectIdOf(args);
    if (!projectId) throw Object.assign(new Error('projectId is required'), { status: 400 });
    return projectId;
  };
  return [
    {
      name: GENERATE_ANALYSIS_TOOL,
      description: GENERATE_ANALYSIS_DESCRIPTION,
      // Open to a run started from the Results tab (permission "ask"); kept out of the read-only modes by savesToResults.
      minPermission: 'ask',
      savesToResults: true,
      domain: 'results',
      executionMode: 'exclusive',
      parameters: GENERATE_ANALYSIS_PARAMETERS,
      execute: (args) => generateQuestionAnalysisForProject(env, ctx, scoped(args), args, { ...defaultIo(env, ctx), ...(io || {}) }),
    },
    {
      name: ADD_PANEL_TOOL,
      description: ADD_PANEL_DESCRIPTION,
      minPermission: 'ask',
      savesToResults: true,
      domain: 'results',
      executionMode: 'exclusive',
      parameters: ADD_PANEL_PARAMETERS,
      execute: (args) => addAnalysisPanelForProject(env, ctx, scoped(args), args, { ...defaultIo(env, ctx), ...(io || {}) }, { zh }),
    },
    {
      name: REMOVE_ANALYSIS_TOOL,
      description: REMOVE_ANALYSIS_DESCRIPTION,
      minPermission: 'ask',
      savesToResults: true,
      domain: 'results',
      executionMode: 'exclusive',
      parameters: REMOVE_ANALYSIS_PARAMETERS,
      execute: (args) => removeAnalysisForProject(env, ctx, scoped(args), args, { ...defaultIo(env, ctx), ...(io || {}) }),
    },
  ];
}

/**
 * "Generate analysis" for one question (on the test fills while there are no responses yet).
 * @param {object} ctx { accessToken, userId, serviceRole }
 * @param {{ questionName: string, notes?: string, regenerate?: boolean }} args
 */
export async function generateQuestionAnalysisForProject(env, ctx, projectId, args = {}, io = defaultIo(env, ctx)) {
  const seen = { testFills: 0 };
  return withStudyNotes(await generateQuestionAnalysisOnView(env, ctx, projectId, args, testFillIo(io, seen)), seen, io, projectId);
}

/** "Analysis panel" for picked questions (on the test fills while there are no responses yet). */
export async function addAnalysisPanelForProject(env, ctx, projectId, args = {}, io = defaultIo(env, ctx), options = {}) {
  const seen = { testFills: 0 };
  return withStudyNotes(await addAnalysisPanelOnView(env, ctx, projectId, args, testFillIo(io, seen), options), seen, io, projectId);
}
