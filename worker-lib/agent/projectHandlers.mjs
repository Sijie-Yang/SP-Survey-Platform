/**
 * Authenticated Agent project CRUD (draft/publish) for Worker + Express.
 */

import { supabaseRest, rpc } from '../supabaseUserClient.mjs';
import {
  applyOperations,
  buildProjectUrls,
  createDefaultSurveyConfig,
  findSecretFields,
  isSafeProjectId,
  postProcessAiConfig,
  restoreStoredSecrets,
  sanitizeForAgent,
  validateSurveyConfig,
  DESIGN_CAPABILITIES,
} from '../designProtocol.mjs';
import { normalizeProjectMetadata, metadataFromRow, projectCardFromRow } from './projectMeta.mjs';
import { deleteOwnedProject } from './projectLifecycle.mjs';
import { hydrateSkillContracts } from './skillContracts.mjs';
import { keepStoredSiteHtml } from './siteDraft.mjs';
import {
  MAX_IMPORT_MEDIA_FILES,
  MAX_STAGED_BYTES,
  MAX_UNZIPPED_BYTES,
  spSchemeWorkflow,
  SP_SCHEME_WORKFLOW_SUMMARY,
} from './spSchemeWorkflow.mjs';
import { checkPublishMedia } from '../../src/lib/publishMediaCheck.mjs';
import { publicSlugErrorCode, validatePublicSlug } from '../../src/lib/publicSlug.js';

function originFromRequest(request, env) {
  return env.APP_URL
    || request.headers.get('Origin')
    || new URL(request.url).origin;
}

function isMissingDraftSaveRpc(error) {
  return /save_project_draft|gen_random_bytes|PGRST202|could not find the function|schema cache/i.test(String(error?.message || error || ''));
}

function generateProjectId() {
  const rand = crypto.getRandomValues(new Uint8Array(5));
  const hex = Array.from(rand, (b) => b.toString(16).padStart(2, '0')).join('');
  return `proj_${Date.now()}_${hex}`;
}

async function loadOwnedProject(env, accessToken, projectId, ownerUserId = null) {
  if (!isSafeProjectId(projectId)) {
    throw Object.assign(new Error('Invalid project id'), { status: 400, code: 'INVALID_PROJECT_ID' });
  }
  const rows = await supabaseRest(env, {
    path: '/rest/v1/projects',
    accessToken,
    serviceRole: Boolean(ownerUserId),
    query: `?id=eq.${encodeURIComponent(projectId)}`
      + (ownerUserId ? `&user_id=eq.${encodeURIComponent(ownerUserId)}` : '')
      + '&select=*',
  });
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) {
    throw Object.assign(new Error('Project not found'), { status: 404, code: 'PROJECT_NOT_FOUND' });
  }
  return row;
}

function draftConfig(row) {
  return row.survey_config_draft ?? row.survey_config ?? {};
}

/**
 * Whether two draft stamps name the same time. The database compares exactly;
 * this is the early check, so text forms of one time ("…Z" / "…+00:00") match.
 */
export function sameDraftStamp(a, b) {
  if (a == null || b == null) return false;
  if (String(a) === String(b)) return true;
  const ta = Date.parse(String(a));
  const tb = Date.parse(String(b));
  return Number.isFinite(ta) && Number.isFinite(tb) && ta === tb;
}

/** PostgREST filters `&col=eq.value` (or `is.null`) for each guard. */
export function guardQuery(guards = {}) {
  return Object.entries(guards || {})
    .map(([col, value]) => (value == null ? `&${col}=is.null` : `&${col}=eq.${encodeURIComponent(value)}`))
    .join('');
}

