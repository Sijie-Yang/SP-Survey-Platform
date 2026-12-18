/**
 * Deleting files from the image library for the researcher: what "Delete" in the Image library tab
 * does, with the same rule. The files leave the library's list in one save; a stored object is
 * deleted afterwards only when it is the study's own and the published version does not show it.
 *
 * Nothing is deleted on the model's word. Code works out which files the request names (names matched
 * exactly, then without regard to capitals; a name that is not in the library deletes nothing), the
 * researcher is shown that list and presses Delete, and the files are deleted only when the list
 * worked out again at that moment is the list they saw.
 */

import { compareMediaNames, normalizeFolderPath } from '../../src/lib/mediaUtils.js';
import {
  folderCounts,
  folderLabel,
  foldersTheSurveyReads,
  holds,
  isRoot,
  libraryEntries,
  pickByNames,
} from './mediaOrganize.mjs';

export const MEDIA_DELETE_TOOL = 'survey_delete_media';

export const MEDIA_DELETE_DESCRIPTION = 'Delete files from the study\'s image library for the researcher: what "Delete" in the Image library tab does. Say which files with files (their names exactly as the library lists them; "folder/name" when two folders hold the same name), or fromFolder (every file directly in that folder; "/" = the files in no folder), or nameContains (every file whose name holds that text), or fromFolder together with files or nameContains. The platform then shows the researcher the list of these files and asks them to confirm: nothing is deleted before they press Delete, so when it is clear which files they mean, call this at once and do not ask "are you sure" in words first. A deleted file cannot be brought back. A name that is not in the library deletes nothing. Delete only what the researcher asked for; when it is not clear which files they mean, ask. It takes no folder off the list (survey_organize_media removeFolder does that once the folder is empty) and it does not change the page.';

export const MEDIA_DELETE_PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  properties: {
    files: { type: 'array', items: { type: 'string' }, description: 'File names to delete, exactly as the library lists them.' },
    fromFolder: { type: 'string', description: 'Delete every file directly in this folder. "/" = the files in no folder. With files or nameContains: only look in this folder.' },
    nameContains: { type: 'string', description: 'Delete every file whose name contains this text (capitals ignored).' },
  },
};

const NAMES_SHOWN = 20;
const NAMES_IN_BOX = 30;

function fail(message, path = '') {
  return Object.assign(new Error(message), { status: 400, code: 'INVALID_MEDIA_DELETE', path });
}

const given = (value) => value !== undefined && value !== null;
const plural = (count, one = '', many = 's') => (count === 1 ? one : many);
const shownName = (item) => (item.folder ? `${item.folder}/${item.name}` : item.name);

/** Where a library entry is stored: its key, else read from its address, else the address itself. */
function refOf(item, keyOf) {
  return String((typeof keyOf === 'function' ? keyOf(item.raw) : '') || item.entry?.key || item.entry?.url || '');
}

/** A short fingerprint of a list of files: the same list gives the same one, another list another. */
export function fingerprintOf(refs = []) {
  const text = [...refs].map(String).sort().join('\n');
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = (Math.imul(b, 33) + code) >>> 0;
  }
  return `${refs.length}-${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`;
}

