import { validateSurveyConfig } from './designProtocol/validate';
import { normalizePublicSlug, publicSlugErrorCode, validatePublicSlug } from './publicSlug';
/**
 * Project management — Supabase-first, falls back to local Express server.
 *
 * Platform mode  (REACT_APP_SUPABASE_URL set):
 *   Projects stored in Supabase `projects` table (per-user via RLS).
 *
 * Self-hosted dev mode (no env vars):
 *   Projects stored on local file system via Express server on port 3001.
 *
 * Required Supabase SQL (run once in your project's SQL editor):
 * ─────────────────────────────────────────────────────────────────
 * CREATE TABLE projects (
 *   id           TEXT PRIMARY KEY,
 *   user_id      UUID REFERENCES auth.users(id) ON DELETE CASCADE,
 *   name         TEXT NOT NULL,
 *   description  TEXT DEFAULT '',
 *   survey_config        JSONB DEFAULT '{}',
 *   image_dataset_config JSONB DEFAULT '{}',
 *   preloaded_images     JSONB DEFAULT '[]',
 *   preloaded_at         TIMESTAMPTZ,
 *   preloaded_source     TEXT,
 *   template_id          TEXT,
 *   created_at   TIMESTAMPTZ DEFAULT now(),
 *   updated_at   TIMESTAMPTZ DEFAULT now()
 * );
 * ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
 * CREATE POLICY "Users manage their own projects" ON projects
 *   FOR ALL USING (auth.uid() = user_id)
 *   WITH CHECK (auth.uid() = user_id);
 * ─────────────────────────────────────────────────────────────────
 */

import { supabase } from './supabase';
import { recordUserStep } from './userSteps';
import { listCollaboratorProjectIds, mergeAccessibleProjects, projectInsertPayload, projectUpdatePayload } from './projectCollaborators';
import { saveSurveyConfig, loadSurveyConfig, deleteSurveyConfig } from './surveyStorage';
import { readStoredOwnResponse, settingsForSave, stripOwnResponseSupabase } from './ownResponseSupabase';
import { getTemplateById } from './projectTemplates';
import { hydrateSkillContractSnapshots } from './skillContracts';
import { withCurrentMediaUrls } from './mediaHost';

const ACTIVE_PROJECT_KEY = 'active_project_id';
const isPlatformMode = () => !!supabase;

// ── Helpers ───────────────────────────────────────────────────────────────────

const generateProjectId = () =>
  'proj_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);

const createDefaultSurveyConfig = (title) => ({
  title,
  description: 'This survey helps us understand user preferences and opinions.',
  logo: '',
  logoPosition: 'right',
  showQuestionNumbers: 'off',
  showProgressBar: 'top',
  locale: 'en',
  progressBarType: 'questions',
  autoGrowComment: true,
  showPreviewBeforeComplete: 'showAllQuestions',
  includeResearcherPractice: true,
  excludeFlaggedFromAnalysis: false,
  pages: [
    {
      name: 'page1',
      title: 'Survey Questions',
      description: 'Please answer the following questions.',
      elements: [],
    },
  ],
});

async function getCurrentUserId() {
  if (!supabase) return null;
  // The signed-in session is kept in the browser: reading it costs no request.
  // (getUser() asks the auth server every time, one more wait before every
  // list and save.) The database checks the token on each query anyway.
  try {
    const { data } = await supabase.auth.getSession();
    if (data?.session?.user?.id) return data.session.user.id;
  } catch {
    // fall through to the server check
  }
  const { data: { user } } = await supabase.auth.getUser();
  return user?.id || null;
}

// ── Supabase helpers ──────────────────────────────────────────────────────────

