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

/** The lists of a digest whose items carry points on pictures (eye tracking): what an analysis panel draws. */
function pointLists(recorded) {
  return Object.entries(recorded?.lists || {}).filter(([, d]) => Number(d?.points) > 0).map(([name, d]) => ({ name, points: d.points, pictures: d.pictures || 0 }));
}

/** true when a reply leaves out the points the page recorded: it then cannot have told the researcher about them. */
export function replyLeavesOutRecorded(recorded, text) {
  const lists = pointLists(recorded);
  return lists.length > 0 && !lists.some((one) => String(text || '').replace(/[,\s]/g, '').includes(String(one.points)));
}

/** Said once to the model before a reply that leaves the recorded points out. */
export function recordedReminder(recorded) {
  const lists = pointLists(recorded);
  if (!lists.length) return '';
  const tests = recorded.of === 'test_fills';
  const what = lists.map((one) => `${one.points} ${one.name === 'gaze' ? 'gaze points' : `points in list "${one.name}"`} on ${one.pictures} picture(s)`).join('; ');
  return `Before you reply, a fact from the platform's own records that your reply left out: the page recorded ${what} from ${tests ? 'the test fill(s)' : 'the participants'}. These points exist now, and an analysis panel on the Results page draws them on the pictures now (an attention map)${tests ? ', under "practice and test fills", on the platform\'s sample pictures' : ''}. Write your reply again so that it says this with these numbers. Do not say the map cannot be seen, that there are no points to draw, or that images must be uploaded before it can be seen${tests ? ': uploading is needed for the real data collection, not for seeing this' : ''}.`;
}

/**
 * The platform's own line under a reply that still leaves the recorded points out (the model's reply is not
 * trusted to carry them). '' when there is nothing to add.
 */
export function recordedReplyNote(recorded, text) {
  if (!replyLeavesOutRecorded(recorded, text)) return '';
  const lists = pointLists(recorded);
  const tests = recorded.of === 'test_fills';
  if (/[\u4e00-\u9fff]/.test(String(text || ''))) {
    const what = lists.map((one) => `${one.points} 个${one.name === 'gaze' ? '注视点' : `“${one.name}”里的点`}，在 ${one.pictures} 张图上`).join('；');
    return `（平台核对：${tests ? '试填' : '参与者'}填的过程中，页面记下了 ${what}。结果页${tests ? '切到“仅练习和试填”后，' : ''}分析面板现在就能把这些点画在图上（注意力图）${tests ? '，画在平台的示例图片上，不用先上传图片' : ''}。）`;
  }
  const what = lists.map((one) => `${one.points} ${one.name === 'gaze' ? 'gaze points' : `points in "${one.name}"`} on ${one.pictures} picture(s)`).join('; ');
  return `(Platform check: while ${tests ? 'the test fill was' : 'participants were'} filling in, the page recorded ${what}. On the Results page${tests ? ', under "practice and test fills",' : ''} an analysis panel draws these points on the pictures now (an attention map)${tests ? ', on the platform\'s sample pictures; no upload is needed to see it' : ''}.)`;
}
