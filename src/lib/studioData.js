/**
 * Studio's reads and writes, on top of projectManager. Every write drops the
 * classic editor's clean working copy of the project (see studioState.js).
 *
 * Writes are patches: writeStudioProject reads the project fresh, applies the
 * change and saves once, so a write never puts back an older name, media list
 * or page that another write (or another tab, or an agent) saved meanwhile.
 *
 * Local mode (no Supabase, server.js on :3001): projects live in files and
 * every save is live; there is no publishing.
 */

import { isSupabaseConfigured, supabase } from './supabase';
import {
  createProject,
  deleteProject,
  getProjectById,
  getProjectReleaseState,
  getUserProjects,
  publishProjectConfig,
  releaseProjectVersion,
  saveProjectDraftOptimistic,
  getProjectDraftStamp,
  saveProjectFull,
} from './projectManager';
import { countOwnerResponses } from './adminResults';
import { recordUserStep } from './userSteps';
import { TEST_FILL_REASON } from './practiceRows';
import { deleteImagesFromR2, isR2Configured, listImagesFromR2, projectR2Prefix } from './r2';
import { filesInFolder, libraryFiles, moveFiles, objectsToDelete, withFolder, withoutFiles, withoutFolder } from './studioMedia';
import { importTemplateMediaViaApi } from './agentApi';
import { sanitizeMediaFolderConfig } from './mediaUtils';
import { loadSurveyConfig } from './surveyStorage';
import { checkIsAdmin } from './templateManager';
import { sameReleaseValue } from './releaseComparison';
import { forgetClassicEditingState } from './studioState';
import { linkUploadFolder, projectConfig, sortProjectsNewestFirst } from './studioProject';
import { loadStudioResponses, studioExportRows } from './studioResults';

const LOCAL_API = 'http://localhost:3001/api';

export const isStudioLocalMode = () => !isSupabaseConfigured();

async function localJson(path, init) {
  const res = await fetch(`${LOCAL_API}${path}`, init);
  if (!res.ok) throw new Error(`Local server: ${res.status}`);
  return res.json();
}

/** The researcher's projects, newest first, each with its draft config. */
export async function listStudioProjects() {
  if (!isStudioLocalMode()) return sortProjectsNewestFirst(await getUserProjects());
  // The local server lists file names only; read each project once.
  try {
    const { files = [] } = await localJson('/projects');
    const ids = files.filter((f) => /\.json$/i.test(f)).map((f) => f.replace(/\.json$/i, ''));
    const rows = await Promise.all(ids.map((id) => localJson(`/projects/${encodeURIComponent(id)}`).catch(() => null)));
    return sortProjectsNewestFirst(rows
      .filter((row) => row?.success && row.project?.id)
      .map((row) => ({ ...row.project, _surveyConfig: row.surveyConfig || {} })));
  } catch {
    return [];
  }
}

/**
 * One project with its draft config, or null. Someone else's project comes
 * back through the participant view, without an owner: that is not one the
 * researcher can edit, so it counts as not found.
 */
export async function loadStudioProject(projectId) {
  const project = await getProjectById(projectId);
  if (!project) return null;
  if (!isStudioLocalMode() && !project.userId) return null;
  if (project._surveyConfig) return project;
  const config = await loadSurveyConfig(projectId);
  return { ...project, _surveyConfig: config || {} };
}

/**
 * The version participants get, to tell whether the draft has changes they
 * do not see. undefined: not release-managed (or local mode); null: it could
 * not be read.
 * @returns {Promise<{ config: object, media: object } | null | undefined>}
 */
export async function loadStudioRelease(projectId, loadedProject = null) {
  if (isStudioLocalMode() || !projectId) return undefined;
  try {
    // A project just read in full already holds the live version.
    const held = loadedProject?.id === projectId ? loadedProject._releaseState : null;
    const state = held || await getProjectReleaseState(projectId);
    if (!state?.release_managed) return undefined;
    return { config: state.survey_config_published || {}, media: state.published_media || {} };
  } catch {
    return null;
  }
}

function storedProject(project) {
  const { _surveyConfig: _config, accessRole: _role, ...row } = project || {};
  return row;
}

/** Save the project row (name, media) and its draft config in one write. */
export async function saveStudioProject(project, config) {
  const result = await saveProjectFull(storedProject(project), config);
  if (result.success) forgetClassicEditingState(project.id);
  return result;
}