function buildProjectMetadata(project, existingMeta = {}) {
  const base = (existingMeta && typeof existingMeta === 'object') ? { ...existingMeta } : {};
  const assign = (key, value) => {
    if (value === undefined) return;
    if (Array.isArray(value)) {
      const cleaned = value.map((t) => String(t || '').trim()).filter(Boolean);
      if (cleaned.length) base[key] = cleaned;
      else delete base[key];
      return;
    }
    const s = String(value || '').trim();
    if (s) base[key] = s;
    else delete base[key];
  };
  assign('author', project.author ?? project.metadata?.author);
  assign('year', project.year ?? project.metadata?.year);
  assign('category', project.category ?? project.metadata?.category);
  assign('website', project.website ?? project.metadata?.website);
  assign('huggingfaceDataset', project.huggingfaceDataset ?? project.metadata?.huggingfaceDataset);
  if (project.tags !== undefined || project.metadata?.tags !== undefined) {
    assign('tags', project.tags !== undefined ? project.tags : project.metadata.tags);
  }
  return base;
}

async function sbSaveProject(project, surveyConfig, { writer = null } = {}) {
  const userId = await getCurrentUserId();
  const now = new Date().toISOString();
  const config = stripOwnResponseSupabase(surveyConfig || {});
  // Legacy projects stay live on save. The release trigger protects managed
  // survey_config; participant reads always use get_survey_project.
  // Update never sends user_id, so a collaborator cannot take ownership.
  // A missing row is an insert owned by the signed-in user.
  const patch = projectUpdatePayload({
    name: project.name,
    description: project.description || '',
    surveyConfig: config,
    imageDatasetConfig: project.imageDatasetConfig || {},
    preloadedImages: project.preloadedImages || [],
    preloadedAt: project.preloadedAt || null,
    preloadedSource: project.preloadedSource || null,
    templateId: project.templateId || null,
    metadata: buildProjectMetadata(project, project.metadata || {}),
    writer: writer || { source: 'human', at: now },
    now,
  });
  const { data, error } = await supabase
    .from('projects')
    .update(patch)
    .eq('id', project.id)
    .select('id,draft_updated_at');
  if (error) throw error;
  if (Array.isArray(data) && data.length) {
    return { draftUpdatedAt: data[0].draft_updated_at || now };
  }
  const { error: insertError } = await supabase
    .from('projects')
    .insert(projectInsertPayload(patch, { id: project.id, userId }));
  if (insertError) throw insertError;
  return { draftUpdatedAt: now };
}

async function sbLoadProject(projectId) {
  // First try a direct table read — succeeds for project owners and admins
  // under the strict RLS policies (auth.uid() = user_id, or admins.user_id).
  const { data, error } = await supabase
    .from('projects')
    .select('*')
    .eq('id', projectId)
    .maybeSingle();
  if (!error && data) {
    const project = rowToProject(data);
    const live = withCurrentMediaUrls(data);
    // The live version rides along with the full row, so Studio need not read
    // the same columns again (getProjectReleaseState). Not enumerable: copies
    // and saves of the project never carry it.
    if ('survey_config_published' in data) {
      Object.defineProperty(project, '_releaseState', {
        value: {
          release_managed: data.release_managed,
          survey_config_published: live.survey_config_published,
          published_media: live.published_media,
        },
        enumerable: false,
      });
    }
    return project;
  }

  // Fallback: anonymous (survey participant) or authenticated-but-not-owner
  // users get the project through a SECURITY DEFINER RPC that only exposes
  // the columns needed to render the survey (no user_id, no timestamps,
  // no per-row metadata that would leak ownership).
  const { data: rpcRows, error: rpcError } = await supabase.rpc(
    'get_survey_project',
    { p_id: projectId }
  );
  if (rpcError || !rpcRows || rpcRows.length === 0) return null;
  return rowToProject(rpcRows[0]);
}

// The project lists (Studio, the classic sidebar, the collecting-survey count)
// only show names, dates and status. Reading every column of every project
// (both survey configs, the SP-Scheme page HTML, media lists, metadata with
// saved analyses and backups) made an account with ~170 projects download tens
// of MB on every load. List rows carry these columns only and `_summary: true`;
// getProjectById() still returns the whole project when one is opened.
const PROJECT_LIST_COLUMNS = [
  'id', 'user_id', 'name', 'description', 'created_at', 'updated_at', 'template_id',
  'public_slug', 'draft_updated_at', 'published_at', 'published_version', 'release_managed',
  'last_writer', 'preloaded_at', 'preloaded_source',
  'meta_author:metadata->>author', 'meta_year:metadata->>year', 'meta_category:metadata->>category',
  'meta_tags:metadata->tags', 'meta_website:metadata->>website',
  'meta_dataset:metadata->>huggingfaceDataset',
].join(',');

