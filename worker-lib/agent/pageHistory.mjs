/**
 * Page history: every time a study's page (spSite.html) is replaced on the server (the AI page
 * writer, an upload, an import over MCP), the page that was there is kept, with who wrote it, when
 * it was saved and what replaced it.
 *
 * Why: drafts are not versioned. On 2026-12-23 a page the AI had just fixed was the older page
 * again 45 seconds later, the next fix was made on the old page, and nothing recorded who had
 * written it back. With this, the pages are there to read and to put back.
 *
 * Kept in R2, not in the database: a page is tens of kilobytes and the project row is read often.
 * The object name ends in random characters, so a kept page cannot be found by guessing.
 * Keeping a page never stops the save it belongs to: every failure here is swallowed.
 */

import { deletePrefixMedia, getPrefixObject, listPrefixObjects, putPrefixObject } from './r2AgentMedia.mjs';

export const PAGE_HISTORY_PREFIX = '_page-history/';
/** Pages kept per study (the oldest go first). */
export const PAGE_HISTORY_KEEP = 20;

export const pageHistoryPrefix = (projectId) => `${PAGE_HISTORY_PREFIX}${projectId}/`;

const stampOf = (iso) => String(iso).replace(/[-:.]/g, '');
const safeWord = (value) => String(value || 'unknown').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'unknown';

function randomTail() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Who wrote a stored page, as far as the page itself says: 'assistant' or 'upload'. */
export const pageWriter = (site) => (site?.writtenBy === 'assistant' ? 'assistant' : 'upload');

/**
 * Keep `previous` (the spSite that was stored) when `next` (the spSite being saved) has another page.
 * @param {{ projectId: string, previous: object|null, next: object|null, replacedBy: string, now?: () => Date }} input
 *   replacedBy: what wrote the new page ('assistant', 'upload', 'admin-fix', …)
 * @returns {Promise<{ kept: boolean, key?: string }>}
 */
export async function keepReplacedPage(env, { projectId, previous, next, replacedBy, now = () => new Date() }) {
  try {
    const html = typeof previous?.html === 'string' ? previous.html : '';
    if (!projectId || !html || html === (typeof next?.html === 'string' ? next.html : '')) return { kept: false };
    const replacedAt = now().toISOString();
    const prefix = pageHistoryPrefix(projectId);
    // The name alone says when the page was replaced, who had written it and what replaced it.
    const key = `${prefix}${stampOf(replacedAt)}__${safeWord(pageWriter(previous))}__${safeWord(replacedBy)}__${randomTail()}.json`;
    const put = await putPrefixObject(env, key, JSON.stringify({
      projectId,
      pageId: previous.id || null,
      writtenBy: pageWriter(previous),
      savedAt: previous.importedAt || null,
      replacedAt,
      replacedBy: String(replacedBy || 'unknown'),
      html,
    }), 'application/json');
    if (!put?.configured) return { kept: false };
    await prunePageHistory(env, projectId).catch(() => null);
    return { kept: true, key };
  } catch {
    return { kept: false };
  }
}

async function prunePageHistory(env, projectId) {
  const prefix = pageHistoryPrefix(projectId);
  const listed = await listPrefixObjects(env, prefix);
  const keys = (listed.objects || []).map((o) => o.key).sort();
  if (keys.length > PAGE_HISTORY_KEEP) await deletePrefixMedia(env, prefix, keys.slice(0, keys.length - PAGE_HISTORY_KEEP));
}

/** What an object name says: { name, replacedAt, writtenBy, replacedBy }. */
export function readHistoryName(key) {
  const name = String(key || '').split('/').pop();
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z__([a-z0-9-]+)__([a-z0-9-]+)__[0-9a-f]+\.json$/.exec(name);
  if (!m) return null;
  return { name, replacedAt: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z`, writtenBy: m[8], replacedBy: m[9] };
}

/** The kept pages of a study, newest first, without their HTML. */
export async function listPageHistory(env, projectId) {
  const listed = await listPrefixObjects(env, pageHistoryPrefix(projectId));
  if (!listed.configured) return { configured: false, pages: [] };
  const pages = (listed.objects || [])
    .map((o) => ({ ...readHistoryName(o.key), bytes: o.size }))
    .filter((p) => p.name)
    .sort((a, b) => b.name.localeCompare(a.name));
  return { configured: true, pages };
}

/** One kept page, by the name listPageHistory gave. null when there is none. */
export async function readPageHistory(env, projectId, name) {
  if (!readHistoryName(name)) return null;
  const got = await getPrefixObject(env, `${pageHistoryPrefix(projectId)}${name}`);
  if (!got.bytes) return null;
  try {
    return JSON.parse(new TextDecoder().decode(got.bytes));
  } catch {
    return null;
  }
}
