/**
 * "Copy this study", done for the researcher by the Assistant.
 *
 * The copy is a new, unpublished study of the same owner: the survey as it is in the editor now (AI page
 * included), the settings saved with it, the folders and the image list, and its own copies of the image
 * files. Responses, published versions, the short link and collaborators stay with the original, and the
 * original is never written to.
 *
 * All or nothing: when an image cannot be copied, the files copied so far are removed and no study is
 * made, so a copy never depends on the original's files without the researcher knowing.
 */

import { copiesForPrefix, rewriteCopiedReferences } from '../../src/lib/projectCopyPlan.js';
import { stripOwnResponseSupabase } from '../designProtocol.mjs';

export const COPY_STUDY_TOOL = 'survey_copy_study';

/** One call copies at most this many files (each is one storage request). */
export const COPY_STUDY_MAX_FILES = 500;

// These point at the original's responses or at where the original itself came from.
const DROPPED_METADATA_KEYS = ['spBenchTasks', 'datasetRelease', 'copiedFrom'];

export const COPY_STUDY_DESCRIPTION = [
  'Make a copy of this study as a new study in the researcher\'s account ("复制一份", "duplicate this study", "make another one like this").',
  'The copy has the same survey (as it is in the editor now), the same settings and the same image library with its own copies of the files; it is not published and has no responses.',
  'Responses, published versions, the short link and collaborators stay with this study. This study is not changed.',
  'name: the name for the copy, only when the researcher gave one. withImages:false makes the copy with an empty image library.',
].join(' ');

export const COPY_STUDY_PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string', description: 'Name of the copy, when the researcher gave one. Leave out otherwise: the platform names it after this study.' },
    withImages: { type: 'boolean', description: 'false: the copy starts with an empty image library. Leave out to copy the images too.' },
  },
};

export const COPY_STUDY_RULE = `When the researcher asks for a copy of this study (复制一份 / 做个副本 / duplicate / clone / "another one like this that I can change"), call ${COPY_STUDY_TOOL}: the platform makes the copy as a new unpublished study, with the survey, the settings and the images, and leaves this study as it is. Never rebuild a survey by hand to make a copy, and say that a copy exists only when the tool result has studyCopied: true. Then tell the copy's name, what it does not carry (responses, published versions, the short link) and that the "Open the copy" (打开副本) button shown with your reply opens it; write no link and no id yourself. You keep working on THIS study: a change the researcher wants in the copy is asked for after opening it.`;

export const COPY_NOT_DONE_NOTE = `The researcher asked for a copy of this study and none was made in this run. Call ${COPY_STUDY_TOOL} now, or say plainly that no copy was made and why.`;

function cleanName(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
}

/**
 * The name a copy gets when the researcher gave none: "X（副本）", and "X（副本 2）", "X（副本 3）"… when
 * the researcher already has a study of that name (`taken`), so two copies can be told apart in the list.
 */
export function copyNameFor(name, { zh = true, taken = [] } = {}) {
  const base = (cleanName(name) || (zh ? '未命名研究' : 'Untitled study')).slice(0, 140);
  const used = new Set((Array.isArray(taken) ? taken : []).map(cleanName));
  const numbered = (n) => (zh ? `${base}（副本${n > 1 ? ` ${n}` : ''}）` : `${base} (copy${n > 1 ? ` ${n}` : ''})`);
  for (let n = 1; n < 1000; n += 1) {
    if (!used.has(numbered(n))) return numbered(n);
  }
  return numbered(1);
}

function invalid(message, path) {
  return Object.assign(new Error(message), { code: 'INVALID_COPY_STUDY', path });
}

/**
 * @param {{name?: string, withImages?: boolean}} args
 * @param {{
 *   read: () => Promise<object>,                    the study's row (projects table)
 *   userId: string,                                 who asks
 *   newId: () => string,
 *   now?: () => string,
 *   copyFiles: (pairs: {from: string, to: string}[]) => Promise<{copied: string[], remaining: number, error: string|null}>,
 *   removeFiles: (keys: string[]) => Promise<unknown>,
 *   insert: (row: object) => Promise<unknown>,
 *   takenNames?: () => Promise<string[]>,           names of the researcher's studies (to number a second copy)
 *   zh?: boolean,
 * }} io
 */