/**
 * Change the stored project: read it fresh, apply `change`, save once.
 * `change(project, config)` returns `{ fields?, config? }` (or nothing):
 * fields of the project row (name, description, media list) and the next
 * draft config. A config-only change carries the draft stamp it was made on;
 * when another write landed in between, the change is applied again to the
 * newer draft.
 *
 * The page (spSite.html) is never changed by such a write: the AI page writer and an upload save
 * it on the server. A config whose page is not the stored one was made on an older page, and
 * saving it would put that older page (and its questions) back over the newer one, so it is
 * refused with code PAGE_CHANGED. Seen on production (2026-12-23): a fix the AI had just saved
 * was replaced by the page from before it, and the next fix was made on the old page.
 * The one exception is undo: `replacesPage` is the page HTML the undo takes back, and the write
 * goes through only while that very page is still the stored one.
 * @returns {Promise<{ success: boolean, project?: object, error?: string, unchanged?: boolean, code?: string }>}
 */
export const pageHtmlOf = (config) => (typeof config?.spSite?.html === 'string' ? config.spSite.html : '');

/** Whether `next` may be saved over `stored` as far as the page goes. */
export function pageWriteAllowed(next, stored, replacesPage = null) {
  const storedHtml = pageHtmlOf(stored);
  if (!storedHtml || pageHtmlOf(next) === storedHtml) return true;
  return typeof replacesPage === 'string' && replacesPage !== '' && replacesPage === storedHtml;
}

export async function writeStudioProject(projectId, change, { attempts = 3, replacesPage = null } = {}) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop
    const fresh = await loadStudioProject(projectId);
    if (!fresh) return { success: false, error: 'not found' };
    const current = projectConfig(fresh);
    const { fields = null, config = null } = change(fresh, current) || {};
    const configChanged = Boolean(config) && !sameReleaseValue(config, current);
    if (!fields && !configChanged) return { success: true, project: fresh, unchanged: true };
    const nextConfig = configChanged ? config : current;
    if (configChanged && !pageWriteAllowed(nextConfig, current, replacesPage)) {
      return { success: false, code: 'PAGE_CHANGED', project: fresh, error: 'The page was changed after this version was made.' };
    }
    let result;
    if (!fields && !isStudioLocalMode()) {
      // eslint-disable-next-line no-await-in-loop
      result = await saveProjectDraftOptimistic(projectId, nextConfig, { expectedDraftUpdatedAt: fresh.draftUpdatedAt || null });
      if (result.conflict) continue; // eslint-disable-line no-continue
      if (result.code === 'DRAFT_SAVE_RPC_MISSING') {
        // eslint-disable-next-line no-await-in-loop
        result = await saveProjectFull(storedProject(fresh), nextConfig);
      }
    } else {
      // This save writes the whole row without a draft stamp: when the draft changed since the read
      // above (the AI saved a page meanwhile), start again from the newer draft.
      if (!isStudioLocalMode()) {
        // eslint-disable-next-line no-await-in-loop
        const stamp = await getProjectDraftStamp(projectId);
        if (stamp !== undefined && fresh.draftUpdatedAt && Date.parse(stamp) !== Date.parse(fresh.draftUpdatedAt) && attempt < attempts - 1) continue; // eslint-disable-line no-continue
      }
      // eslint-disable-next-line no-await-in-loop
      result = await saveProjectFull(storedProject({ ...fresh, ...fields }), nextConfig);
    }
    if (!result?.success) return { success: false, error: result?.error || 'Save failed' };
    forgetClassicEditingState(projectId);
    return {
      success: true,
      project: {
        ...fresh,
        ...(fields || {}),
        _surveyConfig: nextConfig,
        draftUpdatedAt: result.draftUpdatedAt || fresh.draftUpdatedAt || null,
        lastModified: new Date().toISOString(),
      },
    };
  }
  return { success: false, conflict: true, error: 'The study was being changed somewhere else at the same time. Try again.' };
}

export async function createStudioProject(name) {
  const result = await createProject({ name });
  if (result.success) forgetClassicEditingState(result.project.id);
  return result;
}

/**
 * A new study that starts as a copy of a template's survey (its page or its
 * questions, and its folder tags). The template's images are not copied here:
 * the researcher takes them with importStudioTemplateMedia or uploads their own.
 */
export async function createStudioProjectFromTemplate(template, name) {
  if (!template?.id || !template.config) return { success: false, error: 'Template not found' };
  const result = await createProject({
    name,
    description: `Based on ${template.name}`,
    templateId: template.id,
    surveyConfig: template.config,
    preloadedImages: [],
    preloadedAt: null,
    preloadedSource: null,
    imageDatasetConfig: {
      enabled: true,
      huggingFaceToken: '',
      datasetName: template.huggingfaceDataset || '',
      ...sanitizeMediaFolderConfig(template.imageDatasetConfig || {}),
    },
  });
  if (result.success) forgetClassicEditingState(result.project.id);
  return result;
}

const TEMPLATE_MEDIA_MAX_CALLS = 60;

