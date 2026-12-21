import { readAllResponsePages, responseCursorFilter } from '../../src/lib/responsePagination.js';
import { classifyRowFailure, responseIdsQuery, responseListQuery } from '../../src/lib/responsePageLoader.js';
import { CONTRACT_KEY, isMissingRpc, restoreResponseContracts, rowsFromSlimResult } from '../../src/lib/slimResponses.js';
import { createStringPool, shareStrings } from '../../src/lib/sharedStrings.js';
import { recordedRevisionSelection, recordedSurveyConfig, revisionVersionLabels, rowInVersions, togetherVersions } from '../../src/lib/recordedSurvey.js';
import { mergeVersionRows } from '../../src/lib/mergedVersions.js';
/**
 * Survey response list / export / light summary for Agent + MCP.
 */

import { supabaseRest } from '../supabaseUserClient.mjs';
import { loadOwned } from './projectLifecycle.mjs';
import { buildResponsesWideCsv, flattenQuestions, qualityFlags } from '../results/wideExport.mjs';
import {
  buildResultsExportBundle,
  buildManifest,
  buildQuestionLongCsv,
  buildQuestionSummaryCsv,
} from '../../src/lib/questionSummaryExport.js';
import { createAnalysisScope, toToolFilters } from '../../src/lib/analysisScope.js';
import { isTestFill, rowIsResult } from '../../src/lib/practiceRows.js';
import { studySavesProgress } from '../../src/lib/participantServices.js';
import { recordedDigest } from './recordedDigest.mjs';
import { linkSameScreenMedia, storedResponseRow } from '../../src/lib/sameScreenMedia.js';
import { buildDatasetPackageFiles, datasetFolderName, readDatasetMeta } from '../../src/lib/datasetPackage.js';
import {
  computeResultsOverview,
  computeResultsQuestion,
} from '../../src/lib/resultsWorkbench.js';

const LIST_DEFAULT_LIMIT = 100;
const EXPORT_MAX = 5000;
const DISPLAY_ONLY_TYPES = new Set(['expression', 'image', 'html', 'mediadisplay']);

function draftConfig(row) {
  return row.survey_config_draft ?? row.survey_config ?? {};
}

function requireKnownRevision(rows, revision) {
  const known = (id) => rows.some((r) => (r.survey_metadata?.survey_revision || 'historical_unknown') === id);
  const asked = togetherVersions(revision) || (revision ? [revision] : []);
  if (!asked.every(known)) {
    throw Object.assign(new Error('Requested survey revision was not found in these responses.'), { status: 400, code: 'UNKNOWN_SURVEY_REVISION' });
  }
}

/**
 * The questions and the rows for the version asked for. One version: its
 * recorded questions (the newest version's when none is named, unless
 * `keepUnset`). surveyRevision "all_versions", or "versions:<id>,<id>" for some
 * of them: those versions together, by the rule in mergedVersions.js (same
 * answer format = one question).
 */
function versionView(all, draft, opts, { keepUnset = false } = {}) {
  requireKnownRevision(all, opts.surveyRevision);
  if (togetherVersions(opts.surveyRevision)) {
    const labels = revisionVersionLabels(all);
    const merged = mergeVersionRows(all.filter((row) => !isTestFill(row) && rowInVersions(row, opts.surveyRevision)), draft, {
      nameOf: (id) => (id === 'historical_unknown' ? 'earlier' : labels[id] || String(id).slice(-6)),
    });
    return { surveyConfig: merged.config, rows: [...merged.rows, ...all.filter(isTestFill)] };
  }
  if (!keepUnset) opts.surveyRevision = recordedRevisionSelection(all, opts.surveyRevision);
  return { surveyConfig: recordedSurveyConfig(all, draft, opts.surveyRevision), rows: all };
}

const RECORDED_ROWS_LIMIT = 20000;

/**
 * What the study's page recorded along the way (lists, eye tracking, marks, files), counted: see
 * recordedDigest.mjs. null when the page keeps no such records or none exist. `tests`: the test fills'.
 * Called only after the study's owner was checked. Never throws: the summary does not depend on it.
 */
