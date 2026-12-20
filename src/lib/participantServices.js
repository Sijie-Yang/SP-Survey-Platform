/**
 * What the platform does for a study page that the page's sandbox cannot do itself
 * (the page asks through SPSite; SpSiteFrame passes the request here):
 *
 *   location / watchLocation   the phone's position (asked by the platform's own window,
 *                              which may use it; the page's sandbox may not)
 *   keepAwake                  keep the screen on while the page is open
 *   saveFile                   keep a photo or another file on the platform
 *   addRecord / getRecords     lists that only grow (GPS points, a log); kept on the phone
 *                              first and sent every few seconds, so a dead zone loses nothing
 *   shared                     a table every participant's page can read; a cell holds at
 *                              most `capacity` people, decided in the database
 *   continueLink               this participant's own link to go on later, on any device
 *
 * Two kinds: `createOnlineServices` for the participant link (supabase/participant_progress.sql
 * and /api/participant-files), `createMemoryServices` for previews and test runs (nothing
 * leaves the browser). The page sees the same answers from both.
 *
 * Nothing here knows what a study is about: no bookings, devices, streets or rides. Those
 * live in the page the AI writes.
 */

/** URL parameter carrying a participant's continue token. */
export const CONTINUE_PARAM = 'continue';

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const RECORD_MAX_CHARS = 20000;
const FLUSH_EVERY_MS = 10000;
const FLUSH_BATCH = 200;
const IMAGE_SHRINK_ABOVE_BYTES = 2.5 * 1024 * 1024;
const IMAGE_MAX_SIDE = 2560;
const FILE_MAX_BYTES = 15 * 1024 * 1024;

/** A new secret for one participant: 32 random bytes as hex. */
export function newProgressToken() {
  const bytes = new Uint8Array(32);
  (typeof window !== 'undefined' && window.crypto ? window.crypto : crypto).getRandomValues(bytes); // eslint-disable-line no-undef
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The current page's address with this participant's continue token in it. */
export function continueLinkFor(href, token) {
  if (!token) return '';
  try {
    const url = new URL(href);
    url.searchParams.set(CONTINUE_PARAM, token);
    url.hash = '';
    return url.toString();
  } catch {
    return '';
  }
}

/** The page asks for these; a page using any of them keeps its progress on the platform. */
const PROGRESS_FEATURES_RE = /SPSite\s*\.\s*(saveFile|addRecord|getRecords|shared|getContinueLink)\b/;

/**
 * Whether this study keeps each participant's progress on the platform while they work
 * (continue on another device; the researcher sees who is still in progress). On when the
 * page uses one of the abilities that are stored on the platform anyway, or says so
 * itself (survey JSON `"saveProgress": true`). Decided from the page, never asked.
 */
export function studySavesProgress(surveyJson) {
  const site = surveyJson?.spSite;
  if (!site) return false;
  if (surveyJson.saveProgress === true || site.saveProgress === true) return true;
  return PROGRESS_FEATURES_RE.test(String(site.html || ''));
}

/** The draft as it goes to the platform: the secret stays in the browser, the stimuli travel apart. */
export function progressPayload(draft) {
  const { finalSurveyJson, progressToken, ...rest } = draft || {};
  return { draft: rest, surveyJson: finalSurveyJson || null };
}

// ── Location and screen ──────────────────────────────────────────────────────

const POSITION_ERRORS = { 1: 'denied', 2: 'unavailable', 3: 'timeout' };

export function pointFromPosition(pos) {
  const c = pos?.coords || {};
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(d)) : null);
  return {
    ok: true,
    lat: num(c.latitude, 7),
    lng: num(c.longitude, 7),
    accuracy: num(c.accuracy, 1),
    altitude: num(c.altitude, 1),
    speed: num(c.speed, 2),
    heading: num(c.heading, 1),
    at: new Date(Number(pos?.timestamp) || Date.now()).toISOString(),
  };
}

function positionError(err) {
  return { ok: false, error: POSITION_ERRORS[err?.code] || 'unavailable', message: String(err?.message || '') };
}

