/**
 * SP-Site: run a whole survey interface designed by an external LLM.
 *
 * The site is one HTML page rendered full-screen in a sandboxed iframe. The
 * platform keeps owning what matters for the data: it draws the media, tells
 * the site exactly what to show (questions + media + allowed answer values),
 * validates every answer against the native question contract and records it
 * through the normal SurveyJS model, so responses, analysis and export are the
 * same as for a standard survey. Pure module; the React host is SpSiteFrame.
 */

import { rankCountOf } from './rankingStats.js';
import { SP_SITE_FLOW_SOURCE } from './spSiteFlow.js';
import { applyMediaToElement } from './surveyMediaInjection';
import { sliderScale } from './sliderScale';
import { normalizeMediaEntry } from './mediaUtils';
import { isTrialsAnswer, mediaSetToShownIds, mediaSetToShownImages } from './trialNavigation';
import { NO_PREFERENCE } from './choiceTie';
import { sampleSetFor, sampleSets } from './previewSampleSets';
import { SP_SITE_SCREEN_TOP_SOURCE } from './spSiteScreenTop';
import {
  ANSWER_SHAPES,
  SP_SITE_SCRIPT_HOSTS as CDN_HOSTS,
  SP_SITE_VERSION,
  answerKindOf,
  flatElements,
  normalizeAllowedHosts,
  pageReferencedFiles,
  siteMediaName,
  stripSitePreviewShim,
  utf8Bytes,
} from './spSiteCore.js';

// The pure part lives in spSiteCore.js (no DOM, no Supabase) so the Worker can
// import a page too; everything public is re-exported here.
export {
  ANSWER_SHAPES,
  SITE_SHIM_END,
  SITE_SHIM_START,
  SP_SITE_MAX_BYTES,
  SP_SITE_SCRIPT_HOSTS,
  SP_SITE_VERSION,
  answerKindOf,
  checkSiteHtml,
  externalHostsIn,
  extractEmbeddedScheme,
  normalizeAllowedHosts,
  pageReferencedFiles,
  siteMatchLevel,
  siteMediaName,
  stripSitePreviewShim,
  utf8Bytes,
} from './spSiteCore.js';

// Choices of these types are the drawn media themselves (value image_N / media_N).
const MEDIA_CHOICE_TYPES = new Set(['imagepicker', 'imageranking', 'mediaranking', 'mediapicker']);

/** Largest JSON value a custom question may record (bytes). */
export const CUSTOM_ANSWER_MAX_BYTES = 32 * 1024;
/** Most records one custom question may hold (one per answer with { key } or { shown }). */
export const CUSTOM_ANSWER_MAX_RECORDS = 1000;

function localText(value, lang) {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (typeof value === 'object') {
    const hit = (lang && value[lang]) ?? value.default ?? Object.values(value).find((v) => typeof v === 'string');
    return hit == null ? '' : String(hit);
  }
  return '';
}

function itemList(items, lang) {
  return (Array.isArray(items) ? items : []).map((item) => {
    if (item == null) return null;
    if (typeof item !== 'object') return { value: String(item), text: String(item) };
    const value = String(item.value ?? item.id ?? item.text ?? '');
    if (!value) return null;
    const out = { value, text: localText(item.text ?? item.label, lang) || value };
    if (item.imageLink) {
      out.imageUrl = item.imageLink;
      out.name = siteMediaName(item.imageName || String(item.imageLink).split('?')[0].split('/').pop());
    }
    return out;
  }).filter(Boolean);
}


function mediaItem(entry) {
  if (!entry) return null;
  if (typeof entry === 'string') return { url: entry, name: siteMediaName(entry.split('?')[0].split('/').pop()), type: 'image' };
  const url = entry.url || entry.imageLink || entry.src;
  if (!url) return null;
  return { url, name: siteMediaName(entry.name || entry.imageName || String(url).split('?')[0].split('/').pop()), type: entry.type || 'image' };
}

/**
 * A page that lets participants pick among the drawn pictures often answers with
 * `item.value` of the media it shows: give each drawn file the answer value of its
 * choice (matched by file, else by position), so such a page records instead of
 * sending undefined for every picture.
 */
function withChoiceValues(media, choices) {
  if (!Array.isArray(media) || !Array.isArray(choices) || !choices.length) return media;
  const files = choices.filter((c) => !c.tie);
  return media.map((m, i) => {
    if (!m || m.value != null) return m;
    const hit = files.find((c) => c.imageUrl && c.imageUrl === m.url) || (files.length === media.length ? files[i] : null);
    return hit ? { ...m, value: hit.value } : m;
  });
}

/** Media the platform drew for a (non-trial) question, in display order. */
export function elementMedia(element = {}) {
  if (Array.isArray(element.mediaItems) && element.mediaItems.length) return element.mediaItems.map(mediaItem).filter(Boolean);
  const urls = element.imageUrls?.length ? element.imageUrls : element.imageLinks;
  if (Array.isArray(urls) && urls.length) {
    return urls.map((url, i) => mediaItem({ url, name: element.imageNames?.[i] })).filter(Boolean);
  }
  if (element.annotationImageUrl) return [mediaItem({ url: element.annotationImageUrl })];
  if (element.imageLink) return [mediaItem({ url: element.imageLink, name: element.imageName })];
  if (MEDIA_CHOICE_TYPES.has(element.type) || ['imagerating', 'imageboolean', 'imagematrix'].includes(element.type)) {
    return (element.choices || []).map((c) => mediaItem(c && { url: c.imageLink, name: c.imageName })).filter(Boolean);
  }
  return [];
}

function answerChoices(element, lang) {
  const kind = answerKindOf(element);
  if (!['choice', 'multiChoice', 'ranking', 'allocation'].includes(kind)) return undefined;
  const choices = itemList(element.choices, lang);
  if (element.allowTie && element.tieLabel) {
    choices.push({ value: String(element.tieLabel), text: String(element.tieLabel), tie: true });
  }
  return choices;
}

function trialChoices(element, mediaSet, lang) {
  if (!MEDIA_CHOICE_TYPES.has(element.type)) return answerChoices(element, lang);
  const scratch = { type: element.type, name: element.name };
  applyMediaToElement(scratch, mediaSet || []);
  return answerChoices({ ...element, choices: scratch.choices || [] }, lang);
}

function trialCountOf(element) {
  const n = Number(element?.trialCount || 1);
  return Number.isFinite(n) && n > 1 ? Math.min(200, Math.floor(n)) : 1;
}

/**
 * What the site receives at start-up: every question with its wording, the
 * media drawn for this participant and the exact answer values allowed.
 * @param {object} surveyJson survey config after media injection
 */
export function buildSiteQuestions(surveyJson, { language } = {}) {
  const lang = language || surveyJson?.locale || null;
  return flatElements(surveyJson?.pages)
    // Empty pages get an invisible html placeholder at runtime; it is not content.
    .filter(({ element }) => element.name && !(element.type === 'html' && /_placeholder$/.test(element.name)))
    .map(({ element, pageName }) => {
    const kind = answerKindOf(element);
    const trialCount = trialCountOf(element);
    const q = {
      name: element.name,
      page: pageName || null,
      type: element.type === 'text' && element.inputType === 'number' ? 'number' : element.type,
      kind,
      answerShape: ANSWER_SHAPES[kind] || null,
      title: localText(element.title, lang) || element.name,
      description: localText(element.description, lang),
      required: Boolean(element.isRequired),
      trialCount,
    };
    if (kind === 'display' && element.type === 'html') q.html = localText(element.html, lang);
    if (kind === 'number') { q.min = element.min ?? null; q.max = element.max ?? null; }
    if (kind === 'text' && element.maxLength) q.maxLength = Number(element.maxLength);
    if (kind === 'rating') {
      q.rateMin = Number(element.rateMin ?? 1);
      q.rateMax = Number(element.rateMax ?? element.rateCount ?? 5);
      if (Array.isArray(element.rateValues) && element.rateValues.length) q.rateValues = itemList(element.rateValues, lang);
      else if (Array.isArray(element.rateLabels) && element.rateLabels.length) {
        // One label per scale point (rateMin, rateMin + step, …); the answer stays numeric.
        const step = Number(element.rateStep) || 1;
        q.rateValues = element.rateLabels.map((label, i) => ({ value: String(q.rateMin + i * step), text: localText(label, lang) }));
      }
      if (element.minRateDescription) q.minLabel = localText(element.minRateDescription, lang);
      if (element.maxRateDescription) q.maxLabel = localText(element.maxRateDescription, lang);
    }
    if (kind === 'boolean') {
      if (element.labelTrue) q.labelTrue = localText(element.labelTrue, lang);
      if (element.labelFalse) q.labelFalse = localText(element.labelFalse, lang);
    }
    if (kind === 'sliders') {
      q.dimensions = (element.dimensions || []).filter((d) => d?.id).map((d) => {
        const scale = sliderScale(d, element);
        return {
          id: String(d.id),
          label: localText(d.label ?? d.text, lang),
          left: localText(d.left ?? d.minLabel, lang),
          right: localText(d.right ?? d.maxLabel, lang),
          min: scale.min,
          max: scale.max,
          step: scale.step,
        };
      });
    }
    if (kind === 'matrix') {
      q.rows = itemList(element.rows, lang);
      q.columns = itemList(element.columns, lang);
    }
    if (kind === 'allocation') q.budget = Number(element.budget ?? 100);
    // "Pick the 3 most important of 15 and order them": only the top N are ranked.
    if (kind === 'ranking') {
      const top = rankCountOf(element);
      if (top) q.rankCount = top;
    }
    if (kind === 'annotation') {
      q.tools = (element.allowedTools?.length ? element.allowedTools : ['point', 'line', 'polygon', 'bbox']).map(String);
      q.labels = itemList(element.annotationLabels, lang).map((l) => l.text);
      q.minShapes = Number(element.minAnnotations ?? 0);
      q.maxShapes = Number(element.maxAnnotations ?? 50);
    }
    if (trialCount > 1 && Array.isArray(element.trialMediaSets) && element.trialMediaSets.length) {
      q.trials = element.trialMediaSets.slice(0, trialCount).map((set) => {
        const choices = trialChoices(element, set, lang);
        const media = (set || []).map(mediaItem).filter(Boolean);
        return { media: MEDIA_CHOICE_TYPES.has(element.type) ? withChoiceValues(media, choices) : media, choices };
      });
      // Options that are the same in every round (text options, not the drawn files) are at the
      // question too, where a page looks first: a page that read only question.choices showed none.
      if (!MEDIA_CHOICE_TYPES.has(element.type)) {
        const same = answerChoices(element, lang);
        if (same) q.choices = same;
      }
    } else {
      q.media = elementMedia(element);
      let choices = answerChoices(element, lang);
      // Drawn files with no choices yet (the walk-through's stand-ins): the choices are the files, as for a round.
      if (choices && !choices.length && MEDIA_CHOICE_TYPES.has(element.type) && Array.isArray(element.mediaItems) && element.mediaItems.length) {
        choices = trialChoices(element, element.mediaItems, lang);
      }
      if (choices) q.choices = choices;
      if (choices && MEDIA_CHOICE_TYPES.has(element.type)) q.media = withChoiceValues(q.media, choices);
    }
    if (trialCount > 1 && !q.trials) {
      q.trials = Array.from({ length: trialCount }, () => ({ media: q.media || [], choices: q.choices }));
    }
    return q;
  });
}

function fail(reason) { return { ok: false, reason }; }

export { rankCountOf };


function asValue(item) {
  return String(typeof item === 'object' && item ? item.value ?? item.text : item);
}

/**
 * The choice value a page meant. Pages that draw the platform's pictures often answer
 * with what they showed (the file name from question.media) instead of the choice value
 * image_N; the name points at exactly one drawn file, so it is taken as that file's value.
 */
function choiceValueOf(item, choices) {
  const v = asValue(item);
  const list = choices || [];
  if (list.some((c) => c.value === v)) return v;
  // A file name only (a URL stays refused, as before).
  const plain = typeof item === 'object' && item ? item.name : v;
  if (!plain || /[/:?]/.test(String(plain))) return v;
  // Two drawn files can carry the same name (same file name in two folders): then the name
  // does not say which one was meant, and the answer is refused rather than guessed.
  const hits = list.filter((c) => c.imageUrl && c.name === siteMediaName(String(plain)));
  return hits.length === 1 ? hits[0].value : v;
}