export async function copyStudy(args = {}, io) {
  if (args.name != null && typeof args.name !== 'string') throw invalid('name must be text.', 'name');
  if (args.withImages != null && typeof args.withImages !== 'boolean') throw invalid('withImages must be true or false.', 'withImages');
  const row = await io.read();
  const source = { id: row.id, name: row.name || '' };
  if (!io.userId || row.user_id !== io.userId) {
    return {
      success: true, studyCopied: false, notCopied: 'not_owner', source,
      summary: 'No copy made: only the owner can copy this study',
      note: 'Only the owner of a study can copy it here. Nothing was made.',
    };
  }
  const withImages = args.withImages !== false;
  const oldPrefix = `${row.user_id}/${row.id}/`;
  const id = io.newId();
  const newPrefix = `${io.userId}/${id}/`;
  const now = io.now ? io.now() : new Date().toISOString();
  const allImages = Array.isArray(row.preloaded_images) ? row.preloaded_images : [];
  const ownFile = (entry) => String(entry?.key || entry?.media_id || entry?.url || '').includes(oldPrefix);
  const ownConfig = row.survey_config_draft ?? row.survey_config ?? {};
  // As with "Duplicate" in the classic editor: the researcher's own response database is set up per study.
  const strippedConfig = stripOwnResponseSupabase(ownConfig);
  const ownDatabaseLeftOut = JSON.stringify(strippedConfig) !== JSON.stringify(ownConfig);
  const parts = {
    config: strippedConfig,
    // Without the images the list keeps only files that are not this study's own (shared sample files).
    preloadedImages: withImages ? allImages : allImages.filter((entry) => !ownFile(entry)),
    imageDatasetConfig: row.image_dataset_config || { enabled: true },
  };
  const ownImages = allImages.filter(ownFile).length;
  const copies = withImages ? copiesForPrefix([parts.config, parts.preloadedImages, parts.imageDatasetConfig], oldPrefix, newPrefix) : [];
  if (copies.length > COPY_STUDY_MAX_FILES) {
    return {
      success: true, studyCopied: false, notCopied: 'too_many_images', source,
      summary: `No copy made: ${copies.length} image files are more than one copy can carry`,
      images: copies.length, limit: COPY_STUDY_MAX_FILES,
      note: `This study has ${copies.length} image files; one copy can carry at most ${COPY_STUDY_MAX_FILES}. Nothing was made. Offer a copy without the images (withImages:false): the researcher then uploads the images into the copy.`,
    };
  }

  let copiedKeys = [];
  if (copies.length) {
    const result = await io.copyFiles(copies.map(({ from, to }) => ({ from, to })));
    copiedKeys = Array.isArray(result?.copied) ? result.copied : [];
    if (result?.error || result?.remaining > 0 || result?.configured === false) {
      if (copiedKeys.length) await Promise.resolve(io.removeFiles(copiedKeys)).catch(() => null);
      return {
        success: true, studyCopied: false, notCopied: 'images_failed', source,
        summary: 'No copy made: the image files could not all be copied',
        images: copies.length,
        note: 'The image files could not all be copied, so no copy was made and nothing is left behind. It can be tried again; a copy without the images (withImages:false) does not need the files.',
      };
    }
  }

  const written = new Set(copies.map((copy) => copy.written));
  const rewrite = (value) => rewriteCopiedReferences(value, oldPrefix, newPrefix, written);
  const config = rewrite(parts.config);
  const metadata = { ...(row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) };
  DROPPED_METADATA_KEYS.forEach((key) => { delete metadata[key]; });
  metadata.copiedFrom = { projectId: row.id, projectName: row.name || '', ownerId: row.user_id, by: io.userId, at: now };
  // A list that cannot be read only means that a second copy may get the first one's name.
  const taken = cleanName(args.name) || !io.takenNames ? [] : await Promise.resolve(io.takenNames()).catch(() => []);
  const name = cleanName(args.name) || copyNameFor(row.name, { zh: io.zh !== false, taken });
  const images = rewrite(parts.preloadedImages);
  const newRow = {
    id,
    user_id: io.userId,
    name,
    description: row.description || '',
    survey_config: config,
    survey_config_draft: config,
    draft_updated_at: now,
    image_dataset_config: rewrite(parts.imageDatasetConfig),
    preloaded_images: images,
    preloaded_at: images.length ? (row.preloaded_at || now) : null,
    preloaded_source: images.length ? (row.preloaded_source || null) : null,
    template_id: row.template_id || null,
    metadata,
    created_at: now,
    updated_at: now,
    last_writer: { source: 'assistant-copy', fromProject: row.id, at: now },
  };
  try {
    await io.insert(newRow);
  } catch (error) {
    if (copiedKeys.length) await Promise.resolve(io.removeFiles(copiedKeys)).catch(() => null);
    throw error;
  }
  const published = Boolean(row.release_managed && row.published_version);
  return {
    success: true,
    summary: `Copied the study as "${name}"${withImages ? '' : ' (without the images)'}`,
    studyCopied: true,
    copy: { id, name },
    source,
    libraryFiles: images.length,
    filesCopied: copies.length,
    ...(withImages ? {} : { withoutImages: true, imagesLeftOut: ownImages }),
    copyIsPublished: false,
    notCarried: ['responses', ...(published ? ['published versions'] : []), ...(row.public_slug ? ['short link'] : []), 'collaborators', ...(ownDatabaseLeftOut ? ['the setting that sends responses to the researcher\'s own database'] : [])],
    note: `The copy "${name}" is a new study that is not published and has no responses; this study is unchanged. The "Open the copy" (打开副本) button shown with your reply opens it.${withImages ? '' : ' Its image library is empty: images are uploaded in the copy\'s Image library tab.'}`,
  };
}