function browserLocation(nav) {
  const geo = nav?.geolocation;
  const watches = new Map();
  return {
    location(args = {}) {
      if (!geo) return Promise.resolve({ ok: false, error: 'unsupported' });
      const timeout = Math.min(Math.max(Number(args.timeout) || 20000, 1000), 120000);
      return new Promise((resolve) => {
        geo.getCurrentPosition(
          (pos) => resolve(pointFromPosition(pos)),
          (err) => resolve(positionError(err)),
          { enableHighAccuracy: args.highAccuracy !== false, timeout, maximumAge: Math.max(0, Number(args.maxAge) || 0) },
        );
      });
    },
    watchLocation(id, onPoint, args = {}) {
      if (!geo) { onPoint({ ok: false, error: 'unsupported' }); return { ok: false, error: 'unsupported' }; }
      if (watches.has(id)) geo.clearWatch(watches.get(id));
      const handle = geo.watchPosition(
        (pos) => onPoint(pointFromPosition(pos)),
        (err) => onPoint(positionError(err)),
        { enableHighAccuracy: args.highAccuracy !== false, maximumAge: 0, timeout: 60000 },
      );
      watches.set(id, handle);
      return { ok: true };
    },
    stopWatch(id) {
      if (watches.has(id)) { geo?.clearWatch(watches.get(id)); watches.delete(id); }
      return { ok: true };
    },
    stopAll() {
      watches.forEach((handle) => geo?.clearWatch(handle));
      watches.clear();
    },
  };
}

function screenWake(nav, doc) {
  let lock = null;
  let wanted = false;
  const take = async () => {
    if (!wanted || !nav?.wakeLock?.request) return;
    try { lock = await nav.wakeLock.request('screen'); } catch { lock = null; }
  };
  // The browser lets go of the lock when the page is hidden; take it again on return.
  doc?.addEventListener?.('visibilitychange', () => { if (doc.visibilityState === 'visible' && wanted) take(); });
  return {
    async keepAwake(args = {}) {
      wanted = args.on !== false;
      if (!nav?.wakeLock?.request) return { ok: false, error: 'unsupported' };
      if (!wanted) { try { await lock?.release(); } catch { /* already gone */ } lock = null; return { ok: true, on: false }; }
      await take();
      return lock ? { ok: true, on: true } : { ok: false, error: 'refused' };
    },
    release() { wanted = false; try { lock?.release(); } catch { /* gone */ } lock = null; },
  };
}

// ── Shared cells, the same rules as the database (used by previews and tests) ─

export function memorySharedTables() {
  const tables = new Map(); // table -> Map(cell -> [{ who, note }])
  const state = (table, who) => {
    const cells = {};
    const mine = [];
    (tables.get(table) || new Map()).forEach((holders, cell) => {
      if (!holders.length) return;
      cells[cell] = holders.length;
      if (holders.some((h) => h.who === who)) mine.push(cell);
    });
    return { ok: true, cells, mine };
  };
  const cellsOf = (table) => { if (!tables.has(table)) tables.set(table, new Map()); return tables.get(table); };
  return {
    list(table, who) {
      if (!NAME_RE.test(String(table || ''))) return { ok: false, reason: 'bad_name' };
      return state(table, who);
    },
    claim(table, cell, who, { capacity = 1, maxPerPerson = 0, note = null, from = null } = {}) {
      if (!NAME_RE.test(String(table || '')) || !cell || String(cell).length > 200) return { ok: false, reason: 'bad_name' };
      const cells = cellsOf(table);
      const holders = cells.get(cell) || [];
      if (holders.some((h) => h.who === who)) {
        if (note != null) holders.find((h) => h.who === who).note = note;
        return { ...state(table, who), already: true };
      }
      if (from != null && !(cells.get(from) || []).some((h) => h.who === who)) return { ...state(table, who), ok: false, reason: 'not_held' };
      const cap = Math.max(1, Math.min(Number(capacity) || 1, 100000));
      if (holders.length >= cap) return { ...state(table, who), ok: false, reason: 'full' };
      let held = 0;
      cells.forEach((list, c) => { if (c !== from && list.some((h) => h.who === who)) held += 1; });
      if (Number(maxPerPerson) > 0 && held >= Number(maxPerPerson)) return { ...state(table, who), ok: false, reason: 'limit' };
      if (from != null) cells.set(from, (cells.get(from) || []).filter((h) => h.who !== who));
      cells.set(cell, [...holders, { who, note }]);
      return state(table, who);
    },
    release(table, cell, who) {
      if (!NAME_RE.test(String(table || '')) || !cell) return { ok: false, reason: 'bad_name' };
      const cells = cellsOf(table);
      cells.set(cell, (cells.get(cell) || []).filter((h) => h.who !== who));
      return state(table, who);
    },
  };
}

