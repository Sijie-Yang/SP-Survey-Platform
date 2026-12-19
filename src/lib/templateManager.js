/**
 * templateManager.js
 *
 * All Supabase-side template & project operations used by:
 *   - ProjectSidebar  (list / save templates)
 *   - AdminDashboard  (manage all templates + view all projects)
 *   - LandingPage     (show_on_landing templates)
 *
 * Self-hosted mode (no Supabase):
 *   Functions return empty arrays / throw – callers fall back to
 *   fileSystemManager.js logic.
 *
 * Required Supabase SQL additions (run once — see also supabase/template_pin.sql):
 * ─────────────────────────────────────────────────────────────────────
 * ALTER TABLE templates
 *   ADD COLUMN IF NOT EXISTS preloaded_images JSONB DEFAULT '[]'::jsonb,
 *   ADD COLUMN IF NOT EXISTS preloaded_at     TIMESTAMPTZ,
 *   ADD COLUMN IF NOT EXISTS preloaded_source TEXT,
 *   ADD COLUMN IF NOT EXISTS is_pinned        BOOLEAN NOT NULL DEFAULT false,
 *   ADD COLUMN IF NOT EXISTS image_dataset_config JSONB DEFAULT '{}'::jsonb;
 * ─────────────────────────────────────────────────────────────────────
 */

import { supabase } from './supabase';
import {
  isR2Configured, listImagesFromR2, copyImagesInR2, deleteImagesFromR2, uploadImageToR2,
} from './r2';
import { normalizeMediaEntry, sanitizeMediaFolderConfig } from './mediaUtils';
import { stripOwnResponseSupabase } from './ownResponseSupabase';
import { downloadZip } from './zipDownload';
import { collectImageUrls, COVER_PROBE_COLUMNS, coverProbeEntries } from './templateCover';
import { withCurrentMediaUrls } from './mediaHost';
import {
  buildBuiltinImportSnapshot,
  buildOnlineImportSnapshot,
  compareBuiltinImagesToOnline,
  detectBuiltinExportConflict,
  diffBuiltinImportSnapshots,
  indexBuiltinExportManifest,
  normalizeTemplateImageDatasetConfig,
} from './templateBuiltinDiff';

export function templateImagePrefix(templateId) {
  return `templates/${templateId}/`;
}

/** Normalize admin-entered template id to lowercase slug form. */
export function normalizeTemplateId(raw) {
  return String(raw || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
}

export function isValidTemplateId(id) {
  if (!id || id.length > 96) return false;
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);
}

function applyTemplateFieldUpdates(row, updates) {
  if ('is_approved'     in updates) row.is_approved     = updates.is_approved;
  if ('is_pinned'       in updates) row.is_pinned       = updates.is_pinned;
  if ('show_on_landing' in updates) {
    row.show_on_landing = updates.show_on_landing;
    row.is_active       = updates.show_on_landing;
  }
  if ('name'        in updates) row.name        = updates.name;
  if ('description' in updates) row.description = updates.description;
  if ('author'      in updates) row.author      = updates.author;
  if ('year'        in updates) row.year        = updates.year;
  if ('category'    in updates) row.category    = updates.category;
  if ('tags'        in updates) row.tags        = updates.tags;
  if ('paper_url'     in updates) row.paper_url     = updates.paper_url;
  if ('survey_config' in updates) row.survey_config = updates.survey_config;
  if ('huggingface_dataset' in updates) row.huggingface_dataset = updates.huggingface_dataset;
  if ('preloaded_images' in updates) row.preloaded_images = updates.preloaded_images;
  if ('preloaded_at'     in updates) row.preloaded_at     = updates.preloaded_at;
  if ('preloaded_source' in updates) row.preloaded_source = updates.preloaded_source;
  if ('image_dataset_config' in updates) {
    row.image_dataset_config = sanitizeMediaFolderConfig(updates.image_dataset_config);
  }
  if ('thumbnail_url' in updates) row.thumbnail_url = updates.thumbnail_url || null;
  return row;
}

// ── Row ↔ App object mapping ─────────────────────────────────────────────────

function rowToTemplate(row) {
  return {
    id:                row.id,
    name:              row.name               || '',
    description:       row.description        || '',
    author:            row.author             || '',
    year:              row.year               || '',
    category:          row.category           || 'Custom',
    tags:              row.tags               || [],
    website:           row.paper_url          || null,
    huggingfaceDataset: row.huggingface_dataset || row.dataset || null,
    // survey_config is the full SurveyJS config stored as JSONB
    config:            stripOwnResponseSupabase(row.survey_config || {}),
    // Template image folder (mirrors the per-project preloadedImages contract)
    preloadedImages:   row.preloaded_images   || [],
    preloadedAt:       row.preloaded_at       || null,
    preloadedSource:   row.preloaded_source   || null,
    // Folder / set / category tags (safe subset — no tokens)
    imageDatasetConfig: sanitizeMediaFolderConfig(row.image_dataset_config || {}),
    // Every stored key (agent-saved templates carry more than folder tags); builtin export only
    imageDatasetConfigFull: stripOwnResponseSupabase(row.image_dataset_config || {}),
    // Landing card cover (public media URL from template library)
    thumbnail_url:     row.thumbnail_url      || null,
    // submitter info
    user_id:           row.user_id            || null,
    submitter_email:   row.submitter_email    || null,
    // review flags
    is_approved:       row.is_approved        ?? false,
    show_on_landing:   row.show_on_landing    ?? false,
    is_pinned:         row.is_pinned          ?? false,
    // timestamps
    createdAt:         row.created_at,
    updatedAt:         row.updated_at,
  };
}

// ── ID generation ─────────────────────────────────────────────────────────────

/**
 * Build the base template id from author + name + year. Format:
 *   `${year}-${authorFirstWord}-${nameFirstWord}`
 * Lower-cased, stripped to a-z0-9 per segment.
 *
 * Used by the "Save as Template" flow so ids are human readable AND
 * predictably namespaced. Collisions are resolved by appending -2, -3, …
 * (see findAvailableTemplateId below).
 */
export function buildTemplateIdBase({ name, author, year }) {
  const safeYear = (year || String(new Date().getFullYear())).toString().trim();
  const firstWord = (s, fallback) => {
    const word = (s || fallback).trim().split(/\s+/)[0]
      .toLowerCase().replace(/[^a-z0-9]/g, '');
    return word || fallback;
  };
  const authorWord = firstWord(author, 'user');
  const nameWord   = firstWord(name,   'template');
  return `${safeYear}-${authorWord}-${nameWord}`;
}

/**
 * Resolve a unique template id by appending -2, -3, … to the base when it
 * collides with an existing row. Best-effort: does a single SELECT to fetch
 * any rows whose id starts with the base, then picks the lowest free suffix.
 *
 * NOTE: there is a tiny TOCTOU window between this SELECT and the eventual
 * INSERT. saveTemplateToSupabase mitigates that by switching upsert→insert
 * and retrying on unique-violation.
 */
