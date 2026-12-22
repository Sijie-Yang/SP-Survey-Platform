/**
 * The researcher's view of what participants saved along the way, for studies whose page
 * saves progress (see src/lib/participantServices.js and supabase/participant_progress.sql):
 *   - each participant's progress (started, last saved, finished or not, the answers so far),
 *   - the lists the page added to (positions, steps…), the photos and files they sent
 *     (list "_files"), every changed answer (list "_history"), shared-table moves ("_shared"),
 *   - who holds which cell of each shared table now.
 * Read with the researcher's own sign-in: the database only returns studies they own or
 * help with. Nothing here knows what a study is about.
 */


const PAGE = 1000;

/** The list SPSite.mark keeps its time marks in (lab devices: eye tracker, EEG, headset). */
export const MARKS_LIST = 'marks';
/** SPSite.gaze keeps each tracked element's points ([t_ms, x, y], shares of the element) in this list. */
export const GAZE_LIST = 'gaze';
/** SPSite.vr keeps where people looked in each panorama ([t_ms, x, y], shares of the panorama) in this list. */
export const VIEW_LIST = 'view';
const MAX_RECORDS = 50000;

const INTERNAL_KEYS = new Set(['__sp_page_text', '__sp_requests']);

async function readAll(query, { max = MAX_RECORDS } = {}) {
  const out = [];
  for (let from = 0; from < max; from += PAGE) {
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await query().range(from, Math.min(from + PAGE, max) - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

/** True when the database has not got the tables yet (the SQL file was not run). */
export const missingTables = (error) => /relation .* does not exist|could not find the table|schema cache/i.test(String(error?.message || error || ''));

/**
 * { progress, records, cells, truncated } straight from the database, or { missing: true }
 * before supabase/participant_progress.sql was run.
 */
export async function loadStudyProgress(supabase, projectId) {
  if (!supabase || !projectId) return { progress: [], records: [], cells: [] };
  try {
    const [progress, records, cells] = await Promise.all([
      readAll(() => supabase.from('participant_progress')
        .select('participant_id, draft, is_test, created_at, updated_at, completed_at')
        .eq('project_id', projectId).order('updated_at', { ascending: false })),
      readAll(() => supabase.from('participant_records')
        .select('id, participant_id, list, item, recorded_at, created_at')
        .eq('project_id', projectId).order('id', { ascending: true })),
      readAll(() => supabase.from('shared_cells')
        .select('tbl, cell, participant_id, note, claimed_at')
        .eq('project_id', projectId).order('claimed_at', { ascending: true })),
    ]);
    return { progress, records, cells, truncated: records.length >= MAX_RECORDS };
  } catch (error) {
    if (missingTables(error)) return { progress: [], records: [], cells: [], missing: true };
    throw error;
  }
}

/** A researcher frees one place in a shared table (someone gave the device back, a booking was cancelled). */
export async function releaseSharedCell(supabase, projectId, { tbl, cell, participant_id: participantId }) {
  const { error } = await supabase.from('shared_cells').delete()
    .eq('project_id', projectId).eq('tbl', tbl).eq('cell', cell).eq('participant_id', participantId);
  if (error) throw error;
}

const answersOf = (draft) => {
  const data = draft?.surveyData && typeof draft.surveyData === 'object' ? draft.surveyData : {};
  const out = {};
  Object.keys(data).forEach((key) => { if (!INTERNAL_KEYS.has(key)) out[key] = data[key]; });
  return out;
};

/**
 * One entry per participant who saved progress, joined with what the responses table says:
 * { participant_id, status: 'finished' | 'in_progress' | 'opened' (saved nothing yet), is_test, started_at, updated_at,
 *   finished_at, answers, lists: { name: [{ ...item, at }] }, files: [...], history: [...],
 *   shared: [{ table, cell, note, at }] }.
 * `rows` are the loaded responses: a participant there counts as finished even when the
 * progress row has not caught up.
 */
export function progressPeople(data, rows = []) {
  const finishedIds = new Set((rows || []).map((r) => String(r?.participant_id || '')).filter(Boolean));
  const people = new Map();
  const person = (id) => {
    const key = String(id);
    if (!people.has(key)) people.set(key, { participant_id: key, status: 'in_progress', is_test: false, started_at: null, updated_at: null, finished_at: null, answers: {}, lists: {}, files: [], history: [], shared: [] });
    return people.get(key);
  };
  (data?.progress || []).forEach((p) => {
    const one = person(p.participant_id);
    one.is_test = Boolean(p.is_test);
    one.started_at = p.created_at || null;
    one.updated_at = p.updated_at || null;
    one.finished_at = p.completed_at || null;
    one.answers = answersOf(p.draft);
    if (typeof p.draft?.currentPageNo === 'number') one.page = p.draft.currentPageNo + 1;
  });
  (data?.records || []).forEach((r) => {
    const one = person(r.participant_id);
    const item = r.item && typeof r.item === 'object' && !Array.isArray(r.item) ? r.item : { value: r.item };
    const entry = { ...item, at: r.recorded_at || r.created_at };
    if (r.list === '_files') one.files.push(entry);
    else if (r.list === '_history') one.history.push(entry);
    else if (r.list !== '_shared') (one.lists[r.list] = one.lists[r.list] || []).push(entry);
    if (!one.updated_at || String(entry.at) > String(one.updated_at)) one.updated_at = entry.at;
  });
  (data?.cells || []).forEach((c) => {
    person(c.participant_id).shared.push({ table: c.tbl, cell: c.cell, note: c.note ?? null, at: c.claimed_at });
  });
  people.forEach((one) => {
    if (one.finished_at || finishedIds.has(one.participant_id)) one.status = 'finished';
    else if (onlyOpened(one)) one.status = 'opened';
  });
  return [...people.values()].sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
}

/**
 * Opened the link and saved nothing: no answer, list item, file, changed answer or shared place.
 * Shown apart as "只打开过" (status 'opened'), never counted as doing the task.
 */
export function onlyOpened(one) {
  return Boolean(one)
    && !Object.keys(one.answers || {}).length
    && !Object.values(one.lists || {}).some((items) => items.length)
    && !(one.files || []).length && !(one.history || []).length && !(one.shared || []).length;
}

/** Shared tables as { table, cells: [{ cell, holders: [{ participant_id, note, at }] }] }. */
export function sharedTables(cells = []) {
  const tables = new Map();
  (cells || []).forEach((c) => {
    if (!tables.has(c.tbl)) tables.set(c.tbl, new Map());
    const byCell = tables.get(c.tbl);
    if (!byCell.has(c.cell)) byCell.set(c.cell, []);
    byCell.get(c.cell).push({ participant_id: c.participant_id, note: c.note ?? null, at: c.claimed_at });
  });
  return [...tables.entries()].map(([table, byCell]) => ({
    table,
    cells: [...byCell.entries()].map(([cell, holders]) => ({ cell, holders })).sort((a, b) => a.cell.localeCompare(b.cell, undefined, { numeric: true })),
  })).sort((a, b) => a.table.localeCompare(b.table));
}

/** What a participant's record gives the model's code: no internal history, short lists kept whole. */
export function personForAnalysis(one, { maxPerList = 2000 } = {}) {
  if (!one) return {};
  const lists = {};
  Object.entries(one.lists || {}).forEach(([name, items]) => { lists[name] = items.slice(-maxPerList); });
  return {
    status: one.status,
    started_at: one.started_at,
    updated_at: one.updated_at,
    lists,
    files: (one.files || []).map((f) => ({ id: f.id, name: f.name, type: f.type, size: f.size, label: f.label || '', at: f.at })),
    shared: one.shared || [],
  };
}

/**
 * People still doing the task, as rows the Results page can analyse next to the submitted responses:
 * the answers they have saved so far, marked `_spInProgress` (never written anywhere, never exported).
 * Test fills and people with no answer yet are left out.
 */
export function inProgressRows(people, surveyConfig = null) {
  // Stored the way a submitted response stores its answers ({ type, answer, … } per question), so the
  // charts read both alike. No image was recorded with a draft: an image question gets none.
  const types = {};
  const walk = (elements) => (elements || []).forEach((el) => {
    if (!el || typeof el !== 'object') return;
    if (el.name && el.type && el.type !== 'panel') types[el.name] = el.type;
    walk(el.elements);
    walk(el.templateElements);
  });
  (surveyConfig?.pages || []).forEach((page) => walk(page?.elements));
  return (people || [])
    .filter((one) => !one.is_test && one.status !== 'finished' && Object.keys(one.answers || {}).length)
    .map((one) => ({
      id: `in-progress:${one.participant_id}`,
      participant_id: one.participant_id,
      created_at: one.updated_at || one.started_at || null,
      responses: Object.fromEntries(Object.entries(one.answers).map(([name, answer]) => [name, {
        type: types[name] || null, answer, shown_images: [], shown_media_ids: [], shown_media_set: null, shown_media_group: null, shown_media_categories: null, shown_media: [],
      }])),
      survey_metadata: { in_progress: true },
      _spInProgress: true,
    }));
}

/** Rows for the progress export: one per participant, one per list item, one per file, one per shared cell. */
export function progressExportFiles(people, tables) {
  const cell = (value) => {
    if (value === null || value === undefined) return '';
    let text = typeof value === 'object' ? JSON.stringify(value) : String(value);
    if (/^[=+\-@]/.test(text) && !/^-?\d/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const csv = (columns, rows) => `\ufeff${[columns.join(','), ...rows.map((r) => r.map(cell).join(','))].join('\r\n')}\r\n`;
  const peopleCsv = csv(['participant_id', 'status', 'test', 'page', 'started_at', 'updated_at', 'finished_at', 'answers'],
    people.map((p) => [p.participant_id, p.status, p.is_test ? 'yes' : '', p.page ?? '', p.started_at, p.updated_at, p.finished_at, p.answers]));
  const listRows = [];
  const markRows = [];
  const gazeRows = [];
  const viewRows = [];
  people.forEach((p) => Object.entries(p.lists).forEach(([name, items]) => items.forEach((item) => {
    const { at, ...rest } = item;
    if (name === MARKS_LIST) {
      // SPSite.mark: one row per mark, the times as their own columns, to line a lab device's data up.
      const { mark, clock_ms: clockMs, t_ms: tMs, screen, name: fileName, ...info } = rest;
      markRows.push([p.participant_id, mark ?? '', clockMs ?? '', tMs ?? '', at, screen ?? '', fileName ?? '', Object.keys(info).length ? info : '']);
    } else if (name === GAZE_LIST && Array.isArray(rest.points)) {
      // SPSite.gaze: one row per point, x and y as shares of the element (0 = left/top, 1 = right/bottom).
      rest.points.forEach((pt) => {
        if (Array.isArray(pt)) gazeRows.push([p.participant_id, rest.name ?? '', rest.screen ?? '', pt[0], pt[1], pt[2]]);
      });
    } else if (name === VIEW_LIST && Array.isArray(rest.points)) {
      // SPSite.vr: one row per point, x and y as shares of the panorama (0.5, 0.5 = its middle at the horizon).
      rest.points.forEach((pt) => {
        if (Array.isArray(pt)) viewRows.push([p.participant_id, rest.name ?? '', rest.screen ?? '', rest.mode ?? '', pt[0], pt[1], pt[2]]);
      });
    } else listRows.push([p.participant_id, name, at, rest]);
  })));
  const fileRows = [];
  people.forEach((p) => p.files.forEach((f) => fileRows.push([p.participant_id, f.id, f.name, f.label || '', f.type, f.size, f.at])));
  const historyRows = [];
  people.forEach((p) => p.history.forEach((h) => historyRows.push([p.participant_id, h.at, h.key, h.before, h.after])));
  const sharedRows = [];
  tables.forEach((t) => t.cells.forEach((c) => c.holders.forEach((h) => sharedRows.push([t.table, c.cell, h.participant_id, h.note, h.at]))));
  return [
    { path: 'progress/participants.csv', content: peopleCsv },
    { path: 'progress/lists.csv', content: csv(['participant_id', 'list', 'at', 'item'], listRows) },
    ...(markRows.length ? [{ path: 'progress/marks.csv', content: csv(['participant_id', 'mark', 'clock_ms', 't_ms', 'time', 'screen', 'name', 'info'], markRows) }] : []),
    ...(gazeRows.length ? [{ path: 'progress/gaze.csv', content: csv(['participant_id', 'name', 'screen', 't_ms', 'x', 'y'], gazeRows) }] : []),
    ...(viewRows.length ? [{ path: 'progress/view.csv', content: csv(['participant_id', 'name', 'screen', 'mode', 't_ms', 'x', 'y'], viewRows) }] : []),
    { path: 'progress/files.csv', content: csv(['participant_id', 'file_id', 'name', 'label', 'type', 'size', 'at'], fileRows) },
    { path: 'progress/answer_changes.csv', content: csv(['participant_id', 'at', 'key', 'before', 'after'], historyRows) },
    { path: 'progress/shared_cells.csv', content: csv(['table', 'cell', 'participant_id', 'note', 'claimed_at'], sharedRows) },
  ];
}