export async function handleAgentDiscovery(request, env) {
  return {
    success: true,
    name: 'SP-Survey Platform Agent API',
    // The SP-Scheme flow comes first: page → import → publish → link → data.
    spSchemeWorkflow: spSchemeWorkflow(),
    workflow: `${SP_SCHEME_WORKFLOW_SUMMARY} Classic per-question editing: call survey_capabilities (image/media/skillquestion guides), then get draft, edit with apply_operations, validate, then explicitly publish for version-managed projects and share the participant URL. Prefer image*/media*/preset skillquestion for visual studies. Media: import from template or use project/preview library — never AI-generate uploads. Use survey_delete_project / survey_update_project for owned-project CRUD.`,
    capabilities: DESIGN_CAPABILITIES,
    endpoints: {
      mcp: 'POST /mcp (tools: sp_scheme_spec, sp_scheme_upload_url, sp_scheme_import, survey_publish, survey_download_url, …)',
      mcpUpload: `PUT /api/mcp/upload/:token (signed link from sp_scheme_upload_url; raw zip or html body with Content-Length, max ${MAX_STAGED_BYTES / 1048576} MB; a zip expands to at most ${MAX_UNZIPPED_BYTES / 1048576} MB with at most ${MAX_IMPORT_MEDIA_FILES} media files)`,
      mcpDownload: 'GET /api/mcp/download/:token (signed link from survey_download_url, owner only; returns a ZIP; HEAD checks it without building it)',
      credentialsStatus: 'GET /api/agent/credentials/status',
      storeCredentials: 'POST /api/agent/credentials/openai',
      listProjects: 'GET /api/agent/projects',
      createProject: 'POST /api/agent/projects',
      updateProject: 'PATCH /api/agent/projects/:id',
      deleteProject: 'DELETE /api/agent/projects/:id',
      duplicateProject: 'POST /api/agent/projects/:id/duplicate',
      exportProject: 'GET /api/agent/projects/:id/export',
      importProject: 'POST /api/agent/projects/import',
      listTemplates: 'GET /api/agent/templates',
      getTemplate: 'GET /api/agent/templates/:id',
      createFromTemplate: 'POST /api/agent/projects/from-template',
      saveAsTemplate: 'POST /api/agent/projects/:id/save-as-template',
      applyMainPage: 'POST /api/agent/projects/:id/main-page',
      listMedia: 'GET /api/agent/projects/:id/media',
      importMediaFromTemplate: 'POST /api/agent/projects/:id/media/import-template',
      deleteMedia: 'DELETE /api/agent/projects/:id/media',
      uploadMedia: 'POST /api/agent/projects/:id/media/upload',
      getMediaDataset: 'GET /api/agent/projects/:id/media-dataset',
      updateMediaDataset: 'PATCH /api/agent/projects/:id/media-dataset',
      listSkills: 'GET /api/agent/skills',
      getSkill: 'GET /api/agent/skills/:id',
      saveSkill: 'POST /api/agent/skills',
      listResponses: 'GET /api/agent/projects/:id/responses',
      exportResponses: 'GET /api/agent/projects/:id/responses/export',
      resultsSummary: 'GET /api/agent/projects/:id/results/summary',
      deleteResponse: 'DELETE /api/agent/projects/:id/responses',
      getDraft: 'GET /api/agent/projects/:id/draft',
      saveDraft: 'PUT /api/agent/projects/:id/draft',
      applyOps: 'POST /api/agent/projects/:id/operations',
      publish: 'POST /api/agent/projects/:id/publish',
      versions: 'GET /api/agent/projects/:id/versions',
      rollback: 'POST /api/agent/projects/:id/rollback',
      validate: 'POST /api/agent/projects/:id/validate',
      previewUrls: 'GET /api/agent/projects/:id/preview-url',
      chat: 'POST /api/agent/chat',
    },
  };
}

export async function listProjects(env, accessToken) {
  const rows = await supabaseRest(env, {
    path: '/rest/v1/projects',
    accessToken,
    query: '?select=id,name,description,metadata,updated_at,draft_updated_at,published_at,published_version,last_writer,template_id&order=updated_at.desc',
  });
  return {
    success: true,
    projects: (rows || []).map((row) => ({
      ...sanitizeForAgent(projectCardFromRow(row)),
      updatedAt: row.updated_at,
      lastWriter: row.last_writer || null,
    })),
  };
}