/** Check one answer (one trial for repeated questions) against its question. */
export function validateSiteAnswer(question, value, choices = question?.choices) {
  const kind = question?.kind;
  const allowed = (choices || []).map((c) => c.value);
  switch (kind) {
    case 'custom': {
      if (value === undefined || typeof value === 'function') return fail('Expected a JSON value');
      let text;
      try { text = JSON.stringify(value); } catch { return fail('Expected a JSON value'); }
      if (text === undefined) return fail('Expected a JSON value');
      if (utf8Bytes(text) > CUSTOM_ANSWER_MAX_BYTES) return fail(`Value larger than ${CUSTOM_ANSWER_MAX_BYTES / 1024} KB`);
      return { ok: true, value: JSON.parse(text) };
    }
    case 'text': {
      const text = typeof value === 'string' ? value : (value == null ? '' : String(value));
      if (question.maxLength && text.length > question.maxLength) return fail(`Text longer than ${question.maxLength} characters`);
      return { ok: true, value: text };
    }
    case 'number': {
      const n = Number(value);
      if (value === '' || value === true || value === false || !Number.isFinite(n)) return fail('Expected a number');
      if (question.min != null && n < Number(question.min)) return fail(`Expected a number ≥ ${question.min}`);
      if (question.max != null && n > Number(question.max)) return fail(`Expected a number ≤ ${question.max}`);
      return { ok: true, value: n };
    }
    case 'rating': {
      if (question.rateValues?.length) {
        const hit = question.rateValues.find((r) => r.value === asValue(value));
        if (!hit) return fail(`Expected one of ${question.rateValues.map((r) => r.value).join(', ')}`);
        const n = Number(hit.value);
        return { ok: true, value: Number.isFinite(n) ? n : hit.value };
      }
      const n = Number(value);
      if (!Number.isFinite(n) || n < question.rateMin || n > question.rateMax) {
        return fail(`Expected a number from ${question.rateMin} to ${question.rateMax}`);
      }
      return { ok: true, value: n };
    }
    case 'boolean':
      if (typeof value !== 'boolean') return fail('Expected true or false');
      return { ok: true, value };
    case 'choice': {
      const v = choiceValueOf(value, choices);
      if (!allowed.includes(v)) return fail(`Expected one of ${allowed.join(', ')}`);
      // The "no preference" button is offered to the page under its label;
      // it is stored as the platform's tie value, so analysis counts it as a tie.
      if ((choices || []).find((c) => c.value === v)?.tie) return { ok: true, value: NO_PREFERENCE };
      return { ok: true, value: v };
    }
    case 'multiChoice': {
      if (!Array.isArray(value)) return fail('Expected an array of choice values');
      const list = value.map((item) => choiceValueOf(item, choices));
      if (list.some((v) => !allowed.includes(v))) return fail(`Every item must be one of ${allowed.join(', ')}`);
      if (new Set(list).size !== list.length) return fail('Choice values must be unique');
      return { ok: true, value: list };
    }
    case 'ranking': {
      if (!Array.isArray(value)) return fail('Expected an array of choice values, best first');
      const list = value.map((item) => choiceValueOf(item, choices));
      const ranked = allowed.filter((v) => !(choices || []).find((c) => c.value === v)?.tie);
      if (new Set(list).size !== list.length) return fail('Ranking items must be unique');
      if (list.some((v) => !ranked.includes(v))) return fail(`Every item must be one of ${ranked.join(', ')}`);
      const top = Number(question.rankCount) > 0 && Number(question.rankCount) < ranked.length ? Number(question.rankCount) : 0;
      if (top && list.length !== top) return fail(`Rank exactly ${top} items (the top ${top}), best first`);
      if (!top && list.length !== ranked.length) return fail(`Rank all ${ranked.length} items`);
      return { ok: true, value: list };
    }
    case 'sliders': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('Expected an object { dimensionId: number }');
      const out = {};
      for (const d of question.dimensions || []) {
        if (value[d.id] == null) continue;
        const n = Number(value[d.id]);
        if (!Number.isFinite(n) || n < d.min || n > d.max) return fail(`${d.id} must be a number from ${d.min} to ${d.max}`);
        out[d.id] = n;
      }
      const unknown = Object.keys(value).filter((k) => !(question.dimensions || []).some((d) => d.id === k));
      if (unknown.length) return fail(`Unknown dimension ${unknown.join(', ')}`);
      if (!Object.keys(out).length) return fail('Answer at least one dimension');
      return { ok: true, value: out };
    }
    case 'matrix': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('Expected an object { row: column }');
      const rows = (question.rows || []).map((r) => r.value);
      const cols = (question.columns || []).map((c) => c.value);
      const out = {};
      for (const [row, raw] of Object.entries(value)) {
        if (!rows.includes(row)) return fail(`Unknown row ${row}`);
        const col = asValue(raw);
        if (!cols.includes(col)) return fail(`Row ${row} must be one of ${cols.join(', ')}`);
        out[row] = col;
      }
      return { ok: true, value: out };
    }
    case 'allocation': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('Expected an object { choice: points }');
      const out = {};
      let sum = 0;
      for (const key of allowed) {
        const n = Number(value[key] ?? 0);
        if (!Number.isFinite(n) || n < 0) return fail(`${key} must be a number ≥ 0`);
        out[key] = n;
        sum += n;
      }
      const unknown = Object.keys(value).filter((k) => !allowed.includes(k));
      if (unknown.length) return fail(`Unknown choice ${unknown.join(', ')}`);
      if (Math.abs(sum - question.budget) > 0.01) return fail(`Points must sum to ${question.budget}`);
      return { ok: true, value: out };
    }
    case 'annotation': {
      const shapes = Array.isArray(value) ? value : value?.shapes;
      if (!Array.isArray(shapes)) return fail('Expected { shapes: [...] }');
      if (shapes.length > question.maxShapes) return fail(`At most ${question.maxShapes} shapes`);
      const out = [];
      for (const shape of shapes) {
        const tool = String(shape?.tool || '').toLowerCase();
        if (!question.tools.includes(tool)) return fail(`Tool ${tool || '(missing)'} is not allowed; use ${question.tools.join(', ')}`);
        const label = shape?.label == null ? '' : String(shape.label);
        if (question.labels.length && label && !question.labels.includes(label)) return fail(`Label ${label} is not allowed`);
        const need = tool === 'point' ? 1 : (tool === 'polygon' ? 3 : 2);
        const points = (Array.isArray(shape?.points) ? shape.points : []).map((p) => ({ x: Number(p?.x), y: Number(p?.y) }));
        if (points.length < need) return fail(`${tool} needs at least ${need} points`);
        if (points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)) {
          return fail('Points must be normalised to 0–1');
        }
        out.push({ tool, label, points });
      }
      return { ok: true, value: { shapes: out } };
    }
    case 'display':
      return fail('This item shows content and takes no answer');
    default:
      return fail(`Question type ${question?.type} cannot be answered from a site`);
  }
}

function emptyTrials(n) {
  return { trials: Array.from({ length: n }, () => ({ value: null, shown_images: [], shown_media_ids: [] })) };
}

/** The media library root in spSite.mediaFolders: the files directly in it, no subfolders. */
export const SITE_MEDIA_ROOT = '/';

/** Folders an SP-Scheme page may draw from itself (SPSite.getMedia). */
export function siteMediaFolderNames(config = {}) {
  const linked = config.spSite?.mediaFolders || [];
  const names = new Set(linked.map((f) => String(f || '').replace(/^\/+|\/+$/g, '')).filter(Boolean));
  if (linked.includes(SITE_MEDIA_ROOT)) names.add(SITE_MEDIA_ROOT);
  flatElements(config.pages).forEach(({ element }) => (element.mediaFolders || []).forEach((f) => {
    const name = String(f || '').replace(/^\/+|\/+$/g, '');
    if (name) names.add(name);
  }));
  return [...names];
}

export const SITE_MEDIA_MAX_ITEMS = 2000;

/**
 * The project's media grouped by folder for the page: only the folders the
 * survey names (recursively), so a large library is not sent whole.
 */
/** Media-folder key for the library files a page names by relative path (not a real folder). */
export const SITE_PAGE_FILES = '__page_files__';

function pageFilesFromPool(pool, html) {
  const refs = pageReferencedFiles(html);
  if (!refs.size) return [];
  const byPath = new Map();
  const byName = new Map();
  (Array.isArray(pool) ? pool : []).forEach((item) => {
    if (!item?.url) return;
    const folder = String(normalizeMediaEntry(item)?.folder || '').replace(/^\/+|\/+$/g, '');
    const name = siteMediaName(item.name || String(item.url).split('?')[0].split('/').pop());
    const entry = { url: item.url, name, type: item.type || 'image', folder };
    const path = `${folder ? `${folder}/` : ''}${name}`.toLowerCase();
    if (!byPath.has(path)) byPath.set(path, entry);
    if (!byName.has(name.toLowerCase())) byName.set(name.toLowerCase(), entry);
  });
  const out = [];
  const seen = new Set();
  refs.forEach((name, path) => {
    const hit = byPath.get(path) || byName.get(name);
    if (hit && !seen.has(hit.url)) { seen.add(hit.url); out.push(hit); }
  });
  return out;
}

export function siteMediaFolders(pool = [], config = {}) {
  const wanted = siteMediaFolderNames(config);
  const out = {};
  // Library files the page names itself are always there, linked folder or not.
  const own = pageFilesFromPool(pool, config?.spSite?.html);
  if (own.length) out[SITE_PAGE_FILES] = own.slice(0, SITE_MEDIA_MAX_ITEMS);
  // A page with an empty image list of its own and no folder linked gets the
  // library root, so it never falls back to pictures it draws itself.
  if (!wanted.length && findImageSlots(config?.spSite?.html || '').some((slot) => !slot.count)) wanted.push(SITE_MEDIA_ROOT);
  let count = 0;
  (Array.isArray(pool) ? pool : []).forEach((item) => {
    if (!item?.url) return;
    // Same folder the media library shows (an entry may only carry its R2 key).
    const folder = String(normalizeMediaEntry(item)?.folder || '').replace(/^\/+|\/+$/g, '');
    const hit = wanted.find((w) => w !== SITE_MEDIA_ROOT && (folder === w || folder.startsWith(`${w}/`)))
      // Root files are read as SPSite.getMedia('').
      ?? (!folder && wanted.includes(SITE_MEDIA_ROOT) ? '' : undefined);
    if (hit === undefined || count >= SITE_MEDIA_MAX_ITEMS) return;
    count += 1;
    (out[hit] = out[hit] || []).push({ url: item.url, name: siteMediaName(item.name || String(item.url).split('?')[0].split('/').pop()), type: item.type || 'image', folder });
  });
  return out;
}

