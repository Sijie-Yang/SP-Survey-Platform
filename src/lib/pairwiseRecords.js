/**
 * Two-picture comparisons a page recorded in its own format.
 *
 * AI-written pages often run a pairwise task themselves: each round shows two
 * files and the page records which one was picked. The platform stores the
 * record as sent (a custom question), so Results showed only a count. This
 * reads such records as matches (winner, loser) so the usual pairwise
 * statistics run on them, with no model.
 *
 * Two shapes are read, and nothing else:
 *  1. The record itself says which file won: the value is one of the two shown
 *     file names, or an object with a field such as `chosen` holding it, or it
 *     names both sides (`left`, `right`) and says `position: "left"`.
 *  2. The record only says which file was left and which right, and plain
 *     questions answered in the same round say "A" / "B" (or left / right).
 *     Each such question becomes one category. The rounds must line up in
 *     time (the layout of a round is recorded before its answers and the
 *     answers before the next layout), else that question is left out.
 *
 * Nothing is guessed: when one round with two files cannot be read, no
 * matches are returned at all.
 */

const WIN_KEYS = ['chosen', 'choice', 'winner', 'selected', 'picked', 'pick', 'preferred', 'prefer', 'selection', 'answer', 'value', 'result'];
const SIDE_KEYS = ['position', 'side', 'chosenSide', 'chosen_side', 'chosenPosition', 'chosen_position'];
const FIRST_KEYS = ['left', 'a', 'A', 'imageA', 'image_a', 'first', 'leftImage', 'left_image'];
const SECOND_KEYS = ['right', 'b', 'B', 'imageB', 'image_b', 'second', 'rightImage', 'right_image'];
const FIRST_WORDS = new Set(['left', 'a', '左', '左边', '左图', '图a']);
const SECOND_WORDS = new Set(['right', 'b', '右', '右边', '右图', '图b']);
const TIE_WORDS = new Set(['tie', 'equal', 'same', 'both', 'neither', 'none', 'draw', 'similar', 'no_difference', '差不多', '两者差不多', '一样', '相同', '无差别']);
// A layout recorded up to this long after an answer of the round before still counts as "after".
const CLOCK_SLACK_MS = 1000;

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const word = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
const baseName = (ref) => String(ref || '').split(/[?#]/)[0].split('/').pop();

function sideOf(value) {
  const w = word(value);
  if (FIRST_WORDS.has(w)) return 0;
  if (SECOND_WORDS.has(w)) return 1;
  return -1;
}

/** Which of the two shown files a value names (its index), or -1. */
function shownIndex(value, shown) {
  if (typeof value !== 'string' || !value.trim()) return -1;
  const text = value.trim();
  const exact = shown.findIndex((name) => name === text);
  if (exact >= 0) return exact;
  const base = baseName(text);
  const hits = shown.map((name, i) => (baseName(name) === base ? i : -1)).filter((i) => i >= 0);
  return hits.length === 1 ? hits[0] : -1;
}

function shownNames(trial) {
  const ids = Array.isArray(trial?.shown_media_ids) && trial.shown_media_ids.length ? trial.shown_media_ids
    : Array.isArray(trial?.shown_media) && trial.shown_media.length ? trial.shown_media.map((m) => m?.name || m?.url || '')
      : Array.isArray(trial?.shown_images) ? trial.shown_images.map(baseName) : [];
  return ids.filter(Boolean).map(String);
}

const timeOf = (v) => { const t = v ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };

/** The stored entries of one answer: [{ value, shown, index, at }]. */
function entriesOf(stored) {
  if (!isObject(stored) || !Array.isArray(stored.trials)) {
    if (isObject(stored) && 'answer' in stored && ('shown_images' in stored || 'shown_media_ids' in stored)) {
      return [{ value: stored.answer, shown: shownNames(stored), index: 0, at: null }];
    }
    return [];
  }
  return stored.trials.map((t, i) => ({
    value: isObject(t) && 'answer' in t ? t.answer : t?.value,
    shown: shownNames(t),
    index: Number.isInteger(t?.trial_index) ? t.trial_index : i,
    at: timeOf(t?.answered_at),
  }));
}

/** [first, second] file names when the record names both sides itself, else null. */
function namedSides(value, shown) {
  if (!isObject(value)) return null;
  const pick = (keys) => keys.map((k) => shownIndex(value[k], shown)).find((i) => i >= 0);
  const first = pick(FIRST_KEYS);
  const second = pick(SECOND_KEYS);
  if (first === undefined || second === undefined || first === second) return null;
  return [shown[first], shown[second]];
}

/** What the record itself says: { winner } (a shown name), { tie: true } or null (says nothing readable). */
function ownVerdict(value, shown, sides) {
  if (typeof value === 'string') {
    if (TIE_WORDS.has(word(value))) return { tie: true };
    const i = shownIndex(value, shown);
    return i >= 0 ? { winner: shown[i] } : null;
  }
  if (!isObject(value)) return null;
  let byName = null;
  let tie = false;
  for (const key of WIN_KEYS) {
    const v = value[key];
    if (typeof v !== 'string') continue;
    if (TIE_WORDS.has(word(v))) { tie = true; break; }
    const i = shownIndex(v, shown);
    if (i >= 0) { byName = shown[i]; break; }
  }
  let bySide = null;
  if (sides) {
    for (const key of [...SIDE_KEYS, ...WIN_KEYS]) {
      const s = sideOf(value[key]);
      if (s >= 0) { bySide = sides[s]; break; }
      if (SIDE_KEYS.includes(key) && TIE_WORDS.has(word(value[key]))) tie = true;
    }
  }
  if (byName && bySide && byName !== bySide) return null; // the record contradicts itself
  if (byName || bySide) return { winner: byName || bySide };
  return tie ? { tie: true } : null;
}

/** A companion question's answers by round, when every one is a side or a tie and the rounds line up in time. */
function companionRounds(list, own) {
  if (!Array.isArray(list) || list.length !== own.length) return null;
  const byIndex = new Map();
  for (const t of list) {
    const side = sideOf(t?.answer);
    const tie = TIE_WORDS.has(word(t?.answer));
    if (side < 0 && !tie) return null;
    byIndex.set(t.index, { side, tie, at: timeOf(t.answered_at) });
  }
  const sorted = [...own].sort((a, b) => a.index - b.index);
  let checked = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    const c = byIndex.get(sorted[i].index);
    if (!c) return null;
    if (c.at == null || sorted[i].at == null) continue;
    if (c.at + CLOCK_SLACK_MS < sorted[i].at) return null; // answered before its pictures were recorded
    const next = sorted[i + 1];
    if (next && next.at != null && c.at > next.at + CLOCK_SLACK_MS) return null; // answered after the next round's pictures
    checked += 1;
  }
  return checked > 0 || sorted.length === 1 ? byIndex : null;
}

/**
 * Matches found in the records of one question.
 * records: buildAnalysisRecords(...) (record.answer as stored; record.companions for shape 2).
 * Returns null when the records are not two-picture comparisons the platform can read for sure.
 * Else { matches: [{ winner, loser, category? }], ties, rounds, participants, categories, source: 'record' | 'questions' }.
 */
export function pairwiseMatches(records, { titles = {} } = {}) {
  const matches = [];
  const dropped = new Set();
  const used = new Set();
  let ties = 0;
  let rounds = 0;
  let unread = 0;
  let fromRecord = 0;
  const people = new Set();
  const perRecord = [];
  (records || []).forEach((record, r) => {
    const all = entriesOf(record?.answer);
    const own = all.filter((e) => new Set(e.shown).size === 2 && e.shown.length === 2);
    if (!own.length) return;
    // Rounds that show another number of files: not a plain pairwise task.
    if (own.length !== all.filter((e) => e.shown.length > 0).length) { unread += 1; return; }
    perRecord.push({ record, own, who: record?.participant_id || `row_${r + 1}` });
  });
  if (!perRecord.length || unread) return null;
  // Shape 1 first: the record says who won.
  const needQuestions = [];
  perRecord.forEach((item) => {
    const verdicts = item.own.map((e) => ({ e, sides: namedSides(e.value, e.shown), v: null }));
    verdicts.forEach((x) => { x.v = ownVerdict(x.e.value, x.e.shown, x.sides); });
    if (verdicts.every((x) => x.v)) {
      verdicts.forEach((x) => {
        rounds += 1;
        fromRecord += 1;
        people.add(item.who);
        if (x.v.tie) { ties += 1; return; }
        matches.push({ winner: x.v.winner, loser: x.e.shown.find((n) => n !== x.v.winner) });
      });
    } else if (verdicts.every((x) => !x.v && x.sides)) {
      needQuestions.push({ ...item, verdicts });
    } else {
      unread += 1;
    }
  });
  if (unread || (fromRecord && needQuestions.length)) return null;
  if (needQuestions.length) {
    // Only questions that read cleanly in every submission count.
    const names = new Set();
    needQuestions.forEach((item) => Object.keys(item.record?.companions || {}).forEach((n) => names.add(n)));
    const perName = new Map();
    names.forEach((name) => {
      const list = [];
      for (const item of needQuestions) {
        const roundsOf = companionRounds(item.record?.companions?.[name], item.own);
        if (!roundsOf) { dropped.add(name); return; }
        list.push(roundsOf);
      }
      perName.set(name, list);
    });
    if (!perName.size) return null;
    needQuestions.forEach((item, k) => {
      people.add(item.who);
      rounds += item.verdicts.length;
      perName.forEach((list, name) => {
        used.add(name);
        item.verdicts.forEach((x) => {
          const c = list[k].get(x.e.index);
          if (c.tie) { ties += 1; return; }
          matches.push({ winner: x.sides[c.side], loser: x.sides[1 - c.side], category: String(titles[name] || name) });
        });
      });
    });
  }
  if (!matches.length) return null;
  return {
    matches,
    ties,
    rounds,
    participants: people.size,
    categories: [...used].map((name) => String(titles[name] || name)),
    left_out: [...dropped],
    source: needQuestions.length ? 'questions' : 'record',
  };
}

/**
 * For shape 2: the plain questions of one submission answered round by round with no files of their own.
 * { name: [{ index, answer, answered_at }] }, or null.
 */
export function roundCompanions(responses, ownName) {
  const own = responses?.[ownName];
  if (!isObject(own) || !Array.isArray(own.trials) || !own.trials.length) return null;
  const out = {};
  Object.entries(responses).forEach(([name, stored]) => {
    if (name === ownName || name.startsWith('__') || !isObject(stored) || !Array.isArray(stored.trials)) return;
    if (stored.trials.length !== own.trials.length) return;
    if (!stored.trials.every((t) => isObject(t) && typeof t.answer === 'string' && !(t.shown_images || []).length)) return;
    out[name] = stored.trials.map((t, i) => ({ index: Number.isInteger(t.trial_index) ? t.trial_index : i, answer: t.answer, answered_at: t.answered_at || null }));
  });
  return Object.keys(out).length ? out : null;
}

/** { question name: the words it is shown with }, for naming the categories. */
export function questionTitleMap(surveyConfig) {
  const out = {};
  const visit = (container) => (container?.elements || []).forEach((el) => {
    if (!el || typeof el !== 'object') return;
    if (Array.isArray(el.elements)) { visit(el); return; }
    if (!el.name) return;
    const title = el.title && typeof el.title === 'object' ? el.title.default || Object.values(el.title)[0] : el.title;
    if (title) out[el.name] = String(title);
  });
  (surveyConfig?.pages || []).forEach(visit);
  return out;
}
