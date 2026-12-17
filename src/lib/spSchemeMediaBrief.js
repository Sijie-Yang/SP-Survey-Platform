/**
 * The study's media library, told to the AI that writes the SP-Scheme page,
 * and a check of a page against it.
 *
 * The model reads the list (folders, file counts, file names) and fits the
 * page to it; whether the page then asks for a folder or a file the library
 * does not hold is decided here, by plain comparison, not by the model.
 *
 * Pure (no DOM, no Supabase): the Worker imports it too.
 */

import { normalizeMediaEntry } from './mediaUtils.js';
import { extractEmbeddedScheme, flatElements, pageReferencedFiles, siteMediaName } from './spSiteCore.js';

export const BRIEF_NAMES_PER_FOLDER = 60;
export const BRIEF_MAX_NAMES = 400;
export const BRIEF_MAX_FOLDERS = 40;
const GAP_NAMES_SHOWN = 12;

const cleanFolder = (value) => String(value || '').trim().replace(/^\/+|\/+$/g, '');
const byNaturalOrder = (a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });

/** Every library file as { folder, name, type }, with the name a page knows it by. */
export function mediaLibraryFiles(pool, projectPrefix = null) {
  return (Array.isArray(pool) ? pool : [])
    .map((item) => normalizeMediaEntry(item, projectPrefix))
    .filter((entry) => entry?.url)
    .map((entry) => ({
      folder: cleanFolder(entry.folder),
      name: siteMediaName(entry.name || String(entry.url).split('?')[0].split('/').pop()),
      type: /video/i.test(entry.type) ? 'video' : /audio/i.test(entry.type) ? 'audio' : 'image',
    }));
}

/**
 * The library by folder: `{ total, folders: [{ folder, count, types, names, more }] }`.
 * Folder '' is the library root. Long folders list their first names only
 * (`more` counts the rest), so a library of thousands stays a short text.
 */
export function mediaLibraryBrief(pool, projectPrefix = null) {
  const files = mediaLibraryFiles(pool, projectPrefix);
  const groups = new Map();
  files.forEach((file) => {
    if (!groups.has(file.folder)) groups.set(file.folder, []);
    groups.get(file.folder).push(file);
  });
  let budget = BRIEF_MAX_NAMES;
  const folders = [...groups.keys()].sort(byNaturalOrder).map((folder) => {
    const list = groups.get(folder);
    const types = {};
    list.forEach((file) => { types[file.type] = (types[file.type] || 0) + 1; });
    const shown = Math.max(0, Math.min(list.length, BRIEF_NAMES_PER_FOLDER, budget));
    budget -= shown;
    const names = list.map((file) => file.name).sort(byNaturalOrder).slice(0, shown);
    return { folder, count: list.length, types, names, more: list.length - names.length };
  });
  return { total: files.length, folders };
}

function typeWords(types) {
  return Object.entries(types)
    .map(([type, n]) => `${n} ${type === 'audio' ? 'audio file' : type}${n === 1 ? '' : 's'}`)
    .join(', ');
}

/** The library as lines of plain text, one per folder: files by type, then the file names. */
export function mediaLibraryLines(brief) {
  const folders = Array.isArray(brief?.folders) ? brief.folders : [];
  const shownFolders = folders.slice(0, BRIEF_MAX_FOLDERS);
  const lines = shownFolders.map(({ folder, count, types, names, more }) => {
    const where = folder ? `folder "${folder}"` : 'library root (no folder)';
    const listed = names.length ? `: ${names.join(', ')}${more ? `, … and ${more} more` : ''}` : '';
    return `- ${where}, ${typeWords(types) || `${count} files`}${listed}`;
  });
  if (folders.length > shownFolders.length) lines.push(`- … and ${folders.length - shownFolders.length} more folders`);
  return lines;
}

const SAMPLE_NAMES_SHOWN = 8;