export async function createProject(env, accessToken, userId, body, request) {
  const secretFields = findSecretFields(body);
  if (secretFields.length) {
    throw Object.assign(new Error('Do not send credentials through the agent API.'), {
      status: 400,
      details: { secretFields },
    });
  }
  const name = String(body?.name || '').trim().slice(0, 160);
  if (!name) throw Object.assign(new Error('Project name is required.'), { status: 400 });

  const description = String(body?.description || '').trim();
  const surveyConfig = await hydrateSkillContracts(
    env,
    postProcessAiConfig(body?.surveyConfig || createDefaultSurveyConfig(name, description)),
    userId,
  );
  const validation = validateSurveyConfig(surveyConfig);
  if (!validation.valid) {
    throw Object.assign(new Error('Survey validation failed.'), { status: 400, validation });
  }

  const id = generateProjectId();
  const now = new Date().toISOString();
  const metadata = normalizeProjectMetadata(body, {});
  const row = {
    id,
    user_id: userId,
    name,
    description,
    // Save = live: share / preview / view-live follow this config immediately.
    survey_config: surveyConfig,
    survey_config_draft: surveyConfig,
    draft_updated_at: now,
    metadata,
    image_dataset_config: { enabled: true },
    last_writer: { source: 'codex', at: now },
    updated_at: now,
  };

  await supabaseRest(env, {
    path: '/rest/v1/projects',
    method: 'POST',
    accessToken,
    serviceRole: Boolean(userId && !accessToken),
    body: row,
    prefer: 'return=representation',
  });

  return {
    success: true,
    project: sanitizeForAgent(projectCardFromRow(row)),
    surveyConfig: sanitizeForAgent(surveyConfig),
    draftUpdatedAt: now,
    validation,
    urls: buildProjectUrls(id, originFromRequest(request, env)),
  };
}

export async function getDraft(env, accessToken, projectId, request, ownerUserId = null) {
  const row = await loadOwnedProject(env, accessToken, projectId, ownerUserId);
  const surveyConfig = draftConfig(row);
  return {
    success: true,
    // publicSlug: the name of the study's short link (/s/name), '' when it has none.
    project: { ...sanitizeForAgent(projectCardFromRow(row)), publicSlug: row.public_slug || '' },
    surveyConfig: sanitizeForAgent(surveyConfig),
    draftUpdatedAt: row.draft_updated_at || row.updated_at,
    publishedVersion: row.published_version || 0,
    publishedAt: row.published_at,
    lastWriter: row.last_writer || null,
    validation: validateSurveyConfig(surveyConfig),
    urls: buildProjectUrls(projectId, originFromRequest(request, env), row),
  };
}

/** Update owned project name/description/metadata. */
export async function updateProjectMeta(env, accessToken, projectId, body, userId = null) {
  const existing = await loadOwnedProject(env, accessToken, projectId, userId);
  const patch = {};
  if (body?.name != null) {
    const name = String(body.name || '').trim().slice(0, 160);
    if (!name) throw Object.assign(new Error('Project name cannot be empty.'), { status: 400 });
    patch.name = name;
  }
  if (body?.description != null) {
    patch.description = String(body.description || '').trim();
  }
  const metaKeys = ['author', 'year', 'category', 'tags', 'website', 'huggingfaceDataset', 'metadata'];
  const touchesMeta = metaKeys.some((k) => body?.[k] !== undefined);
  if (touchesMeta) {
    patch.metadata = normalizeProjectMetadata(body, { ...(existing?.metadata || {}), ...metadataFromRow(existing) });
  }
  if (!Object.keys(patch).length) {
    throw Object.assign(new Error('Provide name, description, and/or metadata fields to update.'), { status: 400 });
  }
  patch.updated_at = new Date().toISOString();
  const rows = await supabaseRest(env, {
    path: '/rest/v1/projects',
    method: 'PATCH',
    accessToken,
    serviceRole: Boolean(userId),
    query: userId
      ? `?id=eq.${encodeURIComponent(projectId)}&user_id=eq.${encodeURIComponent(userId)}`
      : `?id=eq.${encodeURIComponent(projectId)}`,
    body: patch,
    prefer: 'return=representation',
  });
  const row = Array.isArray(rows) ? rows[0] : { ...existing, ...patch, id: projectId };
  return {
    success: true,
    project: sanitizeForAgent(projectCardFromRow(row)),
  };
}

/**
 * Set or clear the study's short link (/s/{slug}); '' clears it. Owner only, like the
 * set_project_public_slug function the Share window calls: with the researcher's own token that
 * function is used; a queued run (no token) writes the column for the owner's row. The name is
 * checked by the same rules either way (src/lib/publicSlug.js, and the table's own constraint).
 * Throws with `slugCode`: 'invalid' | 'reserved' | 'taken' | 'forbidden' | 'unavailable' | 'unknown'.
 */