// ── Records ──────────────────────────────────────────────────────────────────

/** One record as the page gave it, checked: a list name and an item that fits. */
export function recordFromPage(args = {}) {
  const list = String(args.list || '');
  if (!NAME_RE.test(list)) return { error: 'bad_list_name' };
  let text;
  try { text = JSON.stringify(args.item === undefined ? null : args.item); } catch { return { error: 'not_data' }; }
  if (text.length > RECORD_MAX_CHARS) return { error: 'too_large' };
  const at = args.at && !Number.isNaN(Date.parse(args.at)) ? new Date(args.at).toISOString() : new Date().toISOString();
  return { list, item: JSON.parse(text), at };
}

// ── Files ────────────────────────────────────────────────────────────────────

/** A large photo is made smaller before it is sent (longest side 2560 px, JPEG). */
export async function shrinkImage(file) {
  if (!file || !/^image\/(jpeg|png|webp)$/i.test(file.type || '') || file.size <= IMAGE_SHRINK_ABOVE_BYTES) return file;
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob || blob.size >= file.size) return file;
    const name = String(file.name || 'photo').replace(/\.[A-Za-z0-9]+$/, '') + '.jpg';
    return new File([blob], name, { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

function fileFromPage(args = {}) {
  const file = args.file;
  if (!file || typeof file !== 'object' || typeof file.size !== 'number' || typeof file.arrayBuffer !== 'function') return null;
  return file;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ── The two kinds ────────────────────────────────────────────────────────────

/**
 * The place a page expects the participant at (`SPSite.location({ near: { lat, lng } })`), or null.
 * Only a preview uses it: there the researcher is not standing at the study's street.
 */
export function expectedPlace(args) {
  const near = args?.near;
  const lat = Number(near?.lat);
  const lng = Number(near?.lng ?? near?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

/**
 * For previews, the Builder, the Studio and "试走": the same answers, kept in memory.
 * `fakeLocation` (the automatic walk-through) answers at once with a made-up point marked
 * preview, instead of asking the researcher's browser.
 * A page that names the place it checks against (`near`) gets that place in a preview (`preview`)
 * and in the walk-through, marked preview: the researcher can go through a step that needs them to
 * stand somewhere. A participant's page never does this: the online services ignore `near`, and a
 * participant's page whose study keeps no progress uses these services without `preview`.
 */
export function createMemoryServices({ fakeLocation = false, preview = false, nav = typeof navigator !== 'undefined' ? navigator : null, doc = typeof document !== 'undefined' ? document : null } = {}) {
  const where = browserLocation(nav);
  const wake = screenWake(nav, doc);
  const shared = memorySharedTables();
  const records = [];
  const files = new Map();
  let fileSeq = 0;
  const me = 'preview';
  const fake = (place = null, step = 0) => ({
    ok: true,
    // Along a route, each made-up point a few metres further on (about 11 m per step north).
    lat: Number(((place ? place.lat : 1.2966) + step * 0.0001).toFixed(7)),
    lng: place ? place.lng : 103.7764,
    accuracy: 10, altitude: null, speed: null, heading: null, at: new Date().toISOString(), preview: true,
  });
  const fakeWatches = new Map();
  return {
    kind: 'memory',
    location: (args) => {
      const place = preview || fakeLocation ? expectedPlace(args) : null;
      return place || fakeLocation ? Promise.resolve(fake(place)) : where.location(args);
    },
    watchLocation: (id, onPoint, args) => {
      const place = preview || fakeLocation ? expectedPlace(args) : null;
      if (!place && !fakeLocation) return where.watchLocation(id, onPoint, args);
      let step = 0;
      onPoint(fake(place, step));
      fakeWatches.set(id, setInterval(() => { step += 1; onPoint(fake(place, step)); }, 5000));
      return { ok: true };
    },
    stopWatch: (id) => {
      if (fakeWatches.has(id)) { clearInterval(fakeWatches.get(id)); fakeWatches.delete(id); return { ok: true }; }
      return where.stopWatch(id);
    },
    keepAwake: (args) => (fakeLocation ? Promise.resolve({ ok: true, on: args?.on !== false, preview: true }) : wake.keepAwake(args)),
    async saveFile(args) {
      const file = fileFromPage(args);
      if (!file) return { ok: false, error: 'no_file' };
      if (file.size > FILE_MAX_BYTES) return { ok: false, error: 'too_large' };
      fileSeq += 1;
      const id = `preview-${String(fileSeq).padStart(4, '0')}-file`;
      const saved = { id, name: String(args.name || file.name || 'file'), type: file.type || 'application/octet-stream', size: file.size, ...(args.label ? { label: String(args.label).slice(0, 200) } : {}), preview: true };
      files.set(id, { ...saved, blob: file });
      return { ok: true, file: saved };
    },
    async addRecord(args) {
      const rec = recordFromPage(args);
      if (rec.error) return { ok: false, error: rec.error };
      records.push(rec);
      return { ok: true };
    },
    async getRecords(args) {
      const list = String(args?.list || '');
      return { ok: true, items: records.filter((r) => r.list === list).map((r) => ({ item: r.item, at: r.at })) };
    },
    async shared(args = {}) {
      const { op, table, cell } = args;
      if (op === 'list') return shared.list(table, me);
      if (op === 'claim') return shared.claim(table, cell, me, args);
      if (op === 'release') return shared.release(table, cell, me);
      return { ok: false, reason: 'bad_request' };
    },
    continueLink: () => '',
    dispose() { where.stopAll(); wake.release(); fakeWatches.forEach((t) => clearInterval(t)); fakeWatches.clear(); },
    // For tests and the preview panel.
    peek: () => ({ records: records.slice(), files: Array.from(files.values()) }),
  };
}

/**
 * For the participant link.
 *   rpc(name, args) → { data, error }       (supabase.rpc)
 *   identity() → { projectId, participantId, token }
 *   fetchImpl, storage, href                (browser parts, replaceable in tests)
 */
export function createOnlineServices({
  rpc,
  identity,
  fetchImpl = typeof fetch !== 'undefined' ? (...a) => fetch(...a) : null,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  href = () => (typeof window !== 'undefined' ? window.location.href : ''),
  nav = typeof navigator !== 'undefined' ? navigator : null,
  doc = typeof document !== 'undefined' ? document : null,
  flushEveryMs = FLUSH_EVERY_MS,
}) {
  const where = browserLocation(nav);
  const wake = screenWake(nav, doc);
  const queueKey = () => {
    const { projectId, participantId } = identity() || {};
    return `sp_record_queue_${projectId}_${participantId}`;
  };
  // Records not yet on the platform: kept on the phone too, so closing the page loses none.
  const readQueue = () => {
    try { return JSON.parse(storage?.getItem(queueKey()) || '[]') || []; } catch { return []; }
  };
  const writeQueue = (list) => {
    try {
      if (list.length) storage?.setItem(queueKey(), JSON.stringify(list));
      else storage?.removeItem(queueKey());
    } catch { /* storage full: the queue stays in memory below */ }
  };
  let memoryQueue = readQueue();
  let flushing = null;
  let timer = null;

  const call = async (name, args) => {
    try {
      const { data, error } = await rpc(name, args);
      if (error) return { ok: false, reason: 'offline', message: String(error.message || error) };
      return data && typeof data === 'object' ? data : { ok: false, reason: 'offline' };
    } catch (err) {
      return { ok: false, reason: 'offline', message: String(err?.message || err) };
    }
  };
  const who = () => {
    const id = identity() || {};
    return { p_project_id: id.projectId, p_participant_id: id.participantId, p_token: id.token };
  };

  async function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      while (memoryQueue.length) {
        const batch = memoryQueue.slice(0, FLUSH_BATCH);
        // eslint-disable-next-line no-await-in-loop
        const res = await call('add_participant_records', { ...who(), p_items: batch });
        if (!res.ok) return { ok: false, reason: res.reason, waiting: memoryQueue.length };
        memoryQueue = memoryQueue.slice(batch.length);
        writeQueue(memoryQueue);
      }
      return { ok: true };
    })();
    try { return await flushing; } finally { flushing = null; }
  }
  const schedule = () => {
    if (timer || !flushEveryMs) return;
    timer = setTimeout(() => { timer = null; flush().then(() => { if (memoryQueue.length) schedule(); }); }, flushEveryMs);
  };
  if (memoryQueue.length) schedule();

  return {
    kind: 'online',
    location: (args) => where.location(args),
    watchLocation: (id, onPoint, args) => where.watchLocation(id, onPoint, args),
    stopWatch: (id) => where.stopWatch(id),
    keepAwake: (args) => wake.keepAwake(args),
    async saveFile(args) {
      let file = fileFromPage(args);
      if (!file) return { ok: false, error: 'no_file' };
      file = await shrinkImage(file);
      if (file.size > FILE_MAX_BYTES) return { ok: false, error: 'too_large' };
      const id = identity() || {};
      const headers = {
        'content-type': file.type || 'application/octet-stream',
        'x-sp-project': encodeURIComponent(id.projectId || ''),
        'x-sp-participant': encodeURIComponent(id.participantId || ''),
        'x-sp-token': id.token || '',
        'x-sp-file-name': encodeURIComponent(String(args.name || file.name || 'file')),
        ...(args.label ? { 'x-sp-file-label': encodeURIComponent(String(args.label).slice(0, 200)) } : {}),
      };
      let last = 'offline';
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          // eslint-disable-next-line no-await-in-loop
          const res = await fetchImpl('/api/participant-files', { method: 'POST', headers, body: file });
          // eslint-disable-next-line no-await-in-loop
          const body = await res.json().catch(() => ({}));
          if (res.ok && body.ok) return { ok: true, file: body.file };
          last = body.error || `status_${res.status}`;
          if (res.status < 500) break;
        } catch (err) {
          last = 'offline';
        }
        // eslint-disable-next-line no-await-in-loop
        await wait(1000 * (attempt + 1) * 2);
      }
      return { ok: false, error: last };
    },
    async addRecord(args) {
      const rec = recordFromPage(args);
      if (rec.error) return { ok: false, error: rec.error };
      memoryQueue.push(rec);
      writeQueue(memoryQueue);
      if (memoryQueue.length >= 50) flush(); else schedule();
      return { ok: true };
    },
    async getRecords(args) {
      const list = String(args?.list || '');
      if (!NAME_RE.test(list)) return { ok: false, error: 'bad_list_name', items: [] };
      await flush();
      const res = await call('get_participant_records', { ...who(), p_list: list });
      // Still waiting on the phone (no signal): the page gets them too.
      const waiting = memoryQueue.filter((r) => r.list === list).map((r) => ({ item: r.item, at: r.at }));
      if (!res.ok) return { ok: false, reason: res.reason, items: waiting };
      return { ok: true, items: [...(Array.isArray(res.items) ? res.items : []), ...waiting] };
    },
    async shared(args = {}) {
      const { op, table, cell } = args;
      if (op === 'list') return call('shared_list', { ...who(), p_tbl: table });
      if (op === 'claim') {
        return call('shared_claim', {
          ...who(),
          p_tbl: table,
          p_cell: cell == null ? null : String(cell),
          p_capacity: Number(args.capacity) || 1,
          p_max_per_person: Number(args.maxPerPerson) || 0,
          p_note: args.note == null ? null : args.note,
          p_from: args.from == null ? null : String(args.from),
        });
      }
      if (op === 'release') return call('shared_release', { ...who(), p_tbl: table, p_cell: cell == null ? null : String(cell) });
      return { ok: false, reason: 'bad_request' };
    },
    continueLink: () => continueLinkFor(href(), identity()?.token),
    flush,
    dispose() { where.stopAll(); wake.release(); if (timer) clearTimeout(timer); timer = null; },
  };
}

