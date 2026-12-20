/**
 * "Who is doing the task now?", answered by the Assistant for a study whose page saves progress
 * (a field task, a booking, a diary over several visits): the same data as the Results page's
 * "Task progress" section, read with the platform's own code (src/lib/studyProgress.js), never guessed.
 *
 * Nothing is written.
 */
import { progressPeople, sharedTables } from '../../src/lib/studyProgress.js';
import { studySavesProgress } from '../../src/lib/participantServices.js';

export const TASK_PROGRESS_TOOL = 'survey_task_progress';

export const TASK_PROGRESS_DESCRIPTION = [
  'Read where the participants of this study are in its task, for a study whose page saves progress (a field task, a booking, a diary over several visits):',
  'who is part-way and who has finished, when each started and last saved, how many answers, list items (GPS points, log entries) and photos they have sent, and who holds which place in the study\'s shared tables (a device, a time slot).',
  'The same data as the "Task progress" section of the Results tab. It takes no arguments and changes nothing.',
  'For what the submitted answers show, use survey_results_summary.',
].join(' ');

export const TASK_PROGRESS_PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  properties: {},
};

export const TASK_PROGRESS_RULE = `When the researcher asks who is doing the task, how far people are, who has not finished, who holds a device or a time slot, or whether someone sent their photos or route, call ${TASK_PROGRESS_TOOL} and answer only from what it returns. Times in it are UTC: give them in the researcher's time when you know it, otherwise say they are UTC. Name participants by the short id it gives. People listed under onlyOpened opened the link and saved nothing: do not count them as doing the task. sharedTables lists only the places someone holds: it does not know which places exist, so never say which or how many are free. The platform cannot see which step of the page a person is on: judge how far they are from their answers, lists and photos, and say so. When it returns savesProgress: false, say that this study's page does not keep progress, so only submitted responses exist (survey_results_summary).`;

const MAX_PEOPLE = 40;
const MAX_HOLDERS = 60;

const shortId = (id) => {
  const text = String(id || '');
  return text.length > 14 ? `${text.slice(0, 6)}…${text.slice(-4)}` : text;
};

const lastPosition = (items) => {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const it = items[i] || {};
    const lat = Number(it.lat ?? it.latitude);
    const lng = Number(it.lng ?? it.lon ?? it.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5, at: it.at || null };
  }
  return null;
};

/** One participant as the model sees them: counts and labels, not the raw data. */
export function personSummary(one) {
  const lists = {};
  Object.entries(one.lists || {}).forEach(([name, items]) => {
    const position = lastPosition(items);
    lists[name] = { items: items.length, lastAt: items.length ? items[items.length - 1].at || null : null, ...(position ? { lastPosition: position } : {}) };
  });
  return {
    participant: shortId(one.participant_id),
    status: one.status,
    startedAt: one.started_at || null,
    lastSavedAt: one.updated_at || null,
    ...(one.finished_at ? { finishedAt: one.finished_at } : {}),
    // No step number: only AI-written pages keep progress, and such a page is one screen to the
    // platform (its own steps are not known), so the number was always the same.
    answered: Object.keys(one.answers || {}).length,
    lists,
    photos: (one.files || []).map((f) => ({ label: f.label || f.name || '', at: f.at || null })),
    answerChanges: (one.history || []).length,
    holds: (one.shared || []).map((s) => `${s.table} · ${s.cell}`),
  };
}

/**
 * @param {object} io
 * @param {() => Promise<object>} io.read  the study's row (throws when the researcher may not open it)
 * @param {() => Promise<{progress: object[], records: object[], cells: object[], missing?: boolean, truncated?: boolean}>} io.load
 */
export async function taskProgress(args, io) {
  const row = await io.read();
  const config = row?.survey_config_draft ?? row?.survey_config ?? {};
  const published = row?.survey_config ?? null;
  if (!studySavesProgress(config) && !(published && studySavesProgress(published))) {
    return {
      success: true,
      savesProgress: false,
      summary: 'This study\'s page does not save progress',
      note: 'The page does not keep participants\' progress (no photos, lists, shared table or continue link), so there is nothing part-way to show: only submitted responses exist.',
    };
  }
  const data = await io.load();
  if (data?.missing) {
    return { success: true, savesProgress: true, available: false, summary: 'Saving progress is not switched on for the platform yet', note: 'The platform\'s database does not have the progress tables yet.' };
  }
  const everyone = progressPeople(data, []).filter((one) => !one.is_test);
  const tests = progressPeople(data, []).length - everyone.length;
  const working = everyone.filter((one) => one.status !== 'opened');
  const opened = everyone.filter((one) => one.status === 'opened');
  const inProgress = working.filter((one) => one.status === 'in_progress').length;
  const finished = working.filter((one) => one.status === 'finished').length;
  const tables = sharedTables(data.cells || []).map((t) => ({
    table: t.table,
    held: t.cells.flatMap((c) => c.holders.map((h) => ({ cell: c.cell, by: shortId(h.participant_id), note: h.note ?? null, since: h.at || null }))).slice(0, MAX_HOLDERS),
  }));
  return {
    success: true,
    savesProgress: true,
    available: true,
    summary: `Task progress: ${inProgress} in progress, ${finished} finished${opened.length ? `, ${opened.length} only opened the link` : ''}`,
    timesAre: 'UTC',
    counts: { inProgress, finished, onlyOpened: opened.length, testFillsLeftOut: tests },
    people: working.slice(0, MAX_PEOPLE).map(personSummary),
    ...(working.length > MAX_PEOPLE ? { morePeople: working.length - MAX_PEOPLE } : {}),
    onlyOpened: opened.slice(0, MAX_PEOPLE).map((one) => ({ participant: shortId(one.participant_id), openedAt: one.started_at || null })),
    sharedTables: tables,
    ...(tables.length ? { sharedTablesNote: 'Only the places someone holds are listed; which places exist (and so which are free) is not known here.' } : {}),
    ...(data.truncated ? { note: 'Only the first part of a very long list was read; counts of list items may be low.' } : {}),
  };
}