// Rows whose current config holds at least one question; asked in the
// database (as HAS_PAGE_FILTER below), so the questions are never sent. The
// list only shows whether a study is empty; sending every project's pages
// made the list of a 420-project account 3.4 MB instead of 0.3 MB.
// Looks at the first HAS_QUESTIONS_PAGE_SPAN pages for one with a question.
const HAS_QUESTIONS_PAGE_SPAN = 12;
const pagesWithQuestion = (column) => Array.from(
  { length: HAS_QUESTIONS_PAGE_SPAN },
  (_, i) => `${column}->pages->${i}->elements->>0.not.is.null`,
).join(',');
const HAS_QUESTIONS_FILTER = `${pagesWithQuestion('survey_config_draft')},`
  + `and(survey_config_draft.is.null,or(${pagesWithQuestion('survey_config')}))`;

/** Stands for a list row's questions, which the project list does not carry. */
const SUMMARY_QUESTION = { name: '(not loaded in the project list)' };

// Rows whose current config holds an SP-Scheme page; the filter runs in the
// database, so the page HTML itself is never sent.
const HAS_PAGE_FILTER = 'survey_config_draft->spSite->>html.not.is.null,'
  + 'and(survey_config_draft.is.null,survey_config->spSite->>html.not.is.null)';

/** Marks a list row's config as having an SP-Scheme page without carrying it. */
export const SUMMARY_PAGE_HTML = '(not loaded in the project list)';

export function summaryRowToProject(row, hasPage = false, hasQuestions = false) {
  const tags = Array.isArray(row.meta_tags) ? row.meta_tags : [];
  const metadata = {};
  [['author', row.meta_author], ['year', row.meta_year], ['category', row.meta_category],
    ['website', row.meta_website], ['huggingfaceDataset', row.meta_dataset]]
    .forEach(([key, value]) => { if (value != null && value !== '') metadata[key] = value; });
  if (tags.length) metadata.tags = tags;
  const config = { pages: hasQuestions ? [{ elements: [SUMMARY_QUESTION] }] : [] };
  if (hasPage) config.spSite = { html: SUMMARY_PAGE_HTML };
  return {
    ...rowToProject({ ...row, metadata, survey_config_draft: config, survey_config: null }),
    _summary: true,
  };
}

async function sbListProjectRows(userId, ids = null) {
  const scope = (query) => (ids ? query.in('id', ids) : query.eq('user_id', userId));
  const [rows, pages, questions] = await Promise.all([
    scope(supabase.from('projects').select(PROJECT_LIST_COLUMNS)).order('updated_at', { ascending: false }),
    scope(supabase.from('projects').select('id')).or(HAS_PAGE_FILTER),
    scope(supabase.from('projects').select('id')).or(HAS_QUESTIONS_FILTER),
  ]);
  if (!rows.error && !pages.error && !questions.error) {
    const withPage = new Set((pages.data || []).map((r) => r.id));
    const withQuestions = new Set((questions.data || []).map((r) => r.id));
    return (rows.data || []).map((row) => summaryRowToProject(row, withPage.has(row.id), withQuestions.has(row.id)));
  }
  // A database without one of these columns still lists projects the old way.
  console.warn('Project list: light query failed, reading full rows.', rows.error || pages.error || questions.error);
  const full = await scope(supabase.from('projects').select('*')).order('updated_at', { ascending: false });
  if (full.error) throw full.error;
  return (full.data || []).map(rowToProject);
}