/**
 * Saves the participant's draft on the platform soon after it changes (and at once when the page
 * is hidden or closed). The stimuli (survey JSON) go once, and again only when they change.
 *
 * - A draft equal to the one the platform already has is not sent again. An old tab or phone that
 *   comes back to the screen therefore does not overwrite what the participant did since on
 *   another device with their continue link.
 * - `flush({ leaving: true })` uses `rpcLeaving` when given: a request the browser finishes even
 *   when the tab is being closed (fetch keepalive), so "save and leave" on a phone still arrives.
 * - `alreadySaved(draft)`: the draft that was just loaded from the platform (a continue link);
 *   the same draft is then not sent back.
 */
export const PROGRESS_SAVE_DELAY_MS = 1500;

export function createProgressSaver({ rpc, rpcLeaving = null, identity, isTest = false, delayMs = PROGRESS_SAVE_DELAY_MS }) {
  let pending = null;
  let timer = null;
  let sentSurveyKey = null;
  let sentDraftKey = null;
  let stopped = false;
  let running = null;

  async function send({ leaving = false } = {}) {
    if (!pending || stopped) return { ok: true };
    const { draft, surveyJson } = progressPayload(pending);
    pending = null;
    const surveyKey = surveyJson ? JSON.stringify(surveyJson) : null;
    const draftKey = JSON.stringify(draft);
    const newSurvey = Boolean(surveyKey && surveyKey !== sentSurveyKey);
    if (draftKey === sentDraftKey && !newSurvey) return { ok: true, unchanged: true };
    const id = identity() || {};
    if (!id.projectId || !id.participantId || !id.token) return { ok: false, reason: 'no_identity' };
    const call = leaving && rpcLeaving ? rpcLeaving : rpc;
    try {
      const { data, error } = await call('save_participant_progress', {
        p_project_id: id.projectId,
        p_participant_id: id.participantId,
        p_token: id.token,
        p_draft: draft,
        p_survey_json: newSurvey ? surveyJson : null,
        p_is_test: Boolean(isTest),
      });
      if (error) throw error;
      if (data?.ok) {
        if (surveyKey) sentSurveyKey = surveyKey;
        sentDraftKey = draftKey;
      } else if (data?.reason === 'completed' || data?.reason === 'not_allowed') {
        stopped = true;
      }
      return data || { ok: false };
    } catch (err) {
      // Try again with the next change (the local draft still has everything).
      if (!pending) pending = { ...draft, finalSurveyJson: surveyJson };
      return { ok: false, reason: 'offline', message: String(err?.message || err) };
    }
  }

  async function flush(options = {}) {
    if (timer) { clearTimeout(timer); timer = null; }
    if (running) await running;
    running = send(options);
    try { return await running; } finally { running = null; }
  }

  return {
    queue(draft) {
      if (stopped) return;
      pending = draft;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; flush(); }, delayMs);
    },
    flush,
    alreadySaved(draft) {
      const { draft: kept, surveyJson } = progressPayload(draft);
      sentDraftKey = JSON.stringify(kept);
      if (surveyJson) sentSurveyKey = JSON.stringify(surveyJson);
    },
    stop() { stopped = true; if (timer) clearTimeout(timer); timer = null; },
    get stopped() { return stopped; },
  };
}