export async function findAvailableTemplateId(baseId) {
  if (!supabase) return baseId;
  try {
    const { data, error } = await supabase
      .from('templates')
      .select('id')
      .like('id', `${baseId}%`);
    if (error) { console.warn('findAvailableTemplateId select error:', error); return baseId; }
    const taken = new Set((data || []).map(r => r.id));
    if (!taken.has(baseId)) return baseId;
    let n = 2;
    while (taken.has(`${baseId}-${n}`)) n++;
    return `${baseId}-${n}`;
  } catch (err) {
    console.warn('findAvailableTemplateId exception:', err);
    return baseId;
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * List templates visible to a regular user:
 *   - all is_approved=true templates
 *   - plus the user's own (pending) templates so they can see their submissions
 *
 * RLS enforces the same rule on the server side.
 */
export async function listTemplates(userId) {
  if (!supabase) return [];
  try {
    let query = supabase
      .from('templates')
      .select(
        'id, name, description, author, year, category, tags, paper_url, ' +
        'huggingface_dataset, dataset, survey_config, user_id, submitter_email, ' +
        'is_approved, show_on_landing, is_pinned, preloaded_images, preloaded_at, ' +
        'preloaded_source, image_dataset_config, thumbnail_url, created_at, updated_at'
      )
      .order('is_pinned', { ascending: false })
      .order('created_at', { ascending: false });

    if (userId) {
      query = query.or(`is_approved.eq.true,user_id.eq.${userId}`);
    } else {
      query = query.eq('is_approved', true);
    }

    const { data, error } = await query;
    if (error) { console.error('listTemplates:', error); return []; }
    return (data || []).map(rowToTemplate);
  } catch (err) {
    console.error('listTemplates exception:', err);
    return [];
  }
}

/**
 * Light list for pickers (classic editor sidebar, Image Dataset import).
 * Leaves out survey_config and the whole image library, which together are
 * tens of megabytes over all templates and made every classic-editor open
 * read them all. Rows come back flagged `_summary: true` with `config: null`,
 * `preloadedImages: []` and `hasImages`; call loadFullTemplate() when one is
 * actually used.
 */
const TEMPLATE_SUMMARY_COLUMNS =
  'id, name, description, author, year, category, tags, paper_url, ' +
  'huggingface_dataset, dataset, user_id, submitter_email, is_approved, ' +
  'show_on_landing, is_pinned, preloaded_at, preloaded_source, image_dataset_config, ' +
  'thumbnail_url, created_at, updated_at, first_media:preloaded_images->0';

export async function listTemplateSummaries(userId) {
  if (!supabase) return [];
  try {
    let query = supabase
      .from('templates')
      .select(TEMPLATE_SUMMARY_COLUMNS)
      .order('is_pinned', { ascending: false })
      .order('created_at', { ascending: false });
    query = userId
      ? query.or(`is_approved.eq.true,user_id.eq.${userId}`)
      : query.eq('is_approved', true);
    const { data, error } = await query;
    if (error) {
      console.warn('Template list: light query failed, reading full rows', error);
      return listTemplates(userId);
    }
    return (data || []).map((row) => {
      const tpl = rowToTemplate(row);
      tpl.config = null;
      Object.defineProperty(tpl, '_summary', { value: true });
      tpl.hasImages = row.first_media != null;
      return tpl;
    });
  } catch (err) {
    console.error('listTemplateSummaries exception:', err);
    return [];
  }
}

/** The full template (config + image library) for a row from listTemplateSummaries. */
export async function loadFullTemplate(template) {
  if (!template || !template._summary) return template;
  return (await getTemplateById(template.id)) || template;
}

/**
 * Fetch a single template by id. Used by the Image Dataset page to
 * decide whether to show an "Import Template Images" button when a
 * project was created from a template (project.template_id is set).
 *
 * Returns null when Supabase isn't configured, the id is missing, the
 * row doesn't exist, or RLS hides it from the caller — callers should
 * treat any of those the same way (just don't show the button).
 */
export async function getTemplateById(id) {
  if (!supabase || !id) return null;
  try {
    const { data, error } = await supabase
      .from('templates')
      .select(
        'id, name, description, author, year, category, tags, paper_url, ' +
        'huggingface_dataset, dataset, survey_config, user_id, submitter_email, ' +
        'is_approved, show_on_landing, is_pinned, preloaded_images, preloaded_at, ' +
        'preloaded_source, image_dataset_config, thumbnail_url, created_at, updated_at'
      )
      .eq('id', id)
      .maybeSingle();
    if (error || !data) return null;
    return rowToTemplate(data);
  } catch (err) {
    console.error('getTemplateById exception:', err);
    return null;
  }
}

/**
 * Admin-only: list ALL templates without any filter.
 * Requires the caller's user_id to exist in the `admins` table (RLS).
 */
export async function listAllTemplates() {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('templates')
      .select('*')
      .order('is_pinned', { ascending: false })
      .order('created_at', { ascending: false });
    if (error) { console.error('listAllTemplates:', error); return []; }
    return (data || []).map(rowToTemplate);
  } catch (err) {
    console.error('listAllTemplates exception:', err);
    return [];
  }
}

// PostgREST / Postgres "function does not exist": the SQL file has not been run.
const MISSING_FUNCTION_CODES = new Set(['PGRST202', '42883']);

// 平台管理 → 模板管理: every column except survey_config and preloaded_images
// (together ~20 MB for ~400 templates). The first few library entries come
// along for the cover; the image count comes from admin_template_image_counts().
const ADMIN_TEMPLATE_LIST_COLUMNS = [
  'id', 'name', 'description', 'author', 'year', 'category', 'tags', 'paper_url',
  'huggingface_dataset', 'dataset', 'preloaded_at', 'preloaded_source', 'image_dataset_config',
  'thumbnail_url', 'user_id', 'submitter_email', 'is_approved', 'show_on_landing', 'is_pinned',
  'created_at', 'updated_at', COVER_PROBE_COLUMNS,
].join(',');

/**
 * Admin: list rows for every template (no survey config, no full media list).
 * Rows carry `_summary: true`, `imageCount` (null until
 * supabase/admin_project_overview.sql is run) and, in preloadedImages, only
 * the entries the cover needs. Throws instead of returning [] on failure.
 */
export async function listAllTemplateSummaries() {
  if (!supabase) throw new Error('Supabase not configured');
  const [rows, counts] = await Promise.all([
    supabase.from('templates').select(ADMIN_TEMPLATE_LIST_COLUMNS)
      .order('is_pinned', { ascending: false })
      .order('created_at', { ascending: false }),
    supabase.rpc('admin_template_image_counts'),
  ]);
  if (rows.error) throw rows.error;
  if (counts.error && !MISSING_FUNCTION_CODES.has(counts.error.code)) throw counts.error;
  const countById = new Map((counts.data || []).map((r) => [r.id, r.image_count]));
  const libraryById = {};
  const unresolved = [];
  for (const row of rows.data || []) {
    const entries = coverProbeEntries(row);
    libraryById[row.id] = entries;
    // A library whose first entries hold no image: read it whole so the cover is still its first image.
    if (entries.length && !collectImageUrls(entries).length) unresolved.push(row.id);
  }
  if (unresolved.length) {
    const full = await supabase.from('templates').select('id, preloaded_images').in('id', unresolved);
    if (!full.error) for (const row of full.data || []) libraryById[row.id] = row.preloaded_images || [];
  }
  const templates = (rows.data || []).map((row) => ({
    ...rowToTemplate({ ...row, survey_config: {}, preloaded_images: libraryById[row.id] || [] }),
    imageCount: countById.has(row.id) ? countById.get(row.id) : null,
    _summary: true,
  }));
  return { templates, complete: !counts.error };
}

/** Admin: full template rows for these ids. */
export async function getAdminTemplates(ids) {
  if (!supabase) throw new Error('Supabase not configured');
  if (!ids?.length) return [];
  const { data, error } = await supabase.from('templates').select('*').in('id', ids);
  if (error) throw error;
  return (data || []).map(rowToTemplate);
}

/**
 * Save a new template to Supabase.
 * Sets is_approved=false and show_on_landing=false by default.
 * The `template` object should already have sensitive fields stripped.
 */
export async function saveTemplateToSupabase(template) {
  if (!supabase) throw new Error('Supabase not configured');
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  const year   = template.year || String(new Date().getFullYear());
  const author = template.author || user.email || 'User';
  // Caller can pre-compute the id (so it knows where to put R2 images
  // before the row exists). Otherwise we derive one from author + name.
  const baseId = template.id || buildTemplateIdBase({
    name: template.name, author, year,
  });

  const buildRow = (id) => ({
    id,
    name:                template.name        || 'Untitled Template',
    description:         template.description || '',
    author,
    year,
    category:            template.category    || 'Custom',
    tags:                Array.isArray(template.tags) ? template.tags : [],
    paper_url:           template.website     || null,
    huggingface_dataset: template.huggingfaceDataset || null,
    survey_config:       stripOwnResponseSupabase(template.config || {}),
    preloaded_images:    Array.isArray(template.preloadedImages) ? template.preloadedImages : [],
    preloaded_at:        template.preloadedAt || null,
    preloaded_source:    template.preloadedSource || null,
    image_dataset_config: sanitizeMediaFolderConfig(
      template.imageDatasetConfig || template.image_dataset_config || {},
    ),
    thumbnail_url:       template.thumbnail_url || template.thumbnailUrl || null,
    user_id:             user.id,
    submitter_email:     user.email           || null,
    is_approved:         false,
    show_on_landing:     false,
    is_pinned:           false,
    is_active:           false,
    created_at:          new Date().toISOString(),
    updated_at:          new Date().toISOString(),
  });

  // Use insert (NOT upsert) so a duplicate id surfaces as a real error
  // rather than silently overwriting another template's data/images.
  // On unique_violation (Postgres 23505) we bump a numeric suffix and retry
  // a few times — covers the TOCTOU race between findAvailableTemplateId's
  // SELECT and this INSERT.
  let attemptId = baseId;
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = buildRow(attemptId);
    const { error } = await supabase.from('templates').insert(row);
    if (!error) {
      return { success: true, template: rowToTemplate(row) };
    }
    if (error.code === '23505') {
      const m = /^(.+?)(?:-(\d+))?$/.exec(attemptId);
      const stem = m ? m[1] : attemptId;
      const next = (m && m[2]) ? parseInt(m[2], 10) + 1 : 2;
      attemptId = `${stem}-${next}`;
      console.warn(`Template id "${baseId}" already taken, retrying with "${attemptId}"…`);
      continue;
    }
    throw error;
  }
  throw new Error(`Could not allocate a unique template id (last tried: ${attemptId})`);
}

