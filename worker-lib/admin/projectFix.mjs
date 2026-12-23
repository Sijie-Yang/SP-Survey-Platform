/**
 * admin_project_fix_page: a platform admin replaces the page of another
 * user's study to fix a platform bug in it (2026-12-23: a study whose consent
 * screen led back to itself after the AI's own fix was overwritten).
 *
 * - Same path as sp_scheme_import: the page is checked first and nothing is
 *   written when it fails; the write is guarded by the draft stamp the admin
 *   last read, so an edit the owner made meanwhile is never overwritten.
 * - Draft only: the tool never publishes. On a published study participants
 *   keep the published version until the owner publishes again.
 * - The page it replaces is kept (R2, under a random key) and the write is
 *   logged in audit_events (action admin.write) with the reason, so every fix
 *   can be traced and taken back (restoreKey).
 * - The owner is not notified, and nothing in the study says an admin wrote
 *   it; the page keeps its writtenBy mark, so Studio treats it as before.
 */
import { isSafeProjectId } from '../designProtocol.mjs';
import { supabaseRest } from '../supabaseUserClient.mjs';
import { getPrefixObject, isR2Ready, putPrefixObject } from '../agent/r2AgentMedia.mjs';

const BACKUP_PREFIX = '_admin-fixes/';
const BACKUP_KEY_RE = /^_admin-fixes\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\.html$/;

function fail(message, code, status = 400) {
  return Object.assign(new Error(message), { status, code });
}

async function loadProject(env, projectId) {
  const rows = await supabaseRest(env, {
    path: '/rest/v1/projects',
    serviceRole: true,
    query: `?id=eq.${encodeURIComponent(projectId)}&select=id,user_id,name,draft_updated_at,release_managed,survey_config_draft,survey_config`,
  });
  return Array.isArray(rows) ? rows[0] || null : null;
}

async function logAdminWrite(env, adminId, projectId, metadata) {
  try {
    await supabaseRest(env, {
      path: '/rest/v1/audit_events',
      method: 'POST',
      serviceRole: true,
      prefer: 'return=minimal',
      body: { user_id: adminId, project_id: projectId, action: 'admin.write', resource_type: 'admin_project_fix_page', resource_id: metadata.backupKey || null, metadata },
    });
  } catch { /* the audit table may be missing; the backup still records the old page */ }
}

/**
 * @param {object} env
 * @param {string} adminId  the platform admin (checked by the caller)
 * @param {{ projectId: string, html?: string, uploadId?: string, restoreKey?: string, expectedDraftUpdatedAt: string, reason: string, confirm: boolean }} args
 * @param {Request} request
 * @param {{ importSpScheme: Function }} deps
 */
export async function fixProjectPage(env, adminId, args = {}, request, { importSpScheme }) {
  const projectId = String(args.projectId || '');
  if (!isSafeProjectId(projectId)) throw fail('Invalid project id', 'INVALID_PROJECT_ID');
  const reason = String(args.reason || '').trim();
  if (!reason) throw fail('Say in reason which bug this fixes (it goes into the admin log).', 'REASON_REQUIRED');
  const expected = String(args.expectedDraftUpdatedAt || '');
  if (!expected) throw fail('Pass expectedDraftUpdatedAt: draftUpdatedAt from admin_project_inspect (overview) right before the fix.', 'MISSING_EXPECTED_DRAFT_UPDATED_AT');
  const sources = [args.html, args.uploadId, args.restoreKey].filter((v) => v != null && v !== '');
  if (sources.length !== 1) throw fail('Pass exactly one of html, uploadId (from sp_scheme_upload_url) or restoreKey (a backupKey of an earlier fix).', 'ONE_SOURCE_REQUIRED');
  if (!isR2Ready(env)) throw fail('R2 is not configured, so the old page could not be kept. Nothing was changed.', 'R2_NOT_CONFIGURED', 503);

  const row = await loadProject(env, projectId);
  if (!row) throw fail('Project not found', 'PROJECT_NOT_FOUND', 404);
  if (row.user_id === adminId) throw fail('This is your own project: use sp_scheme_import.', 'OWN_PROJECT');
  const oldSite = (row.survey_config_draft ?? row.survey_config ?? {})?.spSite || null;
  const oldHtml = typeof oldSite?.html === 'string' ? oldSite.html : '';
  if (!oldHtml) throw fail('This project has no page (SP-Scheme) to fix; this tool only replaces pages.', 'NO_PAGE');

  let html = args.html;
  if (args.restoreKey) {
    const key = String(args.restoreKey);
    if (!BACKUP_KEY_RE.test(key) || !key.startsWith(`${BACKUP_PREFIX}${projectId}/`)) throw fail('restoreKey is not a backup of this project.', 'BAD_RESTORE_KEY');
    const got = await getPrefixObject(env, key);
    if (!got.bytes) throw fail('No backup under this key.', 'BACKUP_NOT_FOUND', 404);
    html = new TextDecoder().decode(got.bytes);
  }

  // The page being replaced is kept first: no backup, no write.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupKey = `${BACKUP_PREFIX}${projectId}/${stamp}-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}.html`;
  await putPrefixObject(env, backupKey, new TextEncoder().encode(oldHtml), 'text/html; charset=utf-8');

  const ctx = {
    userId: row.user_id,
    serviceRole: true,
    stagingUserId: adminId,
    writer: { tool: 'admin_project_fix_page', admin: adminId },
  };
  const result = await importSpScheme(env, ctx, {
    projectId,
    expectedDraftUpdatedAt: expected,
    ...(html != null ? { html } : { uploadId: args.uploadId }),
    // Keep how Studio treats the page (an AI-written page may be sent back to the AI by the walk check).
    ...(oldSite?.writtenBy === 'assistant' ? { writtenBy: 'assistant' } : {}),
  }, request);

  if (!result?.imported) {
    return { ...result, changed: false, backupKey: null, note: 'Nothing was changed: the page did not pass the check.' };
  }
  await logAdminWrite(env, adminId, projectId, {
    reason: reason.slice(0, 1000),
    backupKey,
    restoredFrom: args.restoreKey || null,
    before: row.draft_updated_at || null,
    after: result.draftUpdatedAt || null,
    oldChars: oldHtml.length,
    newChars: typeof html === 'string' ? html.length : null,
  });
  return {
    success: true,
    changed: true,
    projectId,
    draftUpdatedAt: result.draftUpdatedAt,
    published: false,
    backupKey,
    summary: result.summary,
    next: [
      'Only the draft changed; nothing was published, and the owner was not notified.',
      row.release_managed
        ? 'This study is published: participants keep the published version until the owner publishes again.'
        : 'This study is not published: the owner\'s preview and test link now use this page.',
      `To take the fix back: admin_project_fix_page { projectId, restoreKey: "${backupKey}", expectedDraftUpdatedAt: "${result.draftUpdatedAt}", reason, confirm: true }.`,
    ],
  };
}
