/**
 * How a survey gets its images, read from the survey itself by plain rules
 * (no model): which questions the platform fills by a random draw, how many
 * images one participant sees, which folders the page reads on its own, and
 * whether the media library holds enough.
 *
 * The researcher sees it as one sentence per question on the study screen;
 * the AI that wrote the page gets the same facts back, so a page that draws
 * at random where the researcher wanted fixed pairs is noticed by both.
 *
 * Pure (no DOM, no Supabase): the Worker imports it too.
 */

import { flatElements, isUnpickedMedia } from './spSiteCore.js';
import { mediaLibraryFiles, pageNamedFiles } from './spSchemeMediaBrief.js';

// The same question types surveyMediaInjection.js fills from the media library.
const DRAWN_TYPES = new Set([
  'imagepicker', 'imageranking', 'imagerating', 'imageboolean', 'imagecheckbox', 'image', 'imagematrix',
  'mediadisplay', 'mediarating', 'mediaboolean', 'mediacheckbox', 'mediaranking', 'mediapicker',
  'mediamatrix', 'mediaslidergroup', 'mediapointallocation',
  'imageannotation',
  'imageslidergroup', 'imagepointallocation',
]);
const ALWAYS_DRAWN = new Set([
  'mediadisplay', 'mediarating', 'mediaboolean', 'mediacheckbox', 'imageannotation',
  'mediamatrix', 'mediaslidergroup', 'mediapointallocation',
]);
const ONE_BY_DEFAULT = new Set([
  'imagerating', 'imagematrix', 'imageboolean', 'imagecheckbox', 'image',
  'mediadisplay', 'mediarating', 'mediaboolean', 'mediacheckbox', 'mediamatrix',
  'mediaslidergroup', 'mediapointallocation', 'imageannotation',
  'imageslidergroup', 'imagepointallocation',
]);
const MAX_ROUNDS = 200;

const cleanFolder = (value) => String(value || '').replace(/\\/g, '/').split('/').map((p) => p.trim()).filter(Boolean).join('/');
const hasSlots = (element) => Array.isArray(element?.mediaSlots) && element.mediaSlots.length > 0;
const isCurated = (element) => element?.imageSelectionMode === 'huggingface_manual' || element?.imageSelectionMode === 'manual';

function usesLibrary(element) {
  if (!element?.type) return false;
  if (element.type === 'skillquestion') return Boolean(element.randomImageSelection);
  return DRAWN_TYPES.has(element.type);
}

function drawnByPlatform(element) {
  if (!usesLibrary(element) || isCurated(element)) return false;
  if (ALWAYS_DRAWN.has(element.type) || hasSlots(element)) return true;
  return Boolean(element.randomImageSelection);
}

function perRoundOf(element) {
  if (hasSlots(element)) return element.mediaSlots.reduce((sum, slot) => sum + Math.max(1, Number(slot?.count) || 1), 0);
  if (element.type === 'skillquestion') return Number(element.imageCount) || Number(element.skillConfig?.mediaCount) || 1;
  return Number(element.imageCount) || (ONE_BY_DEFAULT.has(element.type) ? 1 : 4);
}

function roundsOf(element) {
  const n = Math.floor(Number(element?.trialCount) || 1);
  return n > 1 ? Math.min(MAX_ROUNDS, n) : 1;
}

function drawMode(element) {
  const mode = String(element?.mediaAssignmentMode || '').toLowerCase();
  if (mode === 'set' || mode === 'group') return 'set';
  if (mode === 'category') return 'category';
  return 'random';
}

function titleOf(element) {
  const title = element?.title;
  if (typeof title === 'string') return title.trim();
  if (title && typeof title === 'object') return String(title.default || title.zh || title.en || Object.values(title)[0] || '').trim();
  return '';
}