async function sbListProjects() {
  // Always scope the regular project list to the currently signed-in user,
  // even for admins. Admins who want to see everyone's projects use the
  // dedicated AdminDashboard → Project Overview tab (listAllProjects()).
  const userId = await getCurrentUserId();
  if (!userId) return [];
  // Admins can select every project. Keep the owner filter, then add only the
  // rows this user was invited to. Both lists are asked for at the same time.
  const sharedPromise = listCollaboratorProjectIds(userId)
    .then((ids) => (ids.length ? sbListProjectRows(userId, ids) : []))
    .catch(() => []);
  let owned;
  try {
    owned = await sbListProjectRows(userId);
  } catch {
    return [];
  }
  const shared = await sharedPromise;
  return mergeAccessibleProjects(owned, shared);
}

async function sbDeleteProject(projectId) {
  const { error } = await supabase.from('projects').delete().eq('id', projectId);
  if (error) throw error;
}

function rowToProject(storedRow) {
  // Media stored with the platform's first media address is read with the current one.
  const row = withCurrentMediaUrls(storedRow);
  // Owner/editor views use the draft; participant RPC payloads contain only the live config.
  const latest = row.survey_config_draft ?? row.survey_config ?? {};
  const draftUpdatedAt = row.draft_updated_at || row.updated_at || null;
  const meta = (row.metadata && typeof row.metadata === 'object') ? row.metadata : {};
  return {
    id: row.id,
    userId: row.user_id || null,
    name: row.name,
    description: row.description || '',
    // created_at / updated_at are absent on the survey-RPC payload; that's
    // fine — those callers (survey participants) never read these fields.
    createdAt: row.created_at || null,
    lastModified: row.updated_at || null,
    templateId: row.template_id || null,
    author: meta.author || '',
    year: meta.year || '',
    category: meta.category || '',
    tags: Array.isArray(meta.tags) ? meta.tags : [],
    website: meta.website || '',
    huggingfaceDataset: meta.huggingfaceDataset || '',
    metadata: meta,
    ownResponseSupabase: readStoredOwnResponse(row.own_response_supabase),
    publicSlug: row.public_slug || row.publicSlug || '',
    imageDatasetConfig: row.image_dataset_config || {},
    preloadedImages: row.preloaded_images || [],
    preloadedAt: row.preloaded_at || null,
    preloadedSource: row.preloaded_source || null,
    draftUpdatedAt,
    publishedAt: row.published_at || null,
    publishedVersion: row.published_version || 0,
    releaseManaged: !!row.release_managed,
    lastWriter: row.last_writer || null,
    _surveyConfig: latest,
  };
}

// ── Local server helpers ──────────────────────────────────────────────────────

async function localSaveProject(project, surveyConfig) {
  const res = await fetch('http://localhost:3001/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, surveyConfig }),
  });
  const result = await res.json();
  if (!result.success) throw new Error(result.error || 'Save failed');
}

async function localLoadProject(projectId) {
  const res = await fetch(`http://localhost:3001/api/projects/${projectId}`);
  const data = await res.json();
  if (!data.success || !data.project) return null;
  return data.project;
}

async function localListProjects() {
  const res = await fetch('http://localhost:3001/api/projects');
  const data = await res.json();
  return data.projects || [];
}

// ── Public API ────────────────────────────────────────────────────────────────

export const createProject = async (projectData) => {
  try {
    const projectId = generateProjectId();
    const now = new Date().toISOString();

    const project = {
      id: projectId,
      name: projectData.name,
      description: projectData.description || '',
      createdAt: now,
      lastModified: now,
      templateId: projectData.templateId || null,
      imageDatasetConfig: projectData.imageDatasetConfig || {
        enabled: true,
        huggingFaceToken: '',
        datasetName: '',
      },
      // Images are opt-in: template create leaves this empty until the user
      // imports via Image Dataset (or uploads). Callers may still pass an
      // explicit preloadedImages list when they intentionally want one.
      preloadedImages: Array.isArray(projectData.preloadedImages)
        ? projectData.preloadedImages
        : [],
      preloadedAt: projectData.preloadedAt || null,
      preloadedSource: projectData.preloadedSource || null,
    };

    let surveyConfig;
    if (projectData.surveyConfig) {
      surveyConfig = stripOwnResponseSupabase({ ...projectData.surveyConfig, title: projectData.name });
    } else if (projectData.templateId) {
      const template = getTemplateById(projectData.templateId);
      if (!template) throw new Error('Template not found');
      surveyConfig = stripOwnResponseSupabase({ ...template.config, title: projectData.name });
    } else {
      surveyConfig = createDefaultSurveyConfig(projectData.name);
    }
    surveyConfig = stripOwnResponseSupabase(surveyConfig);

    if (isPlatformMode()) {
      surveyConfig = stripOwnResponseSupabase(await hydrateSkillContractSnapshots(surveyConfig));
      await sbSaveProject(project, surveyConfig);
    } else {
      await saveSurveyConfig(projectId, surveyConfig);
      const { saveProjectToProjectsFolder } = await import('./fileSystemManager');
      const fileResult = await saveProjectToProjectsFolder(project, surveyConfig);
      if (!fileResult.success) throw new Error('Failed to create project file: ' + fileResult.error);
    }

    return { success: true, project, surveyConfig };
  } catch (error) {
    console.error('createProject:', error);
    return { success: false, error: error.message };
  }
};

