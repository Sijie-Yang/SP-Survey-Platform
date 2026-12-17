/**
 * Questions answered on the same screen as an image question.
 *
 * A page can repeat one screen several times: an image question draws the
 * picture and plain questions (single choice, rating, yes/no) under it are
 * answered about that picture. Only the image question records what was shown,
 * so the plain ones could not be analysed per image.
 *
 * The rule, in one line: a question with no image of its own that repeats as
 * many rounds as exactly one image question on the same page is about that
 * question's image in the same round of the same participant.
 *
 * Nothing is guessed: with two image questions of that many rounds on the page
 * there is no link. Stored responses are never changed; `storedResponseRow`
 * gives back the row exactly as saved.
 */
import { MEDIA_QUESTION_TYPES } from './mediaUtils.js';
import { stimulusUnitKey } from './mediaIdentity.js';

const NO_ANSWER_TYPES = new Set(['expression', 'html']);
const STORED = new WeakMap();

function elementsOf(container) {
  const out = [];
  for (const el of container?.elements || []) {
    if (!el || typeof el !== 'object') continue;
    if (Array.isArray(el.elements)) out.push(...elementsOf(el));
    else out.push(el);
  }
  return out;
}

const rounds = (question) => {
  const n = Number(question?.trialCount);
  return Number.isInteger(n) && n > 1 ? n : 0;
};

function hasOwnMedia(question) {
  return MEDIA_QUESTION_TYPES.has(question?.type)
    || Number(question?.imageCount) > 0
    || (Array.isArray(question?.mediaSlots) && question.mediaSlots.length > 0);
}

/** Map: question name → name of the image question whose image it is about. */
export function sameScreenLinks(surveyConfig) {
  const links = new Map();
  for (const page of surveyConfig?.pages || []) {
    const questions = elementsOf(page).filter((q) => q?.name);
    const hosts = questions.filter((q) => MEDIA_QUESTION_TYPES.has(q.type) && rounds(q));
    if (!hosts.length) continue;
    for (const q of questions) {
      const n = rounds(q);
      if (!n || hasOwnMedia(q) || NO_ANSWER_TYPES.has(q.type)) continue;
      const fit = hosts.filter((h) => rounds(h) === n);
      if (fit.length === 1) links.set(q.name, fit[0].name);
    }
  }
  return links;
}

function hostTrialMedia(row, hostName) {
  const host = row?.responses?.[hostName];
  if (!host || typeof host !== 'object' || !Array.isArray(host.trials)) return null;
  const byIndex = new Map();
  host.trials.forEach((trial, i) => {
    const images = trial?.shown_images?.length
      ? trial.shown_images
      : (row.displayed_images?.[`${hostName}__trials`]?.[i] || []);
    if (!images.length) return;
    byIndex.set(trial?.trial_index ?? i, { trial, images });
  });
  return byIndex.size ? byIndex : null;
}

function linkRow(row, links) {
  const answers = row?.responses;
  if (!answers || typeof answers !== 'object') return row;
  let next = null;
  for (const [name, hostName] of links) {
    const data = answers[name];
    if (!data || typeof data !== 'object' || !Array.isArray(data.trials)) continue;
    // The page recorded this question's own images: nothing to add.
    if (data.trials.some((trial) => trial?.shown_images?.length)) continue;
    const media = hostTrialMedia(row, hostName);
    if (!media) continue;
    let used = false;
    const trials = data.trials.map((trial, i) => {
      const from = media.get(trial?.trial_index ?? i);
      if (!from) return trial;
      used = true;
      const copy = {
        ...trial,
        shown_images: from.images,
        shown_media: Array.isArray(from.trial?.shown_media) ? from.trial.shown_media : [],
        shown_media_ids: Array.isArray(from.trial?.shown_media_ids) ? from.trial.shown_media_ids : [],
        shown_media_from: hostName,
      };
      for (const key of ['shown_media_set', 'shown_media_group', 'shown_media_categories']) {
        if (from.trial?.[key] !== undefined) copy[key] = from.trial[key];
      }
      return copy;
    });
    if (!used) continue;
    next = next || { ...answers };
    next[name] = { ...data, trials, shown_media_from: hostName };
  }
  if (!next) return row;
  const linked = { ...row, responses: next };
  STORED.set(linked, STORED.get(row) || row);
  return linked;
}

