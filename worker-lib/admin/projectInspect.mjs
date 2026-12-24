/**
 * Read-only admin tools for finding bugs other users hit:
 *  - findProblems: recent projects with signs of trouble across the platform
 *    (failed Assistant runs, failed walk-through checks, published studies with
 *    no responses, recent bug feedback).
 *  - inspectProject: one project of any user, one part at a time (overview,
 *    content, page, media, responses, assistant).
 * Platform admins only (the MCP server checks before calling). Nothing here
 * writes to a project; every call leaves one audit_events row.
 * Replies stay small: long texts are cut, lists paged.
 */

import { supabaseRest } from '../supabaseUserClient.mjs';
import { isWalkFixRequest } from '../agent/runtime/taskIntent.mjs';
import { checkSiteHtml, flatElements, siteMatchLevel } from '../../src/lib/spSiteCore.js';

const DAY_MS = 86400000;
const clip = (text, max) => {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};
const int = (value, fallback, min, max) => Math.min(max, Math.max(min, Math.floor(Number(value) || fallback)));
const fail = (message, status = 400, code = 'BAD_REQUEST') => Object.assign(new Error(message), { status, code });
const inList = (ids) => `in.(${ids.map((id) => `"${String(id).replace(/["\\]/g, '')}"`).join(',')})`;
const SAFE_ID = /^[A-Za-z0-9_.:-]{1,128}$/;

async function rest(env, path, query) {
  const rows = await supabaseRest(env, { path: `/rest/v1/${path}`, serviceRole: true, query });
  return Array.isArray(rows) ? rows : [];
}

// Supabase answers at most 1000 rows per request; read on in pages up to `max`.
const PAGE_ROWS = 1000;
async function restAll(env, path, query, max) {
  const out = [];
  for (let offset = 0; offset < max; offset += PAGE_ROWS) {
    // eslint-disable-next-line no-await-in-loop
    const page = await rest(env, path, `${query}&limit=${Math.min(PAGE_ROWS, max - offset)}&offset=${offset}`);
    out.push(...page);
    if (page.length < Math.min(PAGE_ROWS, max - offset)) break;
  }
  return out;
}

/** Reads rows whose `column` is in `ids`, in batches (URLs stay short), each paged up to `max` rows. */
async function restIn(env, path, column, ids, rest_ = '', batch = 80, max = 20000) {
  const out = [];
  const unique = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < unique.length; i += batch) {
    // eslint-disable-next-line no-await-in-loop
    out.push(...await restAll(env, path, `?${column}=${encodeURIComponent(inList(unique.slice(i, i + batch)))}${rest_}`, max));
  }
  return out;
}

/** One audit row per admin read; never blocks the reply. */
export async function logAdminRead(env, adminId, { projectId = null, tool, part = null, extra = {} } = {}) {
  try {
    await supabaseRest(env, {
      path: '/rest/v1/audit_events',
      method: 'POST',
      serviceRole: true,
      prefer: 'return=minimal',
      body: { user_id: adminId, project_id: projectId, action: 'admin.read', resource_type: tool, resource_id: part, metadata: extra },
    });
  } catch { /* the audit table may be missing; the read still goes ahead */ }
}

// Messages Studio's walk-through check sends to the Assistant when a page cannot be finished (one list, kept with the intent check).
export const isWalkCheckMessage = (text) => isWalkFixRequest(text);

/** Real study responses vs practice rows and test fills (see src/lib/practiceRows.js). */
function countResponses(rows, sinceIso) {
  const out = { real: 0, recent: 0, practice: 0, testFills: 0, lastAt: null };
  rows.forEach((row) => {
    if (row.practice_mode === true) {
      if (row.practice_reason === 'preview_media_library') out.testFills += 1;
      else out.practice += 1;
      return;
    }
    out.real += 1;
    if (sinceIso && String(row.created_at) >= sinceIso) out.recent += 1;
    if (!out.lastAt || String(row.created_at) > out.lastAt) out.lastAt = row.created_at;
  });
  return out;
}

const RESPONSE_LIGHT = '&select=id,project_id,created_at,survey_metadata->practice_mode,survey_metadata->practice_reason,survey_metadata->survey_revision&order=id.asc';

/**
 * Platform-wide scan for projects where something seems to have gone wrong.
 * Only signs, never conclusions: inspect a project before saying it has a bug.
 */