export const duplicateProject = async (sourceProjectId, newName, sourceProject) => {
  try {
    let sourceConfig;
    if (isPlatformMode()) {
      const src = await sbLoadProject(sourceProjectId);
      sourceConfig = stripOwnResponseSupabase(src?._surveyConfig || {});
    } else {
      sourceConfig = await loadSurveyConfig(sourceProjectId);
      if (sourceConfig) sourceConfig = stripOwnResponseSupabase(sourceConfig);
    }
    if (!sourceConfig) throw new Error('Source project not found');

    const result = await createProject({
      name: newName,
      description: `Copy of ${sourceProject?.name || 'Unknown Project'}`,
      surveyConfig: { ...sourceConfig, title: newName },
      imageDatasetConfig: sourceProject?.imageDatasetConfig || {},
    });

    return result;
  } catch (error) {
    console.error('duplicateProject:', error);
    return { success: false, error: error.message };
  }
};

export const createProjectFromTemplate = async (templateId, projectName) => {
  try {
    const template = getTemplateById(templateId);
    if (!template) throw new Error('Template not found');
    return await createProject({
      name: projectName,
      description: `Based on ${template.name}`,
      templateId,
    });
  } catch (error) {
    console.error('createProjectFromTemplate:', error);
    return { success: false, error: error.message };
  }
};

export const deleteProject = async (projectId) => {
  try {
    if (isPlatformMode()) {
      await sbDeleteProject(projectId);
    } else {
      await deleteSurveyConfig(projectId);
    }
    const activeProjectId = getActiveProjectId();
    if (activeProjectId === projectId) {
      sessionStorage.removeItem(ACTIVE_PROJECT_KEY);
    }
    return { success: true };
  } catch (error) {
    console.error('deleteProject:', error);
    return { success: false, error: error.message };
  }
};

export async function saveOwnResponseSupabase(projectId, settings) {
  const decided = settingsForSave(settings);
  if (!decided.ok) return { success: false, error: decided.error };
  if (!supabase) return { success: false, error: 'hosted-only' };
  const { error } = await supabase.from('projects').update({
    own_response_supabase: decided.value,
    updated_at: new Date().toISOString(),
  }).eq('id', projectId);
  if (error) {
    const message = String(error.message || '');
    const missing = error.code === 'PGRST204'
      || /own_response_supabase/i.test(message)
      || /schema cache/i.test(message);
    return { success: false, error: missing ? 'missing-column' : message };
  }
  return { success: true, ownResponseSupabase: readStoredOwnResponse(decided.value) };
}

export const updateProject = async (projectId, updates) => {
  try {
    if (isPlatformMode()) {
      const existing = await sbLoadProject(projectId);
      if (!existing) throw new Error('Project not found');
      const merged = {
        ...existing,
        ...updates,
        id: projectId,
        lastModified: new Date().toISOString(),
        metadata: buildProjectMetadata(
          { ...existing, ...updates },
          existing.metadata || {},
        ),
      };
      await sbSaveProject(merged, merged._surveyConfig || {});
      return { success: true, project: merged };
    } else {
      const res = await fetch(`http://localhost:3001/api/projects/${projectId}`);
      const data = await res.json();
      if (!data.success || !data.project) throw new Error('Project not found');
      const updatedProject = { ...data.project, ...updates, id: projectId, lastModified: new Date().toISOString() };
      await localSaveProject(updatedProject, data.surveyConfig);
      return { success: true, project: updatedProject };
    }
  } catch (error) {
    console.error('updateProject:', error);
    return { success: false, error: error.message };
  }
};

