function hasRecordedStudyArea(question) {
  const raw = question?.studyAreas;
  const areas = Array.isArray(raw) ? raw : [];
  return areas.some((area) => area?.id && area?.boundary?.coordinates?.[0]?.length);
}

/**
 * Where a version id is expected, this value stands for "all versions together"
 * (mergedVersions.js): no response is left out for its version.
 */
export const ALL_VERSIONS = 'all_versions';

const SEVERAL_VERSIONS = 'versions:';
/** The value for some versions together: `versions:<id>,<id>`. */
export const severalVersions = (ids) => `${SEVERAL_VERSIONS}${[...ids].join(',')}`;
/**
 * The versions a value puts together: null for one version (or none named),
 * [] for all of them, otherwise their ids.
 */
export function togetherVersions(value) {
  if (value === ALL_VERSIONS) return [];
  if (typeof value === 'string' && value.startsWith(SEVERAL_VERSIONS)) return value.slice(SEVERAL_VERSIONS.length).split(',').filter(Boolean);
  return null;
}
const revisionId = (row) => row?.survey_metadata?.survey_revision || 'historical_unknown';
/** Whether a response belongs to the version(s) a value names; every response when none is named. */
export function rowInVersions(row, value) {
  if (!value) return true;
  const together = togetherVersions(value);
  if (!together) return revisionId(row) === value;
  return !together.length || together.includes(revisionId(row));
}

export function recordedRevisionSelection(responses, requested = '') {
  const ids = [...new Set((responses || []).map((r) => r.survey_metadata?.survey_revision || 'historical_unknown'))];
  if (requested && ids.includes(requested)) return requested;
  // Avoid interpreting several incompatible designs using today's settings:
  // start on the one the newest published version used.
  if (ids.length <= 1) return '';
  const newest = [...ids].sort((a, b) => revisionNewestVersion(responses, b) - revisionNewestVersion(responses, a))[0];
  return revisionNewestVersion(responses, newest) > 0 ? newest : ids.find((id) => id !== 'historical_unknown') || ids[0];
}

export function recordedSurveyConfig(responses = [], currentConfig, revision = '') {
  const selected = revision || recordedRevisionSelection(responses) || responses[0]?.survey_metadata?.survey_revision || 'historical_unknown';
  const contract = responses.find((r) => (r.survey_metadata?.survey_revision || 'historical_unknown') === selected && r.survey_metadata?.survey_response_contract?.questions)?.survey_metadata.survey_response_contract;
  if (!contract) return currentConfig;
  const current = new Map();
  const walk = (els) => (els || []).forEach((e) => { if (e?.name) current.set(e.name, e); walk(e?.elements); });
  (currentConfig?.pages || []).forEach((p) => walk(p.elements));
  // Contracts recorded before conditionVariants was a contract key: borrow the wording from the same question today.
  const questions = contract.questions.map((q) => {
    const now = current.get(q?.name);
    if (!now || now.type !== q?.type) return q;
    const patch = {};
    if (!q?.conditionVariants && Array.isArray(now.conditionVariants)) patch.conditionVariants = now.conditionVariants;
    // Study areas were omitted from contracts recorded before that key existed.
    // Keep a recorded boundary when one is present; otherwise use the area still configured on the question.
    if (q.type === 'mapannotation' && !hasRecordedStudyArea(q) && hasRecordedStudyArea(now)) {
      ['studyAreas', 'studyAreaId', 'cityQuestion', 'mapTools', 'mapLabel', 'mapPolarity', 'mapPair'].forEach((key) => {
        if (q[key] == null && now[key] != null) patch[key] = now[key];
      });
    }
    return Object.keys(patch).length ? { ...q, ...patch } : q;
  });
  return { ...currentConfig, title: contract.title || currentConfig?.title, locale: contract.locale,
    pages: [{ name: 'recorded_revision', elements: questions }] };
}