export async function findProblems(env, args = {}) {
  const days = int(args.days, 14, 1, 90);
  const limit = int(args.limit, 20, 1, 100);
  const now = Date.now();
  // hours (1-72) narrows the window below one day (the hourly watch).
  const hours = args.hours != null ? int(args.hours, 1, 1, 72) : null;
  const since = new Date(now - (hours ? hours * 3600000 : days * DAY_MS)).toISOString();
  const sinceQ = encodeURIComponent(since);

  const [runs, feedback, updated] = await Promise.all([
    restAll(env, 'ai_runs', `?created_at=gte.${sinceQ}&select=id,session_id,project_id,user_id,status,assistant_mode,model,error_summary,created_at,finished_at&order=created_at.desc,id.desc`, 5000),
    rest(env, 'site_feedback', `?created_at=gte.${sinceQ}&select=id,created_at,category,status,message,page_url&order=created_at.desc&limit=30`).catch(() => null),
    rest(env, 'projects', `?updated_at=gte.${sinceQ}&select=id,user_id,name,created_at,updated_at,draft_updated_at,release_managed,published_version,published_at&order=updated_at.desc&limit=300`),
  ]);

  // Walk-through failures: the automatic or one-click fix request Studio sends to the Assistant.
  const sessionIds = [...new Set(runs.map((r) => r.session_id))];
  const userMessages = sessionIds.length
    ? await restIn(env, 'ai_session_events', 'session_id', sessionIds, `&type=eq.user.message&created_at=gte.${sinceQ}&select=id,session_id,run_id,created_at,payload->content&order=id.asc`, 60, 5000)
    : [];
  // Runs that wrote a page: a short chat answer and a page written from nothing are different waits.
  const pageWrites = sessionIds.length
    ? await restIn(env, 'ai_session_events', 'session_id', sessionIds, `&type=eq.tool.call&payload->>name=eq.sp_scheme_write_page&created_at=gte.${sinceQ}&select=run_id&order=id.asc`, 60, 5000).catch(() => null)
    : [];
  const wroteAPage = pageWrites ? new Set(pageWrites.map((e) => e.run_id)) : null;
  const projectOfRun = new Map(runs.map((r) => [r.id, r.project_id]));
  const projectOfSession = new Map(runs.map((r) => [r.session_id, r.project_id]));
  const walkFails = new Map();
  userMessages.forEach((m) => {
    if (!isWalkCheckMessage(m.content)) return;
    const pid = projectOfRun.get(m.run_id) || projectOfSession.get(m.session_id);
    if (!pid) return;
    const list = walkFails.get(pid) || [];
    list.push(clip(m.content, 160));
    walkFails.set(pid, list);
  });

  const failedByProject = new Map();
  const byStatus = {};
  runs.forEach((r) => {
    byStatus[r.status] = (byStatus[r.status] || 0) + 1;
    if (r.status !== 'failed' || !r.project_id) return;
    const list = failedByProject.get(r.project_id) || [];
    list.push(r);
    failedByProject.set(r.project_id, list);
  });

  const known = new Map(updated.map((p) => [p.id, p]));
  const extraIds = [...failedByProject.keys(), ...walkFails.keys()].filter((id) => !known.has(id));
  if (extraIds.length) {
    (await restIn(env, 'projects', 'id', extraIds, '&select=id,user_id,name,created_at,updated_at,draft_updated_at,release_managed,published_version,published_at'))
      .forEach((p) => known.set(p.id, p));
  }
  const projects = [...known.values()];
  const responseRows = await restIn(env, 'survey_responses', 'project_id', projects.map((p) => p.id), RESPONSE_LIGHT, 60);
  const rowsByProject = new Map();
  responseRows.forEach((row) => {
    const list = rowsByProject.get(row.project_id) || [];
    list.push(row);
    rowsByProject.set(row.project_id, list);
  });

  const flagged = projects.map((p) => {
    const counts = countResponses(rowsByProject.get(p.id) || [], since);
    const flags = [];
    let score = 0;
    const failed = failedByProject.get(p.id) || [];
    if (failed.length) {
      score += 3 * failed.length;
      flags.push(`${failed.length} failed Assistant run(s); last error: ${clip(failed[0].error_summary || '(none recorded)', 200)}`);
    }
    const walks = walkFails.get(p.id) || [];
    if (walks.length) {
      score += 2 * walks.length;
      flags.push(`walk-through check found a page that cannot be finished ${walks.length} time(s); last: ${walks[walks.length - 1]}`);
    }
    const publishedAt = p.published_at ? Date.parse(p.published_at) : null;
    if (publishedAt && now - publishedAt > 2 * DAY_MS && counts.real === 0) {
      score += 2;
      flags.push(`published ${Math.round((now - publishedAt) / DAY_MS)} days ago, 0 real responses${counts.testFills ? ` (${counts.testFills} test fills)` : ''}`);
    }
    if (p.release_managed && p.published_at && p.draft_updated_at && p.draft_updated_at > p.published_at && counts.recent > 0) {
      score += 1;
      flags.push('draft changed after the last publish while responses keep coming: participants still get the published version');
    }
    return {
      score,
      projectId: p.id,
      name: clip(p.name, 80),
      owner: p.user_id,
      updatedAt: p.updated_at,
      publishedVersion: p.published_version ?? null,
      responses: { real: counts.real, inWindow: counts.recent, testFills: counts.testFills, lastAt: counts.lastAt },
      flags,
    };
  }).filter((p) => p.flags.length);
  flagged.sort((a, b) => b.score - a.score || String(b.updatedAt).localeCompare(String(a.updatedAt)));

  return {
    window: hours ? { hours, since } : { days, since },
    assistantRuns: {
      total: runs.length,
      byStatus,
      timesByDay: runTimesByDay(runs, wroteAPage).slice(0, 60),
      failed: runs.filter((r) => r.status === 'failed').slice(0, 10).map((r) => ({
        runId: r.id,
        projectId: r.project_id,
        mode: r.assistant_mode,
        model: r.model,
        at: r.created_at,
        error: clip(r.error_summary || '', 240),
      })),
    },
    projectsChecked: projects.length,
    projectsWithSigns: flagged.length,
    projects: flagged.slice(0, limit).map(({ score, ...rest_ }) => rest_),
    feedback: feedback == null ? { unavailable: true } : feedback.map((f) => ({
      id: f.id,
      at: f.created_at,
      category: f.category,
      status: f.status,
      page: clip(f.page_url, 120),
      message: clip(f.message, 400),
    })),
    note: 'Signs only. Checked: projects updated in the window plus any with failed runs. Partial (unsubmitted) answers are not stored, so drop-outs cannot be seen. Next: admin_project_inspect with a projectId.',
  };
}