export const getUserProjects = async () => {
  try {
    if (isPlatformMode()) return await sbListProjects();
    return await localListProjects();
  } catch (error) {
    console.error('getUserProjects:', error);
    return [];
  }
};

/**
 * The rows the "surveys collecting" count needs: this account's own projects
 * with their owner and release stamps only. The full list (getUserProjects)
 * also carries every project's pages, megabytes for a big account, and the
 * count re-reads it every minute and on every project switch.
 */
export const getCollectingSurveyRows = async () => {
  if (!isPlatformMode()) return getUserProjects();
  try {
    const userId = await getCurrentUserId();
    if (!userId) return [];
    const { data, error } = await supabase
      .from('projects')
      .select('id,user_id,published_version,published_at')
      .eq('user_id', userId);
    if (error) throw error;
    return (data || []).map((row) => ({
      id: row.id,
      userId: row.user_id,
      publishedVersion: row.published_version || 0,
      publishedAt: row.published_at || null,
    }));
  } catch (error) {
    console.error('getCollectingSurveyRows:', error);
    return [];
  }
};

/**
 * A list row (`_summary`) holds no configs or media lists; anything that copies
 * or saves a project needs the whole row. Returns null when it cannot be read.
 */
export const getFullProject = async (project) => {
  if (!project || !project._summary) return project || null;
  const full = await getProjectById(project.id);
  return full ? { ...full, accessRole: project.accessRole || full.accessRole } : null;
};

export const getProjectById = async (projectId) => {
  try {
    if (isPlatformMode()) return await sbLoadProject(projectId);
    return await localLoadProject(projectId);
  } catch (error) {
    console.error('getProjectById:', error);
    return null;
  }
};

/**
 * Cheap change check for the editor's remote-draft poll: returns the draft
 * timestamp without downloading the survey config and media list. Returns
 * undefined when it can't tell (callers then load the full project).
 */
export const getProjectDraftStamp = async (projectId) => {
  if (!isPlatformMode()) return undefined;
  try {
    const { data, error } = await supabase
      .from('projects')
      .select('draft_updated_at,updated_at')
      .eq('id', projectId)
      .maybeSingle();
    if (error || !data) return undefined;
    return data.draft_updated_at || data.updated_at || null;
  } catch {
    return undefined;
  }
};

// The participant link must use the released view even when the owner is signed in.
export const getParticipantProject = async (projectId) => {
  if (!isPlatformMode()) return localLoadProject(projectId);
  const { data, error } = await supabase.rpc('get_survey_project', { p_id: projectId });
  if (error) throw error;
  if (!data?.[0]) throw new Error('Survey not found');
  return rowToProject(data[0]);
};

async function localProjectsForSlugCheck() {
  try {
    const res = await fetch('http://localhost:3001/api/projects');
    const data = await res.json();
    const files = Array.isArray(data.files) ? data.files : [];
    const projects = [];
    for (const file of files) {
      const id = String(file || '').replace(/\.json$/, '');
      if (!id) continue;
      const project = await localLoadProject(id);
      if (project) projects.push(project);
    }
    return projects;
  } catch {
    return [];
  }
}

export { publicSlugErrorCode };

export async function resolveSurveySlug(rawSlug) {
  const check = validatePublicSlug(rawSlug);
  if (!check.ok || !check.slug) return null;
  if (!isPlatformMode()) {
    const projects = await localProjectsForSlugCheck();
    return projects.find((project) => normalizePublicSlug(project.publicSlug) === check.slug)?.id || null;
  }
  const { data, error } = await supabase.rpc('resolve_survey_slug', { p_slug: check.slug });
  if (error) throw error;
  return data || null;
}