/**
 * Copy the template's images into the study's library (on the server, so
 * nothing is downloaded). A large template takes several calls; `onProgress`
 * gets `{ copied, remaining }` after each. Only for a study whose library is
 * still empty: the copy becomes the study's media list.
 */
export async function importStudioTemplateMedia(projectId, templateId, { onProgress = () => {} } = {}) {
  let copied = 0;
  for (let call = 0; call < TEMPLATE_MEDIA_MAX_CALLS; call += 1) {
    // eslint-disable-next-line no-await-in-loop
    const result = await importTemplateMediaViaApi(projectId, templateId);
    if (!result?.success) return { success: false, copied, error: result?.error || 'Copy failed' };
    copied = Number(result.registered) || copied;
    const remaining = Number(result.remaining) || 0;
    onProgress({ copied, remaining });
    if (result.done || !remaining) {
      forgetClassicEditingState(projectId);
      return { success: !result.errors?.length, copied, error: result.errors?.length ? `${result.errors.length} file(s) could not be copied` : undefined };
    }
  }
  return { success: false, copied, error: 'The copy did not finish; try again to copy the rest.' };
}

// The project's own images (only under its prefix; template media is never touched).
async function removeProjectImages(userId, projectId) {
  if (!userId || !projectId || !isR2Configured()) return;
  const prefix = `${userId}/${projectId}/`;
  const listed = await listImagesFromR2(prefix);
  const keys = (listed.success ? listed.images : []).map((img) => img.key).filter((key) => key && key.startsWith(prefix));
  for (let i = 0; i < keys.length; i += 50) {
    // eslint-disable-next-line no-await-in-loop
    await deleteImagesFromR2(keys.slice(i, i + 50), { allowedPrefix: prefix });
  }
}

/**
 * Delete the project, then its own images. The row goes first, so a failed
 * delete never leaves a study whose images are gone.
 */