/**
 * A platform call the browser finishes even while the tab closes (fetch keepalive). Keepalive
 * bodies are capped (about 64 KB), so a bigger one goes the normal way.
 */
export function leavingRpc({ url, anonKey, rpc, fetchImpl = (typeof fetch === 'function' ? fetch : null), maxBytes = 60000 }) {
  return async (name, args) => {
    const body = JSON.stringify(args);
    if (!url || !anonKey || !fetchImpl || body.length > maxBytes) return rpc(name, args);
    try {
      const res = await fetchImpl(`${url}/rest/v1/rpc/${name}`, {
        method: 'POST',
        keepalive: true,
        headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, 'Content-Type': 'application/json' },
        body,
      });
      if (!res.ok) return { data: null, error: new Error(`HTTP ${res.status}`) };
      return { data: await res.json().catch(() => null), error: null };
    } catch (err) {
      return { data: null, error: err };
    }
  };
}

/** Load the draft a continue link points to: null when the link is unknown or already finished. */
export async function loadProgressByToken(rpc, projectId, token) {
  if (!projectId || !token) return null;
  try {
    const { data, error } = await rpc('load_participant_progress', { p_project_id: projectId, p_token: token });
    if (error || !data || !data.participant_id) return null;
    return {
      participantId: String(data.participant_id),
      completed: Boolean(data.completed),
      updatedAt: data.updated_at ? String(data.updated_at) : '',
      draft: data.draft && typeof data.draft === 'object'
        ? { ...data.draft, finalSurveyJson: data.survey_json || data.draft.finalSurveyJson || null, participantId: String(data.participant_id), progressToken: token }
        : null,
    };
  } catch {
    return null;
  }
}