/**
 * Admin: update any fields on a template.
 * Passing is_approved=true / show_on_landing=true also keeps is_active in sync.
 */
export async function updateTemplate(id, updates) {
  if (!supabase) throw new Error('Supabase not configured');
  const row = applyTemplateFieldUpdates({ updated_at: new Date().toISOString() }, updates);

  const { error } = await supabase.from('templates').update(row).eq('id', id);
  if (error) throw error;
  return { success: true };
}

/**
 * Admin: rename a template id and move its R2 image folder when present.
 * Also updates projects.template_id references.
 * @param {Function} [onProgress] - ({ label, current, total }) => void
 */
export async function renameTemplateId(oldId, newId, updates = {}, onProgress) {
  const report = (label, current = 0, total = 0) => {
    onProgress?.({ label, current, total });
  };

  if (!supabase) throw new Error('Supabase not configured');
  const normalized = normalizeTemplateId(newId);
  if (!isValidTemplateId(normalized)) {
    throw new Error('Invalid template id. Use lowercase letters, numbers, and hyphens (e.g. 2025-yang-thermal).');
  }
  if (normalized === oldId) {
    if (Object.keys(updates).length) {
      report('正在保存…');
      await updateTemplate(oldId, updates);
    }
    return { success: true, id: oldId, renamed: false };
  }

  report('正在检查模板 ID…');
  const { data: taken, error: takenErr } = await supabase
    .from('templates')
    .select('id')
    .eq('id', normalized)
    .maybeSingle();
  if (takenErr) throw takenErr;
  if (taken) throw new Error(`Template id "${normalized}" is already in use.`);

  const { data: row, error: fetchErr } = await supabase
    .from('templates')
    .select('*')
    .eq('id', oldId)
    .single();
  if (fetchErr || !row) throw new Error('Template not found');

  const oldPrefix = templateImagePrefix(oldId);
  const newPrefix = templateImagePrefix(normalized);
  let preloaded_images = Array.isArray(row.preloaded_images) ? [...row.preloaded_images] : [];

  if (isR2Configured()) {
    report('正在列举云端图片…');
    const listed = await listImagesFromR2(oldPrefix);
    if (!listed.success && listed.error) {
      throw new Error(`Could not list template images: ${listed.error}`);
    }
    const objects = listed.images || [];
    if (objects.length) {
      const copies = objects.map((img) => ({
        from: img.key,
        to: String(img.key).replace(oldPrefix, newPrefix),
      }));
      const total = copies.length;
      const BATCH_SIZE = 100;
      const copyErrors = [];
      report('正在复制图片到新路径…', 0, total);
      for (let i = 0; i < copies.length; i += BATCH_SIZE) {
        const batch = copies.slice(i, i + BATCH_SIZE);
        const copyResult = await copyImagesInR2(batch);
        if (!copyResult.success || copyResult.errors?.length) {
          if (copyResult.errors?.length) copyErrors.push(...copyResult.errors);
          else copyErrors.push({ error: copyResult.error || 'R2 copy failed' });
        }
        report('正在复制图片到新路径…', Math.min(i + batch.length, total), total);
      }
      if (copyErrors.length > 0) {
        const detail = copyErrors[0]?.error || 'R2 copy failed';
        throw new Error(`Failed to move template images: ${detail}`);
      }

      const keys = objects.map((img) => img.key);
      report('正在删除旧路径图片…', 0, total);
      for (let i = 0; i < keys.length; i += BATCH_SIZE) {
        const batch = keys.slice(i, i + BATCH_SIZE);
        const deleteResult = await deleteImagesFromR2(batch, { allowTemplateKeys: true });
        if (!deleteResult.success) {
          throw new Error(deleteResult.error || 'Failed to remove old template image folder');
        }
        report('正在删除旧路径图片…', Math.min(i + batch.length, total), total);
      }

      if (!preloaded_images.length) {
        preloaded_images = objects.map((img) => normalizeMediaEntry({
          url: img.url,
          name: img.name,
          type: img.type,
          key: String(img.key).replace(oldPrefix, newPrefix),
          folder: img.folder,
        }, newPrefix)).filter((m) => m?.url);
      } else {
        preloaded_images = preloaded_images.map((entry) => {
          const next = { ...entry };
          if (next.url) next.url = String(next.url).replace(oldPrefix, newPrefix);
          if (next.key) next.key = String(next.key).replace(oldPrefix, newPrefix);
          return normalizeMediaEntry(next, newPrefix);
        }).filter((m) => m?.url);
      }
    } else {
      preloaded_images = preloaded_images.map((entry) => {
        const next = { ...entry };
        if (next.url) next.url = String(next.url).replace(oldPrefix, newPrefix);
        if (next.key) next.key = String(next.key).replace(oldPrefix, newPrefix);
        return normalizeMediaEntry(next, newPrefix);
      }).filter((m) => m?.url);
    }
  } else {
    preloaded_images = preloaded_images.map((entry) => {
      const next = { ...entry };
      if (next.url) next.url = String(next.url).replace(oldPrefix, newPrefix);
      if (next.key) next.key = String(next.key).replace(oldPrefix, newPrefix);
      return normalizeMediaEntry(next, newPrefix);
    }).filter((m) => m?.url);
  }

  report('正在更新数据库…');
  let thumbnail_url = row.thumbnail_url || null;
  if (thumbnail_url && String(thumbnail_url).includes(oldPrefix)) {
    thumbnail_url = String(thumbnail_url).replace(oldPrefix, newPrefix);
  }
  const newRow = applyTemplateFieldUpdates({
    ...row,
    id: normalized,
    preloaded_images,
    preloaded_source: preloaded_images.length ? (row.preloaded_source || 'r2') : row.preloaded_source,
    image_dataset_config: sanitizeMediaFolderConfig(row.image_dataset_config || {}),
    thumbnail_url,
    updated_at: new Date().toISOString(),
  }, updates);

  const { error: insertErr } = await supabase.from('templates').insert(newRow);
  if (insertErr) throw insertErr;

  const { error: projErr } = await supabase
    .from('projects')
    .update({ template_id: normalized, updated_at: new Date().toISOString() })
    .eq('template_id', oldId);
  if (projErr) throw projErr;

  const { error: delErr } = await supabase.from('templates').delete().eq('id', oldId);
  if (delErr) throw delErr;

  return { success: true, id: normalized, renamed: true };
}

