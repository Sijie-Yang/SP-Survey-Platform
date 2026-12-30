/**
 * The two signed-link routes behind the MCP tools:
 *
 *   PUT /api/mcp/upload/<token>     raw zip or html body (max MAX_STAGED_BYTES) → staged for sp_scheme_import
 *   GET /api/mcp/download/<token>   the project's data as one ZIP (survey_download_url)
 *
 * The token is the only credential: signed, short-lived and bound to the user
 * (and the project for downloads). Ownership is checked again on download.
 */

import {
  ADMIN_PAGE_PATH_PREFIX,
  DOWNLOAD_PATH_PREFIX,
  PAGE_WALK_PATH_PREFIX,
  UPLOAD_PATH_PREFIX,
  verifyTransferToken,
} from './transferTokens.mjs';
import { MAX_STAGED_BYTES, storeStagedUpload } from '../agent/spSchemeAgent.mjs';
import { handleDataDownload } from '../agent/resultsDownload.mjs';
import { isR2Ready } from '../agent/r2AgentMedia.mjs';

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });
}

function errorJson(error) {
  const status = Number(error?.status) || 500;
  // Server-side failures keep their detail out of the reply.
  const message = status >= 500 && status !== 503 ? 'The request failed. Try again later.' : (error?.message || 'Request failed');
  return json({ ok: false, error: message, code: error?.code || 'ERROR' }, status);
}

/**
 * The body as one buffer of exactly `length` bytes (the declared
 * Content-Length): no list of chunks and no second copy.
 * @returns {Promise<Uint8Array|null>} null when the body is not that long
 */
async function readBodyExact(request, length) {
  const out = new Uint8Array(length);
  if (!request.body) return length === 0 ? out : null;
  const reader = request.body.getReader();
  let offset = 0;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.byteLength > length) {
      await reader.cancel().catch(() => {});
      return null;
    }
    out.set(value, offset);
    offset += value.byteLength;
  }
  return offset === length ? out : null;
}

function tokenFrom(pathname, prefix) {
  const token = pathname.slice(prefix.length);
  return token && !token.includes('/') ? token : '';
}

async function handleUpload(request, env, token) {
  if (request.method !== 'PUT') return json({ ok: false, error: 'Use PUT with the file as the request body.', code: 'METHOD_NOT_ALLOWED' }, 405, { allow: 'PUT' });
  const claims = await verifyTransferToken(env, token, 'upload');
  if (!isR2Ready(env)) return json({ ok: false, error: 'R2 is not configured on this server.', code: 'R2_NOT_CONFIGURED' }, 503);
  // The size must be known before reading, so the body fills one buffer of that size.
  const lengthHeader = request.headers.get('content-length');
  if (lengthHeader == null || lengthHeader === '') {
    return json({ ok: false, error: 'Send the file with its size (Content-Length), for example curl -X PUT --data-binary @study.zip \'<uploadUrl>\'.', code: 'LENGTH_REQUIRED' }, 411);
  }
  const declared = Number(lengthHeader);
  if (!Number.isSafeInteger(declared) || declared < 0) {
    return json({ ok: false, error: 'Content-Length is not a valid size.', code: 'BAD_REQUEST' }, 400);
  }
  if (declared > MAX_STAGED_BYTES) {
    return json({ ok: false, error: `The file is larger than ${MAX_STAGED_BYTES / 1048576} MB. Leave large media out of the zip and upload it to the project's media library in the site.`, code: 'UPLOAD_TOO_LARGE' }, 413);
  }
  if (declared === 0) return json({ ok: false, error: 'The request body is empty. Send the file with --data-binary @file.', code: 'EMPTY_UPLOAD' }, 400);
  const bytes = await readBodyExact(request, declared);
  if (!bytes) return json({ ok: false, error: 'The body does not match its Content-Length. Send the file again.', code: 'BAD_REQUEST' }, 400);
  return json(await storeStagedUpload(env, claims, bytes));
}

async function handleDownload(request, env, token) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ ok: false, error: 'Use GET.', code: 'METHOD_NOT_ALLOWED' }, 405, { allow: 'GET' });
  const claims = await verifyTransferToken(env, token, 'download');
  return handleDataDownload(env, claims, { method: request.method });
}

/**
 * GET /api/mcp/admin-page/<token>: the draft page of a project, for a platform admin's
 * walk-through script (admin_watch). The admin is checked again when the link is used.
 */