export async function setProjectPublicSlug(projectId, rawSlug) {
  const check = validatePublicSlug(rawSlug);
  if (!check.ok) return { success: false, code: check.code, error: check.code };
  if (!isPlatformMode()) {
    if (check.slug) {
      const projects = await localProjectsForSlugCheck();
      const taken = projects.some((project) => (
        project.id !== projectId && normalizePublicSlug(project.publicSlug) === check.slug
      ));
      if (taken) return { success: false, code: 'taken', error: 'slug_taken' };
    }
    const saved = await updateProject(projectId, { publicSlug: check.slug });
    if (!saved.success) return { success: false, code: 'unknown', error: saved.error || 'save failed' };
    return { success: true, publicSlug: check.slug || null };
  }
  const { data, error } = await supabase.rpc('set_project_public_slug', {
    p_project_id: projectId,
    p_slug: check.slug,
  });
  if (error) {
    const code = publicSlugErrorCode(error);
    return { success: false, code, error: error.message || code };
  }
  const publicSlug = data?.publicSlug ?? data?.publicslug ?? null;
  return { success: true, publicSlug: publicSlug || null };
}

export async function getProjectReleaseState(projectId) {
  if (!isPlatformMode()) throw new Error('Version management requires a Supabase project.');
  const { data, error } = await supabase.from('projects')
    .select('release_managed,published_version,published_at,draft_updated_at,survey_config_draft,survey_config_published,published_media,preloaded_images,image_dataset_config')
    .eq('id', projectId).single();
  if (error) throw error;
  return data;
}

export async function getProjectReleaseVersions(projectId, offset = 0) {
  const { data, error } = await supabase.from('project_config_versions')
    .select('version,published_at,change_summary,config,media_snapshot')
    .eq('project_id', projectId).order('version', { ascending: false }).range(offset, offset + 19);
  if (error) throw error;
  return data || [];
}

export async function releaseProjectVersion(projectId, expectedDraftUpdatedAt, { summary = '', restoreVersion = null } = {}) {
  const { data, error } = await supabase.rpc('release_project_version', {
    p_project_id: projectId, p_expected_draft_updated_at: expectedDraftUpdatedAt,
    p_summary: summary, p_restore_version: restoreVersion,
  });
  if (error) throw error;
  return data;
}

export const saveProjectFull = async (project, surveyConfig, options = {}) => {
  try {
    const validation = validateSurveyConfig(surveyConfig);
    if (!validation.valid) throw new Error(validation.errors.map((e) => `${e.path}: ${e.message}`).join(' '));
    const frozenConfig = stripOwnResponseSupabase(isPlatformMode()
      ? await hydrateSkillContractSnapshots(surveyConfig)
      : surveyConfig);
    if (isPlatformMode()) {
      const meta = await sbSaveProject(project, frozenConfig, {
        writer: options.writer || { source: 'human' },
      });
      return { success: true, ...meta };
    }
    await localSaveProject(project, frozenConfig);
    return { success: true, draftUpdatedAt: new Date().toISOString() };
  } catch (error) {
    console.error('saveProjectFull:', error);
    return { success: false, error: error.message };
  }
};

export const publishProjectConfig = async (projectId, summary = '') => {
  try {
    if (!isPlatformMode()) {
      return { success: false, error: 'Publish is only available in platform mode.' };
    }
    const { data, error } = await supabase.rpc('publish_project_config', {
      p_project_id: projectId,
      p_summary: summary || null,
    });
    if (error) throw error;
    recordUserStep('publish');
    return { success: true, ...(data || {}) };
  } catch (error) {
    console.error('publishProjectConfig:', error);
    return { success: false, error: error.message };
  }
};

export const listProjectVersions = async (projectId) => {
  try {
    if (!isPlatformMode()) return [];
    const { data, error } = await supabase
      .from('project_config_versions')
      .select('version, published_at, change_summary, published_by')
      .eq('project_id', projectId)
      .order('version', { ascending: false });
    if (error) throw error;
    return data || [];
  } catch (error) {
    console.error('listProjectVersions:', error);
    return [];
  }
};

