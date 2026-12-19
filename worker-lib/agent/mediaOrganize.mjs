/**
 * Tidying the image library for the researcher: a new folder, files moved into a folder or out of
 * folders, an empty folder removed. What the "Image library" tab does with "New folder" and "Move".
 *
 * Nothing is copied, renamed or deleted in storage: only where the library lists a file changes, so
 * links and the answers already collected about a file stay valid. Deleting files is not done here.
 * Everything that decides what moves is code: names are matched exactly (then without regard to
 * capitals), a name that fits files in several folders moves nothing, and a name that is not in the
 * library moves nothing.
 */

import { compareMediaNames, normalizeFolderPath, normalizeMediaEntry, removeMediaFolders } from '../../src/lib/mediaUtils.js';
import { flatElements } from '../../src/lib/spSiteCore.js';
import { pageWantedFolders } from '../../src/lib/spSchemeMediaBrief.js';

export const MEDIA_ORGANIZE_TOOL = 'survey_organize_media';

export const MEDIA_ORGANIZE_DESCRIPTION = 'Tidy the study\'s image library for the researcher: what "New folder" and "Move" in the Image library tab do. One thing per call. (1) newFolder: add an empty folder. (2) Move files into toFolder ("/" = out of every folder, to the library root): say which files with files (their names exactly as the library lists them; "folder/name" when two folders hold the same name), or fromFolder (every file directly in that folder; "/" = the files in no folder), or nameContains (every file whose name holds that text), or fromFolder together with nameContains. toFolder is made when it does not exist. (3) removeFolder: take an EMPTY folder off the list. With no arguments it changes nothing and lists the folders. It moves only where the library lists a file: no file is deleted, renamed or uploaded, links and collected answers stay valid, and the page is not changed. It deletes no file (survey_delete_media does that, after the researcher confirms) and cannot upload (the researcher does that in the Image library tab). Move only what the researcher asked for; when it is not clear which files they mean, ask.';

export const MEDIA_ORGANIZE_PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  properties: {
    newFolder: { type: 'string', description: 'Name of an empty folder to add (letters, digits, _ and -; "a/b" for a folder inside a folder).' },
    files: { type: 'array', items: { type: 'string' }, description: 'File names to move, exactly as the library lists them.' },
    fromFolder: { type: 'string', description: 'Move every file directly in this folder. "/" = the files in no folder.' },
    nameContains: { type: 'string', description: 'Move every file whose name contains this text (capitals ignored).' },
    toFolder: { type: 'string', description: 'Where the files go. "/" = out of every folder (library root).' },
    removeFolder: { type: 'string', description: 'An empty folder to take off the list. A folder that holds files is left alone.' },
  },
};

const NAMES_SHOWN = 20;
const ROOT_WORDS = new Set(['', '/', 'root', '(root)', 'library root', '根目录', '根']);

function fail(message, code, path = '') {
  return Object.assign(new Error(message), { status: 400, code, path });
}

const given = (value) => value !== undefined && value !== null;
export const isRoot = (value) => ROOT_WORDS.has(String(value ?? '').trim().toLowerCase());

/** A folder name made safe for the library (the same rule as the Image library tab). */
export function cleanFolder(raw) {
  return normalizeFolderPath(raw)
    .split('/')
    .map((part) => part.normalize('NFC').replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, ''))
    .filter((part) => part && part !== '.' && part !== '..')
    .join('/')
    .slice(0, 120);
}

export const folderLabel = (folder) => (folder ? `folder "${folder}"` : 'the library root (no folder)');

export function libraryEntries(preloadedImages, prefix) {
  return (Array.isArray(preloadedImages) ? preloadedImages : []).map((raw, index) => {
    const entry = normalizeMediaEntry(raw, prefix);
    if (!entry?.url) return null;
    return { index, raw, entry, name: String(entry.name || ''), folder: normalizeFolderPath(entry.folder || '') };
  }).filter(Boolean);
}

