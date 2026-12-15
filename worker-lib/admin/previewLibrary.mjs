/**
 * Admin tool for the platform's shared preview library (preview_media_library,
 * files under skill-preview/ in R2): the samples a study shows while its own
 * media library is empty. General samples sit at the root; themed sets
 * (night, window, park… see src/lib/previewSampleSets.js) sit in folders and
 * are what an SP-Scheme page preview picks per folder.
 *
 * Files are copied from media already on the platform (templates/… or
 * skill-preview/…), never uploaded from outside. Writes compare the library's
 * revision, as the admin page does (save_preview_media_library).
 */

import { supabaseRest } from '../supabaseUserClient.mjs';
import { copyObjects, deletePrefixMedia, isR2Ready, listPrefixMedia } from '../agent/r2AgentMedia.mjs';

export const PREVIEW_PREFIX = 'skill-preview/';
const SET_RE = /^[a-z][a-z0-9_-]{0,39}$/;
const SOURCE_PREFIXES = ['templates/', PREVIEW_PREFIX];
const MAX_ADD = 100;
const MEDIA_EXT_RE = /\.(jpe?g|png|webp|gif|avif|mp3|wav|ogg|m4a|mp4|webm|mov)$/i;

const fail = (message, code = 'BAD_REQUEST') => ({ error: message, code });

function kindOf(name) {
  if (/\.(mp3|wav|ogg|m4a)$/i.test(name)) return 'audio';
  if (/\.(mp4|webm|mov)$/i.test(name)) return 'video';
  return 'image';
}

/** R2 key of a source given as a key or as a URL on the platform's media host. */
export function sourceKey(env, source) {
  let text = String(source || '').trim();
  const bases = [env.R2_PUBLIC_URL, 'https://media.sp-survey.org'].filter(Boolean).map((b) => String(b).replace(/\/$/, ''));
  const base = bases.find((b) => text.startsWith(`${b}/`));
  if (base) text = text.slice(base.length + 1);
  else if (/^https?:/i.test(text)) return null;
  try { text = decodeURIComponent(text.split('?')[0]); } catch { return null; }
  if (!text || text.includes('..') || !SOURCE_PREFIXES.some((p) => text.startsWith(p)) || !MEDIA_EXT_RE.test(text)) return null;
  return text;
}

async function readLibrary(env, rest) {
  const rows = await rest(env, {
    path: '/rest/v1/preview_media_library',
    serviceRole: true,
    query: '?id=eq.shared&select=revision,preloaded_images,image_dataset_config',
  });
  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row) throw Object.assign(new Error('The preview library is not set up (supabase/preview_media_library.sql).'), { code: 'NOT_SET_UP' });
  return { revision: Number(row.revision) || 0, images: Array.isArray(row.preloaded_images) ? row.preloaded_images : [] };
}

async function writeLibrary(env, rest, revision, images) {
  const rows = await rest(env, {
    path: '/rest/v1/preview_media_library',
    method: 'PATCH',
    serviceRole: true,
    query: `?id=eq.shared&revision=eq.${revision}`,
    prefer: 'return=representation',
    body: { preloaded_images: images, revision: revision + 1, updated_at: new Date().toISOString() },
  });
  if (!Array.isArray(rows) || !rows.length) throw Object.assign(new Error('The preview library changed meanwhile. Read it again and retry.'), { code: 'CONFLICT' });
  return Number(rows[0].revision) || revision + 1;
}

/** Sets and their files: root (general) under ''. */
export function summarizeLibrary(images = []) {
  const sets = {};
  images.forEach((item) => {
    const set = String(item?.folder || '').replace(/^\/+|\/+$/g, '');
    const entry = sets[set] || (sets[set] = { set, count: 0, kinds: {}, files: [] });
    entry.count += 1;
    const kind = item?.type || kindOf(item?.name || '');
    entry.kinds[kind] = (entry.kinds[kind] || 0) + 1;
    entry.files.push({ name: item?.name, key: item?.key, url: item?.url });
  });
  return Object.values(sets).sort((a, b) => a.set.localeCompare(b.set));
}