/** The files among `names` that the survey itself names (written into the page or picked in a question). */
export function filesNamedInSurvey(config, names = []) {
  const text = `${JSON.stringify(config?.pages || [])}\n${String(config?.spSite?.html || '')}`;
  if (text.length < 8 || !names.length) return [];
  const tokens = new Set(text.match(/[^\s"'`<>()[\]{},;:=/\\|?&]+\.[A-Za-z0-9]{2,5}/g) || []);
  const plain = /^[^\s"'`<>()[\]{},;:=/\\|?&]+$/;
  let searched = 0;
  return [...new Set(names)].filter((name) => {
    if (!name) return false;
    if (tokens.has(name) || tokens.has(encodeURIComponent(name))) return true;
    if (plain.test(name) || searched >= 200) return false;
    searched += 1;
    return text.includes(name);
  });
}

/**
 * Which files the arguments name, worked out from the library as it is now.
 * Returns { report } when there is nothing to delete (the report is the tool's result), else { targets, ... }.
 */
function resolve(args = {}, state = {}, { keyOf = null } = {}) {
  const fileNames = Array.isArray(args.files) ? args.files.map((name) => String(name || '').trim()).filter(Boolean) : [];
  const contains = given(args.nameContains) ? String(args.nameContains).trim() : '';
  const hasFrom = given(args.fromFolder) && (String(args.fromFolder).trim() !== '' || (!fileNames.length && !contains));
  if (!fileNames.length && !contains && !hasFrom) {
    throw fail('Say which files to delete: files (their names), fromFolder, or nameContains. Nothing was deleted.', 'files');
  }
  if (fileNames.length && contains) {
    throw fail('Give files (names) or nameContains, not both. Nothing was deleted.', 'nameContains');
  }

  const settings = state?.imageDatasetConfig && typeof state.imageDatasetConfig === 'object' ? state.imageDatasetConfig : {};
  const entries = libraryEntries(state?.preloadedImages, state?.prefix || null);
  const known = new Set([...entries.map((item) => item.folder), ...(settings.mediaFolders || []).map(normalizeFolderPath)].filter(Boolean));
  const scope = hasFrom ? (isRoot(args.fromFolder) ? '' : normalizeFolderPath(args.fromFolder)) : null;
  const base = { entries, settings };

  if (scope && !known.has(scope)) {
    return { ...base, report: { summary: `There is no folder "${scope}"`, saved: false, notFound: true, nothingDeleted: true, folder: scope, folders: folderCounts(entries, settings), note: 'Nothing was deleted. The folders of the library are in "folders".' } };
  }

  let picked;
  if (fileNames.length) {
    const byName = pickByNames(entries, fileNames, scope);
    if (byName.notFound.length || byName.ambiguous.length) {
      const parts = [];
      if (byName.notFound.length) parts.push(`${byName.notFound.length} name${plural(byName.notFound.length, ' is', 's are')} not in the library${scope !== null ? ` in ${folderLabel(scope)}` : ''}`);
      if (byName.ambiguous.length) parts.push(`${byName.ambiguous.length} name${plural(byName.ambiguous.length, ' is', 's are')} in more than one folder`);
      return {
        ...base,
        report: {
          summary: `Nothing deleted: ${parts.join(' and ')}`,
          saved: false,
          nothingDeleted: true,
          nameMismatch: true,
          ...(byName.notFound.length ? { notFound: byName.notFound.slice(0, NAMES_SHOWN), notFoundCount: byName.notFound.length } : {}),
          ...(byName.ambiguous.length ? { ambiguous: byName.ambiguous.slice(0, NAMES_SHOWN) } : {}),
          note: 'No file was deleted and the researcher was not asked to confirm. Use the file names exactly as the library lists them (the study state above has them); for a name that is in several folders, write it as "folder/name" or give fromFolder. When it is not clear which files the researcher means, ask them.',
        },
      };
    }
    picked = byName.picked;
  } else {
    const needle = contains.toLowerCase();
    picked = new Set(entries
      .filter((item) => (scope === null || item.folder === scope) && (!needle || item.name.toLowerCase().includes(needle)))
      .map((item) => item.index));
  }
  if (!picked.size) {
    return {
      ...base,
      report: {
        summary: 'Nothing deleted: no file matches',
        saved: false,
        nothingDeleted: true,
        noMatch: true,
        note: `No file ${contains ? `whose name contains "${contains}" ` : ''}is ${scope !== null ? `directly in ${folderLabel(scope)}` : 'in the library'}. Nothing was deleted.`,
      },
    };
  }

  const targets = entries.filter((item) => picked.has(item.index)).sort((a, b) => compareMediaNames(shownName(a), shownName(b)));
  const kept = entries.filter((item) => !picked.has(item.index));
  const refs = targets.map((item) => refOf(item, keyOf));
  const publishedRefs = new Set((Array.isArray(state?.publishedImages) ? state.publishedImages : [])
    .map((raw) => String((typeof keyOf === 'function' ? keyOf(raw) : '') || raw?.key || raw?.url || (typeof raw === 'string' ? raw : '')))
    .filter(Boolean));
  const inPublished = refs.filter((ref) => ref && publishedRefs.has(ref)).length;
  const reads = foldersTheSurveyReads(state?.surveyConfig);
  const emptied = reads.filter((folder) => holds(entries, folder) && !holds(kept, folder));
  const named = filesNamedInSurvey(state?.surveyConfig, targets.map((item) => item.name));
  return {
    ...base,
    targets,
    kept,
    refs,
    publishedRefs,
    inPublished,
    emptied,
    named,
    fingerprint: fingerprintOf(refs),
    published: Array.isArray(state?.publishedImages),
  };
}

/**
 * What the researcher is shown before anything is deleted. null when there is nothing to confirm
 * (no file matches, a name is not in the library, the arguments are wrong): the tool then reports that.
 */
export async function deletionPreview(args = {}, { read, keyOf = null } = {}) {
  let found;
  try {
    found = resolve(args, await read(), { keyOf });
  } catch (error) {
    if (error?.code === 'INVALID_MEDIA_DELETE') return null;
    throw error;
  }
  if (found.report) return null;
  const { targets } = found;
  const byFolder = new Map();
  targets.forEach((item) => byFolder.set(item.folder, (byFolder.get(item.folder) || 0) + 1));
  return {
    kind: 'delete_media',
    count: targets.length,
    names: targets.slice(0, NAMES_IN_BOX).map(shownName),
    ...(targets.length > NAMES_IN_BOX ? { more: targets.length - NAMES_IN_BOX } : {}),
    folders: [...byFolder.entries()].sort((a, b) => compareMediaNames(a[0], b[0])).map(([folder, files]) => ({ folder: folder || '/', files })),
    libraryFiles: found.entries.length,
    published: found.published,
    ...(found.inPublished ? { inPublished: found.inPublished } : {}),
    ...(found.emptied.length ? { surveyFoldersEmptied: found.emptied } : {}),
    ...(found.named.length ? { namedInSurvey: found.named.slice(0, 10), namedInSurveyCount: found.named.length } : {}),
    fingerprint: found.fingerprint,
  };
}

/**
 * @param {object} args the tool's arguments
 * @param {object} io
 *   read → { preloadedImages, imageDatasetConfig, prefix, surveyConfig, publishedVersion, publishedImages };
 *   save({ preloadedImages }); deleteObjects(keys) removes stored objects (best effort);
 *   keyOf(rawEntry) → its storage key; confirmed = the list the researcher said yes to ({ fingerprint }).
 */
export async function deleteMedia(args = {}, { read, save, deleteObjects = null, keyOf = null, confirmed = null } = {}) {
  const state = await read();
  const found = resolve(args, state, { keyOf });
  if (found.report) return found.report;
  const { targets, kept, refs, entries, settings } = found;
  const count = targets.length;

  if (!confirmed?.fingerprint) {
    return {
      summary: 'Nothing deleted: the researcher has not confirmed',
      saved: false,
      nothingDeleted: true,
      notConfirmed: true,
      note: 'No file was deleted: the researcher was not shown this list of files. Call the tool once more so that they are asked.',
    };
  }
  if (confirmed.fingerprint !== found.fingerprint) {
    return {
      summary: 'Nothing deleted: the library changed after the researcher confirmed',
      saved: false,
      nothingDeleted: true,
      libraryChanged: true,
      matchesNow: count,
      note: 'No file was deleted: the files these arguments name now are not the files the researcher confirmed (the library changed in between). Tell them so; when they still want the files gone, call the tool again and they are asked with the list as it is now.',
    };
  }

  const gone = new Set(targets.map((item) => item.index));
  const nextImages = (state.preloadedImages || []).filter((_, index) => !gone.has(index));
  await save({ preloadedImages: nextImages });

  // Stored objects: the study's own, not shown by the published version, not held by a file that stays.
  const prefix = String(state?.prefix || '');
  const keptRefs = new Set(kept.map((item) => refOf(item, keyOf)));
  const objects = prefix
    ? [...new Set(refs)].filter((ref) => ref && ref.startsWith(prefix) && !found.publishedRefs.has(ref) && !keptRefs.has(ref))
    : [];
  if (objects.length && typeof deleteObjects === 'function') {
    try {
      await deleteObjects(objects);
    } catch { /* a stray object is harmless: the library no longer lists it */ }
  }

  const leftFolders = [...new Set(targets.map((item) => item.folder).filter(Boolean))];
  const nowEmpty = leftFolders.filter((folder) => !holds(kept, folder));
  const notes = [`${count} file${plural(count)} ${plural(count, 'was', 'were')} deleted from the image library at the researcher's confirmation. ${plural(count, 'It', 'They')} cannot be brought back. The page was not changed.`];
  if (found.inPublished) notes.push(`${found.inPublished} of them ${plural(found.inPublished, 'is', 'are')} in the published version: participants still get ${plural(found.inPublished, 'it', 'them')} until the study is published again.`);
  else if (found.published) notes.push('The published version did not use them.');
  if (found.emptied.length) notes.push(`IMPORTANT, say this plainly: the survey takes its images from ${found.emptied.map((folder) => `"${folder}"`).join(', ')}, which now ${plural(found.emptied.length, 'holds', 'hold')} no file. Until files are uploaded there or the survey is changed, participants get no images from ${plural(found.emptied.length, 'it', 'them')}.`);
  if (found.named.length) notes.push(`The survey itself names ${found.named.slice(0, 5).join(', ')}${found.named.length > 5 ? ', …' : ''}: where it shows ${plural(found.named.length, 'that file', 'those files')} there is no image now. Say so; change the survey only when the researcher asks.`);
  if (nowEmpty.length) notes.push(`${nowEmpty.map((folder) => `"${folder}"`).join(', ')} ${plural(nowEmpty.length, 'is', 'are')} empty now; survey_organize_media removeFolder takes an empty folder off the list when the researcher wants that.`);

  return {
    summary: `Deleted ${count} file${plural(count)} from the image library`,
    saved: true,
    librarySaved: true,
    filesDeleted: count,
    deletedNames: targets.slice(0, NAMES_SHOWN).map(shownName),
    ...(count > NAMES_SHOWN ? { deletedMore: count - NAMES_SHOWN } : {}),
    ...(found.inPublished ? { inPublished: found.inPublished, needsPublish: true } : {}),
    ...(found.emptied.length ? { surveyFoldersNowEmpty: found.emptied } : {}),
    ...(found.named.length ? { namedInSurvey: found.named.slice(0, NAMES_SHOWN) } : {}),
    ...(nowEmpty.length ? { emptyFolders: nowEmpty } : {}),
    libraryFiles: kept.length,
    pageChanged: false,
    folders: folderCounts(kept, settings),
    note: notes.join(' '),
  };
}

export const MEDIA_DELETE_RULE = `Files can be deleted from the image library for the researcher with ${MEDIA_DELETE_TOOL}. When they ask for that and it is clear which files they mean, call it in the same reply: the platform shows them the list of files and deletes only after they press Delete, so do not ask "are you sure" in words first, do not send them to the Image library tab, and do not rewrite the survey for it. Name the files exactly as the library lists them; when it is not clear which files they mean, ask first. After it, pass on what the result says: how many were deleted, that they cannot be brought back, and above all when a folder the survey reads is left empty or the published version still shows them. Never say a file was deleted unless the tool's result says so.`;