/**
 * A readable name for each recorded question revision: the published
 * versions (v1, v2…) whose responses carry it, e.g. "v3" or "v1–v2". Several
 * published versions share one revision when their questions are the same.
 * A revision answered only before any release gets `beforeRelease`.
 * @returns {Record<string, string>} revision id → label ('' for historical_unknown)
 */
export function revisionVersionLabels(responses = [], { beforeRelease = 'Before publishing' } = {}) {
  const versions = new Map();
  (responses || []).forEach((r) => {
    const id = r?.survey_metadata?.survey_revision || 'historical_unknown';
    if (!versions.has(id)) versions.set(id, new Set());
    const v = Number(r?.survey_metadata?.published_version);
    if (Number.isInteger(v) && v > 0) versions.get(id).add(v);
  });
  const labels = {};
  versions.forEach((set, id) => {
    if (id === 'historical_unknown') { labels[id] = ''; return; }
    const list = [...set].sort((a, b) => a - b);
    if (!list.length) { labels[id] = beforeRelease; return; }
    // Consecutive versions collapse into a range: 1,2,3,5 → v1–v3, v5.
    const parts = [];
    let start = list[0];
    let prev = list[0];
    list.slice(1).concat(Infinity).forEach((v) => {
      if (v === prev + 1) { prev = v; return; }
      parts.push(start === prev ? `v${start}` : `v${start}–v${prev}`);
      start = v;
      prev = v;
    });
    labels[id] = parts.join(', ');
  });
  return labels;
}

/** Highest published version recorded for a revision (0 when none), to list the newest first. */
export function revisionNewestVersion(responses = [], id) {
  return (responses || []).reduce((max, r) => {
    if ((r?.survey_metadata?.survey_revision || 'historical_unknown') !== id) return max;
    const v = Number(r?.survey_metadata?.published_version);
    return Number.isInteger(v) && v > max ? v : max;
  }, 0);
}

const titleText = (title) => (title && typeof title === 'object' ? (title.default || title.en || Object.values(title)[0] || '') : String(title || ''));
const sameTitle = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The question titles as the link gives them now. A question with the same
 * name and type in `liveConfig` (the published version, or the draft where
 * that is not known) takes its title there; the wording the responses were
 * given under is listed beside it (`spOtherWordings`, named `olderName`).
 * Answers, types and options are not touched. Used where the researcher did not
 * pick one version: a version picked on purpose keeps its own wording.
 */
export function withLiveTitles(config, liveConfig, olderName = '') {
  if (!config || !liveConfig || config === liveConfig) return config;
  const live = new Map();
  const walk = (els) => (els || []).forEach((e) => { if (e?.name) live.set(e.name, e); walk(e?.elements); });
  (liveConfig.pages || []).forEach((p) => walk(p?.elements));
  if (!live.size) return config;
  let changed = false;
  const fix = (els) => {
    if (!Array.isArray(els)) return els;
    let any = false;
    const out = els.map((e) => {
      if (!e || typeof e !== 'object') return e;
      let next = e;
      const now = e.name ? live.get(e.name) : null;
      if (now && now.type === e.type && now.title != null && now.title !== '' && !sameTitle(now.title, e.title)) {
        const old = titleText(e.title);
        const shown = titleText(now.title);
        const words = (Array.isArray(e.spOtherWordings) ? e.spOtherWordings : []).filter((w) => w?.title !== shown);
        if (old && old !== shown && olderName && !words.some((w) => w?.title === old)) words.unshift({ version: olderName, title: old });
        next = { ...e, title: now.title };
        if (words.length) next.spOtherWordings = words;
        else delete next.spOtherWordings;
      }
      const inner = fix(e.elements);
      if (inner !== e.elements) next = { ...next, elements: inner };
      if (next !== e) any = true;
      return next;
    });
    if (!any) return els;
    changed = true;
    return out;
  };
  const pages = (config.pages || []).map((p) => {
    const elements = fix(p?.elements);
    return elements === p?.elements ? p : { ...p, elements };
  });
  return changed ? { ...config, pages } : config;
}