export async function setProjectPublicSlug(env, accessToken, projectId, rawSlug, userId = null) {
  const check = validatePublicSlug(rawSlug);
  if (!check.ok) {
    throw Object.assign(new Error(`Short link name not usable (${check.code}).`), { status: 400, slugCode: check.code });
  }
  const slug = check.slug || null;
  try {
    if (!userId) {
      const data = await rpc(env, 'set_project_public_slug', { p_project_id: projectId, p_slug: slug || '' }, accessToken);
      return { success: true, publicSlug: data?.publicSlug ?? data?.publicslug ?? slug };
    }
    await loadOwnedProject(env, accessToken, projectId, userId);
    const rows = await supabaseRest(env, {
      path: '/rest/v1/projects',
      method: 'PATCH',
      serviceRole: true,
      query: `?id=eq.${encodeURIComponent(projectId)}&user_id=eq.${encodeURIComponent(userId)}`,
      body: { public_slug: slug, updated_at: new Date().toISOString() },
      prefer: 'return=representation',
    });
    if (Array.isArray(rows) && !rows.length) {
      throw Object.assign(new Error('not_owner'), { status: 403 });
    }
    return { success: true, publicSlug: slug };
  } catch (error) {
    if (error?.slugCode) throw error;
    if (error?.code === 'PROJECT_NOT_FOUND' || error?.code === 'INVALID_PROJECT_ID') throw error;
    const details = error?.details && typeof error.details === 'object' ? error.details : {};
    const slugCode = /public_slug/.test(`${error?.message || ''} ${details.message || ''}`) && /PGRST204|schema cache|column/i.test(`${details.code || ''} ${error?.message || ''}`)
      ? 'unavailable'
      : publicSlugErrorCode({ code: details.code, message: error?.message, details: details.details, hint: details.hint });
    throw Object.assign(error, { slugCode });
  }
}

/** Delete owned project (+ R2 prefix when configured). */
export async function deleteProject(env, accessToken, projectId, userId = null) {
  return deleteOwnedProject(env, {
    accessToken,
    userId,
    serviceRole: false,
  }, projectId);
}

/**
 * Save the draft. `options` is for server code only, never from a client:
 * - replacePage: the new config may carry a new spSite.html (sp_scheme_import)
 * - extraColumns: more columns written by the same PATCH (service path only)
 * - extraGuards: more `col = value` conditions on that PATCH
 */