/** Folders the page reads on its own: SPSite.getMedia('folder') or SPSite.draw('folder', n). `dynamic` = a call whose folder is not a plain string. */
function pageReads(html) {
  const text = String(html || '');
  const folders = new Set();
  let dynamic = false;
  const re = /SPSite\s*\.\s*(?:getMedia|draw)\s*\(\s*([^)]*)\)/g;
  let m;
  while ((m = re.exec(text))) {
    // The folder is the first argument (SPSite.draw('folder', 6)).
    const arg = m[1].split(',')[0].trim();
    const literal = /^(['"`])([^'"`$]*)\1$/.exec(arg);
    if (literal) {
      const folder = cleanFolder(literal[2]);
      if (folder) folders.add(folder);
    } else if (arg) dynamic = true;
  }
  return { folders: [...folders], dynamic };
}

/**
 * @param {object} config the survey (classic questions, or an SP-Scheme page with its declared questions)
 * @param {object[]} pool the study's media list (projects.preloaded_images)
 * @returns {{
 *   questions: { name, title, how: 'random'|'set'|'category'|'manual', perRound, rounds, need, noRepeat, folders, available }[],
 *   page: { folders: { folder, count }[], dynamic: boolean, named: { name, inLibrary }[] },
 *   need: number, available: number, total: number, short: boolean, usesImages: boolean,
 * }}
 *   need = different images one participant needs within one question the platform draws (the
 *   question that is shortest of images, else the one that needs most); available = library files
 *   that question may draw from; short = need > available.
 */
export function imageDrawPlan(config, pool = [], projectPrefix = null) {
  const files = mediaLibraryFiles(pool, projectPrefix);
  const inFolders = (folders) => (folders.length
    ? files.filter((file) => folders.some((f) => file.folder === f || file.folder.startsWith(`${f}/`)))
    : files);
  // On an SP-Scheme page a "hand-picked" question with nothing picked is drawn by the platform (see settleUnpickedMedia).
  const onPage = Boolean(config?.spSite?.html);
  const questions = flatElements(config?.pages)
    .map(({ element }) => (onPage && usesLibrary(element) && isUnpickedMedia(element)
      ? { ...element, imageSelectionMode: 'huggingface_random', randomImageSelection: true }
      : element))
    .filter((element) => usesLibrary(element) && (drawnByPlatform(element) || isCurated(element)))
    .map((element) => {
      const folders = (Array.isArray(element.mediaFolders) ? element.mediaFolders : []).map(cleanFolder).filter(Boolean);
      const base = { name: String(element.name || ''), title: titleOf(element) || String(element.name || ''), folders };
      if (isCurated(element)) return { ...base, how: 'manual', perRound: 0, rounds: 1, need: 0, noRepeat: false, available: 0 };
      const perRound = perRoundOf(element);
      const rounds = roundsOf(element);
      return {
        ...base,
        how: drawMode(element),
        perRound,
        rounds,
        need: perRound * rounds,
        noRepeat: element.excludePreviouslyUsedImages !== false,
        available: inFolders(folders).length,
      };
    });

  const drawn = questions.filter((q) => q.how !== 'manual');
  // Different images one participant needs within ONE question: every draw of a
  // question that does not repeat images, one full round of any other. The same
  // image under two different questions is an ordinary random draw, not a shortage.
  const within = drawn.map((q) => ({ need: q.noRepeat ? q.need : q.perRound, available: q.available }));
  const tight = within.filter((q) => q.need > q.available).sort((a, b) => (b.need - b.available) - (a.need - a.available))[0]
    || within.sort((a, b) => b.need - a.need)[0]
    || { need: 0, available: 0 };
  const need = tight.need;
  const available = tight.available;

  const reads = pageReads(config?.spSite?.html);
  const page = {
    folders: reads.folders.map((folder) => ({ folder, count: inFolders([folder]).length })),
    dynamic: reads.dynamic,
    // Files the page fixes by name, and whether the library holds each.
    named: config?.spSite?.html ? pageNamedFiles(config.spSite.html, pool, projectPrefix) : [],
  };
  return {
    questions,
    page,
    need,
    available,
    total: files.length,
    short: need > 0 && need > available,
    usesImages: Boolean(questions.length || page.folders.length || page.dynamic || page.named.length),
  };
}

const NAMED_SHOWN = 8;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The plan as plain English lines, for the AI that wrote the page (and its tool result). */
export function imageDrawPlanLines(plan) {
  const lines = [];
  (plan?.questions || []).forEach((q) => {
    const label = `"${q.name}"${q.title && q.title !== q.name ? ` (${q.title})` : ''}`;
    if (q.how === 'manual') {
      lines.push(`${label}: shows files the researcher picks by hand in the editor.`);
      return;
    }
    const from = q.folders.length ? `folder ${q.folders.map((f) => `"${f}"`).join(', ')}` : 'the media library';
    const each = q.rounds > 1 ? ` for each of ${q.rounds} rounds (${plural(q.need, 'image')} for one participant)` : '';
    if (q.how === 'set') {
      lines.push(`${label}: the platform shows one whole tagged set of ${plural(q.perRound, 'image')} from ${from}${each}.`);
    } else if (q.how === 'category') {
      lines.push(`${label}: the platform draws images by tagged category from ${from}${each}.`);
    } else {
      const unrelated = q.perRound > 1 ? ` The ${q.perRound} images of a round are put together at random: they are NOT a fixed pair or set.` : '';
      lines.push(`${label}: the platform draws ${plural(q.perRound, 'image')} at random from ${from}${each}.${unrelated}`);
    }
  });
  (plan?.page?.folders || []).forEach(({ folder, count }) => {
    lines.push(`The page itself reads folder "${folder}" (${plural(count, 'file')} now) with SPSite.getMedia and decides how to pick, pair and order them.`);
  });
  if (plan?.page?.dynamic) lines.push('The page itself reads media folders with SPSite.getMedia and decides how to pick, pair and order the files.');
  const named = plan?.page?.named || [];
  if (named.length) {
    const missing = named.filter((file) => !file.inLibrary);
    lines.push(`The page fixes ${plural(named.length, 'file')} by name: ${named.slice(0, NAMED_SHOWN).map((file) => file.name).join(', ')}${named.length > NAMED_SHOWN ? ', …' : ''}.`
      + (missing.length ? ` The media library does not hold ${missing.length === named.length ? (named.length === 1 ? 'it' : 'any of them') : `${missing.length} of them (${missing.slice(0, NAMED_SHOWN).map((file) => file.name).join(', ')}${missing.length > NAMED_SHOWN ? ', …' : ''})`}: nothing shows for a file that is not there.` : ''));
  }
  if (plan?.short && plan.total > 0) {
    lines.push(`One question needs ${plural(plan.need, 'different image')} for one participant, but only ${plan.available} can be drawn for it: images will repeat within that question.`);
  }
  return lines;
}

/**
 * A short fingerprint of how the survey uses images: the page (its id), the
 * page's own note and what the platform draws. The researcher's confirmation
 * is stored with it, so any later change of the page or the draw asks again.
 * The library's size is not part of it: uploading images changes no rule.
 */
export function imageUseSignature(plan, { note = '', siteId = '' } = {}) {
  const text = JSON.stringify([
    String(siteId || ''),
    String(note || ''),
    (plan?.questions || []).map((q) => [q.name, q.how, q.perRound, q.rounds, q.noRepeat, q.folders]),
    (plan?.page?.folders || []).map((f) => f.folder),
    Boolean(plan?.page?.dynamic),
  ]);
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return `u${hash.toString(36)}`;
}
