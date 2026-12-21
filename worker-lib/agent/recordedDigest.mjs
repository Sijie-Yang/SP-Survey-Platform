/**
 * What a study's page recorded along the way (SPSite.addRecord, SPSite.gaze, SPSite.mark, files), counted for
 * the Assistant. These records are not in the answers, so the platform's tables do not show them; the Results
 * page draws them in an analysis panel (eye-tracking points on the pictures, a route on a map) with code that
 * runs only in the browser. Without these counts the Assistant cannot know they exist.
 *
 * Counts only, by the platform's own code: no model reads the records.
 */
import { progressPeople } from '../../src/lib/studyProgress.js';

const MAX_NAMES = 12;

/** One list: how many items, from how many people; items that carry points (eye tracking) by picture. */
function listDigest(entries) {
  const people = new Set();
  const byName = new Map();
  let items = 0;
  let points = 0;
  let withPoints = false;
  entries.forEach(({ person, item }) => {
    items += 1;
    people.add(person);
    const n = Array.isArray(item?.points) ? item.points.length : null;
    if (n != null) { withPoints = true; points += n; }
    const name = typeof item?.name === 'string' && item.name ? item.name : null;
    if (name && n != null) {
      const one = byName.get(name) || { name, points: 0, people: new Set() };
      one.points += n;
      one.people.add(person);
      byName.set(name, one);
    }
  });
  const pictures = [...byName.values()].sort((a, b) => b.points - a.points);
  return {
    items,
    people: people.size,
    ...(withPoints ? { points, pictures: pictures.length, byPicture: pictures.slice(0, MAX_NAMES).map((p) => ({ name: p.name, points: p.points, people: p.people.size })) } : {}),
  };
}

/**
 * @param {{progress: object[], records: object[]}} data  rows of participant_progress and participant_records
 * @param {{ tests?: boolean }} options  tests: true counts the test fills, false everyone else
 * @returns {null | { of: 'test_fills' | 'participants', people: number, lists: object, files: number, note: string }}
 */
export function recordedDigest(data, { tests = false } = {}) {
  const everyone = progressPeople(data || {}, []).filter((one) => Boolean(one.is_test) === Boolean(tests));
  const byList = new Map();
  let files = 0;
  const people = new Set();
  everyone.forEach((one) => {
    files += (one.files || []).length;
    if ((one.files || []).length) people.add(one.participant_id);
    Object.entries(one.lists || {}).forEach(([name, items]) => {
      if (!items.length) return;
      people.add(one.participant_id);
      const list = byList.get(name) || [];
      items.forEach((item) => list.push({ person: one.participant_id, item }));
      byList.set(name, list);
    });
  });
  if (!byList.size && !files) return null;
  const lists = {};
  byList.forEach((entries, name) => { lists[name] = listDigest(entries); });
  const who = tests ? 'test fill(s)' : 'participant(s)';
  const parts = [];
  if (lists.gaze?.points) parts.push(`eye tracking: ${lists.gaze.points} gaze points on ${lists.gaze.pictures} picture(s) from ${lists.gaze.people} ${who}`);
  Object.entries(lists).forEach(([name, d]) => { if (name !== 'gaze' || !d.points) parts.push(`list "${name}": ${d.items} item(s) from ${d.people} ${who}`); });
  if (files) parts.push(`${files} file(s) sent`);
  return {
    of: tests ? 'test_fills' : 'participants',
    people: people.size,
    lists,
    files,
    note: `Recorded by the page along the way, besides the answers: ${parts.join('; ')}. These records exist now and are not in the tables of the summary or of a saved analysis. The Results page draws them in an analysis panel whose request asks for it (${lists.gaze?.points ? 'an attention map: the gaze points on each picture' : 'for example a route on a map or the photos'}): that part is drawn in the researcher's browser, so its picture is never in a tool result. When asked whether it can be seen, answer from these counts: yes, in that panel on the Results page${tests ? ' (under "practice and test fills"), on the platform\'s sample pictures, because the study has no images of its own yet' : ''}.`,
  };
}