export function folderCounts(entries, settings) {
  const counts = new Map();
  (settings?.mediaFolders || []).map(normalizeFolderPath).filter(Boolean).forEach((folder) => counts.set(folder, 0));
  entries.forEach((item) => counts.set(item.folder, (counts.get(item.folder) || 0) + 1));
  return [...counts.entries()]
    .sort((a, b) => compareMediaNames(a[0], b[0]))
    .map(([folder, files]) => ({ folder: folder || '/', files }));
}

/** The folders the survey takes images from: what the page reads and what its questions name. */
export function foldersTheSurveyReads(config) {
  const names = new Set();
  const add = (value) => {
    const folder = normalizeFolderPath(value);
    if (folder) names.add(folder);
  };
  (config?.spSite?.mediaFolders || []).forEach(add);
  if (config?.spSite?.html) pageWantedFolders(config.spSite.html).forEach(add);
  flatElements(config?.pages).forEach(({ element }) => (Array.isArray(element?.mediaFolders) ? element.mediaFolders : []).forEach(add));
  return [...names];
}

export const holds = (entries, folder) => entries.some((item) => item.folder === folder || item.folder.startsWith(`${folder}/`));

export function pickByNames(entries, names, scope) {
  const picked = new Set();
  const notFound = [];
  const ambiguous = [];
  names.forEach((typed) => {
    const wanted = String(typed || '').trim().replace(/^\/+/, '');
    if (!wanted) return;
    const slash = wanted.lastIndexOf('/');
    const inFolder = slash >= 0 ? normalizeFolderPath(wanted.slice(0, slash)) : null;
    const base = slash >= 0 ? wanted.slice(slash + 1) : wanted;
    const pool = entries.filter((item) => (inFolder !== null ? item.folder === inFolder : (scope === null || item.folder === scope)));
    let hits = pool.filter((item) => item.name === base);
    if (!hits.length) hits = pool.filter((item) => item.name.toLowerCase() === base.toLowerCase());
    if (!hits.length) notFound.push(wanted);
    else if (new Set(hits.map((item) => item.folder)).size > 1) ambiguous.push({ name: base, folders: [...new Set(hits.map((item) => item.folder || '/'))] });
    else hits.forEach((item) => picked.add(item.index));
  });
  return { picked, notFound, ambiguous };
}

/**
 * What a "some names are not in the library" result says, so that neither the model nor the researcher has
 * to work out which of the typed names was the wrong one: the names that are missing, the names that are
 * there (and were NOT touched), and one summary line that names the missing ones.
 * `verb` is "deleted" or "moved".
 */
export function nameMismatchFacts(byName, names, verb) {
  const missing = new Set(byName.notFound);
  const unclear = new Set(byName.ambiguous.map((item) => item.name));
  const inLibrary = [];
  names.forEach((typed) => {
    const wanted = String(typed || '').trim().replace(/^\/+/, '');
    const base = wanted.slice(wanted.lastIndexOf('/') + 1);
    if (wanted && !missing.has(wanted) && !unclear.has(base) && !inLibrary.includes(wanted)) inLibrary.push(wanted);
  });
  const shown = byName.notFound.slice(0, 3).join(', ') + (byName.notFound.length > 3 ? ` and ${byName.notFound.length - 3} more` : '');
  const parts = [];
  if (byName.notFound.length) parts.push(`not in the library: ${shown}`);
  if (byName.ambiguous.length) parts.push(`${byName.ambiguous.length} name${byName.ambiguous.length === 1 ? ' is' : 's are'} in more than one folder`);
  return {
    summary: `Nothing ${verb}: ${parts.join('; ')}`,
    namesLeftAsTheyAre: inLibrary.slice(0, NAMES_SHOWN),
  };
}

/**
 * The platform's own sentence for the end of a reply when the last try to delete or move files stopped at
 * a name that is not in the library: which names are missing, and that the others were left as they are.
 * A weak model gets this wrong in its own words (says a file was deleted, or names the wrong file).
 * `report` is the tool's result; `text` is the reply (its language is used).
 */