/**
 * action list | add | remove.
 * add: { set, sources: [key or media URL under templates/ or skill-preview/] } copies the files into skill-preview/<set>/.
 * remove: { set } (the whole set) or { keys } (files under skill-preview/<set>/); the general samples at the root are never removed here.
 */
export async function previewLibraryTool(env, args = {}, { rest = supabaseRest, copy = copyObjects, remove = deletePrefixMedia, list = listPrefixMedia } = {}) {
  const action = String(args.action || 'list');
  const library = await readLibrary(env, rest);
  if (action === 'list') {
    return { revision: library.revision, sets: summarizeLibrary(library.images).map((s) => (args.withFiles ? s : { ...s, files: s.files.slice(0, 5) })) };
  }
  if (!['add', 'remove'].includes(action)) return fail('action must be list, add or remove.');
  if (!args.confirm) return fail('Set confirm:true to change the shared preview library (every study without media previews with it).', 'CONFIRM_REQUIRED');
  const set = String(args.set || '').trim().toLowerCase();
  if (!SET_RE.test(set)) return fail('set must be a short lowercase English name: letters, digits, _ or - (for example night, window, park).');
  const prefix = `${PREVIEW_PREFIX}${set}/`;

  if (action === 'remove') {
    const keys = Array.isArray(args.keys) && args.keys.length ? args.keys.map(String) : null;
    const gone = (item) => String(item?.folder || '') === set && (!keys || keys.includes(item?.key));
    const removed = library.images.filter(gone);
    if (!removed.length) return fail(`Nothing to remove in set ${set}.`, 'NOT_FOUND');
    const revision = await writeLibrary(env, rest, library.revision, library.images.filter((item) => !gone(item)));
    const ownKeys = removed.map((item) => item.key).filter((k) => String(k || '').startsWith(prefix));
    if (ownKeys.length && isR2Ready(env)) await remove(env, prefix, ownKeys);
    return { revision, set, removed: removed.length };
  }

  const sources = (Array.isArray(args.sources) ? args.sources : []).slice(0, MAX_ADD + 1);
  if (!sources.length) return fail('sources: give the files to copy (keys or media URLs under templates/ or skill-preview/).');
  if (sources.length > MAX_ADD) return fail(`At most ${MAX_ADD} files per call.`);
  if (!isR2Ready(env)) return fail('R2 is not configured on this Worker.', 'R2_MISSING');
  const taken = new Set(library.images.map((item) => item?.key));
  const pairs = [];
  const rejected = [];
  sources.forEach((source) => {
    const from = sourceKey(env, source);
    if (!from) { rejected.push(String(source).slice(0, 200)); return; }
    const base = from.split('/').pop().replace(/[^\w.-]+/g, '_');
    let name = base;
    for (let i = 2; taken.has(`${prefix}${name}`); i += 1) name = base.replace(/(\.[^.]+)$/, `_${i}$1`);
    taken.add(`${prefix}${name}`);
    pairs.push({ from, to: `${prefix}${name}`, name });
  });
  if (!pairs.length) return { error: 'None of the sources is a media file on the platform (templates/… or skill-preview/…).', code: 'BAD_SOURCES', rejected };
  const result = await copy(env, pairs);
  const copied = new Set(result.copied || []);
  const sizes = new Map(((await list(env, prefix)).objects || []).map((o) => [o.key, o.size]));
  const publicBase = String(env.R2_PUBLIC_URL || 'https://media.sp-survey.org').replace(/\/$/, '');
  const added = pairs.filter((p) => copied.has(p.to)).map((p) => ({
    key: p.to,
    url: `${publicBase}/${p.to}`,
    name: p.name,
    size: sizes.get(p.to) || null,
    type: kindOf(p.name),
    folder: set,
    media_id: p.to,
    lastModified: new Date().toISOString(),
  }));
  if (!added.length) return { error: result.error || 'No file was copied.', code: 'COPY_FAILED', rejected };
  const revision = await writeLibrary(env, rest, library.revision, [...library.images, ...added]);
  return { revision, set, added: added.length, failed: pairs.length - added.length, rejected, copyError: result.error || null };
}