export const rollbackProjectConfig = async (projectId, version) => {
  try {
    if (!isPlatformMode()) {
      return { success: false, error: 'Rollback is only available in platform mode.' };
    }
    const { data, error } = await supabase.rpc('rollback_project_config', {
      p_project_id: projectId,
      p_version: version,
    });
    if (error) throw error;
    return { success: true, ...(data || {}) };
  } catch (error) {
    console.error('rollbackProjectConfig:', error);
    return { success: false, error: error.message };
  }
};

export const saveProjectDraftOptimistic = async (
  projectId,
  surveyConfig,
  {
    expectedDraftUpdatedAt = null,
    writer = { source: 'human' },
    clientMutationId = null,
  } = {},
) => {
  try {
    if (!isPlatformMode()) {
      return saveProjectFull({ id: projectId }, surveyConfig, { writer });
    }
    const validation = validateSurveyConfig(surveyConfig);
    if (!validation.valid) throw new Error(validation.errors.map((e) => `${e.path}: ${e.message}`).join(' '));
    const frozenConfig = await hydrateSkillContractSnapshots(surveyConfig);
    const { data, error } = await supabase.rpc('save_project_draft', {
      p_project_id: projectId,
      p_survey_config: frozenConfig,
      p_expected_draft_updated_at: expectedDraftUpdatedAt,
      p_writer: writer,
      p_client_mutation_id: clientMutationId,
    });
    if (error) {
      if (String(error.message || '').includes('conflict')) {
        return { success: false, conflict: true, error: error.message };
      }
      if (/save_project_draft|gen_random_bytes|PGRST202|could not find the function|schema cache/i.test(String(error.message || ''))) {
        return {
          success: false,
          code: 'DRAFT_SAVE_RPC_MISSING',
          error: 'save_project_draft is not applied',
        };
      }
      throw error;
    }
    return { success: true, ...(data || {}) };
  } catch (error) {
    console.error('saveProjectDraftOptimistic:', error);
    return { success: false, error: error.message };
  }
};

async function saveProjectDraftDirect(projectId, surveyConfig, {
  expectedDraftUpdatedAt = null,
  writer = { source: 'human' },
  clientMutationId = null,
} = {}) {
  const now = new Date().toISOString();
  const revisionId = clientMutationId || `rev_${now.replace(/[^0-9]/g, '').slice(-16)}`;
  let query = supabase.from('projects')
    .update({
      survey_config: surveyConfig,
      survey_config_draft: surveyConfig,
      draft_updated_at: now,
      updated_at: now,
      revision_id: revisionId,
      last_writer: { ...(writer || {}), at: now },
    })
    .eq('id', projectId);
  if (expectedDraftUpdatedAt) {
    query = query.eq('draft_updated_at', expectedDraftUpdatedAt);
  }
  const { data, error } = await query.select('id,draft_updated_at');
  if (error) return { success: false, error: error.message };
  if (!Array.isArray(data) || !data.length) {
    return { success: false, conflict: true, error: 'conflict: draft changed' };
  }
  return { success: true, draftUpdatedAt: data[0].draft_updated_at || now, revisionId };
}

export const loadSurveyConfigForProject = async (projectId) => {
  try {
    if (isPlatformMode()) {
      const project = await sbLoadProject(projectId);
      return project?._surveyConfig || null;
    }
    return await loadSurveyConfig(projectId);
  } catch (error) {
    console.error('loadSurveyConfigForProject:', error);
    return null;
  }
};

export const setActiveProject = (projectId) => {
  sessionStorage.setItem(ACTIVE_PROJECT_KEY, projectId);
};

export const getActiveProjectId = () => sessionStorage.getItem(ACTIVE_PROJECT_KEY);

export const clearActiveProject = () => {
  sessionStorage.removeItem(ACTIVE_PROJECT_KEY);
};

export const getActiveProject = async () => {
  const activeId = getActiveProjectId();
  return activeId ? await getProjectById(activeId) : null;
};

export const migrateExistingConfig = async () => null;
