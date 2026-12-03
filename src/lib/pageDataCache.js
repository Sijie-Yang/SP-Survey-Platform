/**
 * Keeps public list data (template library, paper library) between page
 * changes inside the site, so going Home → Templates → Papers → back does not
 * download and wait for the same lists again.
 *
 * Shown data is never older than one visit: a page shows what it has at once
 * and then asks again in the background when the copy is older than `freshMs`.
 * Two pages asking at the same time share one request.
 *
 * `persist: true` also keeps the copy in localStorage, so a returning visitor
 * sees the list before the network answers. Only for small lists; any storage
 * error is ignored and the page simply waits for the network.
 */

const memory = new Map(); // key -> { value, at }
const inFlight = new Map(); // key -> Promise
const STORAGE_PREFIX = 'sp-page-cache:';

function readStored(key) {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.at !== 'number' || !('value' in parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeStored(key, entry) {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(entry));
  } catch {
    // Full or blocked storage: the in-memory copy still works.
  }
}

/** The copy we hold for `key`, or null. */
export function peekPageData(key, { persist = false } = {}) {
  if (memory.has(key)) return memory.get(key);
  if (!persist) return null;
  const stored = readStored(key);
  if (stored) memory.set(key, stored);
  return stored;
}

/**
 * Runs `loader` (once, shared by everyone asking meanwhile) and keeps its result.
 * Empty results are not kept, so a failed or offline load is asked again next time.
 */
export function loadPageData(key, loader, { persist = false, keep = (v) => (Array.isArray(v) ? v.length > 0 : v != null) } = {}) {
  if (inFlight.has(key)) return inFlight.get(key);
  const promise = Promise.resolve()
    .then(loader)
    .then((value) => {
      if (keep(value)) putPageData(key, value, { persist });
      return value;
    })
    .finally(() => { inFlight.delete(key); });
  inFlight.set(key, promise);
  return promise;
}

/** Keeps `value` for `key` now. */
export function putPageData(key, value, { persist = false } = {}) {
  const entry = { value, at: Date.now() };
  memory.set(key, entry);
  if (persist) writeStored(key, entry);
}

/** Whether a held copy should be asked again in the background. */
export function isStale(entry, freshMs) {
  return !entry || Date.now() - entry.at > freshMs;
}

/** Test helper. */
export function clearPageDataCache() {
  memory.clear();
  inFlight.clear();
  try {
    Object.keys(window.localStorage)
      .filter((k) => k.startsWith(STORAGE_PREFIX))
      .forEach((k) => window.localStorage.removeItem(k));
  } catch {
    // ignore
  }
}