export async function loadRecordedDigest(env, projectId, surveyConfig, { tests = false } = {}) {
  if (!studySavesProgress(surveyConfig)) return null;
  try {
    const read = (table, select, order, limit) => supabaseRest(env, {
      path: `/rest/v1/${table}`,
      serviceRole: true,
      query: `?project_id=eq.${encodeURIComponent(projectId)}&select=${select}&order=${order}&limit=${limit}`,
    });
    const [progress, records] = await Promise.all([
      read('participant_progress', 'participant_id,is_test,created_at,updated_at,completed_at', 'updated_at.desc', 5000),
      read('participant_records', 'id,participant_id,list,item,recorded_at,created_at', 'id.asc', RECORDED_ROWS_LIMIT),
    ]);
    const list = (rows) => (Array.isArray(rows) ? rows : []);
    const digest = recordedDigest({ progress: list(progress), records: list(records) }, { tests });
    if (digest && list(records).length >= RECORDED_ROWS_LIMIT) digest.truncated = true;
    return digest;
  } catch {
    return null;
  }
}

export function parseResultsQuery(raw = {}) {
  const scope = createAnalysisScope(raw);
  return {
    ...toToolFilters(scope),
    view: ['overview', 'question'].includes(raw.view) ? raw.view : (raw.questionName ? 'question' : 'overview'),
    catalogOffset: Math.max(Number(raw.catalogOffset) || 0, 0),
    catalogLimit: Math.min(Math.max(Number(raw.catalogLimit) || 12, 1), 50),
    includeAnswers: Boolean(raw.includeAnswers),
    limit: Math.min(Math.max(Number(raw.limit) || LIST_DEFAULT_LIMIT, 1), EXPORT_MAX),
    offset: Math.max(Number(raw.offset) || 0, 0),
  };
}

function parseFilters(raw = {}) {
  return parseResultsQuery(raw);
}

function rowTimestamp(row) {
  return row.created_at || row.survey_metadata?.completion_time || null;
}

function filterRows(rows, filters, surveyConfig) {
  const scope = createAnalysisScope({
    ...filters,
    includePractice: filters.dataSource === 'practice' ? true : filters.includePractice,
  });
  let out = Array.isArray(rows) ? [...rows] : [];
  if (filters.surveyRevision) out = out.filter((r) => rowInVersions(r, filters.surveyRevision));
  if (scope.dataSource === 'practice') {
    out = out.filter((r) => r.survey_metadata?.practice_mode);
  } else {
    out = out.filter((r) => rowIsResult(r, scope.includePractice));
  }
  if (filters.sessionId) {
    out = out.filter((r) => r.survey_metadata?.session_id === filters.sessionId);
  }
  if (filters.dateFrom || filters.dateTo) {
    out = out.filter((r) => {
      const ts = rowTimestamp(r);
      if (!ts) return scope.untimedPolicy === 'include';
      const start = filters.dateFrom ? new Date(`${filters.dateFrom}T00:00:00`).getTime() : -Infinity;
      let end = Infinity;
      if (filters.dateTo) {
        const nextDay = new Date(`${filters.dateTo}T00:00:00`);
        nextDay.setDate(nextDay.getDate() + 1);
        end = nextDay.getTime();
      }
      return new Date(ts).getTime() >= start && new Date(ts).getTime() < end;
    });
  }
  if (filters.excludeFlagged && surveyConfig) {
    out = out.filter((r) => qualityFlags(r, recordedSurveyConfig([r], surveyConfig), out).length === 0);
  }
  return out;
}

function metaSummary(meta = {}) {
  return {
    completion_code: meta.completion_code || null,
    session_id: meta.session_id || null,
    attempt_index: meta.attempt_index ?? null,
    practice_mode: Boolean(meta.practice_mode),
    practice_question: meta.practice_question || null,
    practice_reason: meta.practice_reason || null,
    survey_revision: meta.survey_revision || null,
    timing_total_seconds: meta.timing?.total_seconds ?? null,
    browser_id: meta.browser_id || null,
  };
}