/** Folder names the page asks for with SPSite.getMedia('...') or SPSite.draw('...', n) (literal names only). */
export function pageMediaFolderNames(html) {
  const names = new Set();
  const re = /SPSite\s*\.\s*(?:getMedia|draw)\s*\(\s*(['"`])([^'"`]*)\1\s*[,)]/g;
  let m;
  while ((m = re.exec(String(html || '')))) names.add(m[2].replace(/^\/+|\/+$/g, ''));
  return [...names];
}

/** How many stand-ins each folder gets in the preview: enough for a long page (20 pairs = 40 files); the samples repeat. */
export const SITE_PREVIEW_FOLDER_ITEMS = 40;

const AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a|aac|flac)$/i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogv)$/i;
const kindOfItem = (item) => {
  const type = String(item?.type || '');
  const name = String(item?.name || item?.url || '').split('?')[0];
  if (/audio/i.test(type) || AUDIO_EXT_RE.test(name)) return 'audio';
  if (/video/i.test(type) || VIDEO_EXT_RE.test(name)) return 'video';
  return 'image';
};

/**
 * What kind of file a folder of the page holds: the kind of its example names,
 * else what its name says (sound, video…), else what the page plays when it
 * shows no pictures at all; pictures otherwise.
 */
export function folderMediaKind(html, folder, examples = []) {
  const kinds = new Set(examples.map((name) => kindOfItem({ name })));
  if (kinds.size === 1) return [...kinds][0];
  const label = String(folder || '').toLowerCase();
  if (/audio|sound|soundscape|noise|voice|music|声|音/.test(label)) return 'audio';
  if (/video|clip|film|movie|视频|影片/.test(label)) return 'video';
  const plays = (tag) => new RegExp(`<${tag}\\b|createElement\\(\\s*['"\`]${tag}['"\`]`, 'i').test(html) || (tag === 'audio' && /new\s+Audio\s*\(/.test(html));
  const showsPictures = /<img\b|createElement\(\s*['"`]img['"`]|new\s+Image\s*\(|background(?:-image)?\s*[:=][^;\n]*url\(/i.test(html);
  if (!showsPictures && plays('video')) return 'video';
  if (!showsPictures && plays('audio')) return 'audio';
  return 'image';
}

/**
 * Media for a page whose project library is empty, from the platform preview
 * library (as other surveys get), so the page can always be clicked through
 * before anything is uploaded: every folder the page asks for, or the linked
 * ones, holds SITE_PREVIEW_FOLDER_ITEMS samples of the kind it plays (pictures,
 * sounds or videos, repeated as needed), under names of the page's
 * `exampleFiles` pattern for that folder when it declares them (see
 * exampleNamesFor). A page without SPSite.getMedia gets the pictures at the
 * root, which fills its empty image lists.
 */
export function sitePreviewMediaFolders(pool = [], config = {}) {
  const html = config?.spSite?.html || '';
  const all = (Array.isArray(pool) ? pool : [])
    .filter((item) => item?.url)
    .slice(0, SITE_MEDIA_MAX_ITEMS)
    .map((item) => {
      const name = siteMediaName(item.name || String(item.url).split('?')[0].split('/').pop());
      const kind = kindOfItem({ ...item, name });
      return { url: item.url, name, type: kind === 'image' ? (item.type && !/video|audio/i.test(item.type) ? item.type : 'image') : kind, folder: String(item.folder || ''), kind };
    });
  const byKind = { image: [], audio: [], video: [] };
  all.forEach(({ kind, ...item }) => byKind[kind].push(item));
  // The general samples (library root) and the themed sets in folders (night, window…).
  const isRoot = (item) => !String(item.folder || '').replace(/^\/+|\/+$/g, '');
  const general = (kind) => (byKind[kind].some(isRoot) ? byKind[kind].filter(isRoot) : byKind[kind]);
  const items = general('image');
  if (!all.length) return {};
  if (!pageReadsMedia(html)) return items.length ? { '': items.map((item) => ({ ...item, folder: '' })) } : {};
  // A page that finds its files by name declares names its rule accepts: the
  // samples carry them, so the page can be clicked through before any upload.
  const examples = Array.isArray(config?.spSite?.exampleFiles) ? config.spSite.exampleFiles.filter((name) => typeof name === 'string' && name) : [];
  const names = new Set([...pageMediaFolderNames(html), ...siteMediaFolderNames(config).map((f) => (f === SITE_MEDIA_ROOT ? '' : f))]);
  if (!names.size) names.add('');
  const out = {};
  names.forEach((name) => {
    const own = examples.length ? exampleNamesFor(examples, name, 0) : [];
    const kind = folderMediaKind(html, name, own);
    const sets = sampleSets(byKind[kind]);
    // The page's title only speaks for its folder when it reads one folder (a day/night page names both).
    const set = sampleSetFor({ folder: name, examples: own, html: names.size === 1 ? html : '', available: Object.keys(sets) });
    const samples = (set && sets[set]) || (general(kind).length ? general(kind) : items);
    if (!samples.length) return;
    // A page that draws more files than the usual number of samples (SPSite.draw('images', 50)) gets that many.
    const count = Math.max(SITE_PREVIEW_FOLDER_ITEMS, pageDrawCount(html, name));
    const files = own.length
      ? exampleNamesFor(own, name, count)
      : standInNames(samples.map((item) => item.name), count);
    // When the page draws more files than there are samples, a sample used again keeps its picture under
    // its own address (#2, #3 …): a page that checks that no file comes twice can still be clicked through.
    const ownAddress = pageDrawCount(html, name) > samples.length;
    out[name] = files.map((file, i) => {
      const sample = samples[i % samples.length];
      const round = Math.floor(i / samples.length) + 1;
      return { ...sample, url: ownAddress && round > 1 ? `${String(sample.url).split('#')[0]}#${round}` : sample.url, name: file, folder: '' };
    });
  });
  return out;
}

/** Most samples one folder is given while the library is empty. */
export const SITE_PREVIEW_FOLDER_MAX = 200;

/** The largest number of files the page draws from this folder at once (SPSite.draw('folder', n), literal n); 0 when none. */
export function pageDrawCount(html, folder) {
  const want = String(folder || '').replace(/^\/+|\/+$/g, '');
  const re = /SPSite\s*\.\s*draw\s*\(\s*(['"`])([^'"`]*)\1\s*,\s*(\d{1,4})\s*[,)]/g;
  let most = 0;
  let m;
  while ((m = re.exec(String(html || '')))) {
    if (m[2].replace(/^\/+|\/+$/g, '') === want) most = Math.max(most, Number(m[3]));
  }
  return Math.min(SITE_PREVIEW_FOLDER_MAX, most);
}

/** The samples' own names, then the same names numbered on (a_2.jpg …), `count` in all. */
function standInNames(names, count) {
  const out = [...new Set(names)];
  const seen = new Set(out);
  for (let round = 2; out.length < count && round < 1000; round += 1) {
    for (const name of names) {
      if (out.length >= count) break;
      const next = name.replace(/(\.[^.]+)?$/, (ext) => `_${round}${ext}`);
      if (!seen.has(next)) { seen.add(next); out.push(next); }
    }
  }
  return out;
}

const nameTokens = (name) => String(name || '').toLowerCase().replace(/\.[a-z0-9]+$/, '').match(/[a-z]+|\d+|[\u4e00-\u9fff]+/g) || [];

/**
 * Stand-in file names for one folder, from a page's `exampleFiles`: the
 * examples that name the folder (street01_night.jpg for folder "night"), else
 * all of them; then more names of the same pattern with the numbers counted on
 * (street03_night.jpg, …) until there are `count`. The examples only show the
 * pattern ("enough to run the page once"), so a page that needs more files per
 * folder than the examples list can still be clicked through in the preview.
 */
export function exampleNamesFor(examples = [], folder = '', count = 0) {
  const all = [...new Set((Array.isArray(examples) ? examples : []).filter((name) => typeof name === 'string' && name))];
  if (!all.length) return [];
  // Words of the folder's name (images_night → images, night) found in a file name tie the file to it.
  const words = nameTokens(String(folder || '').replace(/\/+$/, '').split('/').pop()).filter((w) => !/^\d+$/.test(w));
  const own = words.length ? all.filter((name) => nameTokens(name).some((t) => words.includes(t))) : [];
  const base = own.length ? own : all;
  const want = Math.min(SITE_MEDIA_MAX_ITEMS, Math.max(base.length, Math.floor(Number(count) || 0)));
  const split = (name) => { const m = /^(.*?)(\.[^.]*)?$/.exec(name); return [m[1], m[2] || '']; };
  const lastDigits = (stem) => /(\d+)(?!.*\d)/.exec(stem);
  const step = Math.max(1, ...base.map((name) => Number((lastDigits(split(name)[0]) || [])[1]) || 0));
  const out = [...base];
  const seen = new Set(out);
  for (let round = 1; out.length < want && round < 1000; round += 1) {
    for (const name of base) {
      if (out.length >= want) break;
      const [stem, ext] = split(name);
      const digits = lastDigits(stem);
      const next = digits
        ? stem.slice(0, digits.index) + String(Number(digits[1]) + round * step).padStart(digits[1].length, '0') + stem.slice(digits.index + digits[1].length) + ext
        : `${stem}_${round + 1}${ext}`;
      if (!seen.has(next)) { seen.add(next); out.push(next); }
    }
  }
  return out;
}

/**
 * Validate an answer from the site and merge it into the stored value.
 * `value === null` clears the answer (or the trial).
 * @returns {{ ok: true, stored: any } | { ok: false, reason: string }}
 */
export function applySiteAnswer(question, previous, value, { trial, shown, key, screen, shownAt, answeredAt } = {}, mediaIndex = null) {
  if (!question) return fail('Unknown question');
  // A matrix answered one row at a time ({ key: row }, value = the column): keep it as the
  // one { row: column } object the matrix stores. Taken as an image entry, every row was
  // refused and the matrix never counted as answered, so complete() refused the participant.
  if (question.kind === 'matrix' && key != null && shown == null && trial == null
    && (question.rows || []).some((r) => r.value === String(key))
    && (value == null || typeof value !== 'object')) {
    const merged = previous && typeof previous === 'object' && !Array.isArray(previous) && !isTrialsAnswer(previous)
      ? { ...previous } : {};
    if (value == null) delete merged[String(key)];
    else merged[String(key)] = value;
    if (!Object.keys(merged).length) return { ok: true, stored: null };
    const checked = validateSiteAnswer(question, merged);
    if (!checked.ok) return fail(`${question.name}: ${checked.reason}`);
    return { ok: true, stored: checked.value };
  }
  // A question declared once (no trialCount) but answered by round ({ trial: 1, 2 … }):
  // each round used to overwrite the one before, so only the last round was kept.
  // Keep one entry per round instead (key "trial:N"); a plain first answer becomes round 0.
  if (key == null && shown == null && trial != null && !(question.trialCount > 1)) {
    const round = Number(trial);
    if (Number.isInteger(round) && round >= 0 && (round >= 1 || isTrialsAnswer(previous))) {
      key = `trial:${round}`;
      if (!isTrialsAnswer(previous) && previous != null) {
        previous = { trials: [{ value: previous, shown_images: [], shown_media_ids: [], key: 'trial:0' }] };
      }
    }
  }
  // The same, for a page that also says what it showed ({ trial, shown }): going back to a round and
  // answering it again used to add a second entry for that round. The round's entry is replaced when
  // it shows the same files; a round number used again with other files is still a new entry.
  if (key == null && shown != null && trial != null && !(question.trialCount > 1)) {
    const round = Number(trial);
    if (Number.isInteger(round) && round >= 0) {
      const id = `trial:${round}`;
      const before = isTrialsAnswer(previous) ? previous.trials.find((t) => t.key === id) : null;
      const ids = mediaSetToShownIds(resolveShown(shown, question, mediaIndex));
      const same = before && JSON.stringify([...(before.shown_media_ids || [])].sort()) === JSON.stringify([...ids].sort());
      if (!before || same) key = id;
    }
  }
  // When the round was put on screen and answered, as a standard survey records
  // them for each round (the long pairwise export reads them as response_ms).
  const timing = roundTiming(shownAt, answeredAt);
  const shownMedia = resolveShown(shown, question, mediaIndex);
  const screenOrder = screenOrderIds(screen, shownMedia);
  if (key != null || (shown != null && !(question.trialCount > 1 && trial != null))) {
    // A page that runs its own loop (its own media draw) records one entry per
    // answer: { key } updates an earlier entry (same image, same screen),
    // otherwise entries are appended. Values still follow the question's type.
    const next = isTrialsAnswer(previous) ? { trials: previous.trials.map((t) => ({ ...t })) } : { trials: [] };
    const id = key == null ? null : String(key);
    const at = id == null ? -1 : next.trials.findIndex((t) => t.key === id);
    if (value == null) {
      if (at >= 0) next.trials.splice(at, 1);
      return { ok: true, stored: next.trials.length ? next : null };
    }
    const checked = validateSiteAnswer(question, value);
    if (!checked.ok) return fail(`${question.name}: ${checked.reason}`);
    const entry = { value: checked.value, shown_images: mediaSetToShownImages(shownMedia), shown_media_ids: mediaSetToShownIds(shownMedia), ...timing };
    if (screenOrder) entry.screen_order = screenOrder;
    if (id != null) entry.key = id;
    if (at >= 0) next.trials[at] = entry;
    else if (next.trials.length >= CUSTOM_ANSWER_MAX_RECORDS) return fail(`${question.name}: more than ${CUSTOM_ANSWER_MAX_RECORDS} records`);
    else next.trials.push(entry);
    return { ok: true, stored: next };
  }
  if (question.trialCount > 1) {
    const index = Number(trial);
    if (!Number.isInteger(index) || index < 0 || index >= question.trialCount) {
      // A round past the declared number (or rounds counted from 1): said as such, so it is not taken for a missing { trial }.
      const past = Number.isInteger(index) && index >= question.trialCount ? ` and the page passed { trial: ${index} }` : '';
      return fail(`${question.name} repeats ${question.trialCount} times${past}: pass { trial: 0…${question.trialCount - 1} }${past ? ' (the first round is 0)' : ''}`);
    }
    const slot = question.trials?.[index] || {};
    const next = isTrialsAnswer(previous) && previous.trials.length === question.trialCount
      ? { trials: previous.trials.map((t) => ({ ...t })) }
      : emptyTrials(question.trialCount);
    if (value == null) {
      next.trials[index] = { value: null, shown_images: [], shown_media_ids: [] };
      return { ok: true, stored: next };
    }
    const checked = validateSiteAnswer(question, value, slot.choices);
    if (!checked.ok) return fail(`${question.name} trial ${index}: ${checked.reason}`);
    const media = shownMedia.length ? shownMedia : (slot.media || []);
    next.trials[index] = {
      value: checked.value,
      shown_images: mediaSetToShownImages(media),
      shown_media_ids: mediaSetToShownIds(media),
      ...(screenOrder && shownMedia.length ? { screen_order: screenOrder } : {}),
      ...timing,
    };
    return { ok: true, stored: next };
  }
  if (value == null) return { ok: true, stored: null };
  const checked = validateSiteAnswer(question, value);
  if (!checked.ok) return fail(`${question.name}: ${checked.reason}`);
  return { ok: true, stored: checked.value };
}

/** { shown_at, answered_at } as ISO times, only when both are valid and in order. */
function roundTiming(shownAt, answeredAt) {
  const shown = Date.parse(shownAt || '');
  const answered = Date.parse(answeredAt || '');
  if (!Number.isFinite(shown) || !Number.isFinite(answered) || answered < shown) return {};
  return { shown_at: new Date(shown).toISOString(), answered_at: new Date(answered).toISOString() };
}

/**
 * Media the page says it showed, as media items. Names, `folder/name` paths or
 * URLs are looked up in the drawn media and the folders the page may draw
 * from; unknown names are kept as names so the record still says what was
 * shown. The same file name in two folders (before/st01.jpg, after/st01.jpg)
 * stays two files: such items carry `folder/name` as their id, and a bare name
 * given twice takes the folders in turn.
 */
function resolveShown(shown, question, mediaIndex) {
  if (shown == null) return [];
  // A list wrapped once more ([[a, b, c]]) is the same list.
  const list = (Array.isArray(shown) ? shown : [shown]).flatMap((item) => (Array.isArray(item) ? item : [item])).slice(0, 50);
  const byUrl = new Map();
  const byName = new Map();
  // The stored file name of a library file (st01__<id>.jpg) and names given
  // without their extension: a page that cuts the name out of the address
  // still means that file. Kept only where one file answers to the name.
  const byFile = new Map();
  const noExt = (text) => String(text).replace(/\.[a-z0-9]{1,5}$/i, '');
  const addFile = (text, m) => {
    const id = String(text || '').toLowerCase();
    if (!id) return;
    byFile.set(id, byFile.has(id) && byFile.get(id) !== m ? null : m);
  };
  const pathOf = (m) => `${m.folder ? `${String(m.folder).replace(/^\/+|\/+$/g, '')}/` : ''}${m.name || ''}`;
  const add = (m) => {
    if (!m?.url || byUrl.has(String(m.url))) return;
    byUrl.set(String(m.url), m);
    const name = String(m.name || '').toLowerCase();
    if (name) byName.set(name, [...(byName.get(name) || []), m]);
    const file = String(m.url).split(/[?#]/)[0].split('/').pop();
    let decoded = file;
    try { decoded = decodeURIComponent(file); } catch { /* keep as is */ }
    [file, decoded, noExt(file), noExt(decoded), noExt(name)].forEach((text) => addFile(text, m));
  };
  (question?.media || []).forEach(add);
  (question?.trials || []).forEach((t) => (t.media || []).forEach(add));
  if (mediaIndex) Object.values(mediaIndex).forEach((items) => (items || []).forEach(add));
  // Same name in several folders: the id says which folder.
  const withId = (m) => {
    const same = byName.get(String(m.name || '').toLowerCase()) || [];
    if (m.media_id || m.key || same.length < 2 || new Set(same.map(pathOf)).size < 2) return m;
    return { ...m, media_id: pathOf(m) };
  };
  const taken = new Map();
  return list.map((item) => {
    const text = typeof item === 'string' ? item : (item?.url || item?.name || '');
    if (!text) return null;
    if (byUrl.has(text)) return withId(byUrl.get(text));
    const path = text.split(/[?#]/)[0].replace(/^\/+/, '');
    const bare = path.split('/').pop();
    const same = byName.get(bare.toLowerCase()) || [];
    if (!same.length) {
      const file = byFile.get(bare.toLowerCase());
      return file ? withId(file) : { name: bare };
    }
    const folder = typeof item === 'object' && item?.folder != null ? `${String(item.folder).replace(/^\/+|\/+$/g, '')}/${bare}` : (path.includes('/') ? path : '');
    const exact = folder && same.find((m) => { const p = pathOf(m).toLowerCase(); const want = folder.toLowerCase(); return p === want || p.endsWith(`/${want}`); });
    if (exact) return withId(exact);
    const turn = taken.get(bare.toLowerCase()) || 0;
    taken.set(bare.toLowerCase(), turn + 1);
    return withId(same[turn] || same[0]);
  }).filter(Boolean);
}

/**
 * Where the shown files sat on screen, as their ids in reading order (left to
 * right, then top to bottom). The page sends positions in its `shown` list;
 * kept only when it covers two or more files, so a page that swaps sides at
 * random still leaves a record of which file was on which side.
 */
function screenOrderIds(screen, shownMedia) {
  if (!Array.isArray(screen) || screen.length < 2 || screen.length > shownMedia.length) return null;
  const ids = mediaSetToShownIds(shownMedia);
  if (ids.length !== shownMedia.length) return null;
  const seen = new Set();
  for (const at of screen) {
    if (!Number.isInteger(at) || at < 0 || at >= ids.length || seen.has(at)) return null;
    seen.add(at);
  }
  return screen.map((at) => ids[at]);
}

function answered(value) {
  if (value == null || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return true;
}

/** Required questions (or required trials) that still have no answer. */
export function missingRequired(questions, answers = {}) {
  return (questions || []).filter((q) => q.required && q.kind !== 'display').filter((q) => {
    const value = answers[q.name];
    if (q.trialCount > 1) {
      return !isTrialsAnswer(value) || value.trials.length < q.trialCount || value.trials.some((t) => !answered(t?.value));
    }
    // A page that records one entry per image ({ key } or { shown }) has answered
    // once every entry holds a value; a yes/no entry holds true or false.
    if (isTrialsAnswer(value)) {
      return !value.trials.length || value.trials.some((t) => (q.kind === 'boolean' ? typeof t?.value !== 'boolean' : !answered(t?.value)));
    }
    if (q.kind === 'boolean') return typeof value !== 'boolean';
    return !answered(value);
  }).map((q) => q.name);
}

/** Runs first inside the site: defines window.SPSite and talks to the platform. */
export const SP_SITE_SDK_SOURCE = `
(function () {
  var boot = window.__SP_SITE_BOOT__ || null;
  var questions = [], survey = {}, answers = {}, media = {}, ready = false, waiters = [], pending = {}, seq = 0;
  var allowedHosts = (boot && boot.allowedHosts) || [];
  var submitHandlers = [], submitQueue = [];
  function post(msg) { window.parent.postMessage(Object.assign({ source: 'sp-site' }, msg), '*'); }
  var screenShow = null;
  var showingNow = '';
  // The text on screen and the page's lang: the platform's thank-you screen and completion
  // code follow the language this participant was reading (a page may offer several).
  function pageLanguage() {
    var text = '';
    try {
      text = String((document.body && document.body.innerText) || '');
      var own = document.getElementById('sp-site-notice');
      if (own && own.innerText) text = text.split(own.innerText).join(' ');
    } catch (e) { text = ''; }
    return { lang: String(document.documentElement.getAttribute('lang') || ''), text: text.replace(/\\s+/g, ' ').slice(0, 3000) };
  }
  // Also once the page is drawn and after each press (a language button, a next screen), so the
  // platform knows the language from the first screen on. Only sent when what is on screen changed.
  // The timers are taken here, before the preview helper replaces them: its walk-through runs a
  // page's own timers ahead of time and must not see this one.
  var lastPageTold = '', pageTimer = null;
  var laterTimer = window.setTimeout.bind(window), dropTimer = window.clearTimeout.bind(window);
  function tellPage() {
    var p = pageLanguage();
    var key = p.lang + '|' + p.text.slice(0, 400);
    if (key === lastPageTold) return;
    lastPageTold = key;
    post({ type: 'page', page: p });
  }
  function tellPageSoon() { dropTimer(pageTimer); pageTimer = laterTimer(tellPage, 500); }
  document.addEventListener('click', tellPageSoon, true);
  // A button the page switched off when it was pressed (so that it is not pressed twice) stays off until
  // the answers of that press are saved, also when another tap on the screen switches it on again in the
  // meantime. Pressed again in that moment, the page sent the round a second time and went on twice: a
  // round was skipped and the participant could not submit at the end.
  // Never for longer than HOLD_MS: a reply that does not come must not lock the button for good.
  var held = null, heldAt = 0, inFlight = 0, HOLD_MS = 15000;
  function pressedButton(e) { var t = e.target; return t && t.closest ? t.closest('button,[role=button],input[type=submit],input[type=button]') : null; }
  function letGo() { if (held && (!inFlight || !document.contains(held) || Date.now() - heldAt > HOLD_MS)) held = null; }
  document.addEventListener('click', function (e) {
    letGo();
    if (held && inFlight && pressedButton(e) === held) { e.stopImmediatePropagation(); e.preventDefault(); }
  }, true);
  document.addEventListener('click', function (e) {
    var el = pressedButton(e);
    if (!el || el === held || !(el.disabled === true || el.getAttribute('aria-disabled') === 'true')) return;
    held = el;
    heldAt = Date.now();
    laterTimer(function () { letGo(); }, 0);
  });
  if (document.readyState === 'complete') tellPageSoon(); else window.addEventListener('load', tellPageSoon);
  // Script errors and failed requests go to the platform (shown in the Builder
  // preview, and fed back to the model when a page is converted).
  var problemCount = 0, seenProblems = {};
  function problem(kind, message) {
    var text = String(message || '').slice(0, 400);
    if (!text || seenProblems[text] || problemCount >= 20) return;
    seenProblems[text] = true; problemCount += 1;
    post({ type: 'problem', kind: kind, message: text });
  }
  // An address that names no file: empty, or what a missing value turns into when it is put in a string.
  function noAddress(value) {
    var text = String(value).trim();
    if (!text) return true;
    var last = text.split(/[?#]/)[0].split('/').pop();
    return /^(undefined|null|NaN|.object Object.)$/.test(last);
  }
  function onScreen(el) {
    if (!document.contains(el)) return false;
    var box = el.tagName === 'SOURCE' && el.parentNode && el.parentNode.getClientRects ? el.parentNode : el;
    if (!box.getClientRects || !box.getClientRects().length) return false;
    var style = window.getComputedStyle ? window.getComputedStyle(box) : null;
    return !style || (style.visibility !== 'hidden' && style.opacity !== '0');
  }
  window.addEventListener('error', function (e) {
    var el = e && e.target;
    if (el && el !== window && el.tagName) {
      // A picture, video or sound the page put on screen with no address at all (src="", "undefined",
      // "null"): the page looked a file up and did not find it (an answer stored under one name and read
      // under another). The participant sees an empty frame and answers blind. Said apart from a file
      // that only failed to load: this one the page itself wrote.
      var given = el.getAttribute ? el.getAttribute('src') : null;
      if (given != null && /^(img|video|audio|source)$/i.test(el.tagName) && noAddress(given)) {
        if (!onScreen(el)) return;
        // Where it was seen is read now (the screen may be gone when it is said).
        var head = document.querySelector('h1,h2,h3,legend');
        var title = head ? String(head.innerText || head.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80) : '';
        var alt = String(el.getAttribute('alt') || '').replace(/\\s+/g, ' ').trim().slice(0, 60);
        // Looked at again a moment later: a frame the page fills in right after drawing it is not a fault.
        laterTimer(function () {
          var now = el.getAttribute('src');
          if (now == null || !noAddress(now)) return;
          problem('picture', 'A picture is on screen with no file address (src="' + String(now).slice(0, 60) + '"' + (alt ? ', alt "' + alt + '"' : '') + ')' + (title ? ' on the screen "' + title + '"' : ''));
        }, 300);
        return;
      }
      var src = el.currentSrc || el.src || el.href;
      if (src && !/^data:/.test(src)) problem('resource', 'Could not load ' + String(src).slice(0, 200));
      return;
    }
    if (!e) return;
    var err = e.error, text = e.message || '';
    if (err && err.stack) text = String(err.stack).split(String.fromCharCode(10)).slice(0, 2).join(' ');
    else if (err && err.message) text = (err.name ? err.name + ': ' : '') + err.message;
    if (!text) return;
    if (/^Script error[.]?$/.test(text)) text += ' (no details were given; it came from ' + (e.filename || 'a script the browser hides the error of') + ')';
    problem('script', text + (e.lineno ? ' (line ' + e.lineno + ')' : ''));
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    problem('script', 'Unhandled promise rejection: ' + String(r && r.message || r));
  });
  function call(type, payload) {
    return new Promise(function (resolve) {
      seq += 1;
      pending[seq] = resolve;
      post(Object.assign({ type: type, requestId: seq }, payload));
    });
  }
  // The sandbox has no origin, so storage throws; give the site an in-memory stand-in.
  ['localStorage', 'sessionStorage'].forEach(function (key) {
    try { window[key].getItem('x'); } catch (err) {
      var data = {};
      var store = {
        getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
        setItem: function (k, v) { data[k] = String(v); },
        removeItem: function (k) { delete data[k]; },
        clear: function () { data = {}; },
        key: function (i) { return Object.keys(data)[i] || null; }
      };
      Object.defineProperty(store, 'length', { get: function () { return Object.keys(data).length; } });
      try { Object.defineProperty(window, key, { value: store, configurable: true }); } catch (e2) { /* keep native */ }
    }
  });

  // Requests to hosts the researcher did not allow never leave the page. Submissions
  // (fetch/XHR/beacon/form posts) are handed to SPSite.onSubmit handlers instead, so a
  // converted survey can map its old "send results" payload onto SPSite.answer.
  // An imported page keeps a <base href> to its original site; otherwise relative
  // URLs belong to the page itself, which has no server here.
  function pageBase() { return /^https?:/.test(document.baseURI) ? document.baseURI : 'https://invalid.local/'; }
  function hostAllowed(url) {
    try { return allowedHosts.indexOf(new URL(url, pageBase()).host) >= 0; } catch (e) { return false; }
  }
  function parseBody(body) {
    if (body == null) return null;
    if (typeof body === 'string') {
      try { return JSON.parse(body); } catch (e) { /* not JSON */ }
      if (/^[^=&\\s]+=[^&]*(&[^=&\\s]+=[^&]*)*$/.test(body)) {
        var out = {}; new URLSearchParams(body).forEach(function (v, k) { out[k] = v; }); return out;
      }
      return body;
    }
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      var fd = {}; body.forEach(function (v, k) { fd[k] = typeof v === 'string' ? v : '[file]'; }); return fd;
    }
    if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
      var sp = {}; body.forEach(function (v, k) { sp[k] = v; }); return sp;
    }
    return body;
  }
  // With no onSubmit handler the platform keeps the request itself, so a page
  // whose data the adapter could not map still loses nothing.
  function dispatch(item) {
    if (!submitHandlers.length) {
      submitQueue.push(item);
      post({ type: 'capture', request: { kind: item.kind, url: item.url, method: item.method, data: item.data }, page: pageLanguage() });
      return;
    }
    submitHandlers.forEach(function (fn) { try { fn(item); } catch (err) { console.error(err); } });
  }
  function capture(kind, url, method, body) {
    dispatch({ kind: kind, url: String(url || ''), method: String(method || 'POST').toUpperCase(), data: parseBody(body) });
  }
  // SPSite.onRequest handlers can answer the page's own requests (a converted page
  // that loaded its questions from, or saved answers to, its own server). Requests
  // made before the adapter script has run wait for it (DOMContentLoaded).
  var requestHandlers = [], dataFiles = null;
  var adaptersReady = new Promise(function (resolve) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(resolve, 0); });
    else resolve();
  });
  // Same-page paths stay relative ("/api/state?x=1"); other hosts keep their full URL.
  function absolute(url) {
    try {
      var base = new URL(pageBase()), u = new URL(url, base);
      return u.host === base.host ? u.pathname + u.search : u.href;
    } catch (e) { return String(url || ''); }
  }
  // A request the adapter never answers would leave the page waiting forever
  // (for example stuck on "Loading…"); it fails after a while instead, and the
  // platform hears about it so the Builder can show what went wrong.
  var netSeq = 0, REQUEST_TIMEOUT_MS = 15000;
  function answerRequest(req) {
    var id = (netSeq += 1), timer = null, label = req.method + ' ' + req.url;
    post({ type: 'net', phase: 'start', id: id, method: req.method, url: req.url });
    var work = adaptersReady.then(function () {
      for (var i = 0; i < requestHandlers.length; i += 1) {
        var out;
        try { out = requestHandlers[i](req); } catch (err) { console.error('[SPSite] onRequest handler failed', err); return { status: 500, json: { error: String(err && err.message || err) } }; }
        if (out !== undefined) return Promise.resolve(out).then(function (r) { return r === undefined || r === null ? { status: 200, json: { ok: true } } : r; });
      }
      return undefined;
    });
    var timeout = new Promise(function (resolve) {
      timer = setTimeout(function () {
        var message = label + ' got no answer within ' + (REQUEST_TIMEOUT_MS / 1000) + ' s: the SPSite.onRequest handler never finished.';
        console.error('[SPSite] ' + message);
        problem('request', message);
        resolve({ status: 504, json: { error: message } });
      }, REQUEST_TIMEOUT_MS);
    });
    return Promise.race([work, timeout]).then(function (r) {
      clearTimeout(timer);
      // Backup copy: whatever the page sends is kept raw, even when the adapter
      // answered it, so an adapter that forgets SPSite.answer loses nothing.
      if (r !== undefined && !/^(GET|HEAD)$/.test(req.method)) {
        post({ type: 'capture', request: { kind: req.kind, url: req.url, method: req.method, data: req.data, answered: true }, page: pageLanguage() });
      }
      var status = r === undefined ? 0 : responseParts(r).status;
      post({ type: 'net', phase: 'end', id: id, status: status });
      if (r === undefined && /^(GET|HEAD)$/.test(req.method)) {
        problem('request', label + ' was blocked: no SPSite.onRequest handler answered it and its domain is not allowed.');
      } else if (status >= 400 && status !== 504) {
        problem('request', label + ' answered ' + status + ': ' + responseParts(r).body.slice(0, 200));
      }
      return r;
    }, function (err) {
      clearTimeout(timer);
      post({ type: 'net', phase: 'end', id: id, status: 0 });
      problem('request', label + ' failed: ' + String(err && err.message || err));
      throw err;
    });
  }
  function responseParts(r) {
    // A response wrapper is { json } or { body } (with optional status/contentType),
    // or a bare numeric status. Anything else is data, even if it has a 'status' field.
    var isRaw = !!r && typeof r === 'object' && !Array.isArray(r) && ('json' in r || 'body' in r || (typeof r.status === 'number' && Object.keys(r).length === 1));
    var status = isRaw && typeof r.status === 'number' && r.status >= 200 && r.status <= 599 ? r.status : 200;
    var raw = isRaw && !('json' in r) ? r.body : undefined;
    var body = isRaw ? ('json' in r ? JSON.stringify(r.json) : (raw == null ? '' : typeof raw === 'string' ? raw : JSON.stringify(raw))) : JSON.stringify(r);
    var type = isRaw && !('json' in r) && r.contentType ? r.contentType : 'application/json';
    return { status: status, body: body, type: type };
  }
  function headersOf(init) {
    var out = {};
    var h = init && init.headers;
    if (!h) return out;
    if (typeof Headers !== 'undefined' && h instanceof Headers) h.forEach(function (v, k) { out[k] = v; });
    else Object.keys(h).forEach(function (k) { out[k] = h[k]; });
    return out;
  }
  // Many standalone pages keep their answers in localStorage, which a sandboxed
  // page cannot use. Give it a working in-memory store and send each saved value
  // to the platform, which keeps the latest copy on the response.
  var stateTimers = {};
  function sendState(area, key, value) {
    var id = area + ':' + key;
    clearTimeout(stateTimers[id]);
    stateTimers[id] = setTimeout(function () { post({ type: 'state', area: area, key: String(key), value: value, page: pageLanguage() }); }, 300);
  }
  function memoryStorage(area) {
    var data = {};
    // What this participant's page had saved before a refresh (kept with the draft): given back as it
    // was, so a page that keeps its draw or its progress here goes on where it stopped.
    var kept = boot && boot.state && boot.state[area];
    if (kept && typeof kept === 'object') Object.keys(kept).forEach(function (k) { if (typeof kept[k] === 'string') data[k] = kept[k]; });
    var store = {
      getItem: function (k) { k = String(k); return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
      setItem: function (k, v) { k = String(k); data[k] = String(v); sendState(area, k, data[k]); },
      removeItem: function (k) { k = String(k); delete data[k]; sendState(area, k, null); },
      clear: function () { Object.keys(data).forEach(function (k) { delete data[k]; sendState(area, k, null); }); },
      key: function (i) { return Object.keys(data)[i] || null; },
    };
    Object.defineProperty(store, 'length', { get: function () { return Object.keys(data).length; } });
    return store;
  }
  ['localStorage', 'sessionStorage'].forEach(function (area) {
    try { Object.defineProperty(window, area, { configurable: true, value: memoryStorage(area) }); } catch (e) { /* keep the browser's own */ }
  });
  // A page that offers its results as a file download (CSV, JSON): keep the file's text.
  // (The page's CSP blocks fetching blob: URLs, so the blob is remembered when its URL is made.)
  var blobsByUrl = {};
  if (window.URL && URL.createObjectURL) {
    var nativeCreateUrl = URL.createObjectURL;
    URL.createObjectURL = function (obj) {
      var url = nativeCreateUrl.apply(URL, arguments);
      if (obj && typeof obj.text === 'function') blobsByUrl[url] = obj;
      return url;
    };
  }
  function downloadText(href) {
    if (blobsByUrl[href]) return blobsByUrl[href].text();
    var m = /^data:([^,]*),(.*)$/i.exec(href);
    if (!m) return Promise.reject(new Error('unreadable'));
    return Promise.resolve(/;base64/i.test(m[1]) ? decodeURIComponent(escape(atob(m[2]))) : decodeURIComponent(m[2]));
  }
  var nativeAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    var href = this.href || '', name = this.getAttribute('download');
    if (name != null && /^(blob|data):/i.test(href)) {
      downloadText(href).then(function (text) {
        text = String(text);
        post({ type: 'capture', request: { kind: 'download', url: name || 'download', method: 'FILE', data: text.length > 400000 ? text.slice(0, 400000) : text } });
      }).catch(function () {});
      return undefined;
    }
    return nativeAnchorClick.apply(this, arguments);
  };
  var nativeFetch = window.fetch && window.fetch.bind(window);
  if (nativeFetch) {
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || String(input);
      var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      if (hostAllowed(url)) return nativeFetch(input, init);
      var req = { kind: 'fetch', url: absolute(url), method: method, data: parseBody(init && init.body), headers: headersOf(init) };
      return answerRequest(req).then(function (r) {
        if (r !== undefined) { var p = responseParts(r); return new Response(/^(204|205|304)$/.test(String(p.status)) ? null : p.body, { status: p.status, headers: { 'Content-Type': p.type } }); }
        if (/^(GET|HEAD)$/.test(method)) throw new TypeError('SP-Survey blocked a request to ' + url);
        dispatch(req);
        return new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      });
    };
  }
  if (window.XMLHttpRequest) {
    var open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url) { this.__sp = { method: String(method || 'GET').toUpperCase(), url: url }; return open.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function (body) {
      var info = this.__sp || {};
      if (hostAllowed(info.url)) return send.apply(this, arguments);
      var xhr = this;
      var req = { kind: 'xhr', url: absolute(info.url), method: info.method || 'GET', data: parseBody(body), headers: {} };
      function finish(status, text) {
        ['readyState', 'status', 'responseText', 'response'].forEach(function (k) {
          Object.defineProperty(xhr, k, { configurable: true, value: { readyState: 4, status: status, responseText: text, response: text }[k] });
        });
        ['readystatechange', 'load', 'loadend'].forEach(function (type) {
          var ev = new Event(type); xhr.dispatchEvent(ev);
          if (typeof xhr['on' + type] === 'function') xhr['on' + type](ev);
        });
      }
      answerRequest(req).then(function (r) {
        if (r !== undefined) { var p = responseParts(r); finish(p.status, p.body); return; }
        if (/^(GET|HEAD)$/.test(req.method)) { var ev = new Event('error'); xhr.dispatchEvent(ev); if (typeof xhr.onerror === 'function') xhr.onerror(ev); return; }
        dispatch(req);
        finish(200, '{"ok":true}');
      });
    };
  }
  if (navigator.sendBeacon) {
    navigator.sendBeacon = function (url, data) { if (!hostAllowed(url)) capture('beacon', url, 'POST', data); return true; };
  }
  function formData(form) { var out = {}; new FormData(form).forEach(function (v, k) { out[k] = typeof v === 'string' ? v : '[file]'; }); return out; }
  HTMLFormElement.prototype.submit = function () {
    dispatch({ kind: 'form', url: String(this.action || ''), method: String(this.method || 'GET').toUpperCase(), data: formData(this) });
  };
  window.addEventListener('submit', function (e) {
    if (e.defaultPrevented) return;
    e.preventDefault();
    var form = e.target;
    dispatch({ kind: 'form', url: String(form.action || ''), method: String(form.method || 'GET').toUpperCase(), data: formData(form) });
  });

  // A page that loaded images from its own server ("/image/101?session=…") has no
  // such server here: a same-site image URL naming a drawn file (by file name, or
  // name without extension, in its path or query) shows that file instead.
  var mediaByKey = {};
  function indexMedia() {
    mediaByKey = {};
    function add(url, name) {
      if (!url || !name) return;
      var n = String(name).toLowerCase();
      mediaByKey[n] = url;
      mediaByKey[n.replace(/[.][a-z0-9]+$/, '')] = url;
    }
    function addMedia(m) { if (m) add(m.url, m.name); }
    Object.keys(media).forEach(function (folder) { (media[folder] || []).forEach(addMedia); });
    questions.forEach(function (q) {
      (q.media || []).forEach(addMedia);
      (q.trials || []).forEach(function (t) { (t.media || []).forEach(addMedia); });
    });
  }
  function mappedMedia(value) {
    if (typeof value !== 'string' || !value || /^(data|blob):/i.test(value)) return null;
    var u, base;
    try { u = new URL(value, document.baseURI); base = new URL(document.baseURI); } catch (e) { return null; }
    if (u.host !== base.host) return null;
    var parts = u.pathname.split('/').filter(Boolean).reverse();
    u.searchParams.forEach(function (v) { parts.push(v); });
    for (var i = 0; i < parts.length; i += 1) {
      var key;
      try { key = decodeURIComponent(parts[i]).toLowerCase(); } catch (e) { key = parts[i].toLowerCase(); }
      if (mediaByKey[key]) return mediaByKey[key];
    }
    return null;
  }
  [window.HTMLImageElement, window.HTMLSourceElement, window.HTMLMediaElement].forEach(function (Type) {
    var desc = Type && Object.getOwnPropertyDescriptor(Type.prototype, 'src');
    if (!desc || !desc.set) return;
    Object.defineProperty(Type.prototype, 'src', {
      configurable: true,
      enumerable: desc.enumerable,
      get: desc.get,
      set: function (v) { desc.set.call(this, mappedMedia(String(v)) || v); }
    });
  });
  var setAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (String(name).toLowerCase() === 'src' && /^(IMG|SOURCE|VIDEO|AUDIO)$/.test(this.tagName)) {
      return setAttr.call(this, name, mappedMedia(String(value)) || value);
    }
    return setAttr.apply(this, arguments);
  };
  function remapTree(root) {
    if (!root || !root.querySelectorAll) return;
    var list = [root].concat(Array.prototype.slice.call(root.querySelectorAll('img[src],source[src],video[src],audio[src]')));
    list.forEach(function (el) {
      if (!/^(IMG|SOURCE|VIDEO|AUDIO)$/.test(el.tagName || '')) return;
      var mapped = mappedMedia(el.getAttribute('src'));
      if (mapped) setAttr.call(el, 'src', mapped);
    });
    // Inline background images: style="background-image:url(images/a.jpg)".
    var styled = [root].concat(Array.prototype.slice.call(root.querySelectorAll('[style*="url("]')));
    styled.forEach(function (el) {
      var style = el.getAttribute && el.getAttribute('style');
      if (!style || style.indexOf('url(') < 0) return;
      var next = style.replace(/url\\(\\s*(["']?)([^"')]+)\\1\\s*\\)/g, function (all, q, ref) {
        var mapped = mappedMedia(ref);
        return mapped ? 'url("' + mapped + '")' : all;
      });
      if (next !== style) setAttr.call(el, 'style', next);
    });
  }
  if (window.MutationObserver) {
    new MutationObserver(function (records) {
      records.forEach(function (r) { Array.prototype.forEach.call(r.addedNodes || [], remapTree); });
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  // SPSite.getMedia returns the list at once. Many pages written by a model
  // treat it as a promise (getMedia(f).then(...)); the list also answers to
  // then/catch, so such a page starts instead of stopping on "Loading…".
  function thenable(value) {
    ['then', 'catch', 'finally'].forEach(function (name) {
      Object.defineProperty(value, name, { configurable: true, enumerable: false, value: function () {
        var copy = Array.isArray(value) ? value.slice() : Object.assign({}, value);
        var p = Promise.resolve(copy);
        return p[name].apply(p, arguments);
      } });
    });
    return value;
  }
  // A slider starts somewhere (often the middle). An answer while a slider on
  // screen was never touched would record that starting point as the
  // participant's rating, so it is refused until each slider is moved or tapped.
  // A page that records each slider as it is moved (seven sliders on a screen, one question each) answers
  // while that slider's own event is being handled, with that slider's value. That slider was moved, so
  // its answer is taken whatever the other sliders on screen are at. Refusing it left only the slider moved
  // last on record, and the participant could never submit (seen on production, 2026-12-18). Only an
  // answer that IS the value of the slider in hand: a page that records every slider of the screen on any
  // slider's event would otherwise store the starting points of the ones not moved.
  var touchedSliders = typeof WeakSet === 'function' ? new WeakSet() : null;
  var sliderInHand = null;
  function isSlider(el) { return Boolean(el && el.tagName === 'INPUT' && el.type === 'range'); }
  ['pointerdown', 'mousedown', 'touchstart', 'keydown', 'input', 'change', 'pointerup', 'mouseup', 'touchend', 'keyup', 'click'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      var el = e.target;
      if (touchedSliders && isSlider(el)) touchedSliders.add(el);
      // From here until this event has been through the page's listeners; anything else pressed ends it too.
      sliderInHand = isSlider(el) ? el : null;
    }, true);
    window.addEventListener(type, function (e) {
      if (sliderInHand === e.target) sliderInHand = null;
    }, false);
  });
  function onScreen(el) {
    if (!el || !el.getClientRects || !el.getClientRects().length) return false;
    var st = window.getComputedStyle ? getComputedStyle(el) : null;
    return !st || (st.visibility !== 'hidden' && st.display !== 'none');
  }
  function zh() { return /^zh/i.test(String(survey.language || survey.locale || document.documentElement.lang || '')); }
  function inHand(q, value) {
    if (!sliderInHand || !touchedSliders.has(sliderInHand) || q.kind === 'sliders') return false;
    if (typeof value !== 'number' && typeof value !== 'string') return false;
    return String(value).trim() !== '' && Number(value) === Number(sliderInHand.value);
  }
  function untouchedSlider(q, value) {
    if (!touchedSliders || !q || !/^(rating|number|sliders)$/.test(q.kind)) return '';
    if (inHand(q, value)) return '';
    var list = Array.prototype.slice.call(document.querySelectorAll('input[type=range]')).filter(function (el) { return !el.disabled && onScreen(el); });
    if (!list.length || list.every(function (el) { return touchedSliders.has(el); })) return '';
    return zh() ? '请先拖动滑块给出你的评分。' : 'Please move the slider to give your rating.';
  }
  var noticeTimer = null;
  function notice(text) {
    var box = document.getElementById('sp-site-notice');
    if (!box) {
      box = document.createElement('div');
      box.id = 'sp-site-notice';
      box.setAttribute('role', 'alert');
      box.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);max-width:90vw;background:#1f2937;color:#fff;font:15px/1.4 system-ui,sans-serif;padding:10px 16px;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,.25);z-index:2147483647';
      document.body.appendChild(box);
    }
    box.textContent = text;
    box.style.display = 'block';
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(function () { box.style.display = 'none'; }, 3500);
  }
  // Library files on screen right now, in page order: [{ url, el }].
  function libraryOnScreen() {
    var byUrl = {};
    Object.keys(media).forEach(function (folder) { (media[folder] || []).forEach(function (m) { if (m && m.url && m.name) byUrl[m.url] = m; }); });
    var out = [];
    if (!Object.keys(byUrl).length) return out;
    Array.prototype.slice.call(document.querySelectorAll('img,video,audio,source,[style*="url("]')).forEach(function (el) {
      var box = el.tagName === 'SOURCE' ? el.parentElement : el;
      if (!onScreen(box)) return;
      var refs = [el.currentSrc, el.src, el.getAttribute && el.getAttribute('src')];
      var style = el.getAttribute && el.getAttribute('style');
      if (style) style.replace(/url\\(\\s*(["']?)([^"')]+)\\1\\s*\\)/g, function (all, qq, ref) { refs.push(ref); return all; });
      refs.forEach(function (ref) {
        if (ref && byUrl[ref] && !out.some(function (o) { return o.url === ref; })) out.push({ url: ref, name: byUrl[ref].name, el: box });
      });
    });
    return out;
  }
  // A page that draws its own images but records an answer without saying
  // which image it showed: the library images on screen are recorded with it,
  // so the answer still belongs to its image. Not for questions whose images
  // the platform drew (those are known already).
  function shownOnScreen(q) {
    if (!q || q.kind === 'display') return undefined;
    var own = (q.media || []).length || (q.trials || []).some(function (t) { return (t.media || []).length; });
    if (own) return undefined;
    var names = [];
    libraryOnScreen().forEach(function (o) { if (names.indexOf(o.name) < 0) names.push(o.name); });
    return names.length ? names : undefined;
  }
  // What the page says it showed, made exact before it is sent:
  // - a file name that sits in two folders (before/st01.jpg and after/st01.jpg)
  //   is replaced by the address of the one on screen, so both files are kept;
  // - where two or more of the files are on screen, their order there (left to
  //   right, then top to bottom) is sent too, as positions in the list.
  function describeShown(shown) {
    if (shown == null) return { shown: shown };
    var list = [];
    (Array.isArray(shown) ? shown : [shown]).forEach(function (item) {
      if (Array.isArray(item)) item.forEach(function (inner) { list.push(inner); }); else list.push(item);
    });
    list = list.slice(0, 50);
    var byUrl = {}, byName = {};
    Object.keys(media).forEach(function (folder) {
      (media[folder] || []).forEach(function (m) {
        if (!m || !m.url || !m.name || byUrl[m.url]) return;
        byUrl[m.url] = m;
        var n = String(m.name).toLowerCase();
        (byName[n] = byName[n] || []).push(m);
      });
    });
    var seen = libraryOnScreen(), used = {};
    function textOf(item) { return typeof item === 'string' ? item : (item && (item.url || item.name)) || ''; }
    var out = list.map(function (item) {
      var text = textOf(item);
      if (!text || byUrl[text] || typeof item !== 'string' || text.indexOf('/') >= 0) { if (byUrl[text]) used[text] = true; return item; }
      var same = byName[text.toLowerCase()] || [];
      if (same.length < 2) return item;
      var free = same.filter(function (m) { return !used[m.url]; });
      var pick = free.filter(function (m) { return seen.some(function (o) { return o.url === m.url; }); })[0] || free[0] || same[0];
      used[pick.url] = true;
      return pick.url;
    });
    var spots = [];
    out.forEach(function (item, at) {
      var text = textOf(item);
      var url = byUrl[text] ? text : ((byName[String(text).split('/').pop().toLowerCase()] || []).length === 1 ? byName[String(text).split('/').pop().toLowerCase()][0].url : '');
      var hit = url && seen.filter(function (o) { return o.url === url; })[0];
      if (!hit || /^(AUDIO)$/.test(hit.el.tagName || '')) return;
      var r = hit.el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) spots.push({ at: at, left: r.left, top: r.top, height: r.height });
    });
    var apart = spots.every(function (a, i) { return spots.every(function (b, k) { return i === k || Math.abs(a.left - b.left) > 1 || Math.abs(a.top - b.top) > 1; }); });
    if (spots.length < 2 || !apart) return { shown: out };
    spots.sort(function (a, b) {
      var sameRow = Math.abs(a.top - b.top) < Math.min(a.height, b.height) / 2;
      return sameRow ? a.left - b.left : a.top - b.top;
    });
    return { shown: out, screen: spots.map(function (s) { return s.at; }) };
  }

  // What the page's sandbox cannot do itself (the phone's position, keeping the screen on, keeping a
  // file or a growing list on the platform, a table shared by every participant): the platform does it
  // (src/lib/participantServices.js). Every call answers, at the latest after a while with
  // { ok: false, error: 'timeout' }, so a page never waits for ever.
  var watchers = {}, watchSeq = 0;
  // Eye tracking (SPSite.gaze): the platform sends each guess of where the eyes are, in this page's pixels.
  var gazeTrackers = [], gazeOn = false;
  function gazePoint(d) {
    var origin = performance.timeOrigin || (Date.now() - performance.now());
    var t = Math.round(Number(d.clock_ms) - origin);
    gazeTrackers.forEach(function (g) {
      if (!g.el || !g.el.isConnected) return;
      var r = g.el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      var x = (Number(d.x) - r.left) / r.width, y = (Number(d.y) - r.top) / r.height;
      if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) { g.outside += 1; return; }
      var bucket = Math.floor(t / 100);
      if (bucket === g.bucket) return;
      g.bucket = bucket;
      g.points.push([t, Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
    });
  }
  function gazeSave(g) {
    // Nothing seen (no calibration, the camera off): nothing to keep.
    if (!g.points.length && !g.outside) return Promise.resolve({ ok: true, points: 0 });
    var jobs = [];
    for (var i = 0; i < g.points.length || i === 0; i += 400) {
      var part = g.points.slice(i, i + 400);
      jobs.push(svc('record', { list: 'gaze', item: { name: g.name, screen: g.screen, points: part, outside: i === 0 ? g.outside : 0 }, at: new Date().toISOString() }));
    }
    return Promise.all(jobs).then(function (rs) {
      var bad = rs.filter(function (r) { return !r || !r.ok; })[0];
      return bad || { ok: true, points: g.points.length };
    });
  }
  // 360° panoramas (SPSite.vr): where the participant looked, kept in the list "view" like gaze points.
  function viewSave(v, points) {
    if (!points.length) return Promise.resolve({ ok: true, points: 0 });
    var jobs = [];
    for (var i = 0; i < points.length; i += 400) {
      jobs.push(svc('record', { list: 'view', item: { name: v.name, screen: v.screen, mode: v.mode, seconds: i === 0 ? v.seconds : null, points: points.slice(i, i + 400) }, at: new Date().toISOString() }));
    }
    return Promise.all(jobs).then(function (rs) {
      var bad = rs.filter(function (r) { return !r || !r.ok; })[0];
      return bad || { ok: true, points: points.length };
    });
  }
  function svc(op, args, ms) {
    var timer;
    return Promise.race([
      call('svc', { op: op, args: args || {} }),
      new Promise(function (resolve) { timer = laterTimer(function () { resolve({ ok: false, error: 'timeout' }); }, ms || 30000); })
    ]).then(function (r) { dropTimer(timer); return r || { ok: false, error: 'no_answer' }; });
  }
  // preview: true only in the researcher's preview and the walk-through (the host says so); never on a participant's link.
  // What the page is handed: the questions, with a note taken whenever the page reads the pictures of
  // a question (of one round). An answer about pictures the page never read was given on a screen that
  // cannot have shown them: the host hears "unseen" with it, and the walk-through reports the page.
  var handed = [], readMedia = {};
  function tracked(target, key, source, mark) {
    Object.defineProperty(target, key, {
      enumerable: true,
      configurable: true,
      get: function () { mark(); return source[key]; },
      set: function (v) { mark(); Object.defineProperty(target, key, { value: v, writable: true, enumerable: true, configurable: true }); }
    });
  }
  function holdsMedia(choices, items) {
    var urls = (items || []).map(function (m) { return m && m.url; });
    return (choices || []).some(function (c) { return c && typeof c === 'object' && Object.keys(c).some(function (k) { return typeof c[k] === 'string' && urls.indexOf(c[k]) >= 0; }); });
  }
  function handOut() {
    readMedia = {};
    handed = questions.map(function (q) {
      var own = q && ((q.media || []).length || (q.trials || []).some(function (t) { return (t.media || []).length; }));
      if (!own) return q;
      var seen = readMedia[q.name] = { all: false, rounds: {} };
      function all() { seen.all = true; }
      var copy = {};
      Object.keys(q).forEach(function (k) { copy[k] = q[k]; });
      if (q.media) tracked(copy, 'media', q, all);
      if (q.choices && holdsMedia(q.choices, q.media)) tracked(copy, 'choices', q, all);
      if (q.trials) copy.trials = q.trials.map(function (t, i) {
        // Rounds that share one set of pictures: reading it once is reading it for all of them.
        var mark = t.media === q.media ? all : function () { seen.rounds[i] = true; };
        var round = {};
        Object.keys(t).forEach(function (k) { round[k] = t[k]; });
        tracked(round, 'media', t, mark);
        if (holdsMedia(t.choices, t.media)) tracked(round, 'choices', t, mark);
        return round;
      });
      return copy;
    });
  }
  function rawQuestion(name) { for (var i = 0; i < questions.length; i += 1) if (questions[i].name === name) return questions[i]; return null; }
  // True when the platform drew pictures for this answer (this round) and the page never read them.
  function unreadMedia(q, trial) {
    var seen = q && readMedia[q.name];
    if (!seen || seen.all) return false;
    if (!q.trials) return true;
    var i = Number(trial);
    if (trial == null || !(i >= 0) || !q.trials[i] || !(q.trials[i].media || []).length) return false;
    return !seen.rounds[i];
  }
  function detail() { return { questions: handed, survey: survey, answers: answers, preview: survey.preview === true }; }
  function fire() {
    var d = detail();
    waiters.splice(0).forEach(function (cb) { try { cb(d); } catch (err) { console.error(err); } });
    document.dispatchEvent(new CustomEvent('spsite-ready', { detail: d }));
  }
  function whenDom(fn) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn); else fn(); }
  if (boot) {
    // Questions and media are known before the page's own scripts run.
    questions = boot.questions || []; survey = boot.survey || {}; answers = boot.answers || {}; media = boot.media || {};
    indexMedia();
    handOut();
    ready = true;
    whenDom(fire);
  }
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.source !== window.parent || !d || d.source !== 'sp-site-host') return;
    if (d.type === 'init') {
      if (ready) return;
      questions = d.questions || []; survey = d.survey || {}; answers = d.answers || {}; media = d.media || {};
      indexMedia();
      handOut();
      ready = true;
      whenDom(fire);
    } else if (d.type === 'show-screen') {
      // The preview's contents (目录) or the walk-through asks for one screen by its id.
      var shownOk = false, shownError = '';
      if (!screenShow) shownError = 'The page has not given its screens (SPSite.screens).';
      else {
        try { screenShow(String(d.id || ''), d.round == null ? undefined : Math.max(0, Math.floor(Number(d.round)) || 0), d.step == null ? undefined : Math.max(0, Math.floor(Number(d.step)) || 0)); shownOk = true; } catch (err) { shownError = String(err && err.message || err); console.error(err); }
      }
      post({ type: 'show-screen-done', requestId: d.requestId, id: String(d.id || ''), ok: shownOk, error: shownError });
    } else if (d.type === 'gaze-point') {
      gazePoint(d);
    } else if (d.type === 'location-point' && watchers[d.id]) {
      try { watchers[d.id](d.point); } catch (err) { console.error(err); }
    } else if (d.type === 'result' && pending[d.requestId]) {
      var resolve = pending[d.requestId];
      delete pending[d.requestId];
      if (d.result && d.result.ok && d.name) answers[d.name] = d.stored;
      if (d.result && !d.result.ok) console.warn('[SPSite]', d.result.error || d.result.reason || d.result.missing);
      resolve(d.result);
    }
  });
  // Balanced draws and assignments (the same scheme as src/lib/balancedDraw.js, which the tests
  // compare this copy with). The platform hands every participant a number 0, 1, 2 … (a finished
  // participant keeps theirs, one who leaves gives it back); participant k takes the k-th stretch
  // of a list laid out as one pass in a fixed random order after another. So after any run of
  // participants every item has been drawn, and every group assigned, equally often (give or take one).
  function balHash() {
    var text = Array.prototype.map.call(arguments, function (p) { return String(p == null ? '' : p); }).join('\\u241f');
    var h = 0x811c9dc5;
    for (var i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return h >>> 0;
  }
  function balRandom(seed) {
    var a = (Number(seed) >>> 0) || 0x9e3779b9;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function balShuffled(list, rand) {
    var out = list.slice();
    for (var i = out.length - 1; i > 0; i -= 1) { var j = Math.floor(rand() * (i + 1)); var t = out[i]; out[i] = out[j]; out[j] = t; }
    return out;
  }
  function balSlice(n, perPerson, number, seed) {
    var size = Math.max(0, Math.floor(n) || 0);
    if (!size) return [];
    var m = Math.max(1, Math.min(Math.floor(perPerson) || 1, size));
    var k = Math.max(0, Math.floor(number) || 0);
    var first = k * m, lastPass = Math.floor((first + m - 1) / size), firstPass = Math.floor(first / size);
    var prev = null, kept = {};
    for (var q = 0; q <= lastPass; q += 1) {
      var base = []; for (var b = 0; b < size; b += 1) base.push(b);
      var order = balShuffled(base, balRandom(balHash(seed, 'pass', q)));
      if (q > 0) {
        var passStart = q * size, stretchStart = Math.floor(passStart / m) * m;
        if (stretchStart < passStart) {
          var head = Math.min(stretchStart + m - passStart, size);
          var tail = {}; prev.slice(stretchStart - (q - 1) * size).forEach(function (u) { tail[u] = true; });
          for (var i = 0; i < head; i += 1) {
            if (!tail[order[i]]) continue;
            for (var j = head; j < size; j += 1) { if (!tail[order[j]]) { var t = order[i]; order[i] = order[j]; order[j] = t; break; } }
          }
        }
      }
      if (q >= firstPass) kept[q] = order;
      prev = order;
    }
    var out = [];
    for (var s2 = first; s2 < first + m; s2 += 1) out.push(kept[Math.floor(s2 / size)][s2 % size]);
    return out;
  }
  var localBalanceNumber = null;
  var drawCalls = {};
  var shuffleCalls = 0;
  // This participant's number and the study's seed. Previews, practice runs and the walk-through have no
  // number from the server: they get one at random (as random as before, without the balancing).
  function balance() {
    var b = survey && survey.balance;
    if (b && Number.isInteger(b.n) && b.n >= 0) return { n: b.n, seed: String(b.seed || '') };
    if (localBalanceNumber == null) localBalanceNumber = Math.floor(Math.random() * 4096);
    return { n: localBalanceNumber, seed: '' };
  }
  function sameValue(a, b) { try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return a === b; } }
  window.SPSite = {
    version: '${SP_SITE_VERSION}',
    platform: true,
    allowedHosts: allowedHosts.slice(),
    onReady: function (cb) { if (ready) cb(detail()); else waiters.push(cb); },
    getQuestions: function () { return handed; },
    getQuestion: function (name) { for (var i = 0; i < handed.length; i += 1) if (handed[i] && handed[i].name === name) return handed[i]; return null; },
    getSurvey: function () { return survey; },
    isPreview: function () { return survey.preview === true; },
    // The page's contents: every screen a participant can meet, in order ({ id, title }; rounds of one task are one
    // screen, which may say how many: { id, title, rounds }), and a function that draws the screen with that id
    // (and, for a screen with rounds, the round asked for as its second argument, counted from 0). The preview lists them (目录) and its "next
    // screen" goes to the next one; the walk-through opens each one. Draw it with whatever answers there are.
    screens: function (list, show) {
      screenShow = typeof show === 'function' ? show : null;
      var clean = [];
      (Array.isArray(list) ? list : []).forEach(function (item) {
        var id = item && item.id != null ? String(item.id) : '';
        var rounds = Math.min(500, Math.floor(Number(item && item.rounds)) || 1);
        // The pages inside one round (their titles), when the screen has them.
        var steps = (item && Array.isArray(item.steps) ? item.steps : []).slice(0, 20).map(function (t) { return String(t == null ? '' : t).replace(/\\s+/g, ' ').slice(0, 80); });
        if (id && clean.length < 200) clean.push({ id: id.slice(0, 80), title: String(item.title || id).replace(/\\s+/g, ' ').slice(0, 120), rounds: rounds > 1 ? rounds : 1, steps: steps.length > 1 ? steps : [] });
      });
      post({ type: 'screens', list: clean, canShow: !!screenShow });
    },
    // The screens kept by the platform: one list of { id, title, draw }, next(), to(id), finish(); see spSiteFlow.js.
    ${SP_SITE_FLOW_SOURCE}
    // Say which screen is on show now (its id from SPSite.screens), each time one is drawn.
    showing: function (id, round, step) { showingNow = String(id == null ? '' : id).slice(0, 80); post({ type: 'showing', id: showingNow, round: Math.max(0, Math.floor(Number(round)) || 0), step: Math.max(0, Math.floor(Number(step)) || 0) }); },
    getAnswers: function () { return answers; },
    getData: function (name) {
      // The study's own data files (config.json, a CSV) that came with the page.
      if (!dataFiles) { try { var el = document.getElementById('sp-data'); dataFiles = el ? JSON.parse(el.textContent || '{}') : {}; } catch (e) { dataFiles = {}; } }
      var key = String(name || '').replace(/^[.]?[/]+/, '');
      var hit = dataFiles[key] != null ? key : Object.keys(dataFiles).filter(function (k) { return k.split('/').pop() === key.split('/').pop(); })[0];
      if (hit == null) return null;
      var text = dataFiles[hit];
      if (/[.]json$/i.test(hit)) { try { return JSON.parse(text); } catch (e) { return text; } }
      return text;
    },
    getMedia: function (folder) {
      if (folder === undefined) {
        var all = {}, flat = [];
        Object.keys(media).forEach(function (k) { all[k] = media[k].slice(); if (k !== '__page_files__') flat = flat.concat(media[k]); });
        // Every folder by its name. A page that takes this for one list of all files (all.filter, all.length)
        // used to stop with a script error: the list's own methods work on it too, over the files of all folders.
        ['filter', 'map', 'forEach', 'slice', 'some', 'every', 'find', 'reduce', 'concat', 'indexOf'].forEach(function (m) {
          if (!(m in all)) Object.defineProperty(all, m, { value: function () { return flat[m].apply(flat, arguments); } });
        });
        if (!('length' in all)) Object.defineProperty(all, 'length', { value: flat.length });
        return thenable(all);
      }
      var key = String(folder || '').replace(/^[/]+|[/]+$/g, '');
      if (media[key]) return thenable(media[key].slice());
      var hit = Object.keys(media).filter(function (k) { return k === key || k.slice(-(key.length + 1)) === '/' + key; })[0];
      return thenable(hit ? media[hit].slice() : []);
    },
    // A new list in random order (Fisher–Yates: every order equally likely); the list given stays as it is.
    // Pages written by a model got their own shuffle wrong more than once, so the platform has one.
    // The order comes from this participant's number, like draw: the k-th shuffle of a page load gives the
    // same order again after a refresh, so a flow that resumes at round 7 resumes the same sequence.
    shuffle: function (list) {
      var out = Array.prototype.slice.call(list || []);
      var bal = balance();
      var call = shuffleCalls;
      shuffleCalls += 1;
      return balShuffled(out, balRandom(balHash(bal.seed, 'shuffle', bal.n, call, out.length)));
    },
    // That many files of a folder (or items of a list the page gives), none twice, in random order; without a
    // number, all of them. Balanced: across participants every file is drawn equally often (give or take one).
    // A page load gives the same files again for this participant (a refresh); a second call in the same
    // load gives other files of the folder (a draw per round), balanced too.
    draw: function (folder, count, options) {
      var o = options || {};
      var fromList = Array.isArray(folder);
      var items = fromList ? folder.slice() : window.SPSite.getMedia(folder);
      if (!fromList) {
        // A fixed order (by name) so that number k means the same files for everyone.
        items = items.slice().sort(function (a, b) { var x = String(a.name || a.url || ''), y = String(b.name || b.url || ''); return x < y ? -1 : x > y ? 1 : 0; });
      }
      var n = Number(count);
      if (count == null || !isFinite(n) || n < 0 || Math.floor(n) >= items.length) return window.SPSite.shuffle(items);
      if (Math.floor(n) === 0) return [];
      // { random: true }: the researcher asked for an independent draw for each person instead.
      if (o.random === true) return window.SPSite.shuffle(items).slice(0, Math.floor(n));
      var key = String(o.key || (fromList ? 'list:' + items.length : 'folder:' + folder));
      var bal = balance();
      // A page may draw from the same folder again (a draw per round): each call takes its own balanced
      // queue, and what this participant already got from the folder is not given again while others are left.
      var calls = drawCalls[key] || (drawCalls[key] = { count: 0, seen: {} });
      var call = calls.count;
      calls.count += 1;
      var want = Math.floor(n);
      var slice = balSlice(items.length, want, bal.n, call ? balHash(bal.seed, 'draw', key, 'call', call) : balHash(bal.seed, 'draw', key));
      var rand = balRandom(balHash(bal.seed, 'draw-order', key, bal.n, call));
      var fresh = slice.filter(function (i) { return !calls.seen[i]; });
      if (fresh.length < want) {
        var taken = {}; fresh.forEach(function (i) { taken[i] = true; });
        var spare = [];
        for (var a = 0; a < items.length; a += 1) if (!calls.seen[a] && !taken[a]) spare.push(a);
        fresh = fresh.concat(balShuffled(spare, rand).slice(0, want - fresh.length));
        // Everything in the folder has been seen: start over with this call's own slice.
        if (fresh.length < want) { calls.seen = {}; fresh = slice; }
      }
      fresh.forEach(function (i) { calls.seen[i] = true; });
      // The order inside one participant's draw is their own.
      return balShuffled(fresh.map(function (i) { return items[i]; }), rand);
    },
    // One of the choices for this participant (a group, a condition, a version), balanced: across participants
    // every choice is given equally often (give or take one). Kept for the participant: when the study has a
    // question of this name it is answered with the choice, and a participant who comes back gets it again.
    // The researcher's own way wins: { weights: [7, 3] } gives the choices in those shares (still in turn),
    // { random: true } an independent pick for each person (with the weights, if any).
    assign: function (name, choices, options) {
      var o = options || {};
      var list = Array.isArray(choices) ? choices : [];
      if (!list.length) return null;
      var key = String(name || 'assign');
      var before = answers[key];
      for (var i = 0; i < list.length; i += 1) if (before != null && sameValue(list[i], before)) return list[i];
      var slots = [];
      list.forEach(function (c, ci) {
        var w = Array.isArray(o.weights) ? Math.floor(Number(o.weights[ci])) : 1;
        if (!isFinite(w) || w < 0) w = 0;
        for (var t = 0; t < Math.min(w, 1000); t += 1) slots.push(ci);
      });
      if (!slots.length) return null;
      var bal = balance();
      var value = o.random === true
        ? list[slots[Math.floor(Math.random() * slots.length)]]
        : list[slots[balSlice(slots.length, 1, bal.n, balHash(bal.seed, 'assign', key))[0]]];
      answers[key] = value;
      if (rawQuestion(key)) window.SPSite.answer(key, value);
      return value;
    },
    answer: function (name, value, options) {
      var o = options || {};
      var q = rawQuestion(name);
      var stop = value == null ? '' : untouchedSlider(q, value);
      if (stop) {
        notice(stop);
        // The host hears of it too: a page that goes on after a refused answer ends with that question unanswered.
        post({ type: 'refused', name: name, message: stop });
        return Promise.resolve({ ok: false, error: stop });
      }
      var shown = o.shown;
      // Only for a repeated question answered by round ({ trial }): a page-drawn record would otherwise change shape.
      if (shown == null && o.key == null && value != null && o.trial != null && q && q.trialCount > 1) shown = shownOnScreen(q);
      var told = value == null ? { shown: shown } : describeShown(shown);
      var sent = { name: name, value: value === undefined ? null : value, trial: o.trial, shown: told.shown, key: o.key, screen: told.screen, page: pageLanguage() };
      // The page says itself what it showed ({ shown } / { key }): then that is what counts.
      if (value != null && o.shown == null && o.key == null && unreadMedia(q, o.trial)) sent.unseen = true;
      inFlight += 1;
      return call('answer', sent).then(function (r) { inFlight -= 1; if (!inFlight) laterTimer(function () { letGo(); }, 0); return r; });
    },
    imageSlot: function (name, fallback) {
      // A page's own image list (e.g. PHOTO_URLS). Files the page names itself
      // stay (the library is its folder); an empty list is filled with the
      // linked folders' images in a random order for each participant, so the
      // page shows library images instead of drawing its own. Which images went
      // in, in that order, is kept with the response.
      if (fallback && fallback.length) return fallback;
      var items = [];
      Object.keys(media).sort().forEach(function (k) {
        if (k === '__page_files__') return;
        media[k].forEach(function (m) { if (!/video|audio/i.test(String(m.type || ''))) items.push(m); });
      });
      if (!items.length) return fallback;
      for (var i = items.length - 1; i > 0; i -= 1) {
        var j = Math.floor(Math.random() * (i + 1));
        var tmp = items[i]; items[i] = items[j]; items[j] = tmp;
      }
      sendState('sp-media', name, JSON.stringify(items.map(function (m) { return { name: m.name, url: m.url, folder: m.folder }; })));
      return items.map(function (m) { return m.url; });
    },
    // complete({ screenedOut: true }) ends the survey early for a participant
    // who does not qualify: later required questions are not asked for.
    complete: function (options) { return call('complete', { screenedOut: !!(options && options.screenedOut), page: pageLanguage() }); },
    // The phone's position now: { ok, lat, lng, accuracy, at } or { ok: false, error: 'denied' | 'unavailable' | 'timeout' | 'unsupported' }.
    location: function (o) {
      o = o || {};
      return svc('location', { timeout: o.timeout, highAccuracy: o.highAccuracy, maxAge: o.maxAge }, (Number(o.timeout) || 20000) + 5000);
    },
    // Each new position as it comes (the same shape as location()); stop() ends it. Only while the page is open.
    watchLocation: function (cb, o) {
      o = o || {};
      watchSeq += 1;
      var id = watchSeq;
      watchers[id] = cb;
      post({ type: 'svc', op: 'watch', args: { id: id, highAccuracy: o.highAccuracy } });
      return { stop: function () { delete watchers[id]; post({ type: 'svc', op: 'unwatch', args: { id: id } }); } };
    },
    keepScreenOn: function (on) { return svc('awake', { on: on !== false }); },
    // Keep a photo or another file (a File or Blob, e.g. from <input type="file" accept="image/*" capture="environment">)
    // on the platform: { ok, file: { id, name, type, size, label } }. Record file.id in an answer.
    saveFile: function (file, o) {
      o = o || {};
      return svc('file', { file: file, name: o.name || (file && file.name) || '', label: o.label || '' }, 180000);
    },
    // A list that only grows, kept on the platform (a GPS track, a log). Kept on the phone first, so no signal loses nothing.
    addRecord: function (list, item) { return svc('record', { list: String(list || ''), item: item, at: new Date().toISOString() }); },
    // A time mark for lab devices (eye tracker, EEG, heart rate, a headset): when something was on screen. Call it
    // right after the screen changes; the time is that of the frame that shows the change (to about one frame).
    // Kept in the list "marks" as { mark, clock_ms (ms since 1970, the computer's clock), t_ms (ms since the page
    // opened), screen, ...info }. { now: true } in info takes the time at once (a key press).
    mark: function (name, info) {
      var extra = info && typeof info === 'object' ? info : {};
      var now = extra.now === true;
      return new Promise(function (resolve) {
        var settled = false;
        function stamp(t) {
          if (settled) return; settled = true;
          var at = typeof t === 'number' ? t : performance.now();
          var origin = performance.timeOrigin || (Date.now() - performance.now());
          var item = {};
          Object.keys(extra).forEach(function (k) { if (k !== 'now') item[k] = extra[k]; });
          item.mark = String(name == null ? '' : name).slice(0, 80);
          item.clock_ms = Math.round((origin + at) * 10) / 10;
          item.t_ms = Math.round(at * 10) / 10;
          if (showingNow && item.screen == null) item.screen = showingNow;
          svc('record', { list: 'marks', item: item, at: new Date(item.clock_ms).toISOString() }).then(function (r) {
            resolve(Object.assign({}, r, { clock_ms: item.clock_ms, t_ms: item.t_ms }));
          });
        }
        // The next frame is the one that paints what the page just changed; a hidden tab paints no frame.
        if (now || typeof requestAnimationFrame !== 'function') stamp();
        else { requestAnimationFrame(function (t) { stamp(t); }); laterTimer(function () { stamp(); }, 100); }
      });
    },
    // Lines a lab device up with the page: a white square flashes in a screen corner with a short beep, and the
    // mark "sync" is kept at the frame it appears. The device (a scene camera, a light sensor on the corner, a
    // microphone) records the same moment. Call it from a button press (browsers only beep after one).
    syncFlash: function (o) {
      o = o || {};
      var size = Math.max(20, Math.min(200, Number(o.size) || 80));
      var corner = /^(top|bottom)-(left|right)$/.test(String(o.corner || '')) ? String(o.corner) : 'bottom-left';
      var box = document.createElement('div');
      box.setAttribute('aria-hidden', 'true');
      box.setAttribute('data-sp-sync', '');
      box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;width:' + size + 'px;height:' + size + 'px;background:#000;'
        + corner.split('-').map(function (side) { return side + ':0;'; }).join('');
      document.body.appendChild(box);
      return new Promise(function (resolve) {
        var flashed = false;
        function flash() {
          if (flashed) return; flashed = true;
          box.style.background = '#fff';
          if (o.beep !== false) {
            try {
              var AC = window.AudioContext || window.webkitAudioContext;
              var ac = new AC(); var osc = ac.createOscillator(); var gain = ac.createGain();
              osc.frequency.value = 1000; gain.gain.value = 0.2; osc.connect(gain); gain.connect(ac.destination);
              osc.start(); osc.stop(ac.currentTime + 0.1);
              laterTimer(function () { try { ac.close(); } catch (e) { /* closed already */ } }, 400);
            } catch (e) { /* no sound here: the square is enough */ }
          }
          var marked = window.SPSite.mark('sync', o.info && typeof o.info === 'object' ? o.info : {});
          laterTimer(function () { if (box.parentNode) box.parentNode.removeChild(box); }, Math.max(50, Number(o.ms) || 200));
          marked.then(resolve);
        }
        // One dark frame first, so a light sensor sees the change from black to white.
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(function () { requestAnimationFrame(flash); });
        else flash();
        laterTimer(flash, 200);
      });
    },
    // A 360° panorama (an equirectangular picture, 2:1), shown full screen by the platform: drag or arrow keys on a
    // computer, "turn the phone" on a phone, "Enter VR" in a headset's browser (WebXR). show(file, { name, seconds })
    // resolves when the participant presses Done (or after "seconds"): { ok, mode: 'screen' | 'phone' | 'vr',
    // seconds, points } and keeps where they looked in the list "view": { name, screen, mode, points: [[t_ms, x, y]] }
    // (x, y shares of the panorama: 0.5, 0.5 is the middle of the picture at the horizon), about 10 a second.
    vr: {
      show: function (file, o) {
        o = o || {};
        var url = typeof file === 'string' ? file : (file && file.url) || '';
        var name = String(o.name != null ? o.name : (file && file.name) || url.split('/').pop() || '').slice(0, 200);
        var screen = showingNow;
        var secs = Number(o.seconds) > 0 ? Number(o.seconds) : null;
        return svc('vr-show', { url: url, seconds: secs, lang: pageLanguage().lang, preview: survey.preview === true }, ((secs || 1800) + 60) * 1000).then(function (r) {
          if (!r || !r.ok) return r || { ok: false, error: 'no_answer' };
          var origin = performance.timeOrigin || (Date.now() - performance.now());
          var points = (Array.isArray(r.points) ? r.points : []).map(function (p) {
            return [Math.round(Number(p[0]) - origin), Number(p[1]), Number(p[2])];
          }).filter(function (p) { return isFinite(p[0]) && isFinite(p[1]) && isFinite(p[2]); });
          return viewSave({ name: name, screen: screen, mode: r.mode || 'screen', seconds: r.seconds }, points).then(function (saved) {
            var out = { ok: true, mode: r.mode || 'screen', seconds: r.seconds != null ? r.seconds : null, points: points.length };
            if (r.preview) out.preview = true;
            if (saved && !saved.ok) { out.saved = false; out.error = saved.error; }
            return out;
          });
        });
      }
    },
    // Webcam eye tracking. The platform opens the camera and shows its own set-up (9 dots to look at, then 4
    // to check); the page only gets places on the screen. calibrate() → { ok, accuracy (mean error as a share of
    // the screen width), error: 'denied' | 'no_camera' | 'no_face' | 'poor' | 'skipped' | 'load_failed' | 'unsupported' }.
    // track(element, { name }) keeps where on that element (an image) the eyes are, as shares of its width and
    // height, about 10 times a second; .stop() saves them in the list "gaze": { name, screen, points: [[t_ms, x, y]] }.
    gaze: {
      calibrate: function () {
        return svc('gaze-calibrate', { lang: pageLanguage().lang }, 300000).then(function (r) {
          window.SPSite.mark('gaze_calibration', { ok: !!(r && r.ok), accuracy: r && r.accuracy != null ? r.accuracy : null, error: r && r.error ? String(r.error) : null, now: true });
          return r;
        });
      },
      track: function (el, o) {
        o = o || {};
        var g = { el: el, name: String(o.name == null ? '' : o.name).slice(0, 200), screen: showingNow, points: [], outside: 0, bucket: null };
        gazeTrackers.push(g);
        if (!gazeOn) { gazeOn = true; svc('gaze-start', {}); }
        var stopped = null;
        return {
          stop: function () {
            if (stopped) return stopped;
            gazeTrackers = gazeTrackers.filter(function (x) { return x !== g; });
            if (!gazeTrackers.length && gazeOn) { gazeOn = false; svc('gaze-stop', {}); }
            stopped = gazeSave(g);
            return stopped;
          }
        };
      },
      end: function () { gazeTrackers = []; gazeOn = false; return svc('gaze-end', {}); }
    },
    // This participant's rows of one list, oldest first: [{ item, at }].
    getRecords: function (list) {
      return svc('records', { list: String(list || '') }, 60000).then(function (r) { return r && Array.isArray(r.items) ? r.items : []; });
    },
    // A table every participant's page can read. A cell (any name: a time slot, a group) holds at most
    // "capacity" people (default 1), decided on the server. Answers { ok, reason, cells: { name: count }, mine: [names] }.
    shared: {
      list: function (table) { return svc('shared', { op: 'list', table: String(table || '') }); },
      claim: function (table, cell, o) {
        o = o || {};
        return svc('shared', { op: 'claim', table: String(table || ''), cell: cell == null ? null : String(cell), capacity: o.capacity, maxPerPerson: o.maxPerPerson, note: o.note == null ? null : o.note, from: o.from == null ? null : String(o.from) });
      },
      release: function (table, cell) { return svc('shared', { op: 'release', table: String(table || ''), cell: cell == null ? null : String(cell) }); }
    },
    // This participant's own link to go on later, on any phone ('' in a preview).
    getContinueLink: function () { return String(survey.continueLink || ''); },
    onRequest: function (fn) { requestHandlers.push(fn); },
    onSubmit: function (fn) {
      submitHandlers.push(fn);
      submitQueue.splice(0).forEach(function (item) { try { fn(item); } catch (err) { console.error(err); } });
    }
  };
  post({ type: 'hello' });
})();
`;

function escapeScript(text) {
  return String(text).replace(/<\/script/gi, '<\\/script');
}

/** CSP for one site; allowed hosts may serve scripts, styles, fonts and data. */
export function buildSiteCsp(allowedHosts = []) {
  const extra = normalizeAllowedHosts(allowedHosts).map((h) => `https://${h}`);
  const hosts = [...CDN_HOSTS, ...extra].join(' ');
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' ${hosts}`,
    `style-src 'unsafe-inline' https://fonts.googleapis.com ${hosts}`,
    `font-src data: https://fonts.gstatic.com ${hosts}`,
    'img-src https: data: blob:',
    'media-src https: data: blob:',
    extra.length ? `connect-src ${extra.join(' ')}` : "connect-src 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    'worker-src blob:',
  ].join('; ');
}

// A name holds pictures when one of its words says so: PHOTO_URLS, imageList,
// pics, stimuli; not "pick" or "picker", which a loose /pic/ would match.
const IMAGE_SLOT_WORD_RE = /^(photo|image|img|stimul|media)|^(pic|pics|picture|pictures)$/;
function isImageSlotName(name) {
  return String(name || '').replace(/([a-z\d])([A-Z])/g, '$1 $2').split(/[^A-Za-z]+/).some((word) => IMAGE_SLOT_WORD_RE.test(word.toLowerCase()));
}
// An array literal holding only quoted strings (or nothing).
const IMAGE_SLOT_ITEMS_RE = /^\s*(?:(?:'[^'\n]*'|"[^"\n]*")\s*,?\s*)*$/;
const IMAGE_SLOT_RE = /\b(const|let|var)(\s+)([A-Za-z_$][\w$]*)(\s*=\s*)\[([^[\]]*)\]/g;
const INLINE_SCRIPT_RE = /(<script\b(?![^>]*\bsrc\s*=)[^>]*>)([\s\S]*?)(<\/script>)/gi;

function pageReadsMedia(html) {
  return /SPSite\s*\.\s*(?:getMedia|draw)\s*\(/.test(String(html || ''));
}

/**
 * Image lists a page keeps in its own code (`const PHOTO_URLS = []`): plain
 * arrays of URL strings whose name says they hold pictures. A page that does
 * not read SPSite.getMedia can still use the media library through them.
 */
export function findImageSlots(html) {
  const text = String(html || '');
  if (pageReadsMedia(text)) return [];
  const slots = [];
  text.replace(INLINE_SCRIPT_RE, (all, open, body) => {
    body.replace(IMAGE_SLOT_RE, (m, kw, sp, name, eq, items) => {
      if (isImageSlotName(name) && IMAGE_SLOT_ITEMS_RE.test(items)) {
        slots.push({ name, count: (items.match(/'[^'\n]*'|"[^"\n]*"/g) || []).length });
      }
      return m;
    });
    return all;
  });
  return slots;
}

/** Fill the page's image lists from the linked media folders (its own list when none). */
export function linkImageSlots(html) {
  const text = String(html || '');
  if (pageReadsMedia(text)) return text;
  return text.replace(INLINE_SCRIPT_RE, (all, open, body, close) => open + body.replace(IMAGE_SLOT_RE, (m, kw, sp, name, eq, items) => {
    if (!isImageSlotName(name) || !IMAGE_SLOT_ITEMS_RE.test(items)) return m;
    const list = `[${items}]`;
    return `${kw}${sp}${name}${eq}(window.SPSite && SPSite.imageSlot ? SPSite.imageSlot(${JSON.stringify(name)}, ${list}) : ${list})`;
  }) + close);
}

/**
 * Insert the CSP, the start-up data and the SDK at the top of <head> so they
 * run before the site's own code.
 */
/**
 * A script that makes Math.random repeatable (mulberry32). Used for card
 * covers, so a page that draws its own random images looks the same on every
 * load, and for participants with a seed from their own id, so their page
 * draws the same images again after a refresh (every participant has their
 * own sequence).
 */
export function seededRandomScript(seed) {
  const s = (Number(seed) >>> 0) || 1;
  return `<script>(function(){var a=${s};Math.random=function(){a=(a+0x6D2B79F5)|0;var t=Math.imul(a^(a>>>15),1|a);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296;};})();</script>`;
}

/**
 * `boot.state` ({ localStorage: { key: text }, sessionStorage: { … } }) fills the page's own storage
 * before its scripts run: what the page saved there earlier in this participant's draft.
 */
export function prepareSiteDocument(html, { boot = null, allowedHosts = [], randomSeed = null, previewScript = '' } = {}) {
  const hasMedia = Boolean(boot?.media && Object.values(boot.media).some((list) => list?.length));
  const source = hasMedia ? linkImageSlots(stripSitePreviewShim(html)) : stripSitePreviewShim(html);
  const hosts = normalizeAllowedHosts(allowedHosts);
  const bootData = boot ? { ...boot, allowedHosts: hosts } : (hosts.length ? { allowedHosts: hosts } : null);
  const inject = `<meta http-equiv="Content-Security-Policy" content="${buildSiteCsp(hosts)}">`
    + (randomSeed != null ? seededRandomScript(randomSeed) : '')
    + (bootData ? `<script>window.__SP_SITE_BOOT__=${JSON.stringify(bootData).replace(/</g, '\\u003c')};</script>` : '')
    + `<script>${escapeScript(SP_SITE_SDK_SOURCE)}</script>`
    + `<script>${escapeScript(SP_SITE_SCREEN_TOP_SOURCE)}</script>`
    // Previews only (spSitePreviewTools.js); the survey link never passes one.
    + (previewScript ? `<script>${escapeScript(previewScript)}</script>` : '');
  const head = source.match(/<head\b[^>]*>/i);
  if (head) return source.slice(0, head.index + head[0].length) + inject + source.slice(head.index + head[0].length);
  const htmlTag = source.match(/<html\b[^>]*>/i);
  if (htmlTag) {
    const at = htmlTag.index + htmlTag[0].length;
    return `${source.slice(0, at)}<head>${inject}</head>${source.slice(at)}`;
  }
  const doctype = source.match(/^\s*<!doctype[^>]*>/i);
  if (doctype) return doctype[0] + inject + source.slice(doctype[0].length);
  return inject + source;
}

/** Config without the site page itself, for places that only need the questions (AI assistant context). */
export function withoutSiteHtml(config) {
  if (!config?.spSite?.html) return config;
  const { html, ...meta } = config.spSite;
  return { ...config, spSite: { ...meta, note: 'Participant page built with SP-Scheme; kept by the platform and not editable here.' } };
}