// ── One project ──────────────────────────────────────────────────────────────

function folderOf(entry, prefix) {
  if (!entry || typeof entry !== 'object') return '';
  if (typeof entry.logicalFolder === 'string') return entry.logicalFolder.replace(/^\/+|\/+$/g, '');
  if (entry.folder != null && String(entry.folder).trim()) return String(entry.folder).replace(/^\/+|\/+$/g, '');
  const key = String(entry.key || '');
  const rel = prefix && key.startsWith(prefix) ? key.slice(prefix.length) : '';
  const parts = rel.split('/').filter(Boolean);
  return parts.length > 1 ? parts.slice(0, -1).join('/') : '';
}

function mediaSummary(pool, prefix) {
  const byFolder = {};
  (Array.isArray(pool) ? pool : []).forEach((entry) => {
    const folder = folderOf(entry, prefix) || '(root)';
    byFolder[folder] = (byFolder[folder] || 0) + 1;
  });
  return { total: Array.isArray(pool) ? pool.length : 0, byFolder };
}

/** Folders the page asks for by literal name: SPSite.getMedia('x') / SPSite.draw('x', n). */
function askedFolders(html) {
  const out = new Set();
  const re = /SPSite\s*\.\s*(?:getMedia|draw)\s*\(\s*(['"`])([^'"`]*)\1/g;
  let m;
  while ((m = re.exec(String(html || '')))) out.add(m[2]);
  return [...out];
}

function servedOf(row) {
  const published = Boolean(row.release_managed && row.survey_config_published);
  return {
    published,
    config: published ? row.survey_config_published : (row.survey_config_draft ?? row.survey_config ?? {}),
    pool: published ? (row.published_media?.preloadedImages || []) : (row.preloaded_images || []),
  };
}

function configSummary(config, pool, prefix) {
  const questions = flatElements(config?.pages || []).map(({ element }) => element).filter((el) => el?.name);
  const out = {
    title: clip(config?.title, 120),
    pages: (config?.pages || []).length,
    questions: questions.slice(0, 60).map((q) => ({ name: q.name, type: q.type })),
    ...(questions.length > 60 ? { moreQuestions: questions.length - 60 } : {}),
  };
  const site = config?.spSite;
  if (site?.html) {
    const { errors, warnings } = checkSiteHtml(site.html, questions.map((q) => q.name), { allowedHosts: site.allowedHosts || [] });
    const media = mediaSummary(pool, prefix);
    const asked = askedFolders(site.html);
    out.page = {
      htmlChars: String(site.html).length,
      match: siteMatchLevel(config).level,
      ...(site.convertedFrom ? { convertedFrom: site.convertedFrom } : {}),
      linkedFolders: site.mediaFolders || [],
      asksFolders: asked,
      emptyAskedFolders: asked.filter((f) => !Object.entries(media.byFolder).some(([k, n]) => n && (k === (f || '(root)') || k.startsWith(`${f}/`)))),
      errors: errors.map((e) => clip(e, 300)),
      warnings: warnings.map((w) => clip(w, 300)),
    };
  } else if (config?.spScheme) {
    out.spSchemePackage = true;
  }
  return out;
}

const PROJECT_LIGHT = 'id,user_id,name,description,template_id,created_at,updated_at,draft_updated_at,release_managed,published_version,published_at,metadata';

async function loadProject(env, projectId, full = true) {
  if (!SAFE_ID.test(String(projectId || ''))) throw fail('projectId is required.', 400, 'INVALID_PROJECT_ID');
  const rows = await rest(env, 'projects', `?id=eq.${encodeURIComponent(projectId)}&select=${full ? '*' : PROJECT_LIGHT}&limit=1`);
  if (!rows[0]) throw fail('Project not found.', 404, 'PROJECT_NOT_FOUND');
  return rows[0];
}

async function ownerEmail(env, userId) {
  try {
    const user = await supabaseRest(env, { path: `/auth/v1/admin/users/${encodeURIComponent(userId)}`, serviceRole: true });
    return user?.email || null;
  } catch {
    return null;
  }
}

function runLine(r) {
  return {
    runId: r.id,
    status: r.status,
    mode: r.assistant_mode,
    model: r.model,
    at: r.created_at,
    ...(runSeconds(r) != null ? { seconds: runSeconds(r) } : {}),
    ...(r.error_summary ? { error: clip(r.error_summary, 300) } : {}),
  };
}

// How long a run took from the request to its end, in whole seconds (null while it has no end).
function runSeconds(r) {
  const from = Date.parse(r?.created_at || '');
  const to = Date.parse(r?.finished_at || '');
  return Number.isFinite(from) && Number.isFinite(to) && to >= from ? Math.round((to - from) / 1000) : null;
}

/**
 * How long Assistant runs took, by day (UTC) and mode: what a person waited for one request,
 * from sending it to the end of the run (page writing, repair rounds and saving included).
 * Failed and cancelled runs are left out; the newest day comes first.
 */
export function runTimesByDay(runs, wroteAPage = null) {
  const groups = new Map();
  (Array.isArray(runs) ? runs : []).forEach((r) => {
    const seconds = runSeconds(r);
    if (seconds == null || ['failed', 'cancelled', 'voided', 'discarded'].includes(r.status)) return;
    const key = `${String(r.created_at).slice(0, 10)}|${r.assistant_mode || ''}`;
    const group = groups.get(key) || { all: [], wrote: [] };
    group.all.push(seconds);
    if (wroteAPage?.has(r.id)) group.wrote.push(seconds);
    groups.set(key, group);
  });
  const at = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * share) - 1))];
  const line = (list) => {
    const sorted = list.slice().sort((a, b) => a - b);
    return { runs: sorted.length, medianSeconds: at(sorted, 0.5), p90Seconds: at(sorted, 0.9), longestSeconds: sorted[sorted.length - 1], over3min: sorted.filter((v) => v > 180).length };
  };
  return [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([key, group]) => {
    const [day, mode] = key.split('|');
    return {
      day, mode, ...line(group.all),
      // Only the runs in which the page writer was called (a chat answer takes seconds, a page does not).
      ...(wroteAPage && group.wrote.length ? { pageWrites: line(group.wrote) } : {}),
    };
  });
}