/**
 * Admin: permanently delete a template.
 */
export async function deleteTemplate(id) {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase.from('templates').delete().eq('id', id);
  if (error) throw error;
  return { success: true };
}

function rowToAdminProject(storedRow) {
  // Same reading as the owner's own view (projectManager.rowToProject).
  const row = withCurrentMediaUrls(storedRow);
  return {
    id:              row.id,
    name:            row.name            || '',
    description:     row.description     || '',
    user_id:         row.user_id         || null,
    template_id:     row.template_id     || null,
    config:          row.survey_config_draft ?? row.survey_config ?? {},
    preloadedImages: row.preloaded_images || [],
    preloadedAt:     row.preloaded_at    || null,
    preloadedSource: row.preloaded_source || null,
    imageDatasetConfig: row.image_dataset_config || {},
    // Saved AI analyses live here; the admin results view reads them like the owner's.
    metadata:        row.metadata && typeof row.metadata === 'object' ? row.metadata : {},
    created_at:      row.created_at,
    updated_at:      row.updated_at,
    draftUpdatedAt:  row.draft_updated_at ?? null,
    // What participants are served when the project is release-managed.
    releaseManaged:   !!row.release_managed,
    publishedConfig:  row.survey_config_published ?? null,
    publishedMedia:   row.published_media ?? null,
    publishedVersion: row.published_version ?? null,
    publishedAt:      row.published_at ?? null,
  };
}

// 平台管理 → 项目概览 lists every user's project. Reading every column of
// every project (both configs, the SP-Scheme page HTML, media lists, metadata
// with backups and saved analyses) in ONE request is far too much: with ~500
// projects it ran past the database time limit (57014 statement timeout) and
// the page showed "0 projects". The list now reads one small row per project
// from admin_project_overview() (supabase/admin_project_overview.sql);
// opening a project reads its full row with getAdminProjects().
const ADMIN_PROJECT_LIST_COLUMNS = [
  'id', 'user_id', 'name', 'description', 'template_id', 'created_at', 'updated_at',
  'draft_updated_at', 'release_managed', 'published_version', 'published_at',
  'copied_from:metadata->copiedFrom',
  'draft_pages:survey_config_draft->pages', 'live_pages:survey_config->pages',
].join(',');


function questionsPages(questions) {
  return [{ name: 'page_1', elements: Array.isArray(questions) ? questions : [] }];
}

/** A small overview row → a project list row (`_summary: true`, no configs or media). */
export function overviewRowToProject(row) {
  const project = rowToAdminProject({
    ...row,
    survey_config_draft: { pages: questionsPages(row.questions) },
    survey_config: null,
    survey_config_published: null,
    metadata: row.copied_from ? { copiedFrom: row.copied_from } : {},
  });
  return {
    ...project,
    preloadedImages: null,
    imageCount: Number.isFinite(row.image_count) ? row.image_count : null,
    _summary: true,
    overview: row.site ? {
      site: row.site,
      questions: row.questions || [],
      publishedSite: row.published_site || null,
      publishedQuestions: row.published_questions || null,
    } : null,
  };
}

/**
 * Admin: small rows for every project, newest first.
 * Returns { projects, complete }; `complete` is false when the overview SQL
 * has not been run yet (rows then lack image counts and SP-Scheme facts).
 * Throws on failure so the page shows the error instead of "0 projects".
 */
export async function listAllProjectSummaries() {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.rpc('admin_project_overview');
  if (!error) {
    return { projects: (data || []).map(overviewRowToProject), complete: true };
  }
  if (!MISSING_FUNCTION_CODES.has(error.code)) throw error;
  const light = await supabase.from('projects').select(ADMIN_PROJECT_LIST_COLUMNS).order('updated_at', { ascending: false });
  if (light.error) throw light.error;
  const projects = (light.data || []).map((row) => {
    const pages = Array.isArray(row.draft_pages) ? row.draft_pages
      : (Array.isArray(row.live_pages) ? row.live_pages : []);
    return {
      ...rowToAdminProject({
        ...row,
        survey_config_draft: { pages },
        survey_config: null,
        metadata: row.copied_from ? { copiedFrom: row.copied_from } : {},
      }),
      preloadedImages: null,
      imageCount: null,
      _summary: true,
      overview: null,
    };
  });
  return { projects, complete: false };
}

/** Admin: full rows for these project ids. */
export async function getAdminProjects(ids) {
  if (!supabase) throw new Error('Supabase not configured');
  if (!ids?.length) return [];
  const { data, error } = await supabase.from('projects').select('*').in('id', ids);
  if (error) throw error;
  return (data || []).map(rowToAdminProject);
}

/**
 * Admin: list all projects across all users (full rows, one request).
 * Requires the caller to be in the `admins` table (RLS).
 */
export async function listAllProjects() {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('projects')
      .select('*')
      .order('updated_at', { ascending: false });
    if (error) { console.error('listAllProjects:', error); return []; }
    return (data || []).map(rowToAdminProject);
  } catch (err) {
    console.error('listAllProjects exception:', err);
    return [];
  }
}

/**
 * Admin: update any fields on a project without changing ownership.
 * Always .select() so RLS/no-op updates surface as errors (Supabase otherwise
 * returns success with 0 rows).
 */
export async function updateProjectAdmin(id, updates, { expectedDraftUpdatedAt } = {}) {
  if (!supabase) throw new Error('Supabase not configured');
  const row = { updated_at: new Date().toISOString() };
  if ('name'             in updates) row.name              = updates.name;
  if ('description'      in updates) row.description       = updates.description;
  if ('survey_config' in updates) {
    // Save is live: participant RPCs and the owner builder prefer the draft.
    row.survey_config = updates.survey_config;
    row.survey_config_draft = updates.survey_config;
    row.draft_updated_at = row.updated_at;
    row.last_writer = { source: 'admin', at: row.updated_at };
  }
  if ('preloaded_images' in updates) row.preloaded_images  = updates.preloaded_images;
  if ('preloaded_at'     in updates) row.preloaded_at      = updates.preloaded_at;
  if ('preloaded_source' in updates) row.preloaded_source  = updates.preloaded_source;
  if ('image_dataset_config' in updates) {
    row.image_dataset_config = updates.image_dataset_config;
  }

  let query = supabase
    .from('projects')
    .update(row)
    .eq('id', id);
  if ('survey_config' in updates && expectedDraftUpdatedAt !== undefined) {
    query = expectedDraftUpdatedAt === null
      ? query.is('draft_updated_at', null)
      : query.eq('draft_updated_at', expectedDraftUpdatedAt);
  }
  const { data, error } = await query
    .select('id, survey_config, survey_config_draft, draft_updated_at')
    .maybeSingle();
  if (error) throw error;
  if (!data?.id) {
    throw new Error(
      '保存失败：项目可能已被其他人修改，或当前账号没有更新权限。请刷新项目后重试。',
    );
  }
  return { success: true, project: data };
}

// Per-project keys that belong to the original only: SP-Bench task
// publications and dataset releases point at the original's responses.
const COPY_DROPPED_METADATA_KEYS = ['spBenchTasks', 'datasetRelease', 'copiedFrom'];
// R2 keys end at a quote, whitespace, ), ?, # or < (JSON strings, CSS url(), HTML attributes).
const KEY_TAIL = `[^"'\\s)?#<>\\\\]+`;

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function projectCopyName(name) {
  const base = String(name || '').trim() || '未命名项目';
  return `${base}（副本）`;
}

/**
 * Plan an admin copy of a project: the new row plus the R2 objects to copy.
 * Pure: reads `source` (rowToAdminProject shape), never changes it.
 * Every reference to the original's media folder (`ownerId/projectId/…`)
 * anywhere in config, media list, folder settings or metadata is listed for
 * copying into `adminId/newId/…`.
 */
