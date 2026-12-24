import { messageWithPointed, pointedLabel, pointedMark } from './spSitePick';

/**
 * Studio's notes on a study page (the comments), as one list to see and to hand to the AI in one go.
 *
 * A note is about a thing clicked on the page ('thing'), words selected on it ('words'), the whole
 * screen it was made on ('screen'), or the whole study ('general'). Notes about a thing or words carry
 * a target the platform can find in the page's code; those get a number (①, ②, …), which also stands
 * on the thing in the preview.
 */
export const MAX_ROUND = 12;

const isEn = (language) => /^en/i.test(String(language || ''));
const hasTarget = (note) => Boolean(note?.targets?.[0]);

/** The open notes that point at something, in order: note id -> its number (1, 2, …). */
export function noteNumbers(notes = []) {
  const numbers = new Map();
  (Array.isArray(notes) ? notes : []).filter(hasTarget).forEach((note, index) => numbers.set(note.id, index + 1));
  return numbers;
}

/** What the preview needs to draw each numbered note on its thing. */
export function noteMarks(notes = []) {
  const numbers = noteNumbers(notes);
  return (Array.isArray(notes) ? notes : []).filter(hasTarget).map((note) => {
    const target = note.targets[0];
    return { n: String(numbers.get(note.id)), id: target.id || '', path: target.path || '', tag: target.tag || '', text: target.text || '', file: target.file || '', screen: target.screen || '' };
  });
}

/** "第 3 屏：街景评分 · 第 2 轮" for a note, from where it was made ('' when unknown). */
export function whereLabel(where, screens = [], language = 'zh') {
  if (!where || (!where.screenId && !where.title)) return '';
  const en = isEn(language);
  const at = (Array.isArray(screens) ? screens : []).findIndex((item) => item.id === where.screenId);
  const title = (at >= 0 ? screens[at].title : '') || where.title || where.screenId;
  const screen = at >= 0 ? (en ? `Screen ${at + 1}: ${title}` : `第 ${at + 1} 屏：${title}`) : title;
  return `${screen}${partLabel(where, at >= 0 ? screens[at] : null, language, ' · ')}`;
}

/** "第 2 轮 · 第 3 步：说明理由" for a place inside a screen ('' for a screen with neither rounds nor steps). */
export function partLabel(where, screen = null, language = 'zh', lead = '') {
  if (!where) return '';
  const en = isEn(language);
  const parts = [];
  if (Number(where.rounds) > 1) parts.push(en ? `round ${Number(where.round) + 1}` : `第 ${Number(where.round) + 1} 轮`);
  if (Number(where.steps) > 1) {
    const s = Number(where.step) || 0;
    const title = (Array.isArray(screen?.steps) ? screen.steps[s] : '') || where.stepTitle || '';
    parts.push((en ? `step ${s + 1}` : `第 ${s + 1} 步`) + (title ? (en ? `: ${title}` : `：${title}`) : ''));
  }
  return parts.length ? lead + parts.join(' · ') : '';
}

/**
 * How many open notes sit at each place of the contents: key `screen` (everything on that screen),
 * `screen#round`, and `screen#round#step`. A note on the whole study is at no place.
 */
export function noteCounts(notes = []) {
  const counts = new Map();
  const add = (key) => counts.set(key, (counts.get(key) || 0) + 1);
  (Array.isArray(notes) ? notes : []).forEach((note) => {
    const where = note.kind === 'general' ? null : note.where;
    if (!where?.screenId) return;
    const round = Number(where.round) || 0;
    add(where.screenId);
    add(`${where.screenId}#${round}`);
    if (Number(where.steps) > 1) add(`${where.screenId}#${round}#${Number(where.step) || 0}`);
  });
  return counts;
}

/**
 * The notes grouped by the screen they were made on, in the order of the page's contents; notes on
 * the whole study come last, notes of unknown place before them.
 * @returns {{ key: string, title: string, notes: object[] }[]}
 */