function answerQuestionCount(responses) {
  if (!responses || typeof responses !== 'object') return 0;
  return Object.keys(responses).filter((k) => {
    const v = responses[k];
    if (v == null || v === '') return false;
    if (typeof v === 'object' && !Array.isArray(v) && 'answer' in v) {
      return v.answer != null && v.answer !== '';
    }
    return true;
  }).length;
}

function hasAnswer(qData) {
  if (qData == null || qData === '') return false;
  if (typeof qData === 'object' && !Array.isArray(qData)) {
    if (Array.isArray(qData.trials) && qData.trials.length) {
      return qData.trials.some((t) => t?.answer != null && t.answer !== '');
    }
    if ('answer' in qData) return qData.answer != null && qData.answer !== '';
  }
  return true;
}

// Rows are read in batches of about this much text, a few batches at a time,
// so that what is being parsed at any moment stays small next to a Worker's
// 128 MB, and a large study does not take one round trip to the database per
// batch one after the other (measured on production: 60 round trips in a row
// took 40 s; the database itself answers all of them in 3 s).
const READ_TARGET_CHARS = 2_000_000;
const READ_FIRST_ROWS = 8;
const READ_MAX_ROWS = 200;
const READ_PARALLEL = 4;
const KEY_PAGE = 1000;

/**
 * Every response row of a project, newest first.
 * With `maxRows`, loading stops at maxRows + 1 rows (413 TOO_MANY_RESPONSES);
 * with `maxBytes`, it stops once the rows read so far exceed that many bytes of
 * JSON (413 PAYLOAD_TOO_LARGE). Nothing partial is ever returned.
 *
 * Without limits (analysis, lists, exports) a study must fit in a Worker's
 * memory whole, and a study with many rounds per response does not when it is
 * read as one piece of JSON (measured on a real one: 511 responses, 230 KB
 * each, 118 MB). So the ids are listed first, the rows are then read in small
 * batches, a few at a time, and two things are kept once instead of once per
 * occurrence: the questions recorded with a response (once per version, as the
 * Results page reads them) and every long text, which is mostly the addresses
 * of the images shown (sharedStrings.js). The rows are the same as plain rows.
 */
export async function fetchAllResponses(env, projectId, { maxRows = 0, maxBytes = 0, timing = null } = {}) {
  if (!maxRows && !maxBytes) return fetchAllResponsesShared(env, projectId, timing);
  let bytesRead = 0;
  return readAllResponsePages(async (offset, after) => {
    const pageSize = maxRows ? Math.min(1000, maxRows + 1 - offset) : 1000;
    const page = await supabaseRest(env, {
      path: '/rest/v1/survey_responses',
      serviceRole: true,
      query: `?project_id=eq.${encodeURIComponent(projectId)}&select=*&order=created_at.desc.nullslast,id.desc&limit=${Math.max(pageSize, 1)}${after ? `&or=${encodeURIComponent(`(${responseCursorFilter(after)})`)}` : ''}`,
      // At least room for the empty last page ("[]").
      ...(maxBytes ? { maxBodyBytes: Math.max(maxBytes - bytesRead, 2), onBodyBytes: (n) => { bytesRead += n; } } : {}),
    });
    if (maxRows && Array.isArray(page) && offset + page.length > maxRows) {
      throw Object.assign(new Error(`More than ${maxRows} responses.`), { status: 413, code: 'TOO_MANY_RESPONSES', maxRows });
    }
    return page;
  }, maxRows ? { maxRows } : undefined);
}

/** Id and time of every response of the project, newest first: a few dozen bytes a row. */
async function listResponseKeys(env, projectId) {
  return readAllResponsePages((offset, after) => supabaseRest(env, {
    path: '/rest/v1/survey_responses',
    serviceRole: true,
    query: responseListQuery(projectId, { select: 'id,created_at', after, limit: KEY_PAGE }),
  }));
}