async function overview(env, row) {
  const prefix = `${row.user_id}/${row.id}/`;
  const served = servedOf(row);
  const draft = row.survey_config_draft ?? row.survey_config ?? {};
  const [email, versions, responseRows, runs] = await Promise.all([
    ownerEmail(env, row.user_id),
    rest(env, 'project_config_versions', `?project_id=eq.${encodeURIComponent(row.id)}&select=version,published_at,change_summary&order=version.desc&limit=5`).catch(() => []),
    restAll(env, 'survey_responses', `?project_id=eq.${encodeURIComponent(row.id)}${RESPONSE_LIGHT}`, 50000),
    rest(env, 'ai_runs', `?project_id=eq.${encodeURIComponent(row.id)}&select=id,session_id,status,assistant_mode,model,error_summary,created_at&order=created_at.desc&limit=200`),
  ]);
  const counts = countResponses(responseRows, null);
  const revisions = {};
  responseRows.forEach((r) => { if (r.practice_mode !== true) revisions[r.survey_revision || 'unknown'] = (revisions[r.survey_revision || 'unknown'] || 0) + 1; });
  const byStatus = {};
  runs.forEach((r) => { byStatus[r.status] = (byStatus[r.status] || 0) + 1; });

  const servedSummary = configSummary(served.config, served.pool, prefix);
  const draftSummary = served.published ? configSummary(draft, row.preloaded_images || [], prefix) : null;
  const sameAsServed = !served.published
    || (JSON.stringify(draft.pages || []) === JSON.stringify(served.config?.pages || [])
      && String(draft.spSite?.html || '') === String(served.config?.spSite?.html || ''));

  const flags = [];
  if (servedSummary.page?.errors?.length) flags.push('the page participants get fails the platform\'s page check (see served.page.errors)');
  if (servedSummary.page?.emptyAskedFolders?.length) flags.push(`the page asks for folder(s) with no files: ${servedSummary.page.emptyAskedFolders.join(', ')}`);
  if (!served.published && servedSummary.page && !(row.preloaded_images || []).length) flags.push('empty media library: participants get the platform sample pictures (test fills)');
  if (!sameAsServed) flags.push('draft differs from the published version');
  if (byStatus.failed) flags.push(`${byStatus.failed} failed Assistant run(s)`);
  if (row.published_at && counts.real === 0) flags.push('published, 0 real responses');

  return {
    project: {
      id: row.id,
      name: row.name,
      owner: { id: row.user_id, email },
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      draftUpdatedAt: row.draft_updated_at,
      templateId: row.template_id || null,
      releaseManaged: Boolean(row.release_managed),
      publishedVersion: row.published_version ?? null,
      publishedAt: row.published_at || null,
    },
    versions,
    served: { what: served.published ? `published version ${row.published_version ?? '?'}` : 'draft (no release management)', ...servedSummary, media: mediaSummary(served.pool, prefix) },
    ...(draftSummary && !sameAsServed ? { draft: { ...draftSummary, media: mediaSummary(row.preloaded_images, prefix) } } : {}),
    responses: { ...counts, byRevision: revisions },
    assistant: {
      runs: runs.length,
      byStatus,
      latest: runs.slice(0, 5).map(runLine),
    },
    flags,
    parts: 'More with part: content (questions/settings), page (page HTML), media, responses (results summary; list:true for rows), assistant (runs; runId for one run\'s log).',
  };
}

