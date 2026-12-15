/**
 * Studio's image library tab: list the library's files by folder and take
 * files out of it. Deleting is the same rule as replacing a file on import:
 * the file leaves the library in one save, and its stored object is removed
 * afterwards only when the published version does not use it.
 */

import { r2KeyFromUrl } from './r2';
import {
  compareMediaNames,
  inferMediaType,
  normalizeFolderPath,
  normalizeMediaEntry,
  removeMediaFolders,
  sortMediaByName,
} from './mediaUtils';

/** The folder choice that shows every file. */
export const ALL_FILES = '*';

function prefixOf(project) {
  return project?.userId && project?.id ? `${project.userId}/${project.id}/` : null;
}

/** Where a library entry is stored: its key, else the key in its URL, else the URL. */
export function libraryRef(entry) {
  if (!entry) return null;
  if (typeof entry === 'string') return r2KeyFromUrl(entry) || entry;
  return entry.key || r2KeyFromUrl(entry.url) || entry.url || null;
}

/**
 * Every file of the library, sorted by name, each with `ref` (what deleting
 * goes by) and `type` (image, video, audio).
 */
export function libraryFiles(project) {
  const prefix = prefixOf(project);
  const out = [];
  for (const raw of project?.preloadedImages || []) {
    const entry = normalizeMediaEntry(raw, prefix);
    if (!entry?.url) continue;
    out.push({ ...entry, type: entry.type || inferMediaType(entry.name), ref: libraryRef(raw) });
  }
  return sortMediaByName(out);
}

/** The files in `folder` and its subfolders; ALL_FILES for every file, '' for files in no folder. */
export function filesInFolder(files, folder) {
  if (folder === ALL_FILES) return files;
  if (!folder) return files.filter((file) => !file.folder);
  return files.filter((file) => file.folder === folder || String(file.folder || '').startsWith(`${folder}/`));
}

/** The files whose name holds every word typed (capitals ignored). */
export function searchFiles(files, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return files;
  return (files || []).filter((file) => {
    const name = String(file.name || '').toLowerCase();
    return words.every((word) => name.includes(word));
  });
}

/**
 * The library with the given files put into `folder` ('' takes them out of
 * every folder). Only where the library lists a file changes: the stored
 * file, its link and the answers already collected about it stay as they are.
 * @returns {{ preloadedImages: Array, moved: number }}
 */
export function moveFiles(preloadedImages = [], refs = [], folder = '', project = null) {
  const target = normalizeFolderPath(folder);
  const moving = new Set((refs || []).filter(Boolean));
  const prefix = prefixOf(project);
  let moved = 0;
  const next = (preloadedImages || []).map((raw) => {
    if (!moving.has(libraryRef(raw))) return raw;
    const entry = normalizeMediaEntry(raw, prefix);
    if (!entry || (entry.folder || '') === target) return raw;
    moved += 1;
    return { ...(typeof raw === 'string' ? {} : raw), ...entry, folder: target, logicalFolder: target };
  });
  return { preloadedImages: next, moved };
}

/** The library's folder settings with `folder` in the list of folders (so an empty one shows). */
export function withFolder(imageDatasetConfig, folder) {
  const target = normalizeFolderPath(folder);
  const settings = imageDatasetConfig || {};
  if (!target) return settings;
  const known = (settings.mediaFolders || []).map(normalizeFolderPath).filter(Boolean);
  if (known.includes(target)) return settings;
  return { ...settings, mediaFolders: [...known, target].sort(compareMediaNames) };
}

/** The library's folder settings without `folder` (and what is under it). */
export function withoutFolder(imageDatasetConfig, folder) {
  const settings = imageDatasetConfig || {};
  const { mediaFolderTags, mediaFolders } = removeMediaFolders(settings.mediaFolderTags, settings.mediaFolders || [], [folder]);
  return { ...settings, mediaFolderTags, mediaFolders };
}

/** The library without the given files (matched by where they are stored). */
export function withoutFiles(preloadedImages = [], refs = []) {
  const gone = new Set((refs || []).filter(Boolean));
  if (!gone.size) return [...(preloadedImages || [])];
  return (preloadedImages || []).filter((raw) => !gone.has(libraryRef(raw)));
}

/**
 * Stored objects that may be deleted once the files left the library: the
 * project's own objects only, never one the published version still shows.
 * `release` is the live version (undefined: none; null: it could not be read,
 * so nothing is deleted).
 */
export function objectsToDelete(refs = [], project, release) {
  if (release === null) return [];
  const prefix = prefixOf(project);
  if (!prefix) return [];
  const published = new Set((release?.media?.preloadedImages || []).map(libraryRef).filter(Boolean));
  return [...new Set(refs)].filter((ref) => ref && ref.startsWith(prefix) && !published.has(ref));
}