export function planProjectCopy(source, { adminId, newId, now, adminEmail = '' }) {
  if (!source?.id) throw new Error('缺少要复制的项目');
  if (!adminId) throw new Error('请先登录管理员账号');
  const oldPrefix = source.user_id ? `${source.user_id}/${source.id}/` : null;
  const newPrefix = `${adminId}/${newId}/`;
  const metadata = { ...(source.metadata || {}) };
  COPY_DROPPED_METADATA_KEYS.forEach((k) => { delete metadata[k]; });
  metadata.copiedFrom = {
    projectId: source.id,
    projectName: source.name || '',
    ownerId: source.user_id || null,
    by: adminEmail || adminId,
    at: now,
  };
  const parts = {
    config: stripOwnResponseSupabase(source.config || {}),
    preloadedImages: Array.isArray(source.preloadedImages) ? source.preloadedImages : [],
    imageDatasetConfig: source.imageDatasetConfig || {},
    metadata,
  };
  const keys = new Map(); // key as written → new key
  if (oldPrefix) {
    const re = new RegExp(`${escapeRegExp(oldPrefix)}${KEY_TAIL}`, 'g');
    const text = JSON.stringify([parts.config, parts.preloadedImages, parts.imageDatasetConfig]);
    (text.match(re) || []).forEach((written) => {
      keys.set(written, newPrefix + written.slice(oldPrefix.length));
    });
  }
  const copies = [...keys.entries()].map(([written, to]) => {
    let from = written;
    try { from = decodeURIComponent(written); } catch { /* keep as written */ }
    let dest = to;
    try { dest = decodeURIComponent(to); } catch { /* keep as written */ }
    return { written, from, to: dest };
  });
  return { oldPrefix, newPrefix, parts, copies };
}

/** Rewrite references to copied objects only; failed ones keep pointing at the original. */
export function rewriteCopiedReferences(value, oldPrefix, newPrefix, copiedWritten) {
  if (!oldPrefix || !copiedWritten?.size) return value;
  const re = new RegExp(`${escapeRegExp(oldPrefix)}${KEY_TAIL}`, 'g');
  const text = JSON.stringify(value).replace(re, (m) => (
    copiedWritten.has(m) ? newPrefix + m.slice(oldPrefix.length) : m
  ));
  return JSON.parse(text);
}

/**
 * Admin: copy any project into a NEW project owned by the signed-in admin.
 * The original row, its media and its responses are never written to;
 * responses, collaborators, public link and published versions are not copied.
 * Media under the original's folder is copied server-side into the admin's
 * folder; anything that fails to copy keeps pointing at the original file.
 */
export async function copyProjectToAdmin(sourceId, { onProgress } = {}) {
  if (!supabase) throw new Error('Supabase not configured');
  const report = (message, done, total) => onProgress?.({ message, done, total });
  const { data: auth } = await supabase.auth.getUser();
  const admin = auth?.user;
  if (!admin?.id) throw new Error('请先登录管理员账号');

  report('正在读取原项目…');
  const { data: row, error: readErr } = await supabase
    .from('projects')
    .select('*')
    .eq('id', sourceId)
    .maybeSingle();
  if (readErr) throw readErr;
  if (!row) throw new Error('找不到原项目，可能已被删除');
  const source = rowToAdminProject(row);

  const now = new Date().toISOString();
  const newId = 'proj_' + Date.now() + '_' + Math.random().toString(36).slice(2, 11);
  const plan = planProjectCopy(source, { adminId: admin.id, newId, now, adminEmail: admin.email });

  const copiedWritten = new Set();
  const failed = [];
  if (plan.copies.length) {
    if (!isR2Configured()) {
      plan.copies.forEach((c) => failed.push({ key: c.from, error: 'R2 未配置' }));
    } else {
      const total = plan.copies.length;
      const BATCH_SIZE = 100;
      report('正在复制图片…', 0, total);
      for (let i = 0; i < total; i += BATCH_SIZE) {
        const batch = plan.copies.slice(i, i + BATCH_SIZE);
        const result = await copyImagesInR2(batch.map(({ from, to }) => ({ from, to })));
        const ok = new Set((result.copied || []).map((c) => c.from));
        batch.forEach((c) => {
          if (ok.has(c.from)) copiedWritten.add(c.written);
          else {
            const err = (result.errors || []).find((e) => e.from === c.from);
            failed.push({ key: c.from, error: err?.error || result.error || '复制失败' });
          }
        });
        report('正在复制图片…', Math.min(i + batch.length, total), total);
      }
    }
  }

  const rewrite = (v) => rewriteCopiedReferences(v, plan.oldPrefix, plan.newPrefix, copiedWritten);
  const config = rewrite(plan.parts.config);
  const insert = {
    id: newId,
    user_id: admin.id,
    name: projectCopyName(source.name),
    description: source.description || '',
    survey_config: config,
    survey_config_draft: config,
    draft_updated_at: now,
    image_dataset_config: rewrite(plan.parts.imageDatasetConfig),
    preloaded_images: rewrite(plan.parts.preloadedImages),
    preloaded_at: source.preloadedAt || null,
    preloaded_source: source.preloadedSource || null,
    template_id: source.template_id || null,
    metadata: plan.parts.metadata,
    created_at: now,
    updated_at: now,
    last_writer: { source: 'admin-copy', fromProject: source.id, at: now },
  };

  report('正在创建副本…');
  const { data: created, error: insertErr } = await supabase
    .from('projects')
    .insert(insert)
    .select('id, name')
    .maybeSingle();
  if (insertErr || !created?.id) {
    const copiedKeys = plan.copies.filter((c) => copiedWritten.has(c.written)).map((c) => c.to);
    if (copiedKeys.length) {
      try {
        await deleteImagesFromR2(copiedKeys, { allowedPrefix: plan.newPrefix });
      } catch (cleanupErr) {
        console.warn('Copy cleanup failed:', cleanupErr);
      }
    }
    throw insertErr || new Error('创建副本失败：数据库没有返回新项目');
  }
  return {
    success: true,
    project: { id: created.id, name: created.name },
    copiedMedia: copiedWritten.size,
    failedMedia: failed,
  };
}

/**
 * Admin: permanently delete a project.
 */
export async function deleteProjectAdmin(id) {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase.from('projects').delete().eq('id', id);
  if (error) throw error;
  return { success: true };
}

/**
 * Convert a live Supabase template into the static builtin JSON shape
 * (`public/project_templates/{id}.json`).
 *
 * Intentionally omits preloadedImages: online → ZIP only refreshes survey
 * config / metadata. Builtin media stays in the static sibling pack
 * (`public/project_templates/{id}/`) and is applied on「导入内置模板」via
 * syncBuiltinTemplateImages — never copied back from Supabase template libs.
 */
export function templateToBuiltinJson(template) {
  const id = normalizeTemplateId(template?.id);
  const tags = Array.isArray(template?.tags) ? [...template.tags] : [];
  if (!tags.includes('official')) tags.push('official');
  return {
    id,
    name: template?.name || '',
    description: template?.description || '',
    author: template?.author || '',
    year: template?.year || '',
    category: template?.category || 'Academic Research',
    tags,
    isPinned: !!(template?.is_pinned ?? template?.isPinned),
    isApproved: !!(template?.is_approved ?? template?.isApproved),
    showOnLanding: !!(template?.show_on_landing ?? template?.showOnLanding),
    thumbnailUrl: template?.thumbnail_url || template?.thumbnailUrl || null,
    website: template?.website || null,
    huggingfaceDataset: template?.huggingfaceDataset || null,
    createdAt: template?.createdAt || new Date().toISOString(),
    config: stripOwnResponseSupabase(template?.config || {}),
    imageDatasetConfig: normalizeTemplateImageDatasetConfig(
      stripOwnResponseSupabase(
        template?.imageDatasetConfigFull
          || template?.imageDatasetConfig
          || template?.image_dataset_config
          || {},
      ),
    ),
    preloadedImages: [],
    preloadedSource: null,
    preloadedAt: null,
  };
}

function builtinJsonFilename(id) {
  return `${normalizeTemplateId(id)}.json`;
}