function contentPart(row, args) {
  const served = servedOf(row);
  const which = args.which === 'published' ? 'published' : 'draft';
  const config = which === 'published' ? (served.published ? served.config : null) : (row.survey_config_draft ?? row.survey_config ?? {});
  if (!config) return { which, none: 'This project has no published version.' };
  const { pages = [], spSite, ...settings } = config;
  const offset = int(args.offset, 0, 0, 10000);
  const limit = int(args.limit, 10, 1, 50);
  const out = {
    which,
    settings: JSON.parse(JSON.stringify(settings, (k, v) => (typeof v === 'string' && v.length > 2000 ? clip(v, 2000) : v))),
    ...(spSite ? { spSite: { ...spSite, html: `[${String(spSite.html || '').length} chars: use part page]` } } : {}),
    totalPages: pages.length,
    offset,
    pages: pages.slice(offset, offset + limit),
  };
  if (offset + limit < pages.length) out.next = `More: offset ${offset + limit}.`;
  return out;
}

function pagePart(row, args) {
  const served = servedOf(row);
  const which = args.which === 'published' ? 'published' : 'draft';
  const config = which === 'published' ? (served.published ? served.config : null) : (row.survey_config_draft ?? row.survey_config ?? {});
  const html = String(config?.spSite?.html || '');
  if (!html) return { which, none: which === 'published' && !served.published ? 'No published version.' : 'This version has no uploaded page.' };
  const offset = int(args.offset, 0, 0, 10_000_000);
  const limit = int(args.limit, 40000, 1000, 50000);
  return {
    which,
    totalChars: html.length,
    offset,
    html: html.slice(offset, offset + limit),
    ...(offset + limit < html.length ? { next: `More: offset ${offset + limit}.` } : {}),
  };
}

/**
 * The pages this study had before its current one (kept each time the server replaced the page):
 * the list, or one of them with its HTML in chunks (name from the list).
 */
async function pageHistoryPart(env, row, args) {
  // Loaded here: this file is also read by browser tests (isWalkCheckMessage), which have no storage client.
  const { listPageHistory, readPageHistory } = await import('../agent/pageHistory.mjs');
  if (args.name) {
    const kept = await readPageHistory(env, row.id, String(args.name));
    if (!kept) return { none: 'No kept page with this name.' };
    const html = String(kept.html || '');
    const offset = int(args.offset, 0, 0, 10_000_000);
    const limit = int(args.limit, 40000, 1000, 50000);
    return {
      name: String(args.name),
      writtenBy: kept.writtenBy,
      savedAt: kept.savedAt,
      replacedAt: kept.replacedAt,
      replacedBy: kept.replacedBy,
      totalChars: html.length,
      offset,
      html: html.slice(offset, offset + limit),
      ...(offset + limit < html.length ? { next: `More: offset ${offset + limit}.` } : {}),
    };
  }
  const { configured, pages } = await listPageHistory(env, row.id);
  const current = (row.survey_config_draft ?? row.survey_config ?? {}).spSite || null;
  return {
    current: current?.html ? { writtenBy: current.writtenBy === 'assistant' ? 'assistant' : 'upload', savedAt: current.importedAt || null, chars: String(current.html).length } : null,
    lastWriter: row.last_writer || null,
    kept: pages,
    note: configured
      ? 'Newest first. Each entry is a page that was replaced: writtenBy = who had written it, replacedBy = what wrote the page after it, replacedAt = when. Kept from 2026-12-23 on, for pages replaced on the server (AI page writer, upload, import); 20 per study. One page: name.'
      : 'Storage is not configured on this server, so no pages are kept.',
  };
}

function mediaPart(row, args) {
  const prefix = `${row.user_id}/${row.id}/`;
  const served = servedOf(row);
  const which = args.which === 'published' && served.published ? 'published' : 'draft';
  const pool = which === 'published' ? served.pool : (row.preloaded_images || []);
  const offset = int(args.offset, 0, 0, 100000);
  const limit = int(args.limit, 100, 1, 300);
  return {
    which,
    ...mediaSummary(pool, prefix),
    offset,
    files: pool.slice(offset, offset + limit).map((e) => (typeof e === 'string'
      ? { name: e.split('/').pop() }
      : { name: e.name || String(e.url || e.key || '').split('?')[0].split('/').pop(), folder: folderOf(e, prefix) || '' })),
    ...(offset + limit < pool.length ? { next: `More: offset ${offset + limit}.` } : {}),
  };
}