export async function saveDraft(
  env,
  accessToken,
  projectId,
  body,
  writerSource = 'codex',
  ownerUserId = null,
  { replacePage = false, extraColumns = null, extraGuards = null } = {},
) {
  const secretFields = findSecretFields(body?.surveyConfig);
  if (secretFields.length) {
    throw Object.assign(new Error('Do not send credentials through the agent API.'), {
      status: 400,
      details: { secretFields },
    });
  }
  if (!body?.expectedDraftUpdatedAt) {
    throw Object.assign(new Error('expectedDraftUpdatedAt is required. Call survey_get_draft first.'), {
      status: 400,
      code: 'MISSING_EXPECTED_DRAFT_UPDATED_AT',
    });
  }
  if (extraColumns && !ownerUserId) {
    throw Object.assign(new Error('extraColumns needs the service path'), { status: 500 });
  }
  const row = await loadOwnedProject(env, accessToken, projectId, ownerUserId);
  // A stale draft is a conflict before anything else is checked.
  if (row.draft_updated_at && !sameDraftStamp(body.expectedDraftUpdatedAt, row.draft_updated_at)) {
    throw Object.assign(new Error('Project draft changed. Re-read before updating.'), {
      status: 409,
      code: 'CONFLICT',
      draftUpdatedAt: row.draft_updated_at,
    });
  }
  // A config read without its page HTML (survey_get_draft) keeps the stored page.
  const incoming = keepStoredSiteHtml(body?.surveyConfig, draftConfig(row), { replacePage });
  const surveyConfig = await hydrateSkillContracts(
    env,
    postProcessAiConfig(incoming),
    row.user_id,
  );
  const validation = validateSurveyConfig(surveyConfig);
  if (!validation.valid) {
    throw Object.assign(new Error('Survey validation failed.'), { status: 400, validation });
  }

  const merged = restoreStoredSecrets(surveyConfig, draftConfig(row));
  const saveDirect = async ({ serviceRole = false, ownerId = null } = {}) => {
    const now = new Date().toISOString();
    const revisionId = body?.clientMutationId || `rev_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const expected = body.expectedDraftUpdatedAt;
    const rows = await supabaseRest(env, {
      path: '/rest/v1/projects',
      method: 'PATCH',
      accessToken,
      serviceRole,
      query: `?id=eq.${encodeURIComponent(projectId)}`
        + (ownerId ? `&user_id=eq.${encodeURIComponent(ownerId)}` : '')
        + `&draft_updated_at=eq.${encodeURIComponent(expected)}`
        + guardQuery(extraGuards)
        + '&select=id',
      body: {
        ...(extraColumns || {}),
        survey_config: merged,
        survey_config_draft: merged,
        draft_updated_at: now,
        updated_at: now,
        revision_id: revisionId,
        last_writer: { source: writerSource, ...(body?.writer || {}), at: now },
      },
      prefer: 'return=representation',
    });
    if (!Array.isArray(rows) || !rows.length) {
      throw Object.assign(new Error('Project draft changed. Re-read before updating.'), {
        status: 409,
        code: 'CONFLICT',
        draftUpdatedAt: row.draft_updated_at,
      });
    }
    return {
      success: true,
      projectId,
      draftUpdatedAt: now,
      revisionId,
      validation,
      surveyConfig: sanitizeForAgent(merged),
    };
  };

  try {
    if (ownerUserId) {
      return saveDirect({ serviceRole: true, ownerId: ownerUserId });
    }
    const result = await rpc(env, 'save_project_draft', {
      p_project_id: projectId,
      p_survey_config: merged,
      p_expected_draft_updated_at: body.expectedDraftUpdatedAt,
      p_writer: { source: writerSource, ...(body?.writer || {}) },
      p_client_mutation_id: body?.clientMutationId || null,
    }, accessToken);
    return {
      success: true,
      projectId,
      draftUpdatedAt: result?.draftUpdatedAt || result?.draft_updated_at,
      revisionId: result?.revisionId || result?.revision_id,
      validation,
      surveyConfig: sanitizeForAgent(merged),
    };
  } catch (error) {
    if (isMissingDraftSaveRpc(error)) {
      throw Object.assign(new Error('save_project_draft is not applied'), {
        status: 503,
        code: 'DRAFT_SAVE_RPC_MISSING',
        cause: error,
      });
    }
    if (String(error.message || '').includes('conflict')) {
      throw Object.assign(new Error('Project draft changed. Re-read before updating.'), {
        status: 409,
        code: 'CONFLICT',
        draftUpdatedAt: row.draft_updated_at,
      });
    }
    throw error;
  }
}

export async function applyProjectOperations(
  env,
  accessToken,
  projectId,
  body,
  writerSource = 'codex',
  ownerUserId = null,
) {
  if (!body?.expectedDraftUpdatedAt) {
    throw Object.assign(new Error('expectedDraftUpdatedAt is required. Call survey_get_draft first.'), {
      status: 400,
      code: 'MISSING_EXPECTED_DRAFT_UPDATED_AT',
    });
  }
  const row = await loadOwnedProject(env, accessToken, projectId, ownerUserId);
  const current = draftConfig(row);
  let next;
  try {
    next = applyOperations(current, body?.operations || []);
    next.surveyConfig = postProcessAiConfig(next.surveyConfig);
    next.validation = validateSurveyConfig(next.surveyConfig, {
      baseline: current,
      mode: body?.assistantMode || 'agent',
      generateGoal: body?.generateGoal || null,
    });
  } catch (error) {
    throw Object.assign(new Error(error.message), { status: 400 });
  }
  if (!next.validation.valid) {
    const detail = (next.validation.errors || []).slice(0, 6)
      .map((item) => item.message || item.path || String(item))
      .join('; ');
    throw Object.assign(new Error(
      detail
        ? `Survey validation failed after operations: ${detail}`
        : 'Survey validation failed after operations.',
    ), {
      status: 400,
      validation: next.validation,
    });
  }
  const saved = await saveDraft(env, accessToken, projectId, {
    surveyConfig: next.surveyConfig,
    expectedDraftUpdatedAt: body.expectedDraftUpdatedAt,
    clientMutationId: body?.clientMutationId,
    writer: body?.writer,
  }, writerSource, ownerUserId);
  return {
    ...saved,
    applied: next.applied,
    inverse: next.inverse,
    surveyConfig: saved.surveyConfig,
  };
}

export async function publishProject(env, accessToken, projectId, body, ownerUserId = null) {
  const row = await loadOwnedProject(env, accessToken, projectId, ownerUserId);
  const mediaProblem = checkPublishMedia(
    { ...draftConfig(row), imageDatasetConfig: row.image_dataset_config || draftConfig(row).imageDatasetConfig },
    row.preloaded_images,
  );
  if (mediaProblem) {
    throw Object.assign(new Error(mediaProblem.message), { status: 409, code: mediaProblem.code, questions: mediaProblem.questions });
  }
  const result = await rpc(env, 'release_project_version', {
    p_project_id: projectId,
    p_expected_draft_updated_at: body?.expectedDraftUpdatedAt || null,
    p_summary: body?.summary || null,
    p_owner: ownerUserId,
  }, accessToken, { serviceRole: Boolean(ownerUserId) });
  return { success: true, projectId, ...result };
}

export async function listVersions(env, accessToken, projectId, ownerUserId = null) {
  await loadOwnedProject(env, accessToken, projectId, ownerUserId);
  const rows = await supabaseRest(env, {
    path: '/rest/v1/project_config_versions',
    accessToken,
    serviceRole: Boolean(ownerUserId),
    query: `?project_id=eq.${encodeURIComponent(projectId)}&select=version,published_at,change_summary,published_by&order=version.desc`,
  });
  return { success: true, versions: rows || [] };
}

/**
 * The published versions for "Restore", newest first: `{ version, publishedAt, restorable }`. A version
 * from before the image list was kept with each version cannot be restored. Reads no page and no
 * image list, so it stays small for large studies (the same read as Studio's version history).
 */
export async function listRestorableVersions(env, accessToken, projectId, ownerUserId = null) {
  await loadOwnedProject(env, accessToken, projectId, ownerUserId);
  const rows = await supabaseRest(env, {
    path: '/rest/v1/project_config_versions',
    accessToken,
    serviceRole: Boolean(ownerUserId),
    query: `?project_id=eq.${encodeURIComponent(projectId)}&select=version,published_at,snap:media_snapshot->imageDatasetConfig&order=version.desc&limit=50`,
  });
  return (rows || []).map((row) => ({
    version: row.version,
    publishedAt: row.published_at,
    restorable: row.snap !== null && row.snap !== undefined,
  }));
}

export async function rollbackProject(env, accessToken, projectId, body, ownerUserId = null) {
  const version = Number(body?.version);
  if (!Number.isInteger(version)) {
    throw Object.assign(new Error('version is required'), { status: 400 });
  }
  const result = await rpc(env, 'release_project_version', {
    p_project_id: projectId,
    p_expected_draft_updated_at: body?.expectedDraftUpdatedAt || null,
    p_restore_version: version,
    p_owner: ownerUserId,
  }, accessToken, { serviceRole: Boolean(ownerUserId) });
  return { success: true, projectId, ...result };
}

export async function validateProject(env, accessToken, projectId, body) {
  const surveyConfig = body?.surveyConfig
    || draftConfig(await loadOwnedProject(env, accessToken, projectId));
  const validation = validateSurveyConfig(surveyConfig);
  return { success: validation.valid, validation };
}

export async function previewUrls(env, accessToken, projectId, request, ownerUserId = null) {
  const row = await loadOwnedProject(env, accessToken, projectId, ownerUserId);
  return {
    success: true,
    urls: buildProjectUrls(projectId, originFromRequest(request, env), row),
  };
}

export async function acquireLease(env, accessToken, userId, projectId, body) {
  await loadOwnedProject(env, accessToken, projectId);
  const holder = body?.holder || 'codex';
  const sessionId = body?.sessionId || crypto.randomUUID();
  const ttlMinutes = Math.min(Number(body?.ttlMinutes) || 30, 120);
  const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000).toISOString();

  await supabaseRest(env, {
    path: '/rest/v1/project_edit_leases',
    method: 'POST',
    accessToken,
    body: {
      project_id: projectId,
      holder,
      session_id: sessionId,
      user_id: userId,
      expires_at: expiresAt,
    },
    prefer: 'resolution=merge-duplicates,return=representation',
  });

  return { success: true, lease: { projectId, holder, sessionId, expiresAt } };
}

export async function releaseLease(env, accessToken, projectId, body) {
  await loadOwnedProject(env, accessToken, projectId);
  let query = `?project_id=eq.${encodeURIComponent(projectId)}`;
  if (body?.sessionId) query += `&session_id=eq.${encodeURIComponent(body.sessionId)}`;
  await supabaseRest(env, {
    path: '/rest/v1/project_edit_leases',
    method: 'DELETE',
    accessToken,
    query,
  });
  return { success: true };
}