/**
 * `timing`, when given, is filled with how long the read waited for the database (the
 * admin's project check shows it). On the server the clock only moves while waiting, so
 * these are waiting times, not computing times.
 */
async function fetchAllResponsesShared(env, projectId, timing = null) {
  const started = Date.now();
  const requestMs = [];
  const keys = await listResponseKeys(env, projectId);
  const keysMs = Date.now() - started;
  if (!keys.length) return [];
  const pool = createStringPool();
  const contracts = {}; // slim rows: recorded questions by key
  const contractByText = new Map(); // plain rows: recorded questions by their JSON text
  const byId = new Map();
  let slim = true;

  const readPlain = async (ids) => {
    const rows = await supabaseRest(env, {
      path: '/rest/v1/survey_responses',
      serviceRole: true,
      query: responseIdsQuery(projectId, ids, '*'),
    });
    for (const row of rows || []) {
      const contract = row?.survey_metadata?.[CONTRACT_KEY];
      if (!contract || typeof contract !== 'object') continue;
      const text = JSON.stringify(contract);
      if (!contractByText.has(text)) contractByText.set(text, contract);
      row.survey_metadata[CONTRACT_KEY] = contractByText.get(text);
    }
    return rows || [];
  };

  const readSlim = async (ids) => {
    const result = await supabaseRest(env, {
      path: '/rest/v1/rpc/survey_response_rows',
      method: 'POST',
      serviceRole: true,
      body: { p_project_id: projectId, p_ids: ids.map(String), p_known_contracts: Object.keys(contracts) },
    });
    const rows = rowsFromSlimResult(result);
    for (const [key, contract] of Object.entries(result?.contracts || {})) {
      if (!(key in contracts)) contracts[key] = contract;
    }
    return restoreResponseContracts(rows, contracts);
  };

  /** Reads these rows, keeps them by id, and returns how many characters of text they hold. */
  const readBatch = async (ids) => {
    let rows;
    const asked = Date.now();
    try {
      rows = slim ? await readSlim(ids) : await readPlain(ids);
      requestMs.push(Date.now() - asked);
    } catch (err) {
      if (slim && isMissingRpc(err)) {
        slim = false;
        return readBatch(ids);
      }
      // One row too large or broken for the database to send: find it, and say so.
      if (ids.length === 1) {
        throw Object.assign(new Error(`A response could not be read (${classifyRowFailure(err)}). No partial results were used.`), {
          status: 500,
          code: 'RESPONSES_UNREADABLE',
        });
      }
      const mid = Math.ceil(ids.length / 2);
      return (await readBatch(ids.slice(0, mid))) + (await readBatch(ids.slice(mid)));
    }
    const chars = shareStrings(rows, pool);
    for (const row of rows) byId.set(String(row.id), row);
    return chars;
  };

  const ids = keys.map((key) => key.id);
  const first = ids.slice(0, READ_FIRST_ROWS);
  const perRow = Math.max((await readBatch(first)) / first.length, 1);
  const size = Math.min(READ_MAX_ROWS, Math.max(4, Math.floor(READ_TARGET_CHARS / perRow)));
  const batches = [];
  for (let i = first.length; i < ids.length; i += size) batches.push(ids.slice(i, i + size));
  let next = 0;
  const firstMs = Date.now() - started - keysMs;
  await Promise.all(Array.from({ length: Math.min(READ_PARALLEL, batches.length) }, async () => {
    while (next < batches.length) {
      const batch = batches[next];
      next += 1;
      // eslint-disable-next-line no-await-in-loop
      await readBatch(batch);
    }
  }));

  // Never present a set with a hole in it as the study.
  const rows = [];
  for (const id of ids) {
    const row = byId.get(String(id));
    if (!row) throw new Error('Responses changed while loading. Refresh to load a consistent result set.');
    rows.push(row);
  }
  if (timing && typeof timing === 'object') {
    const sorted = [...requestMs].sort((a, b) => a - b);
    Object.assign(timing, {
      rows: rows.length,
      totalMs: Date.now() - started,
      listIdsMs: keysMs,
      firstRequestMs: firstMs,
      rowRequests: requestMs.length,
      rowsPerRequest: size,
      atOnce: Math.min(READ_PARALLEL, batches.length),
      requestMs: { min: sorted[0], median: sorted[Math.floor(sorted.length / 2)], max: sorted[sorted.length - 1] },
      slim,
    });
  }
  return rows;
}