/**
 * The platform's sample pictures in one sentence: what the preview shows in
 * place of the study's files while the study's own library is empty. '' when
 * there are none. Pages get the pictures only (no video or audio).
 * @param {object[]} samples the platform preview library
 */
export function sampleLibraryLine(samples) {
  const all = mediaLibraryFiles(samples).filter((file) => file.type === 'image');
  if (!all.length) return '';
  // General samples at the root; themed sets (night, window…) in folders.
  const images = all.some((file) => !file.folder) ? all.filter((file) => !file.folder) : all;
  const sets = [...new Set(all.map((file) => String(file.folder || '').split('/')[0]).filter(Boolean))].sort();
  const names = images.map((file) => file.name).sort(byNaturalOrder);
  const shown = names.slice(0, SAMPLE_NAMES_SHOWN).join(', ');
  const themed = sets.length ? ` A folder whose name, example file names or the page title point to a theme gets that theme's sample pictures instead (themes: ${sets.join(', ')}).` : '';
  return `Until the researcher uploads, the preview (and only the preview) shows ${images.length} sample picture${images.length === 1 ? '' : 's'} of the platform in place of every folder the survey reads (${shown}${names.length > SAMPLE_NAMES_SHOWN ? ', …' : ''}), repeated as needed.${themed} They are stand-ins for looking at the page: participants of a published survey never see them, and they are not the study's images.`;
}

/** What the page-writing model reads when the study's own library holds nothing. */
export function emptyLibraryText(samples = null) {
  const sample = sampleLibraryLine(samples);
  return [
    'The study\'s own media library is EMPTY: the researcher has uploaded nothing yet.',
    '- Write the page for the files the researcher will upload, and declare the media folders it needs.',
    '- End the survey\'s "imageNote" with what to upload: the folder by its name, at least how many files, and, when the page pairs or picks files by name, the names it looks for now (with one example). Offer the names as one way, not a demand: the researcher may also upload files under their own names and ask you to fit the page to them. When the researcher already described their files or names, write the page for those.',
    '- When the page finds its files by name, list a few names its rule accepts in "exampleFiles" (enough to run the page once): the preview shows sample pictures under these names, and the researcher sees them as the pattern to follow.',
    ...(sample ? [`- ${sample} Never fit the page to their names or their number.`] : []),
  ].join('\n');
}

/** The library as the text the page-writing model reads. `samples` = the platform preview library (used when the study's is empty). */
export function mediaLibraryText(brief, samples = null) {
  if (!brief?.total) return emptyLibraryText(samples);
  const lines = mediaLibraryLines(brief);
  return [
    `The study's media library holds ${brief.total} file(s) right now:`,
    ...lines,
    '',
    'Fit the page to this library:',
    '- Read media only from these folders (the survey\'s "mediaFolders" and SPSite.getMedia use these names). Add another folder only when the researcher asks for one.',
    '- When the page needs particular files (fixed pairs, conditions, a set order), use exactly the file names listed. When any picture will do, draw from the folder and do not check for particular file names.',
    '- When the roles of the files cannot be told from their names (which picture is the left one, which condition a picture belongs to), do not guess: say in your note what the researcher should tell you or how to name the files.',
    '- Never ask for more files than a folder holds: set the number of trials and images per trial to what the library allows.',
    '- Where a list above is cut short, do not rely on the names that are not shown.',
  ].join('\n');
}