/**
 * Rows for analysis: same-screen questions carry the image of their round.
 * Returns the same array when the survey has no such question.
 */
export function linkSameScreenMedia(rows, surveyConfig) {
  if (!Array.isArray(rows) || !rows.length) return rows;
  const links = sameScreenLinks(surveyConfig);
  if (!links.size) return rows;
  let changed = false;
  const out = rows.map((row) => {
    const linked = linkRow(row, links);
    if (linked !== row) changed = true;
    return linked;
  });
  return changed ? out : rows;
}

/** Note that `copy` is an analysis copy of the saved row `row` (raw exports then write the saved row). */
export function rememberStoredRow(copy, row) {
  if (copy && row && copy !== row) STORED.set(copy, STORED.get(row) || row);
  return copy;
}

/** The row exactly as it was saved (for raw exports). */
export function storedResponseRow(row) {
  return STORED.get(row) || row;
}

const yesNo = (value) => {
  if (value === true || value === 1 || value === '1') return 1;
  if (value === false || value === 0 || value === '0') return 0;
  const text = String(value ?? '').trim().toLowerCase();
  if (['true', 'yes', 'y'].includes(text)) return 1;
  if (['false', 'no', 'n'].includes(text)) return 0;
  return null;
};

function breakdownKind(type) {
  if (type === 'radiogroup' || type === 'dropdown' || type === 'checkbox') return 'choice';
  if (type === 'rating' || type === 'number') return 'scalar';
  if (type === 'boolean') return 'boolean';
  return '';
}

/**
 * A plain question's answers split by the image shown with each answer.
 * `answers` are the units of expandQuestionAnswerUnits. Null when the question
 * type has no such table or no answer carries an image.
 * choice: counts[value] and n (answers on that image); scalar: values; boolean: yes / n.
 */
export function perImageBreakdown(question, answers) {
  const kind = breakdownKind(question?.type);
  if (!kind) return null;
  const images = new Map();
  let from = '';
  const options = (question?.choices || []).map((c) => (typeof c === 'object'
    ? { value: String(c.value ?? c.text ?? ''), label: String(c.text ?? c.label ?? c.value ?? '') }
    : { value: String(c), label: String(c) }));
  const known = new Set(options.map((o) => o.value));
  for (const unit of answers || []) {
    if (!unit?.shown_images?.length) continue;
    const key = stimulusUnitKey(unit.shown_images);
    if (!images.has(key)) images.set(key, { key, url: unit.shown_images[0], n: 0, counts: {}, values: [], yes: 0 });
    const block = images.get(key);
    if (unit.shown_media_from) from = unit.shown_media_from;
    if (kind === 'choice') {
      const picked = Array.isArray(unit.answer) ? unit.answer : [unit.answer];
      block.n += 1;
      picked.filter((v) => v !== null && v !== undefined && v !== '').forEach((v) => {
        const value = String(v);
        block.counts[value] = (block.counts[value] || 0) + 1;
        if (!known.has(value)) { known.add(value); options.push({ value, label: value }); }
      });
    } else if (kind === 'scalar') {
      const num = Number(unit.answer);
      if (Number.isNaN(num)) continue;
      block.n += 1;
      block.values.push(num);
    } else {
      const yn = yesNo(unit.answer);
      if (yn === null) continue;
      block.n += 1;
      block.yes += yn;
    }
  }
  const rows = [...images.values()].filter((block) => block.n > 0);
  if (!rows.length) return null;
  return { kind, from, options: kind === 'choice' ? options : [], images: rows };
}

/** The words a question is shown with (falls back to its name). */
export function questionWords(surveyConfig, name) {
  for (const page of surveyConfig?.pages || []) {
    const found = elementsOf(page).find((q) => q?.name === name);
    if (!found) continue;
    const title = found.title && typeof found.title === 'object'
      ? found.title.default || Object.values(found.title)[0]
      : found.title;
    return String(title || name);
  }
  return String(name || '');
}