async function fetchSiliconResponses(env, projectId, runId) {
  if (!runId) {
    throw Object.assign(new Error('siliconRunId is required when dataSource is silicon.'), {
      status: 400,
      code: 'SILICON_RUN_REQUIRED',
    });
  }
  const runs = await supabaseRest(env, {
    path: '/rest/v1/silicon_runs',
    serviceRole: true,
    query: `?id=eq.${encodeURIComponent(runId)}&project_id=eq.${encodeURIComponent(projectId)}&select=id,project_id&limit=1`,
  });
  if (!Array.isArray(runs) || !runs.length) {
    throw Object.assign(new Error('Silicon run was not found for this project.'), {
      status: 404,
      code: 'SILICON_RUN_NOT_FOUND',
    });
  }
  const rows = await readAllResponsePages((offset, after) => supabaseRest(env, {
    path: '/rest/v1/silicon_responses',
    serviceRole: true,
    query: `?run_id=eq.${encodeURIComponent(runId)}&project_id=eq.${encodeURIComponent(projectId)}&select=*&order=created_at.desc.nullslast,id.desc&limit=1000${after ? `&or=${encodeURIComponent(`(${responseCursorFilter(after)})`)}` : ''}`,
  }));
  return (rows || []).map((row) => ({
    ...row,
    source: 'silicon',
    survey_metadata: {
      ...(row.survey_metadata || {}),
      silicon_run_id: runId,
    },
  }));
}

async function loadScopedResponses(env, projectId, opts, ctx = null) {
  if (opts.dataSource === 'silicon') return fetchSiliconResponses(env, projectId, opts.siliconRunId);
  return fetchAllResponses(env, projectId, { timing: ctx?.readTiming || null });
}

/**
 * What the Results page shows for a study in its default view: the questions
 * of the version looked at and the response rows the filters leave (real
 * answers of the newest version unless `filters` say otherwise). The AI
 * analyses of the Assistant are written from exactly these.
 */
export async function loadResultsView(env, ctx, projectId, filters = {}) {
  const project = await loadOwned(env, { ...ctx, projectId });
  const opts = parseFilters({ ...filters, projectId, limit: EXPORT_MAX });
  const all = await loadScopedResponses(env, projectId, opts, ctx);
  const { surveyConfig, rows: versionRows } = versionView(all, draftConfig(project), opts);
  if (filters.excludeFlagged === undefined && typeof surveyConfig?.excludeFlaggedFromAnalysis === 'boolean') {
    opts.excludeFlagged = surveyConfig.excludeFlaggedFromAnalysis;
  }
  const rows = filterRows(linkSameScreenMedia(versionRows, surveyConfig), opts, surveyConfig);
  if (rows.length > EXPORT_MAX) {
    throw Object.assign(
      new Error(`Too many responses (${rows.length}; max ${EXPORT_MAX}).`),
      { status: 400, code: 'RESULTS_TOO_LARGE' },
    );
  }
  const questions = flattenQuestions(surveyConfig).filter((q) => q?.name && !DISPLAY_ONLY_TYPES.has(q.type));
  return { project, surveyConfig, questions, rows, surveyRevision: opts.surveyRevision || null };
}

function toFullRow(row) {
  return {
    id: row.id,
    project_id: row.project_id,
    participant_id: row.participant_id,
    created_at: row.created_at,
    responses: row.responses || {},
    displayed_images: row.displayed_images || null,
    survey_metadata: row.survey_metadata || {},
  };
}

/**
 * List response summaries for an owned project.
 */
