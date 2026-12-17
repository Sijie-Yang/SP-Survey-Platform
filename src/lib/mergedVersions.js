/**
 * Responses from several versions of one survey, looked at together.
 *
 * A version changes with any edit to a question (its wording, a note, "required",
 * its image settings). Most such edits leave the answers comparable, so the
 * "all versions" view puts the versions side by side by one fixed rule:
 *
 * - Questions with the same name and the same ANSWER FORMAT (type, choice
 *   values, rows/columns, scale range, input type…) are one question. The
 *   newest version's wording is shown; other wordings are listed with it.
 * - A question whose answer format differs between versions is shown once per
 *   format, each with the versions that used it. The older ones get a name of
 *   their own (`safety__v1`), and their answers are moved to it in a copy of the
 *   row, so every card and export reads one question per name as usual.
 * - A question only some versions have is shown with those versions named, and
 *   the responses of the other versions do not count toward it
 *   (`row._spAsked`, read by rowCountsForQuestion).
 *
 * Saved rows are never changed: this works on copies, for the analysis only.
 */
import { ALL_VERSIONS, recordedSurveyConfig, revisionNewestVersion } from './recordedSurvey.js';
import { rememberStoredRow } from './sameScreenMedia.js';

export { ALL_VERSIONS };

const revisionOf = (row) => row?.survey_metadata?.survey_revision || 'historical_unknown';

// What decides whether two answers to a question can be counted together.
const FORMAT_KEYS = [
  'type', 'budget', 'rateMin', 'rateMax', 'scaleMin', 'scaleMax', 'scaleStep', 'rateStep',
  'inputType', 'min', 'max', 'step', 'annotationLabels', 'allowedTools', 'multiSelect', 'allowTie',
  'isAttentionCheck', 'expectedAnswer', 'skillId', 'skillResultSchema', 'numericMeasure',
  'mediaType', 'conditionVariants', 'mapTools', 'mapPolarity', 'mapPair',
];
// Lists whose items carry a stored value and a wording: only the values decide.
const VALUE_LIST_KEYS = ['choices', 'rows', 'columns', 'dimensions'];

const itemValue = (item) => (item && typeof item === 'object' ? (item.value ?? item.name ?? item.id ?? item.text ?? '') : item);

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** A question's answer format as one string: equal strings mean the answers can be pooled. */
export function answerFormatKey(question) {
  const format = {};
  FORMAT_KEYS.forEach((key) => { if (question?.[key] !== undefined && question[key] !== null) format[key] = question[key]; });
  VALUE_LIST_KEYS.forEach((key) => {
    if (Array.isArray(question?.[key]) && question[key].length) format[key] = question[key].map(itemValue);
  });
  if (!format.type) format.type = 'text';
  return stable(format);
}

function leafQuestions(config) {
  const out = [];
  const walk = (elements) => (elements || []).forEach((element) => {
    if (Array.isArray(element?.elements)) walk(element.elements);
    else if (element?.name) out.push(element);
  });
  (config?.pages || []).forEach((page) => walk(page.elements));
  return out;
}

const plainTitle = (title) => (title && typeof title === 'object' ? (title.default || title.en || Object.values(title)[0] || '') : String(title || ''));

// The dictionaries of a stored response that are keyed by question name.
const NAME_KEYED = ['responses', 'raw_responses', 'displayed_images', 'displayed_media_groups', 'displayed_media_categories', 'displayed_media_slots'];

/**
 * @param {object[]} rows responses of every version (test fills and other non-results already left out)
 * @param {object} currentConfig today's survey, used where a version recorded no question definitions
 * @param {{ nameOf?: (revision: string) => string }} [options] a version's name for people ("v2")
 * @returns {{ config: object, rows: object[], revisions: string[], split: string[], partial: string[] }}
 *   `split`: names of questions shown once per answer format; `partial`: questions not every version has.
 */
export function mergeVersionRows(rows = [], currentConfig = null, { nameOf = (revision) => revision } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const revisions = [...new Set(list.map(revisionOf))]
    .sort((a, b) => revisionNewestVersion(list, b) - revisionNewestVersion(list, a));

  // name → its formats, newest version first; each format knows the versions that used it.
  const byName = new Map();
  const order = [];
  revisions.forEach((revision) => {
    leafQuestions(recordedSurveyConfig(list, currentConfig, revision)).forEach((question) => {
      const key = answerFormatKey(question);
      if (!byName.has(question.name)) byName.set(question.name, []);
      const formats = byName.get(question.name);
      let entry = formats.find((item) => item.key === key);
      if (!entry) {
        entry = { key, source: question.name, question, revisions: [], wordings: [] };
        formats.push(entry);
        order.push(entry);
      }
      entry.revisions.push(revision);
      const title = plainTitle(question.title);
      if (title && title !== plainTitle(entry.question.title) && !entry.wordings.some((w) => w.title === title)) {
        entry.wordings.push({ version: nameOf(revision), title });
      }
    });
  });

  const names = (entry) => entry.revisions.map(nameOf).filter(Boolean).join(', ');
  const taken = new Set(byName.keys());
  const split = [];
  const partial = [];
  order.forEach((entry) => {
    const formats = byName.get(entry.source);
    entry.name = entry.source;
    // The newest format keeps the name; an older one gets a name of its own.
    if (formats.length > 1 && formats[0] !== entry) {
      const base = `${entry.source}__${String(nameOf(entry.revisions[0]) || 'earlier').replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '') || 'earlier'}`;
      let name = base;
      for (let n = 2; taken.has(name); n += 1) name = `${base}_${n}`;
      taken.add(name);
      entry.name = name;
    }
    entry.everyVersion = entry.revisions.length === revisions.length;
    if (formats.length > 1) { if (formats[0] === entry) split.push(entry.source); } else if (!entry.everyVersion) partial.push(entry.name);
  });

  // A question's formats stay next to each other, newest first, where the question first appears.
  const shown = [...new Set(order.map((entry) => entry.source))].flatMap((source) => byName.get(source));
  const elements = shown.map((entry) => {
    const formats = byName.get(entry.source);
    const several = formats.length > 1;
    const element = { ...entry.question, name: entry.name };
    if (several) {
      const title = plainTitle(entry.question.title) || entry.source;
      element.title = `${title} (${names(entry)})`;
    }
    if (several || !entry.everyVersion) element.spVersions = names(entry);
    if (several) element.spVersionSplit = true;
    if (entry.wordings.length) element.spOtherWordings = entry.wordings;
    return element;
  });

  // Per version: the names its questions go by here.
  const asked = new Map(revisions.map((revision) => [revision, new Set()]));
  const moves = new Map(revisions.map((revision) => [revision, []]));
  order.forEach((entry) => entry.revisions.forEach((revision) => {
    asked.get(revision).add(entry.name);
    if (entry.name !== entry.source) moves.get(revision).push([entry.source, entry.name]);
  }));

  const merged = list.map((row) => {
    const revision = revisionOf(row);
    // Raw exports write the saved row, never this copy.
    const copy = rememberStoredRow({ ...row, _spAsked: asked.get(revision) }, row);
    (moves.get(revision) || []).forEach(([from, to]) => {
      NAME_KEYED.forEach((field) => {
        const dict = copy[field];
        if (!dict || typeof dict !== 'object' || Array.isArray(dict) || !(from in dict)) return;
        const next = { ...dict, [to]: dict[from] };
        delete next[from];
        copy[field] = next;
      });
    });
    return copy;
  });

  return {
    config: { ...currentConfig, pages: [{ name: 'recorded_revision', elements }] },
    rows: merged,
    revisions,
    split,
    partial,
  };
}