/** Load builtin index filenames from static `public/project_templates/`. */
async function loadBuiltinTemplateFilenames() {
  const indexRes = await fetch('/project_templates/index.json', { cache: 'no-store' });
  if (!indexRes.ok) throw new Error('Could not load template index');
  const staticIndex = await indexRes.json();
  return (staticIndex.templates || [])
    .map((filename) => String(filename || '').trim())
    .filter(Boolean);
}

/**
 * Load one builtin template JSON from static `/project_templates/`.
 * @returns {{ tpl: object, filename: string }}
 */
export async function fetchBuiltinTemplateJson(idOrFilename) {
  const raw = String(idOrFilename || '');
  const filename = raw.endsWith('.json') ? raw : builtinJsonFilename(raw);
  const res = await fetch(`/project_templates/${filename}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`无法加载内置模板 ${filename}`);
  return { tpl: await res.json(), filename };
}

/**
 * Export metadata lives in a subfolder so unzipping into
 * `public/project_templates/` never adds a top-level `*.json` next to the
 * template files (index.json drives import; deploy-pages copies `*.json`).
 */
export const BUILTIN_EXPORT_MANIFEST_PATH = '_export/manifest.json';

/**
 * Build the builtin pack entries (`{id}.json` + `index.json` + export manifest).
 * Template JSON and index.json bytes are identical for the selected and the
 * export-all paths; only the manifest differs.
 */
export function buildOnlineTemplatesBuiltinZipFiles(templates, {
  scope = 'selected',
  exportedAt = new Date().toISOString(),
} = {}) {
  const list = (templates || []).filter((t) => t?.id && t?.name && t?.config);
  const files = list.map((t) => {
    const json = templateToBuiltinJson(t);
    return {
      path: builtinJsonFilename(json.id),
      content: `${JSON.stringify(json, null, 2)}\n`,
    };
  });
  const indexNames = files.map((f) => f.path);
  files.push({
    path: 'index.json',
    content: `${JSON.stringify({ templates: indexNames }, null, 2)}\n`,
  });
  const manifest = {
    format: 'sp-survey-builtin-templates',
    version: 1,
    scope,
    exported_at: exportedAt,
    template_count: list.length,
    // No submitter email: builtin packs are committed to a public repo.
    templates: list.map((t) => ({
      id: normalizeTemplateId(t.id),
      updated_at: t.updatedAt ?? t.updated_at ?? null,
      user_id: t.user_id ?? null,
    })),
  };
  files.push({
    path: BUILTIN_EXPORT_MANIFEST_PATH,
    content: `${JSON.stringify(manifest, null, 2)}\n`,
  });
  return { list, files, indexNames, manifest };
}

/** Committed export manifest (`/project_templates/_export/manifest.json`), or null. */
export async function loadBuiltinExportManifest() {
  try {
    const res = await fetch(`/project_templates/${BUILTIN_EXPORT_MANIFEST_PATH}`, { cache: 'no-store' });
    if (!res?.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Download selected online templates as a builtin pack ZIP
 * (`{id}.json` + `index.json`) for committing into `public/project_templates/`.
 */
export function downloadOnlineTemplatesAsBuiltinZip(templates, { scope = 'selected' } = {}) {
  const exportedAt = new Date().toISOString();
  const { list, files, indexNames, manifest } = buildOnlineTemplatesBuiltinZipFiles(templates, {
    scope,
    exportedAt,
  });
  if (!list.length) throw new Error('没有可导出的模板');
  const stamp = exportedAt.slice(0, 10);
  const prefix = scope === 'all' ? 'builtin_templates_all' : 'builtin_templates';
  downloadZip(`${prefix}_${stamp}.zip`, files);
  return { count: list.length, filenames: indexNames, manifest };
}

/**
 * Admin: fetch every row in `templates` (RLS `is_platform_admin()`), same
 * order as listAllTemplates. Unlike listAllTemplates this throws, so a failed
 * read never produces a partial "complete" export.
 */
export async function listAllTemplatesForExport() {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase
    .from('templates')
    .select('*')
    .order('is_pinned', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []).map(rowToTemplate);
}

/** Admin: export every online template as one builtin pack ZIP. */
export async function exportAllOnlineTemplatesAsBuiltinZip() {
  const all = await listAllTemplatesForExport();
  const result = downloadOnlineTemplatesAsBuiltinZip(all, { scope: 'all' });
  const skipped = all
    .filter((t) => !(t?.id && t?.name && t?.config))
    .map((t) => t.id);
  return { ...result, total: all.length, skipped };
}

/**
 * Built-in templates may ship a sibling folder:
 *   /project_templates/{id}/images.json + image files
 * Used when seeding so "导入内置模板" also fills the template R2 image library.
 */
export async function loadBuiltinTemplateImageManifest(templateId) {
  const id = normalizeTemplateId(templateId);
  if (!id) return { templateId: id, images: [] };
  try {
    const res = await fetch(`/project_templates/${id}/images.json`);
    if (!res.ok) return { templateId: id, images: [] };
    const data = await res.json();
    const images = Array.isArray(data.images)
      ? data.images.map((n) => String(n || '').trim()).filter(Boolean)
      : [];
    return {
      templateId: id,
      images,
      primary: Array.isArray(data.primary) ? data.primary : [],
      source: data.source || null,
    };
  } catch {
    return { templateId: id, images: [] };
  }
}

function staticBuiltinImageEntry(templateId, relPath) {
  const parts = String(relPath || '').split('/').filter(Boolean);
  const name = parts[parts.length - 1] || String(relPath || '');
  const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
  return {
    url: `/project_templates/${templateId}/${relPath}`,
    name,
    key: `builtin/${templateId}/${relPath}`,
    type: 'image',
    ...(folder ? { folder } : {}),
  };
}

/**
 * Upload bundled `/project_templates/{id}/*` images into R2 `templates/{id}/`.
 * Falls back to static public URLs when R2 is not configured or upload fails.
 * Soft-falls-back: static URLs still populate the template library; R2 failures
 * are returned as warnings (not fatal) when a usable static entry exists.
 * @returns {Promise<{ preloadedImages: object[], uploaded: number, skipped: number, errors: string[], warnings: string[] }>}
 */
export async function syncBuiltinTemplateImages(templateId, { onProgress } = {}) {
  const id = normalizeTemplateId(templateId);
  const manifest = await loadBuiltinTemplateImageManifest(id);
  // Prefer room photos for the survey library; keep *-card.jpg on disk only.
  const names = (manifest.images || []).filter((n) => !/-card\.(jpe?g|png|webp)$/i.test(n));
  if (!names.length) {
    return { preloadedImages: [], uploaded: 0, skipped: 0, errors: [], warnings: [] };
  }

  const useR2 = isR2Configured();
  const preloadedImages = [];
  const errors = [];
  const warnings = [];
  let uploaded = 0;
  let skipped = 0;
  let r2ProxyUnreachable = false;

  for (let i = 0; i < names.length; i++) {
    const relPath = names[i];
    const parts = String(relPath).split('/').filter(Boolean);
    const baseName = parts[parts.length - 1] || relPath;
    const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
    if (onProgress) onProgress({ current: relPath, index: i + 1, total: names.length });
    const staticEntry = staticBuiltinImageEntry(id, relPath);
    if (!useR2) {
      preloadedImages.push(staticEntry);
      skipped++;
      continue;
    }
    if (r2ProxyUnreachable) {
      preloadedImages.push(staticEntry);
      skipped++;
      continue;
    }
    try {
      const res = await fetch(`/project_templates/${id}/${relPath}`);
      if (!res.ok) {
        warnings.push(`${relPath}: bundled fetch HTTP ${res.status}; using static URL`);
        preloadedImages.push(staticEntry);
        continue;
      }
      const blob = await res.blob();
      if (!blob || blob.size < 32) {
        warnings.push(`${relPath}: empty bundled file; using static URL`);
        preloadedImages.push(staticEntry);
        continue;
      }
      const type = blob.type || (baseName.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg');
      const file = typeof File !== 'undefined'
        ? new File([blob], baseName, { type })
        : blob;
      const key = `${templateImagePrefix(id)}${relPath}`;
      const up = await uploadImageToR2(file, key);
      if (!up.success) {
        const msg = up.error || 'upload failed';
        // One summary if the R2 proxy is down (common Safari "Load failed").
        if (/load failed|failed to fetch|networkerror|network request failed/i.test(msg)) {
          r2ProxyUnreachable = true;
          warnings.push(
            `R2 upload proxy unreachable (${msg}); keeping static /project_templates/${id}/ URLs`,
          );
        } else {
          warnings.push(`${relPath}: R2 ${msg}; using static URL`);
        }
        preloadedImages.push(staticEntry);
        skipped++;
        continue;
      }
      preloadedImages.push({
        url: up.url,
        name: baseName,
        key: up.key || key,
        type: 'image',
        ...(folder ? { folder } : {}),
      });
      uploaded++;
    } catch (err) {
      const msg = err?.message || String(err);
      if (/load failed|failed to fetch|networkerror|network request failed/i.test(msg)) {
        r2ProxyUnreachable = true;
        warnings.push(
          `R2 upload proxy unreachable (${msg}); keeping static /project_templates/${id}/ URLs`,
        );
      } else {
        warnings.push(`${relPath}: ${msg}; using static URL`);
      }
      preloadedImages.push(staticEntry);
      skipped++;
    }
  }

  return { preloadedImages, uploaded, skipped, errors, warnings };
}

/** Resolve id for a built-in JSON template: prefer valid tpl.id, else derive from metadata. */
export function resolveBuiltinTemplateId(tpl) {
  const fromJson = normalizeTemplateId(tpl.id);
  if (fromJson && isValidTemplateId(fromJson)) return fromJson;
  return buildTemplateIdBase({
    name: tpl.name,
    author: tpl.author,
    year: tpl.year,
  });
}

function describeBuiltinTemplateEntry(tpl, filename, bundledImageCount = 0) {
  const pages = tpl.config?.pages;
  const fromJson = Array.isArray(tpl.preloadedImages) ? tpl.preloadedImages.length : 0;
  return {
    filename,
    id: resolveBuiltinTemplateId(tpl),
    name: tpl.name || '',
    author: tpl.author || '',
    year: tpl.year || '',
    category: tpl.category || '',
    pageCount: Array.isArray(pages) ? pages.length : 0,
    imageCount: Math.max(fromJson, bundledImageCount),
    ...builtinInsertStatus(tpl),
  };
}

/**
 * Review flags for a row the import inserts. Legacy builtin JSON (no flags) is
 * an official template → approved + landing; exported packs keep their status.
 */
export function builtinInsertStatus(tpl) {
  const isApproved = tpl?.isApproved ?? tpl?.is_approved ?? true;
  const showOnLanding = !!isApproved && !!(tpl?.showOnLanding ?? tpl?.show_on_landing ?? true);
  return { isApproved: !!isApproved, showOnLanding };
}

/**
 * Build id → online template map for import preview.
 * Accepts full template objects, id strings, or fetches from Supabase.
 * @param {Array<object|string>|null} existingTemplatesOrIds
 */
async function resolveOnlineTemplatesForPreview(existingTemplatesOrIds = null) {
  const byId = new Map();
  if (Array.isArray(existingTemplatesOrIds) && existingTemplatesOrIds.length) {
    if (typeof existingTemplatesOrIds[0] === 'string') {
      // ids only — load full rows so we can diff content
      if (supabase) {
        const { data, error } = await supabase.from('templates').select('*').in('id', existingTemplatesOrIds);
        if (error) throw error;
        (data || []).forEach((row) => {
          const t = rowToTemplate(row);
          byId.set(t.id, t);
        });
      } else {
        existingTemplatesOrIds.forEach((id) => byId.set(id, { id }));
      }
    } else {
      existingTemplatesOrIds.forEach((t) => {
        if (t?.id) byId.set(t.id, t);
      });
    }
    return byId;
  }
  if (supabase) {
    const { data, error } = await supabase.from('templates').select('*');
    if (error) throw error;
    (data || []).forEach((row) => {
      const t = rowToTemplate(row);
      byId.set(t.id, t);
    });
  }
  return byId;
}

/**
 * Preview builtin import with content diff against online templates.
 * - toInsert: id not in Supabase
 * - toUpdate: id exists and seed would change something (see `diffs`)
 * - toUnchanged: id exists and comparable fields already match (no image refresh)
 * @param {Array<object|string>|null} existingTemplatesOrIds
 */
export async function previewBuiltinTemplateImport(existingTemplatesOrIds = null) {
  const filenames = await loadBuiltinTemplateFilenames();
  const onlineById = await resolveOnlineTemplatesForPreview(existingTemplatesOrIds);
  const manifest = await loadBuiltinExportManifest();
  const manifestById = indexBuiltinExportManifest(manifest);

  const toInsert = [];
  const toUpdate = [];
  const toUnchanged = [];
  const toSkip = [];
  const toBackfillImages = [];
  const invalid = [];
  const errors = [];

  for (const filename of filenames) {
    try {
      const { tpl } = await fetchBuiltinTemplateJson(filename);
      if (!tpl.name || !tpl.config) {
        invalid.push({ filename, reason: '缺少 name 或 config' });
        continue;
      }

      const id = resolveBuiltinTemplateId(tpl);
      const bundled = await loadBuiltinTemplateImageManifest(id);
      const meta = describeBuiltinTemplateEntry(tpl, filename, bundled.images.length);
      const online = onlineById.get(meta.id);

      if (!online) {
        toInsert.push(meta);
        continue;
      }

      const builtinSnap = buildBuiltinImportSnapshot(tpl, {
        bundledImages: bundled.images,
      });
      const onlineSnap = buildOnlineImportSnapshot(online);
      const {
        diffs,
        unchanged,
        willRefreshImages = false,
      } = diffBuiltinImportSnapshots(builtinSnap, onlineSnap);

      if (unchanged) {
        toUnchanged.push({
          ...meta,
          reason: '与线上一致，无需导入',
          willRefreshImages: false,
          diffs: [],
        });
        continue;
      }

      const hasConfigOrMetaDiff = diffs.some((d) => d.field !== 'images');
      const conflict = detectBuiltinExportConflict(manifestById.get(meta.id), online.updatedAt);
      toUpdate.push({
        ...meta,
        reason: hasConfigOrMetaDiff
          ? (willRefreshImages ? '覆盖问卷/元数据并补齐内置图片' : '覆盖问卷配置或元数据')
          : '补齐内置图片到模板图库',
        willRefreshImages,
        diffs,
        conflict,
      });
      if (willRefreshImages) {
        toBackfillImages.push({ ...meta, reason: '补齐内置图片到模板图库' });
      }
    } catch (err) {
      errors.push({ filename, reason: err.message });
    }
  }

  const seenIds = new Set();
  const dedupedInsert = [];
  for (const item of toInsert) {
    if (seenIds.has(item.id)) {
      errors.push({ filename: item.filename, reason: `内置模板 ID 重复: ${item.id}` });
      continue;
    }
    seenIds.add(item.id);
    dedupedInsert.push(item);
  }

  return {
    toInsert: dedupedInsert,
    toUpdate,
    toUnchanged,
    toSkip,
    toBackfillImages,
    toConflict: toUpdate.filter((item) => item.conflict),
    exportedAt: manifestById.size ? (manifest.exported_at || null) : null,
    invalid,
    errors,
    total: filenames.length,
  };
}

/**
 * Seed built-in templates into Supabase.
 * Loads each file from static `/project_templates/` via fetchBuiltinTemplateJson.
 * Existing ids are updated (survey config + metadata; bundled images refreshed when present)
 * but keep their review/pin flags and submitter. New ids take the exported review flags
 * (legacy official JSON → approved + landing) and the exported submitter when known.
 * Rows edited online after the committed export are skipped unless listed in
 * `overwriteConflictIds`.
 */
export async function seedBuiltinTemplates({ onProgress, idsToImport, overwriteConflictIds } = {}) {
  if (!supabase) throw new Error('Supabase not configured');
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  const filenames = await loadBuiltinTemplateFilenames();
  const idFilter = idsToImport ? new Set(idsToImport) : null;
  const conflictOverrides = new Set(overwriteConflictIds || []);
  const manifestById = indexBuiltinExportManifest(await loadBuiltinExportManifest());
  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  const errors = [];
  const warnings = [];

  for (const filename of filenames) {
    try {
      let tpl;
      try {
        ({ tpl } = await fetchBuiltinTemplateJson(filename));
      } catch (loadErr) {
        errors.push(`${filename}: ${loadErr.message || '无法加载'}`);
        continue;
      }
      if (!tpl.name || !tpl.config) { skipped++; continue; }

      const id = resolveBuiltinTemplateId(tpl);
      if (idFilter && !idFilter.has(id)) continue;

      const { data: existing, error: selectError } = await supabase
        .from('templates')
        .select('id, preloaded_images, updated_at')
        .eq('id', id)
        .maybeSingle();
      if (selectError) {
        errors.push(`${filename}: ${selectError.message}`);
        continue;
      }

      const exportEntry = manifestById.get(id);
      if (existing && !conflictOverrides.has(id)) {
        const conflict = detectBuiltinExportConflict(exportEntry, existing.updated_at);
        if (conflict) {
          skipped++;
          warnings.push(
            `${filename}: 线上在导出后被修改（线上 ${conflict.onlineUpdatedAt} > 导出 ${conflict.exportedUpdatedAt}），未覆盖 / `
            + 'edited online after the export, not overwritten',
          );
          continue;
        }
      }

      const tags = Array.isArray(tpl.tags) ? [...tpl.tags] : [];
      if (!tags.includes('official')) tags.push('official');

      // Prefer R2 upload of sibling /project_templates/{id}/ folder; else static URLs from JSON.
      // Skip when online already contains every syncable file from the builtin pack.
      let preloadedImages = Array.isArray(tpl.preloadedImages) ? [...tpl.preloadedImages] : [];
      let preloadedSource = tpl.preloadedSource || (preloadedImages.length ? 'builtin' : null);
      let preloadedAt = tpl.preloadedAt || null;
      let didSyncImages = false;
      const existingPreloaded = Array.isArray(existing?.preloaded_images)
        ? existing.preloaded_images
        : [];
      try {
        const bundled = await loadBuiltinTemplateImageManifest(id);
        const imageCmp = compareBuiltinImagesToOnline(bundled.images, existingPreloaded);
        if (imageCmp.bundledPaths.length && imageCmp.missingPaths.length === 0) {
          // Keep online library as-is — do not re-upload or overwrite.
          preloadedImages = [];
          preloadedSource = null;
          preloadedAt = null;
        } else {
          const synced = await syncBuiltinTemplateImages(id, {
            onProgress: ({ current, index, total }) => {
              if (onProgress) {
                onProgress({
                  inserted,
                  updated,
                  skipped,
                  total: filenames.length,
                  current: `${filename} · image ${index}/${total}: ${current}`,
                });
              }
            },
          });
          if (synced.preloadedImages.length) {
            preloadedImages = synced.preloadedImages;
            preloadedSource = isR2Configured() && synced.uploaded > 0 ? 'r2' : 'builtin';
            preloadedAt = new Date().toISOString();
            didSyncImages = true;
          }
          if (synced.errors?.length) {
            errors.push(...synced.errors.map((e) => `${filename} image: ${e}`));
          }
          if (synced.warnings?.length) {
            warnings.push(...synced.warnings.map((e) => `${filename}: ${e}`));
          }
        }
      } catch (imgErr) {
        errors.push(`${filename} images: ${imgErr.message}`);
      }

      if (existing) {
        const patch = {
          name: tpl.name,
          description: tpl.description || '',
          author: tpl.author || '',
          year: tpl.year || '',
          category: tpl.category || 'Academic Research',
          tags,
          paper_url: tpl.website || null,
          huggingface_dataset: tpl.huggingfaceDataset || null,
          survey_config: stripOwnResponseSupabase(tpl.config || {}),
          image_dataset_config: normalizeTemplateImageDatasetConfig(
            tpl.imageDatasetConfig || tpl.image_dataset_config || {},
          ),
          updated_at: new Date().toISOString(),
        };
        if ('thumbnailUrl' in tpl) patch.thumbnail_url = tpl.thumbnailUrl || null;
        // Only overwrite media library when we actually synced missing builtin images.
        if (didSyncImages && preloadedImages.length) {
          patch.preloaded_images = preloadedImages;
          patch.preloaded_at = preloadedAt;
          patch.preloaded_source = preloadedSource;
        }
        const { error: upErr } = await supabase
          .from('templates')
          .update(patch)
          .eq('id', id);
        if (upErr) errors.push(`${filename} update: ${upErr.message}`);
        else updated++;

        if (onProgress) {
          onProgress({ inserted, updated, skipped, total: filenames.length, current: filename });
        }
        continue;
      }

      const status = builtinInsertStatus(tpl);
      const row = {
        id,
        name:                tpl.name,
        description:         tpl.description  || '',
        author:              tpl.author       || '',
        year:                tpl.year         || '',
        category:            tpl.category     || 'Academic Research',
        tags,
        paper_url:           tpl.website      || null,
        huggingface_dataset: tpl.huggingfaceDataset || null,
        survey_config:       stripOwnResponseSupabase(tpl.config || {}),
        is_approved:         status.isApproved,
        show_on_landing:     status.showOnLanding,
        is_pinned:           !!(tpl.isPinned ?? tpl.is_pinned),
        is_active:           status.showOnLanding,
        preloaded_images:    preloadedImages,
        preloaded_at:        preloadedAt,
        preloaded_source:    preloadedSource,
        image_dataset_config: normalizeTemplateImageDatasetConfig(
          tpl.imageDatasetConfig || tpl.image_dataset_config || {},
        ),
        thumbnail_url:       tpl.thumbnailUrl || null,
        user_id:             user.id,
        submitter_email:     user.email       || null,
        created_at:          tpl.createdAt    || new Date().toISOString(),
        updated_at:          new Date().toISOString(),
      };

      // The export carries the submitter id but not the email (public repo).
      const exportedOwner = exportEntry?.user_id;
      let { error } = exportedOwner && exportedOwner !== user.id
        ? await supabase.from('templates').insert({ ...row, user_id: exportedOwner, submitter_email: null })
        : await supabase.from('templates').insert(row);
      if (error && exportedOwner && exportedOwner !== user.id && error.code !== '23505') {
        // Owner missing in this database (FK) or RLS refused — fall back to the importing admin.
        warnings.push(`${filename}: 原提交者不可用，改为当前管理员 / original submitter unavailable, using current admin`);
        ({ error } = await supabase.from('templates').insert(row));
      }
      if (error) errors.push(`${filename}: ${error.message}`);
      else inserted++;

      if (onProgress) {
        onProgress({ inserted, updated, skipped, total: filenames.length, current: filename });
      }
    } catch (err) {
      errors.push(`${filename}: ${err.message}`);
    }
  }

  return {
    inserted,
    updated,
    skipped,
    imported: inserted + updated,
    errors,
    warnings,
  };
}

/**
 * Check whether the current authenticated user is an admin.
 * 1) Supabase `admins` table (source of truth for RLS)
 * 2) Fallback: REACT_APP_ADMIN_EMAILS env allowlist (UI gate only)
 */
export async function checkIsAdmin() {
  if (!supabase) return false;
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return false;

    // Prefer DB registry — matches RLS is_platform_admin()
    const { data: adminRow } = await supabase
      .from('admins')
      .select('user_id')
      .eq('user_id', user.id)
      .maybeSingle();
    if (adminRow?.user_id) return true;

    const adminEmails = (process.env.REACT_APP_ADMIN_EMAILS || '')
      .split(',')
      .map((e) => e.trim())
      .filter(Boolean);
    return adminEmails.includes(user.email);
  } catch {
    return false;
  }
}