export async function listResponses(env, ctx, projectId, filters = {}) {
  const project = await loadOwned(env, { ...ctx, projectId });
  const opts = parseFilters(filters);
  const surveyConfig = draftConfig(project);
  const all = await loadScopedResponses(env, projectId, opts, ctx);
  requireKnownRevision(all, opts.surveyRevision);
  const filtered = filterRows(all, opts, surveyConfig);
  const slice = filtered.slice(opts.offset, opts.offset + opts.limit);

  return {
    success: true,
    projectId,
    total: filtered.length,
    offset: opts.offset,
    limit: opts.limit,
    hasMore: opts.offset + slice.length < filtered.length,
    filters: toToolFilters(opts),
    responses: slice.map((row) => {
      const base = {
        id: row.id,
        project_id: row.project_id,
        participant_id: row.participant_id,
        created_at: row.created_at,
        survey_metadata: metaSummary(row.survey_metadata || {}),
        answer_question_count: answerQuestionCount(row.responses),
      };
      if (opts.includeAnswers) {
        base.responses = row.responses || {};
        base.displayed_images = row.displayed_images || null;
      }
      return base;
    }),
  };
}

/**
 * Export responses as JSON and/or wide CSV.
 */
export async function exportResponses(env, ctx, projectId, filters = {}) {
  const project = await loadOwned(env, { ...ctx, projectId });
  const opts = parseFilters({
    ...filters,
    limit: filters.limit != null ? filters.limit : EXPORT_MAX,
  });
  const format = String(filters.format || 'json').toLowerCase();
  if (!['json', 'wide_csv', 'both', 'long_csv', 'summary_csv', 'analysis_bundle', 'dataset_package'].includes(format)) {
    throw Object.assign(new Error('format must be json, wide_csv, both, long_csv, summary_csv, analysis_bundle, or dataset_package'), { status: 400 });
  }

  const all = await loadScopedResponses(env, projectId, opts, ctx);
  const { surveyConfig, rows: versionRows } = versionView(all, draftConfig(project), opts, { keepUnset: format === 'json' });
  // Questions answered on the same screen as an image question get that image (analysis only).
  const analysed = linkSameScreenMedia(versionRows, surveyConfig);
  const filtered = filterRows(analysed, opts, surveyConfig);
  if (filtered.length > EXPORT_MAX) {
    throw Object.assign(
      new Error(`Too many responses (${filtered.length}). Narrow filters (max ${EXPORT_MAX}).`),
      { status: 400, code: 'EXPORT_TOO_LARGE' },
    );
  }

  const allQuestions = flattenQuestions(surveyConfig)
    .filter((q) => q?.name && !DISPLAY_ONLY_TYPES.has(q.type));
  const questions = filters.questionName
    ? allQuestions.filter((q) => q.name === filters.questionName)
    : allQuestions;
  if (filters.questionName && !questions.length) {
    throw Object.assign(new Error(`Question not found: ${filters.questionName}`), { status: 404 });
  }
  const result = {
    kind: 'results',
    success: true,
    projectId,
    format,
    n: filtered.length,
    scope: toToolFilters({ ...opts, projectId, surveyRevision: opts.surveyRevision }),
    surveyRevision: opts.surveyRevision || null,
    availableRevisions: [...new Set(all.map((r) => r.survey_metadata?.survey_revision || 'historical_unknown'))],
    download: {
      format,
      available: true,
      filename: null,
    },
    note: 'Typed Skill exports use the frozen question contract. File bodies are for download, not for model context.',
  };

  if (format === 'json' || format === 'both') {
    result.responses = filtered.map((row) => toFullRow(storedResponseRow(row)));
  }
  if (format === 'wide_csv' || format === 'both') {
    result.wideCsv = buildResponsesWideCsv(filtered, questions, surveyConfig);
    result.wideCsvFilename = `responses_wide_${projectId}_${new Date().toISOString().slice(0, 10)}.csv`;
  }
  if (format === 'dataset_package') {
    // The same citable package as Results → Export, with the dataset details
    // saved from that form (title, authors, license, DOI, anonymisation).
    // Stimulus image files are never bundled here; the manifest lists them.
    const meta = readDatasetMeta(project);
    const files = buildDatasetPackageFiles({
      meta,
      project,
      surveyConfig,
      questions,
      filteredResponses: filtered,
      dateFilteredResponses: filterRows(analysed, { ...opts, excludeFlagged: false }, surveyConfig),
      filters: {
        date_from: opts.dateFrom,
        date_to: opts.dateTo,
        session_id: opts.sessionId,
        include_practice: opts.includePractice,
        exclude_flagged: opts.excludeFlagged,
        survey_revision: opts.surveyRevision,
      },
      excludeFlagged: opts.excludeFlagged,
      siteConverted: Boolean(surveyConfig?.spSite?.convertedFrom),
    });
    result.datasetPackage = { folder: datasetFolderName(meta, project), files };
    result.note = 'Write every file under `folder/` (or into one ZIP). Fill the dataset details once in Results → Export → Citable dataset package; they are reused here.';
  }
  if (['long_csv', 'summary_csv', 'analysis_bundle'].includes(format)) {
    const analyses = questions.map((question) => ({
      question,
      longCsv: buildQuestionLongCsv(question, filtered, surveyConfig),
      summaryCsv: buildQuestionSummaryCsv(question, filtered),
    }));
    if (format === 'long_csv') {
      if (analyses.length === 1) {
        result.longCsv = analyses[0].longCsv;
        result.longCsvFilename = `${analyses[0].question.name}__long.csv`;
      } else {
        result.longCsvFiles = analyses.map(({ question, longCsv }) => ({
          questionName: question.name,
          filename: `${question.name}__long.csv`,
          content: longCsv,
        }));
        result.note = 'Question types have different native long schemas, so multi-question long_csv returns one file per question. Pass questionName for a single CSV.';
      }
    } else if (format === 'summary_csv') {
      if (analyses.length === 1) {
        result.summaryCsv = analyses[0].summaryCsv;
        result.summaryCsvFilename = `${analyses[0].question.name}__summary.csv`;
      } else {
        result.summaryCsvFiles = analyses.map(({ question, summaryCsv }) => ({
          questionName: question.name,
          filename: `${question.name}__summary.csv`,
          content: summaryCsv,
        }));
        result.note = 'Multi-question summary_csv returns one native-format file per question. Pass questionName for a single CSV.';
      }
    } else {
      const manifestFilters = {
        date_from: opts.dateFrom,
        date_to: opts.dateTo,
        session_id: opts.sessionId,
        include_practice: opts.includePractice,
        exclude_flagged: opts.excludeFlagged,
        survey_revision: opts.surveyRevision,
      };
      const files = buildResultsExportBundle({
        project, surveyConfig, questions, filteredResponses: filtered,
        dateFilteredResponses: filterRows(analysed, { ...opts, excludeFlagged: false }, surveyConfig),
        filters: manifestFilters, excludeFlagged: opts.excludeFlagged,
        wideCsv: buildResponsesWideCsv(filtered, questions, surveyConfig),
      });
      const manifest = JSON.parse(files.find((file) => file.path === 'manifest.json').content);
      result.analysisBundle = { manifest, files };
    }
  }
  return result;
}