export async function removeStudioProject(projectId, { userId = null } = {}) {
  const result = await deleteProject(projectId);
  if (!result.success) return result;
  if (isStudioLocalMode()) {
    // deleteProject leaves the local file in place.
    await localJson(`/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' }).catch(() => null);
  }
  forgetClassicEditingState(projectId, { evenUnsaved: true });
  await removeProjectImages(userId, projectId).catch(() => null);
  return result;
}

const TEST_FILL_FILTER = { 'survey_metadata->>practice_reason': `eq.${TEST_FILL_REASON}` };

/**
 * How many responses the download holds: researcher practice runs only when
 * the survey includes them, test fills never (silicon runs live in their own
 * table). Null when it cannot be told.
 */
export async function countStudioResponses(projectId, config = {}) {
  if (!projectId) return null;
  if (isStudioLocalMode()) {
    try {
      return studioExportRows(await loadStudioResponses(projectId), config).length;
    } catch {
      return null;
    }
  }
  // `version`: only responses to that published version.
  const only = config?.version > 0 ? { 'survey_metadata->>published_version': `eq.${config.version}` } : {};
  const total = await countOwnerResponses(projectId, { filters: Object.keys(only).length ? only : null });
  if (!total) return total;
  // Test fills are practice rows too, so "all practice" covers them when practice is left out.
  const left = config?.includeResearcherPractice === true
    ? await countOwnerResponses(projectId, { filters: { ...TEST_FILL_FILTER, ...only } })
    : await countOwnerResponses(projectId, { filters: { 'survey_metadata->>practice_mode': 'eq.true', ...only } });
  return left === null ? null : Math.max(0, total - left);
}

/**
 * Test fills: whole-survey responses given through the link while the study had no images of its own
 * (the platform's sample images were shown). Kept, but never counted as responses. Null when unknown.
 */
export async function countStudioTestFills(projectId) {
  if (!projectId) return null;
  if (isStudioLocalMode()) return 0;
  const count = await countOwnerResponses(projectId, { filters: TEST_FILL_FILTER });
  if (count > 0) recordUserStep('test_fill');
  return count;
}

/**
 * Publish the current draft. When the database still refuses drafts that only
 * hold a page (no question pages): `code: 'site-pages-sql'` for a platform
 * admin, who can run the SQL, and `'site-pages-unsupported'` for everyone else.
 */
export async function publishStudioProject(projectId) {
  const result = await publishProjectConfig(projectId, '');
  if (result.success) {
    forgetClassicEditingState(projectId);
    return result;
  }
  const message = String(result.error || '');
  if (!/draft has no pages/i.test(message)) return { ...result, code: 'failed' };
  const admin = await checkIsAdmin().catch(() => false);
  return { ...result, code: admin ? 'site-pages-sql' : 'site-pages-unsupported' };
}

/**
 * The published versions, newest first: `{ version, publishedAt, restorable }`.
 * Only published versions are kept; drafts are not. A version from before
 * media snapshots were kept cannot be restored (`restorable: false`).
 * Reads no page or media list, so it stays small for large studies.
 */
export async function listStudioVersions(projectId) {
  if (isStudioLocalMode() || !projectId) return [];
  const { data, error } = await supabase.from('project_config_versions')
    .select('version,published_at,snap:media_snapshot->imageDatasetConfig')
    .eq('project_id', projectId)
    .order('version', { ascending: false })
    .limit(50);
  if (error) throw error;
  return (data || []).map((row) => ({
    version: row.version,
    publishedAt: row.published_at,
    restorable: row.snap !== null && row.snap !== undefined,
  }));
}

/**
 * Restore a published version: it is published again as a new version (what
 * participants get from now on) and it replaces the draft, page and media
 * list. Earlier versions and responses are kept.
 */
export async function restoreStudioVersion(projectId, version) {
  try {
    const project = await getProjectById(projectId);
    if (!project) return { success: false, error: 'not found' };
    const data = await releaseProjectVersion(projectId, project.draftUpdatedAt || null, { restoreVersion: version });
    forgetClassicEditingState(projectId);
    return { success: true, ...(data || {}) };
  } catch (err) {
    const message = String(err?.message || err);
    if (/media manifest/i.test(message)) return { success: false, code: 'old', error: message };
    if (/conflict/i.test(message)) return { success: false, code: 'conflict', error: message };
    return { success: false, error: message };
  }
}

/**
 * Take files out of the study's image library (`refs`: libraryRef of each).
 * Run it inside the study's write queue. The list is saved first on a fresh
 * read; the stored objects are removed afterwards, only the study's own and
 * never one the published version still shows. A left-over object is
 * harmless: the library no longer lists it.
 * @returns {Promise<{ success: boolean, project?: object, error?: string, removed?: number }>}
 */
export async function deleteStudioMedia(projectId, refs = []) {
  const gone = [...new Set((refs || []).filter(Boolean))];
  if (!gone.length) return { success: true, removed: 0 };
  const saved = await writeStudioProject(projectId, (fresh) => ({
    fields: {
      preloadedImages: withoutFiles(fresh.preloadedImages, gone),
      preloadedAt: new Date().toISOString(),
    },
  }));
  if (!saved.success) return saved;
  if (!isStudioLocalMode() && isR2Configured()) {
    const release = await loadStudioRelease(projectId, saved.project);
    const keys = objectsToDelete(gone, saved.project, release);
    const prefix = projectR2Prefix(saved.project.userId, projectId);
    for (let i = 0; i < keys.length; i += 50) {
      // eslint-disable-next-line no-await-in-loop
      await deleteImagesFromR2(keys.slice(i, i + 50), { allowedPrefix: prefix }).catch(() => null);
    }
  }
  return { ...saved, removed: gone.length };
}

/**
 * Put library files into `folder` ('' = no folder). Nothing is copied or
 * renamed in storage: only where the library lists the files changes, so
 * links and collected answers stay valid. A folder the page reads is linked
 * to it in the same save, as on upload.
 * @returns {Promise<{ success: boolean, project?: object, error?: string, moved?: number }>}
 */
export async function moveStudioMedia(projectId, refs = [], folder = '') {
  let moved = 0;
  const saved = await writeStudioProject(projectId, (fresh, current) => {
    const next = moveFiles(fresh.preloadedImages, refs, folder, fresh);
    moved = next.moved;
    if (!next.moved) return null;
    return {
      fields: {
        preloadedImages: next.preloadedImages,
        preloadedAt: new Date().toISOString(),
        imageDatasetConfig: withFolder(fresh.imageDatasetConfig, folder),
      },
      config: linkUploadFolder(current, folder),
    };
  });
  return saved.success ? { ...saved, moved } : saved;
}

/** Add an empty folder to the library, to upload or move files into. */
export async function addStudioMediaFolder(projectId, folder) {
  return writeStudioProject(projectId, (fresh) => {
    const next = withFolder(fresh.imageDatasetConfig, folder);
    return next === (fresh.imageDatasetConfig || {}) || next === fresh.imageDatasetConfig ? null : { fields: { imageDatasetConfig: next } };
  });
}

/** Take a folder out of the library. Only an empty one: a folder that holds files is left alone. */
export async function removeStudioMediaFolder(projectId, folder) {
  let holdsFiles = false;
  const saved = await writeStudioProject(projectId, (fresh) => {
    holdsFiles = filesInFolder(libraryFiles(fresh), folder).length > 0;
    if (holdsFiles) return null;
    return { fields: { imageDatasetConfig: withoutFolder(fresh.imageDatasetConfig, folder) } };
  });
  if (saved.success && holdsFiles) return { success: false, error: 'The folder is not empty.' };
  return saved;
}