async function handleAdminPage(request, env, token) {
  if (request.method !== 'GET') return json({ ok: false, error: 'Use GET.', code: 'METHOD_NOT_ALLOWED' }, 405, { allow: 'GET' });
  const claims = await verifyTransferToken(env, token, 'adminpage');
  const { isPlatformAdmin } = await import('../agent/projectLifecycle.mjs');
  if (!(await isPlatformAdmin(env, claims.userId))) return json({ ok: false, error: 'Admins only.', code: 'ADMIN_ONLY' }, 403);
  const { supabaseRest } = await import('../supabaseUserClient.mjs');
  const rows = await supabaseRest(env, {
    path: '/rest/v1/projects',
    serviceRole: true,
    query: `?id=eq.${encodeURIComponent(claims.projectId)}&select=html:survey_config_draft->spSite->>html,draft_updated_at`,
  });
  const html = rows?.[0]?.html;
  if (!html) return json({ ok: false, error: 'This project has no page.', code: 'NO_PAGE' }, 404);
  return new Response(html, {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-draft-updated-at': String(rows[0].draft_updated_at || '') },
  });
}

/**
 * POST /api/mcp/page-walk/<token>: the page in the body is walked by a real browser on the server
 * (worker-lib/agent/pageWalkServer.mjs) and the verdict comes back as JSON. Nothing is stored.
 * For platform admins only: the token is an upload link (sp_scheme_upload_url) and its user is
 * checked against the admins when the link is used, because every walk spends browser time.
 * The walk page is taken from the address the request came to, so a preview deploy walks with its own build.
 */
async function handlePageWalk(request, env, token, deps = {}) {
  if (request.method !== 'POST') return json({ ok: false, error: 'Use POST with the page as the request body.', code: 'METHOD_NOT_ALLOWED' }, 405, { allow: 'POST' });
  const claims = await verifyTransferToken(env, token, 'upload');
  const isAdmin = deps.isPlatformAdmin || (await import('../agent/projectLifecycle.mjs')).isPlatformAdmin;
  if (!(await isAdmin(env, claims.userId))) return json({ ok: false, error: 'Admins only.', code: 'ADMIN_ONLY' }, 403);
  const { MAX_WALK_HTML_BYTES, walkPageOnServer } = await import('../agent/pageWalkServer.mjs');
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_WALK_HTML_BYTES) return json({ ok: false, error: 'The page is larger than 2 MB.', code: 'PAGE_TOO_LARGE' }, 413);
  const html = await request.text();
  if (!html.trim()) return json({ ok: false, error: 'The request body is empty. Send the page with --data-binary @index.html.', code: 'EMPTY_PAGE' }, 400);
  const walk = deps.walk || walkPageOnServer;
  return json({ ok: true, ...(await walk(env, html, { origin: new URL(request.url).origin })) });
}

/** Response for /api/mcp/upload/*, /api/mcp/download/*, /api/mcp/admin-page/* and /api/mcp/page-walk/*, or null for any other path. */
export async function handleMcpTransferRoutes(request, env, deps = {}) {
  const { pathname } = new URL(request.url);
  if (pathname.startsWith(PAGE_WALK_PATH_PREFIX)) {
    try {
      const token = tokenFrom(pathname, PAGE_WALK_PATH_PREFIX);
      if (!token) return json({ ok: false, error: 'This link is not valid.', code: 'INVALID_LINK' }, 401);
      return await handlePageWalk(request, env, token, deps);
    } catch (error) {
      return errorJson(error);
    }
  }
  if (pathname.startsWith(ADMIN_PAGE_PATH_PREFIX)) {
    try {
      const token = tokenFrom(pathname, ADMIN_PAGE_PATH_PREFIX);
      if (!token) return json({ ok: false, error: 'This link is not valid.', code: 'INVALID_LINK' }, 401);
      return await handleAdminPage(request, env, token);
    } catch (error) {
      return errorJson(error);
    }
  }
  const isUpload = pathname.startsWith(UPLOAD_PATH_PREFIX);
  const isDownload = pathname.startsWith(DOWNLOAD_PATH_PREFIX);
  if (!isUpload && !isDownload) return null;
  try {
    const token = tokenFrom(pathname, isUpload ? UPLOAD_PATH_PREFIX : DOWNLOAD_PATH_PREFIX);
    if (!token) return json({ ok: false, error: 'This link is not valid.', code: 'INVALID_LINK' }, 401);
    return isUpload ? await handleUpload(request, env, token) : await handleDownload(request, env, token);
  } catch (error) {
    return errorJson(error);
  }
}