async function assistantPart(env, row, args) {
  if (!args.runId) {
    const limit = int(args.limit, 10, 1, 50);
    const runs = await rest(env, 'ai_runs', `?project_id=eq.${encodeURIComponent(row.id)}&select=id,session_id,status,assistant_mode,model,error_summary,created_at,finished_at&order=created_at.desc&limit=${limit}`);
    return { runs: runs.map(runLine), next: 'One run\'s steps: part assistant with runId.' };
  }
  if (!SAFE_ID.test(String(args.runId))) throw fail('runId is not valid.');
  const [run] = await rest(env, 'ai_runs', `?id=eq.${encodeURIComponent(args.runId)}&project_id=eq.${encodeURIComponent(row.id)}&select=id,session_id,status,assistant_mode,model,error_summary,created_at,finished_at&limit=1`);
  if (!run) throw fail('Run not found for this project.', 404, 'RUN_NOT_FOUND');
  const types = ['user.message', 'steering.message', 'assistant.message', 'tool.call', 'tool.result', 'tool.outcome.unknown', 'error', 'run.status', 'step.end'];
  // By session first: events are indexed by (session_id, seq).
  const events = await rest(env, 'ai_session_events', `?session_id=eq.${encodeURIComponent(run.session_id)}&run_id=eq.${encodeURIComponent(run.id)}&type=${encodeURIComponent(inList(types))}&select=seq,type,payload,created_at&order=seq.asc&limit=400`);
  const textMax = int(args.textMax, 600, 100, 4000);
  const steps = events.map((e) => {
    const p = e.payload || {};
    const base = { seq: e.seq, type: e.type };
    if (e.type === 'user.message' || e.type === 'steering.message') {
      const text = p.content || p.message || '';
      return { ...base, text: clip(text, textMax), ...(isWalkCheckMessage(text) ? { walkCheck: true } : {}) };
    }
    if (e.type === 'assistant.message') return { ...base, text: clip(p.content, textMax) };
    if (e.type === 'tool.call') return { ...base, tool: p.name, ...(p.argumentOrigin === 'platform' ? { by: 'platform' } : {}) };
    if (e.type === 'tool.result' || e.type === 'tool.outcome.unknown') {
      // What a check found (the page writer's problems, an import's problems): without them a run that
      // "did not pass the platform check" cannot be told from any other, and nobody can say which check it was.
      const found = Array.isArray(p.result?.problems) ? p.result.problems.slice(0, 10).map((x) => clip(x?.message || (typeof x === 'string' ? x : JSON.stringify(x)), 500)) : [];
      return {
        ...base, tool: p.name, ok: p.ok !== false, summary: clip(p.summary || p.result?.error || '', 300),
        ...(found.length ? { problems: found } : {}),
        ...(p.result?.saved === false ? { saved: false } : {}),
      };
    }
    if (e.type === 'step.end') return p.reason && p.reason !== 'tool_calls' ? { ...base, reason: p.reason, ...(p.said ? { said: clip(p.said, 300) } : {}) } : null;
    if (e.type === 'run.status') return { ...base, status: p.status, ...(p.error ? { error: clip(p.error, 300) } : {}) };
    return { ...base, text: clip(p.message || p.error || JSON.stringify(p), 300) };
  }).filter(Boolean);
  return { run: { ...runLine(run), finishedAt: run.finished_at }, steps, ...(events.length >= 400 ? { note: 'Only the first 400 events.' } : {}) };
}

/**
 * One part of one project. Responses go through the owner's own read handlers
 * (the results the owner sees), loaded for the owner's id after the admin check.
 */
export async function inspectProject(env, args = {}, { summarize, list, compactSummary, serverPlace = null } = {}) {
  const part = args.part || 'overview';
  const light = part === 'assistant' || part === 'responses';
  const row = await loadProject(env, args.projectId, !light);
  if (part === 'overview') return overview(env, row);
  if (part === 'content') return contentPart(row, args);
  if (part === 'page') return pagePart(row, args);
  if (part === 'media') return mediaPart(row, args);
  if (part === 'pageHistory') return pageHistoryPart(env, row, args);
  if (part === 'assistant') return assistantPart(env, row, args);
  if (part === 'responses') {
    // How long the read of the responses waited for the database, for the admin only.
    const readTiming = {};
    const startedAt = Date.now();
    const ownerCtx = { userId: row.user_id, serviceRole: true, readTiming };
    const timed = (out) => ({ ...out, readTiming: { ...readTiming, wholeCallMs: Date.now() - startedAt, serverPlace } });
    if (args.list) {
      const out = await list(env, ownerCtx, row.id, {
        limit: int(args.limit, 5, 1, 50),
        offset: int(args.offset, 0, 0, 100000),
        includeAnswers: args.includeAnswers === true,
      });
      return timed(out);
    }
    const filters = args.questionName ? { questionName: String(args.questionName), view: 'question' } : {};
    return timed(compactSummary(await summarize(env, ownerCtx, row.id, filters), {}));
  }
  throw fail('part must be overview, content, page, media, responses or assistant.');
}