/**
 * Light summary for quick inspection (not full Admin Results Analysis).
 */
export async function summarizeResponses(env, ctx, projectId, filters = {}) {
  const project = await loadOwned(env, { ...ctx, projectId });
  const opts = parseFilters({ ...filters, projectId, limit: EXPORT_MAX });
  const all = await loadScopedResponses(env, projectId, opts, ctx);
  const { surveyConfig, rows: versionRows } = versionView(all, draftConfig(project), opts);
  if (all.length > EXPORT_MAX) {
    throw Object.assign(
      new Error(`Too many responses (${all.length}). Narrow by date or questionName (max ${EXPORT_MAX}); statistics were not truncated or sampled.`),
      { status: 400, code: 'RESULTS_TOO_LARGE' },
    );
  }

  const payload = opts.view === 'question' || opts.questionName
    ? computeResultsQuestion({
      scope: { ...opts, projectId, surveyRevision: opts.surveyRevision },
      rows: linkSameScreenMedia(versionRows, surveyConfig),
      surveyConfig,
    })
    : computeResultsOverview({
      scope: { ...opts, projectId, surveyRevision: opts.surveyRevision },
      rows: versionRows,
      surveyConfig,
    });
  payload.catalogOffset = opts.catalogOffset;
  payload.catalogLimit = opts.catalogLimit;
  payload.projectName = project.name;
  payload.surveyRevision = payload.scope?.surveyRevision || opts.surveyRevision || null;
  payload.availableRevisions = [...new Set(all.map((r) => r.survey_metadata?.survey_revision || 'historical_unknown'))];
  payload.n_total = all.length;
  payload.n_practice = payload.counts?.nPractice ?? 0;
  payload.n_in_export = payload.counts?.nIncluded ?? 0;
  payload.n_flagged = payload.counts?.nFlagged ?? 0;
  payload.flag_counts = payload.quality?.flagCounts || {};
  payload.filters = toToolFilters(payload.scope || opts);
  payload.questions = (payload.catalog || []).map((item) => ({
    name: item.name,
    type: item.type,
    n_answered: item.nAnswered,
    method: item.method,
    family: item.family,
    summary_rows: payload.question?.questionName === item.name ? (payload.question.metrics || []) : undefined,
  }));
  payload.note = 'Platform-computed metrics. Do not invent statistics. Use view=question for full rows.';
  const testFills = all.filter(isTestFill).length;
  if (testFills) payload.n_test_fills = testFills;
  if (!filters.questionName && opts.dataSource !== 'silicon' && !filters.skipRecorded) {
    const recorded = await loadRecordedDigest(env, projectId, draftConfig(project), { tests: opts.dataSource === 'practice' });
    if (recorded) { payload.recorded = recorded; payload.note = `${payload.note} ${recorded.note}`; }
  }
  // No responses yet but test fills: the Results page shows those as a preview, so the summary does too.
  if (testFills && !filters.dataSource && !payload.n_in_export && opts.dataSource !== 'practice') {
    const preview = await summarizeResponses(env, ctx, projectId, { ...filters, dataSource: 'practice' });
    const recordedNote = preview.recorded?.note ? ` ${preview.recorded.note}` : '';
    preview.n_test_fills = testFills;
    preview.showing = 'test_fills';
    preview.note = `No responses yet. These numbers are from ${testFills} test fill(s) made through the link on the platform's sample pictures: the Results page shows them as a preview of the analysis (question cards, AI analyses, analysis panels, eye-tracking attention maps). They are not responses and are never counted or downloaded, but their data is real: the Results page draws it now (an analysis panel shows this test fill's own eye-tracking points on the pictures, for example), and real responses will be analysed the same way. Tell the researcher what the test fill already shows on the Results page; do not say there is nothing to see, and do not make uploading images a condition for seeing the analysis. ${payload.note}${recordedNote}`;
    return preview;
  }
  return payload;
}

/**
 * Delete one response row for an owned project.
 */
export async function deleteResponse(env, ctx, projectId, body = {}) {
  await loadOwned(env, { ...ctx, projectId });
  const responseId = body.responseId ?? body.id;
  if (responseId == null || responseId === '') {
    throw Object.assign(new Error('responseId is required'), { status: 400 });
  }
  const rows = await supabaseRest(env, {
    path: '/rest/v1/survey_responses',
    serviceRole: true,
    query: `?id=eq.${encodeURIComponent(String(responseId))}&project_id=eq.${encodeURIComponent(projectId)}&select=id`,
  });
  if (!Array.isArray(rows) || !rows.length) {
    throw Object.assign(new Error('Response not found for this project'), { status: 404 });
  }
  await supabaseRest(env, {
    path: '/rest/v1/survey_responses',
    method: 'DELETE',
    serviceRole: true,
    query: `?id=eq.${encodeURIComponent(String(responseId))}&project_id=eq.${encodeURIComponent(projectId)}`,
  });
  return { success: true, projectId, responseId: String(responseId), deleted: true };
}