export function nameMismatchNote(report, text) {
  if (!report || !Array.isArray(report.notFound) || !report.notFound.length) return '';
  if (report.nothingDeleted !== true && report.nothingMoved !== true) return '';
  const zh = /[\u4e00-\u9fff]/.test(String(text || ''));
  const deleting = report.nothingDeleted === true;
  const more = Number(report.notFoundCount) > report.notFound.length ? Number(report.notFoundCount) - report.notFound.length : 0;
  const kept = Array.isArray(report.namesLeftAsTheyAre) ? report.namesLeftAsTheyAre : [];
  if (zh) {
    const missing = report.notFound.join('、') + (more ? ` 等 ${report.notFoundCount} 个` : '');
    return `（平台核对：这次没有${deleting ? '删除' : '移动'}任何文件。图片库里没有：${missing}。`
      + (kept.length ? `${kept.join('、')} 在图片库里，${deleting ? '还没有删' : '还没有动'}；要只${deleting ? '删' : '移'}${kept.length > 1 ? '这些' : '它'}，再说一声。` : '')
      + '）';
  }
  const missing = report.notFound.join(', ') + (more ? ` and ${more} more` : '');
  return `(Platform check: no file was ${deleting ? 'deleted' : 'moved'} this time. Not in the image library: ${missing}.`
    + (kept.length ? ` ${kept.join(', ')} ${kept.length > 1 ? 'are' : 'is'} in the library and ${kept.length > 1 ? 'were' : 'was'} left as ${kept.length > 1 ? 'they are' : 'it is'}; say so to ${deleting ? 'delete' : 'move'} only ${kept.length > 1 ? 'those' : 'that one'}.` : '')
    + ')';
}

/**
 * @param {object} args the tool's arguments
 * @param {{ read: () => Promise<object>, save: (next: object) => Promise<object>, linkFolder?: (folder: string) => Promise<boolean> }} io
 *   read → { preloadedImages, imageDatasetConfig, prefix, surveyConfig, publishedVersion };
 *   linkFolder(folder) adds the folder to the page's linked folders on a fresh read of the draft.
 */
