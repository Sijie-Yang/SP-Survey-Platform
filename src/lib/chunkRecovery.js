/**
 * A part of the app failed to load: get it again, once.
 *
 * The app is built as many small script files that are fetched when a page needs them. Two things
 * make such a fetch fail for a visitor through no fault of theirs:
 *  - the site was updated while their tab was open: the page they have asks for files of the old
 *    version, which are gone; a reload gets the new version;
 *  - their browser stored a wrong answer for a file (the app's page in place of the script, see
 *    worker-lib/missingBuildFile.mjs) and keeps using it; the file has to be fetched past the cache.
 * Both end in the same error. This module tells that error from any other, fetches the file past
 * the cache, and reloads the page: once a minute for the same file, so that a file that is really
 * missing cannot make the page reload for ever.
 */

const KEY = 'sp-chunk-reloads';
export const CHUNK_RELOAD_GAP_MS = 60 * 1000;
export const CHUNK_RELOADS_A_MINUTE = 4;

export function isChunkLoadError(error) {
  const text = `${error?.name || ''} ${error?.message || ''}`;
  return /ChunkLoadError|Loading (?:CSS )?chunk \S+ failed|Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i.test(text);
}

/** The file the error is about, when it is one of this site's own. */
export function chunkUrlFromError(error, origin = (typeof window !== 'undefined' ? window.location.origin : '')) {
  const named = String(error?.request || '').trim()
    || (/\(missing: ([^)\s]+)\)/.exec(String(error?.message || '')) || [])[1]
    || (/(https?:\/\/[^\s)'"]+\.(?:js|css))/.exec(String(error?.message || '')) || [])[1]
    || '';
  if (!named) return '';
  try {
    const url = new URL(named, origin || undefined);
    return origin && url.origin !== origin ? '' : url.href;
  } catch {
    return '';
  }
}

/** Fetch the file past the browser's cache: a wrong stored answer for it is replaced by the real one. */
export async function refetchPastCache(error, { fetchFile = (typeof fetch === 'function' ? fetch : null) } = {}) {
  const url = chunkUrlFromError(error);
  if (!url || !fetchFile) return false;
  await Promise.resolve().then(() => fetchFile(url, { cache: 'reload' })).catch(() => null);
  return true;
}

function readTried(storage, now) {
  let tried = {};
  try { tried = JSON.parse(storage?.getItem(KEY) || '{}') || {}; } catch { tried = {}; }
  if (!tried || typeof tried !== 'object' || Array.isArray(tried)) tried = {};
  return Object.fromEntries(Object.entries(tried).filter(([, at]) => now - Number(at) < CHUNK_RELOAD_GAP_MS));
}

/**
 * Returns true when a reload was started. `false` means: not this kind of error, or a reload for
 * this file was tried a moment ago and did not help (the caller then shows the page with the
 * reload button). A page can need several files; each gets its own try, four in a minute at most.
 */
export async function recoverFromChunkError(error, {
  storage = (typeof window !== 'undefined' ? window.sessionStorage : null),
  now = Date.now(),
  fetchFile = (typeof fetch === 'function' ? fetch : null),
  reload = () => window.location.reload(),
} = {}) {
  if (!isChunkLoadError(error)) return false;
  const file = chunkUrlFromError(error) || 'unknown';
  const tried = readTried(storage, now);
  if (tried[file] || Object.keys(tried).length >= CHUNK_RELOADS_A_MINUTE) return false;
  try { storage.setItem(KEY, JSON.stringify({ ...tried, [file]: now })); } catch { return false; }
  await refetchPastCache(error, { fetchFile });
  reload();
  return true;
}