/** Every account (id, email, created_at) through the Auth admin API, page by page. */
async function listAccounts(env, max = 20000) {
  const out = [];
  const perPage = 1000;
  for (let page = 1; out.length < max; page += 1) {
    // eslint-disable-next-line no-await-in-loop
    const reply = await supabaseRest(env, { path: '/auth/v1/admin/users', serviceRole: true, query: `?page=${page}&per_page=${perPage}` });
    const users = Array.isArray(reply?.users) ? reply.users : (Array.isArray(reply) ? reply : []);
    users.forEach((u) => out.push({ id: u.id, email: u.email || null, createdAt: u.created_at || null }));
    if (users.length < perPage) break;
  }
  return out;
}

/**
 * Who used the platform in the last N days, one entry per account: new sign-ups,
 * projects created or published, real responses and test fills received, Assistant
 * runs. Reads whole tables for the window (no "latest 300 projects" cap), so a
 * busy admin or template account cannot push other users out. Platform admins are
 * left out unless includeAdmins; `exclude` leaves out more accounts by user id,
 * an id prefix (8+ characters) or email. Counts only: no answers, no page content.
 */
export async function userActivity(env, args = {}) {
  const days = int(args.days, 1, 1, 30);
  const since = new Date(Date.now() - days * DAY_MS).toISOString();
  const sinceQ = encodeURIComponent(since);
  const excludeList = (Array.isArray(args.exclude) ? args.exclude : [])
    .map((v) => String(v || '').trim().toLowerCase())
    .filter((v) => v.includes('@') || v.length >= 8);

  const [accounts, admins, newProjects, runs, responses, publishes] = await Promise.all([
    listAccounts(env),
    rest(env, 'admins', '?select=user_id'),
    restAll(env, 'projects', `?created_at=gte.${sinceQ}&select=id,user_id,name,created_at,published_version&order=created_at.desc`, 20000),
    restAll(env, 'ai_runs', `?created_at=gte.${sinceQ}&select=project_id,user_id,status,created_at&order=created_at.desc`, 20000),
    restAll(env, 'survey_responses', `?created_at=gte.${sinceQ}&select=project_id,created_at,survey_metadata->practice_mode,survey_metadata->practice_reason&order=created_at.desc`, 50000),
    restAll(env, 'project_config_versions', `?published_at=gte.${sinceQ}&select=project_id,published_by,published_at&order=published_at.desc`, 20000).catch(() => []),
  ]);

  const adminIds = new Set(admins.map((a) => a.user_id));
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const isExcluded = (userId) => {
    if (!userId) return true;
    if (!args.includeAdmins && adminIds.has(userId)) return true;
    const email = String(accountById.get(userId)?.email || '').toLowerCase();
    return excludeList.some((v) => (v.includes('@') ? v === email : String(userId).toLowerCase().startsWith(v)));
  };

  // Owner and name of every project touched in the window.
  const projectInfo = new Map(newProjects.map((p) => [p.id, p]));
  const missing = [...new Set([...runs, ...responses, ...publishes].map((r) => r.project_id))].filter((id) => id && !projectInfo.has(id));
  if (missing.length) {
    (await restIn(env, 'projects', 'id', missing, '&select=id,user_id,name,created_at,published_version'))
      .forEach((p) => projectInfo.set(p.id, p));
  }

  const users = new Map();
  const userEntry = (userId) => {
    if (!users.has(userId)) {
      const acct = accountById.get(userId) || {};
      users.set(userId, {
        userId,
        email: acct.email || null,
        signedUpAt: acct.createdAt || null,
        newSignUp: Boolean(acct.createdAt && acct.createdAt >= since),
        projects: new Map(),
      });
    }
    return users.get(userId);
  };
  const projectEntry = (projectId) => {
    const p = projectInfo.get(projectId);
    if (!p || isExcluded(p.user_id)) return null;
    const user = userEntry(p.user_id);
    if (!user.projects.has(projectId)) {
      user.projects.set(projectId, {
        projectId,
        name: clip(p.name, 80),
        createdInWindow: Boolean(p.created_at && p.created_at >= since),
        publishedVersion: p.published_version ?? null,
        publishedInWindow: 0,
        realResponses: 0,
        testFills: 0,
        practice: 0,
        lastResponseAt: null,
        aiRuns: 0,
        aiFailed: 0,
      });
    }
    return user.projects.get(projectId);
  };

  accounts.forEach((a) => { if (a.createdAt && a.createdAt >= since && !isExcluded(a.id)) userEntry(a.id); });
  newProjects.forEach((p) => projectEntry(p.id));
  publishes.forEach((v) => { const e = projectEntry(v.project_id); if (e) e.publishedInWindow += 1; });
  responses.forEach((r) => {
    const e = projectEntry(r.project_id);
    if (!e) return;
    if (r.practice_mode === true) {
      if (r.practice_reason === 'preview_media_library') e.testFills += 1;
      else e.practice += 1;
      return;
    }
    e.realResponses += 1;
    if (!e.lastResponseAt || String(r.created_at) > e.lastResponseAt) e.lastResponseAt = r.created_at;
  });
  let runsNoProject = 0;
  runs.forEach((r) => {
    const e = r.project_id ? projectEntry(r.project_id) : null;
    if (e) {
      e.aiRuns += 1;
      if (r.status === 'failed') e.aiFailed += 1;
    } else if (!r.project_id && !isExcluded(r.user_id)) {
      runsNoProject += 1;
      userEntry(r.user_id);
    }
  });

  const list = [...users.values()].map((u) => ({ ...u, projects: [...u.projects.values()] }))
    .sort((a, b) => (b.newSignUp - a.newSignUp) || (b.projects.length - a.projects.length) || String(b.signedUpAt).localeCompare(String(a.signedUpAt)));
  const sum = (key) => list.reduce((n, u) => n + u.projects.reduce((m, p) => m + p[key], 0), 0);
  const excludedRuns = runs.filter((r) => {
    const owner = r.project_id ? projectInfo.get(r.project_id)?.user_id : r.user_id;
    return isExcluded(owner);
  }).length;

  return {
    window: { days, since },
    totals: {
      activeUsers: list.length,
      newSignUps: list.filter((u) => u.newSignUp).length,
      newProjects: list.reduce((n, u) => n + u.projects.filter((p) => p.createdInWindow).length, 0),
      publishes: sum('publishedInWindow'),
      realResponses: sum('realResponses'),
      testFills: sum('testFills'),
      aiRuns: sum('aiRuns') + runsNoProject,
      aiFailed: sum('aiFailed'),
    },
    leftOut: {
      admins: args.includeAdmins ? 0 : adminIds.size,
      exclude: excludeList.length,
      aiRunsOfLeftOutAccounts: excludedRuns,
      allAiRuns: runs.length,
    },
    users: list,
    note: 'Counts only, no answers. Partial (unsubmitted) answers are not stored. Next: admin_project_inspect with a projectId.',
  };
}