export async function organizeMedia(args = {}, { read, save, linkFolder = null } = {}) {
  const wantsNew = given(args.newFolder) && String(args.newFolder).trim() !== '';
  const wantsRemove = given(args.removeFolder) && String(args.removeFolder).trim() !== '';
  const fileNames = Array.isArray(args.files) ? args.files.map((name) => String(name || '').trim()).filter(Boolean) : [];
  const contains = given(args.nameContains) ? String(args.nameContains).trim() : '';
  const hasFrom = given(args.fromFolder) && (String(args.fromFolder).trim() !== '' || (!fileNames.length && !contains && given(args.toFolder)));
  const wantsMove = fileNames.length > 0 || Boolean(contains) || hasFrom;
  const asked = [wantsNew, wantsRemove, wantsMove].filter(Boolean).length;
  if (asked > 1) throw fail('One thing per call: newFolder, or a move (files / fromFolder / nameContains with toFolder), or removeFolder. Nothing was changed.', 'INVALID_MEDIA_ORGANIZE', '');
  if (wantsMove && !given(args.toFolder)) throw fail('Say where the files go: toFolder ("/" = out of every folder). Nothing was changed.', 'INVALID_MEDIA_ORGANIZE', 'toFolder');
  if (!wantsMove && given(args.toFolder) && String(args.toFolder).trim() !== '' && !wantsNew && !wantsRemove) {
    throw fail('Say which files go to toFolder: files, fromFolder or nameContains. To add an empty folder use newFolder. Nothing was changed.', 'INVALID_MEDIA_ORGANIZE', 'files');
  }

  const state = await read();
  const settings = state?.imageDatasetConfig && typeof state.imageDatasetConfig === 'object' ? state.imageDatasetConfig : {};
  const entries = libraryEntries(state?.preloadedImages, state?.prefix || null);
  const known = new Set([...entries.map((item) => item.folder), ...(settings.mediaFolders || []).map(normalizeFolderPath)].filter(Boolean));
  const published = Number(state?.publishedVersion || 0) > 0;

  if (!asked) {
    return {
      summary: 'Image library read',
      saved: false,
      listed: true,
      files: entries.length,
      folders: folderCounts(entries, settings),
      note: 'Nothing was changed. "/" is the library root (files in no folder).',
    };
  }

  if (wantsNew) {
    const folder = cleanFolder(args.newFolder);
    if (!folder) throw fail('That folder name has no usable character: use letters, digits, _ or -. Nothing was changed.', 'INVALID_MEDIA_ORGANIZE', 'newFolder');
    if (known.has(folder)) {
      return { summary: `Folder "${folder}" already exists`, saved: true, settingUnchanged: true, folder, folders: folderCounts(entries, settings), note: 'The library already has this folder; nothing was changed.' };
    }
    const nextSettings = { ...settings, mediaFolders: [...new Set([...(settings.mediaFolders || []).map(normalizeFolderPath).filter(Boolean), folder])].sort(compareMediaNames) };
    await save({ imageDatasetConfig: nextSettings });
    return {
      summary: `Folder "${folder}" added`,
      saved: true,
      librarySaved: true,
      folderAdded: folder,
      folder,
      pageChanged: false,
      folders: folderCounts(entries, nextSettings),
      note: `The empty folder "${folder}" is in the image library now. The researcher uploads into it in the Image library tab, or files can be moved into it. The page was not changed: it reads this folder only when it was written to.`,
    };
  }

  if (wantsRemove) {
    const folder = normalizeFolderPath(args.removeFolder);
    if (!known.has(folder)) {
      return { summary: `There is no folder "${folder}"`, saved: false, notFound: true, folder, folders: folderCounts(entries, settings), note: 'Nothing was changed. The folders of the library are in "folders".' };
    }
    const inside = entries.filter((item) => item.folder === folder || item.folder.startsWith(`${folder}/`)).length;
    if (inside) {
      return {
        summary: `Not removed: folder "${folder}" still holds ${inside} file${inside === 1 ? '' : 's'}`,
        saved: false,
        notEmpty: true,
        folder,
        filesInside: inside,
        note: 'Only an empty folder can be removed, and this tool deletes no file. Ask the researcher what should happen to the files: moved elsewhere (this tool), or deleted (survey_delete_media with fromFolder; the platform asks them to confirm). Once the folder is empty it can be removed.',
      };
    }
    const cleared = removeMediaFolders(settings.mediaFolderTags, settings.mediaFolders || [], [folder]);
    const nextSettings = { ...settings, mediaFolderTags: cleared.mediaFolderTags, mediaFolders: cleared.mediaFolders };
    await save({ imageDatasetConfig: nextSettings });
    const stillRead = foldersTheSurveyReads(state?.surveyConfig).includes(folder);
    return {
      summary: `Folder "${folder}" removed`,
      saved: true,
      librarySaved: true,
      folderRemoved: folder,
      folder,
      pageChanged: false,
      folders: folderCounts(entries, nextSettings),
      ...(stillRead ? { surveyReadsIt: true } : {}),
      note: `The empty folder "${folder}" is off the list; no file was deleted.${stillRead ? ' The survey still reads a folder of this name: say so, it gets no images from it.' : ''}`,
    };
  }

  // A move.
  const target = isRoot(args.toFolder) ? '' : cleanFolder(args.toFolder);
  if (!isRoot(args.toFolder) && !target) throw fail('toFolder has no usable character: use letters, digits, _ or -, or "/" for the library root. Nothing was changed.', 'INVALID_MEDIA_ORGANIZE', 'toFolder');
  const scope = hasFrom ? (isRoot(args.fromFolder) ? '' : normalizeFolderPath(args.fromFolder)) : null;
  if (scope && !known.has(scope)) {
    return { summary: `There is no folder "${scope}"`, saved: false, notFound: true, folder: scope, folders: folderCounts(entries, settings), note: 'Nothing was moved. The folders of the library are in "folders".' };
  }

  let picked;
  if (fileNames.length) {
    const byName = pickByNames(entries, fileNames, scope);
    if (byName.notFound.length || byName.ambiguous.length) {
      const facts = nameMismatchFacts(byName, fileNames, 'moved');
      return {
        summary: facts.summary,
        saved: false,
        nothingMoved: true,
        nameMismatch: true,
        ...(byName.notFound.length ? { notFound: byName.notFound.slice(0, NAMES_SHOWN), notFoundCount: byName.notFound.length } : {}),
        ...(byName.ambiguous.length ? { ambiguous: byName.ambiguous.slice(0, NAMES_SHOWN) } : {}),
        ...(facts.namesLeftAsTheyAre.length ? { namesLeftAsTheyAre: facts.namesLeftAsTheyAre } : {}),
        note: 'NO file was moved, also not the names in namesLeftAsTheyAre (those are in the library). The names in notFound are the ones that are not in the library: tell the researcher exactly those, and never that a file was moved. To move the ones that exist, call again with only those names. For a name that is in several folders, write it as "folder/name" or give fromFolder.',
      };
    }
    picked = byName.picked;
  } else {
    const needle = contains.toLowerCase();
    picked = new Set(entries
      .filter((item) => (scope === null || item.folder === scope) && (!needle || item.name.toLowerCase().includes(needle)))
      .map((item) => item.index));
    if (!picked.size) {
      return {
        summary: 'Nothing moved: no file matches',
        saved: false,
        nothingMoved: true,
        noMatch: true,
        note: `No file ${needle ? `whose name contains "${contains}" ` : ''}is ${scope !== null ? `directly in ${folderLabel(scope)}` : 'in the library'}. Nothing was changed.`,
      };
    }
  }

  const moving = entries.filter((item) => picked.has(item.index) && item.folder !== target);
  const alreadyThere = picked.size - moving.length;
  if (!moving.length) {
    return {
      summary: `Nothing to move: the file${picked.size === 1 ? ' already is' : 's already are'} in ${folderLabel(target)}`,
      saved: true,
      settingUnchanged: true,
      toFolder: target || '/',
      alreadyThere,
      note: 'Nothing was changed.',
    };
  }

  const movingIndex = new Set(moving.map((item) => item.index));
  const nextImages = (state.preloadedImages || []).map((raw, index) => {
    if (!movingIndex.has(index)) return raw;
    const entry = normalizeMediaEntry(raw, state?.prefix || null);
    return { ...(typeof raw === 'string' ? {} : raw), ...entry, folder: target, logicalFolder: target };
  });
  const nextSettings = target && !(settings.mediaFolders || []).map(normalizeFolderPath).includes(target)
    ? { ...settings, mediaFolders: [...new Set([...(settings.mediaFolders || []).map(normalizeFolderPath).filter(Boolean), target])].sort(compareMediaNames) }
    : settings;
  // Kept on the list: a folder the files left stays as an empty folder, as in the Image library tab.
  const leftFolders = [...new Set(moving.map((item) => item.folder).filter(Boolean))];
  const keptSettings = leftFolders.length
    ? { ...nextSettings, mediaFolders: [...new Set([...(nextSettings.mediaFolders || []).map(normalizeFolderPath).filter(Boolean), ...leftFolders])].sort(compareMediaNames) }
    : nextSettings;
  await save({ preloadedImages: nextImages, imageDatasetConfig: keptSettings });

  const after = libraryEntries(nextImages, state?.prefix || null);
  const reads = foldersTheSurveyReads(state?.surveyConfig);
  // A folder the survey draws from that held files before and holds none now.
  const emptied = reads.filter((folder) => holds(entries, folder) && !holds(after, folder));
  // Two files of one name in the folder: a page that names files cannot tell them apart.
  const seen = new Map();
  after.filter((item) => item.folder === target).forEach((item) => seen.set(item.name, (seen.get(item.name) || 0) + 1));
  const sameName = moving.map((item) => item.name).filter((name, i, all) => seen.get(name) > 1 && all.indexOf(name) === i);

  // The page reads the folder by name but it is not linked to it yet: linked, as on upload.
  let linked = false;
  const config = state?.surveyConfig;
  if (target && typeof linkFolder === 'function' && config?.spSite?.html) {
    const already = (config.spSite.mediaFolders || []).map(normalizeFolderPath);
    if (!already.includes(target) && pageWantedFolders(config.spSite.html).map(normalizeFolderPath).includes(target)) {
      try {
        linked = (await linkFolder(target)) === true;
      } catch { /* the move stands; the folder can be linked from the Image library tab */ }
    }
  }

  const count = moving.length;
  const notes = [`${count} file${count === 1 ? '' : 's'} now ${count === 1 ? 'is' : 'are'} in ${folderLabel(target)}. Only where the library lists ${count === 1 ? 'it' : 'them'} changed: nothing was deleted or renamed, links and collected answers stay valid, and the page was not changed.`];
  if (alreadyThere) notes.push(`${alreadyThere} of the files already ${alreadyThere === 1 ? 'was' : 'were'} there.`);
  if (emptied.length) notes.push(`IMPORTANT, say this plainly: the survey takes its images from ${emptied.map((folder) => `"${folder}"`).join(', ')}, which now ${emptied.length === 1 ? 'holds' : 'hold'} no file. Until files are put back there or the survey is changed to read the new folder, participants get no images from ${emptied.length === 1 ? 'it' : 'them'}. Ask the researcher which of the two they want; do not change the survey unasked.`);
  if (sameName.length) notes.push(`${folderLabel(target)} now holds more than one file named ${sameName.slice(0, 5).join(', ')}${sameName.length > 5 ? ', …' : ''}: a page that picks files by name cannot tell them apart.`);
  if (linked) notes.push(`The page reads "${target}" by name; the folder is linked to it now.`);
  if (published) notes.push('The published version keeps the folders as they were when it was published; participants get the new arrangement after the study is published again.');

  return {
    summary: target ? `Moved ${count} file${count === 1 ? '' : 's'} to folder "${target}"` : `Moved ${count} file${count === 1 ? '' : 's'} out of folders`,
    saved: true,
    librarySaved: true,
    moved: count,
    toFolder: target || '/',
    movedNames: moving.slice(0, NAMES_SHOWN).map((item) => item.name),
    ...(count > NAMES_SHOWN ? { movedMore: count - NAMES_SHOWN } : {}),
    ...(alreadyThere ? { alreadyThere } : {}),
    ...(emptied.length ? { surveyFoldersNowEmpty: emptied } : {}),
    ...(sameName.length ? { sameNameInFolder: sameName.slice(0, NAMES_SHOWN) } : {}),
    ...(linked ? { linkedToPage: true } : {}),
    ...(published ? { needsPublish: true } : {}),
    pageChanged: false,
    folders: folderCounts(after, keptSettings),
    note: notes.join(' '),
  };
}

export const MEDIA_ORGANIZE_RULE = `The image library can be tidied for the researcher with ${MEDIA_ORGANIZE_TOOL}: add an empty folder, move files into a folder or out of folders, remove an empty folder. When they ask for that, call it in the same reply; do not send them to the Image library tab for it, and do not rewrite the survey for it. Move only the files they asked for, named exactly as the library lists them; when it is not clear which files they mean, ask first. It deletes no file and uploads nothing: uploading is done by the researcher in the Image library tab; say so when asked. After a move, pass on what the result says, above all when a folder the survey reads is left empty.`;

export const MEDIA_ORGANIZE_NOT_DONE_NOTE = `(Platform note: the researcher asked for something in the image library (a folder added, files moved, an empty folder removed, files deleted) and neither ${MEDIA_ORGANIZE_TOOL} nor survey_delete_media was called. If what to do is clear, call the one that fits now (deleting files: survey_delete_media; the platform asks the researcher to confirm). If it is not clear which files or which folder they mean, ask them in one short sentence instead. Do not say it was done unless the tool's result says so.)`;