/** Media folders a page reads: declared in its survey JSON or named in SPSite.getMedia('…'). */
export function pageWantedFolders(html) {
  const names = new Set();
  const scheme = extractEmbeddedScheme(html);
  const survey = scheme && !scheme.__invalid ? (scheme.survey || scheme) : null;
  const add = (value) => {
    const folder = cleanFolder(value);
    if (folder) names.add(folder);
  };
  if (survey) {
    (Array.isArray(survey.mediaFolders) ? survey.mediaFolders : []).forEach(add);
    flatElements(survey.pages).forEach(({ element }) => (Array.isArray(element.mediaFolders) ? element.mediaFolders : []).forEach(add));
  }
  const re = /SPSite\s*\.\s*(?:getMedia|draw)\s*\(\s*(['"`])([^'"`]*)\1\s*[,)]/g;
  let m;
  while ((m = re.exec(String(html || '')))) add(m[2]);
  return [...names];
}

/**
 * Files the page fixes by name ("streets/a.jpg" written out in the page), as
 * the page writes them, and whether the study's media library holds each.
 * @returns {{ name: string, inLibrary: boolean }[]}
 */
export function pageNamedFiles(html, pool, projectPrefix = null) {
  const files = mediaLibraryFiles(pool, projectPrefix);
  const paths = new Set(files.map((file) => `${file.folder ? `${file.folder}/` : ''}${file.name}`.toLowerCase()));
  const names = new Set(files.map((file) => file.name.toLowerCase()));
  const text = String(html || '');
  const lower = text.toLowerCase();
  const out = [];
  pageReferencedFiles(html).forEach((name, path) => {
    // pageReferencedFiles lower-cases; show the name as the page writes it.
    const at = lower.indexOf(path);
    out.push({ name: at >= 0 ? text.slice(at, at + path.length) : path, inLibrary: paths.has(path) || names.has(name) });
  });
  return out;
}

/**
 * What the page asks for that the library does not hold: folders it reads and
 * files it names. Empty for an empty library (nothing is uploaded yet) and
 * for a page that fits. `[{ path: 'media library', kind: 'folders' | 'files', items, message }]`;
 * `message` is written for the page-writing model.
 */
export function pageMediaGaps(html, pool, projectPrefix = null) {
  const files = mediaLibraryFiles(pool, projectPrefix);
  if (!files.length) return [];
  const gaps = [];
  const folders = [...new Set(files.map((file) => file.folder))];
  const named = folders.filter(Boolean).sort(byNaturalOrder);
  const hasFolder = (wanted) => folders.some((f) => f === wanted || f.startsWith(`${wanted}/`) || f.endsWith(`/${wanted}`));
  const missingFolders = pageWantedFolders(html).filter((folder) => !hasFolder(folder));
  if (missingFolders.length) {
    gaps.push({
      path: 'media library',
      kind: 'folders',
      items: missingFolders,
      message: `The page reads the media folder${missingFolders.length > 1 ? 's' : ''} ${missingFolders.map((f) => `"${f}"`).join(', ')}, which the study's media library does not have. `
        + (named.length ? `Its folders are: ${named.map((f) => `"${f}"`).join(', ')}.` : 'Its files are in the library root, not in a folder.'),
    });
  }
  const missingFiles = pageNamedFiles(html, pool, projectPrefix).filter((file) => !file.inLibrary).map((file) => file.name);
  if (missingFiles.length) {
    const shown = missingFiles.slice(0, GAP_NAMES_SHOWN).join(', ');
    gaps.push({
      path: 'media library',
      kind: 'files',
      items: missingFiles,
      message: `The page names ${missingFiles.length} file(s) that are not in the study's media library: ${shown}${missingFiles.length > GAP_NAMES_SHOWN ? ', …' : ''}. Use the library's own file names, or draw from the folder without naming files.`,
    });
  }
  return gaps;
}

/**
 * Library files the page's author listed as never shown by the page
 * (`unusedMedia` in the survey JSON), kept to those the library holds now.
 * @param {string[]|null} unused names from the survey JSON
 * @returns {string[]} file names as the library shows them
 */
export function unusedLibraryFiles(unused, pool, projectPrefix = null) {
  if (!Array.isArray(unused) || !unused.length) return [];
  const wanted = new Set(unused.map((name) => String(name || '').split(/[\\/]/).pop().toLowerCase()));
  const seen = new Set();
  return mediaLibraryFiles(pool, projectPrefix)
    .map((file) => file.name)
    .filter((name) => {
      const key = name.toLowerCase();
      if (!wanted.has(key) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}