export function groupNotes(notes = [], screens = [], language = 'zh') {
  const en = isEn(language);
  const order = new Map((Array.isArray(screens) ? screens : []).map((item, index) => [item.id, index]));
  const groups = new Map();
  const put = (key, title, rank, note) => {
    if (!groups.has(key)) groups.set(key, { key, title, rank, notes: [] });
    groups.get(key).notes.push(note);
  };
  (Array.isArray(notes) ? notes : []).forEach((note) => {
    if (note.kind === 'general') { put('~general', en ? 'The whole study' : '总体意见', 100000, note); return; }
    const where = note.where;
    if (where && (where.screenId || where.title)) {
      const at = order.has(where.screenId) ? order.get(where.screenId) : -1;
      const title = (at >= 0 ? screens[at].title : '') || where.title || where.screenId;
      put(`s:${where.screenId || where.title}`, at >= 0 ? (en ? `Screen ${at + 1}: ${title}` : `第 ${at + 1} 屏：${title}`) : title, at >= 0 ? at : 50000, note);
      return;
    }
    // Made before notes kept their screen: the screen title the click itself saw, if any.
    const seen = note.targets?.[0]?.screen || '';
    put(`t:${seen}`, seen || (en ? 'Other' : '其他'), 60000, note);
  });
  return [...groups.values()].sort((a, b) => a.rank - b.rank).map(({ key, title, notes: list }) => ({
    key,
    title,
    notes: list.slice().sort((a, b) => ((Number(a.where?.round) || 0) - (Number(b.where?.round) || 0)) || ((Number(a.where?.step) || 0) - (Number(b.where?.step) || 0))),
  }));
}

/** The notes in the order the panel lists them: the numbers, the marks on the page and a round all go by it. */
export function orderNotes(notes = [], screens = []) {
  return groupNotes(notes, screens).flatMap((group) => group.notes);
}

/**
 * The notes of one round, split into those that point at something (at most MAX_ROUND, numbered in
 * this order for the AI) and the others. Notes over the limit wait for the next round.
 */
export function takeRound(notes = []) {
  const open = (Array.isArray(notes) ? notes : []).filter((note) => note?.id && String(note.text || '').trim());
  const pointing = open.filter(hasTarget);
  const others = open.filter((note) => !hasTarget(note));
  return { withTarget: pointing.slice(0, MAX_ROUND), rest: others.slice(0, MAX_ROUND), left: Math.max(0, pointing.length - MAX_ROUND) + Math.max(0, others.length - MAX_ROUND) };
}

/** The one message that hands a round of notes to the AI. */
export function roundMessage({ withTarget = [], rest = [] }, language = 'zh') {
  const en = isEn(language);
  const count = withTarget.length + rest.length;
  const lines = [en
    ? `Please change the page for these ${count} notes. Make every one of them; leave everything they do not name as it is.`
    : `请按下面 ${count} 条批注修改页面。每一条都要改到，没提到的地方保持原样。`];
  withTarget.forEach((note, index) => {
    lines.push(`${pointedMark(index)} ${pointedLabel(note.targets[0], language)}${en ? ': ' : '：'}${String(note.text).trim()}`);
  });
  rest.forEach((note) => {
    const where = note.kind === 'general' ? '' : whereLabel(note.where, [], language);
    const head = note.kind === 'general' || !where
      ? (en ? 'The whole study' : '总体')
      : (en ? `The whole screen "${where}"` : `整屏「${where}」`);
    lines.push(`· ${head}${en ? ': ' : '：'}${String(note.text).trim()}`);
  });
  return messageWithPointed(lines.join('\n'), withTarget.map((note) => note.targets[0]), language);
}

/**
 * What became of each note of a round, from what the platform itself knows about the page write
 * (never from the AI's reply): `facts` is pageWriteFacts of the run's tools, null when the run wrote nothing.
 * - changed: the code the platform had found for the note's thing is different now → closed.
 * - handed: the page was changed and the platform cannot check this note by itself (no code found for
 *   its thing, or a note on a whole screen or the whole study) → closed.
 * - unchanged: the code of its thing is as before, or the page was not changed at all → stays open.
 * @returns {{ id: string, text: string, result: 'changed'|'handed'|'unchanged', done: boolean }[]}
 */
export function roundOutcome({ withTarget = [], rest = [] }, facts) {
  const pageChanged = Boolean(facts) && facts.changed === 'page_changed' && facts.unchanged !== true;
  const byNumber = new Map((facts?.pointed || []).map((item) => [Number(item?.n), item]));
  const line = (note, result) => ({ id: note.id, text: String(note.text || ''), result, done: result !== 'unchanged' });
  return [
    ...withTarget.map((note, index) => {
      const found = byNumber.get(index + 1);
      if (!pageChanged) return line(note, 'unchanged');
      if (found?.located === true) return line(note, found.changed === true ? 'changed' : 'unchanged');
      return line(note, 'handed');
    }),
    ...rest.map((note) => line(note, pageChanged ? 'handed' : 'unchanged')),
  ];
}