// ── Hourly watch ─────────────────────────────────────────────────────────────

/**
 * admin_watch: the cheap first call of the hourly check. Only what needs a look:
 * failed Assistant runs and walk-through failures of other users' projects,
 * other users' pages that changed in the window (with a short-lived link to
 * the draft page, so a script can walk it without the page passing through the
 * chat) and new site feedback. quiet: true when there is nothing.
 * @param {{ hours?: number, exclude?: string[] }} args
 * @param {{ pageLink: (projectId: string) => Promise<string> }} deps
 */
export async function watchProblems(env, args = {}, { pageLink }) {
  const hours = int(args.hours, 1, 1, 72);
  const since = new Date(Date.now() - hours * 3600000).toISOString();
  const sinceQ = encodeURIComponent(since);
  const excludeList = (Array.isArray(args.exclude) ? args.exclude : [])
    .map((v) => String(v || '').trim().toLowerCase())
    .filter((v) => v.length >= 8 && !v.includes('@'));
  const [problems, admins, changed] = await Promise.all([
    findProblems(env, { hours, limit: 100 }),
    rest(env, 'admins', '?select=user_id'),
    rest(env, 'projects', `?draft_updated_at=gte.${sinceQ}&select=id,user_id,name,draft_updated_at,release_managed,published_version,writtenBy:survey_config_draft->spSite->>writtenBy,hasPage:survey_config_draft->spSite->>id&order=draft_updated_at.desc&limit=50`),
  ]);
  const adminIds = new Set(admins.map((a) => a.user_id));
  const theirs = (userId) => Boolean(userId) && !adminIds.has(userId)
    && !excludeList.some((v) => String(userId).toLowerCase().startsWith(v));
  const short = (id) => String(id || '').slice(0, 8);

  const attention = problems.projects
    .filter((p) => theirs(p.owner))
    .map((p) => ({ projectId: p.projectId, name: p.name, owner: short(p.owner), why: p.flags.filter((f) => /failed Assistant|walk-through/.test(f)) }))
    .filter((p) => p.why.length);
  const pages = [];
  for (const p of changed.filter((row) => theirs(row.user_id) && row.hasPage)) {
    // eslint-disable-next-line no-await-in-loop
    pages.push({ projectId: p.id, name: clip(p.name, 80), owner: short(p.user_id), draftUpdatedAt: p.draft_updated_at, published: p.published_version || 0, writtenBy: p.writtenBy || null, pageUrl: await pageLink(p.id) });
  }
  const runs = problems.assistantRuns;
  const feedback = Array.isArray(problems.feedback) ? problems.feedback : [];
  return {
    since,
    quiet: !attention.length && !pages.length && !feedback.length,
    runs: { total: runs.total, failed: runs.byStatus.failed || 0 },
    attention,
    changedPages: pages,
    feedback,
    note: 'Other users only (admins and exclude left out). changedPages: walk each pageUrl (GET, 30 min) with the platform walk script; fix a broken page with admin_project_fix_page. Projects with signs: admin_project_inspect.',
  };
}
