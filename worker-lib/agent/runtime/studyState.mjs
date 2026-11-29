/**
 * What the study holds right now, as plain text for the Assistant: the
 * survey (one SP-Scheme page or classic questions), whether it is published,
 * how images are drawn, and the media library (folders, file names, counts).
 *
 * The platform reads it from the project at the start of every message, so
 * the Assistant knows the study and its media library at any time without
 * calling a tool and without asking the researcher to list anything.
 *
 * studyStateText is pure; loadStudyState reads the project.
 */

import { flatElements } from '../../../src/lib/spSiteCore.js';
import {
  mediaLibraryBrief,
  mediaLibraryLines,
  pageMediaGaps,
  unusedLibraryFiles,
} from '../../../src/lib/spSchemeMediaBrief.js';
import { imageDrawPlan, imageDrawPlanLines, imageUseSignature } from '../../../src/lib/imageDrawPlan.js';
import { loadOwned } from '../projectLifecycle.mjs';

const MAX_QUESTIONS = 60;
const DISPLAY_ONLY = new Set(['html', 'expression', 'image']);

const clip = (text, max) => {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};

function titleOf(element) {
  const title = element?.title;
  if (typeof title === 'string') return title;
  if (title && typeof title === 'object') return String(title.default || title.en || title.zh || Object.values(title)[0] || '');
  return '';
}

/**
 * @param {object} row the project row (name, survey_config_draft, survey_config, preloaded_images, published_version, …)
 * @returns {string} '' when there is no project
 */
export function studyStateText(row) {
  if (!row || typeof row !== 'object') return '';
  const config = row.survey_config_draft ?? row.survey_config ?? {};
  const pool = Array.isArray(row.preloaded_images) ? row.preloaded_images : [];
  const prefix = row.user_id && row.id ? `${row.user_id}/${row.id}/` : null;
  const html = typeof config?.spSite?.html === 'string' ? config.spSite.html : '';
  const lines = [];

  lines.push(`Study: "${clip(row.name || config.title || 'Untitled', 120)}".`);

  const questions = flatElements(config.pages)
    .map(({ element }) => element)
    .filter((element) => element?.name && !DISPLAY_ONLY.has(element.type));
  const pageCount = Array.isArray(config.pages) ? config.pages.length : 0;
  if (html) {
    lines.push(questions.length
      ? `Survey: one SP-Scheme page (the page holds every screen) that records ${questions.length} question(s).`
      : 'Survey: one uploaded web page that declares no questions (imported as it is).');
  } else if (questions.length) {
    lines.push(`Survey: built question by question (classic), ${pageCount} page(s), ${questions.length} question(s).`);
  } else {
    lines.push('Survey: empty, nothing has been made yet.');
  }
  if (questions.length) {
    lines.push('Questions (name, type, title):');
    questions.slice(0, MAX_QUESTIONS).forEach((element) => {
      const title = clip(titleOf(element), 70);
      lines.push(`- ${element.name} (${element.type})${title && title !== element.name ? ` "${title}"` : ''}`);
    });
    if (questions.length > MAX_QUESTIONS) lines.push(`- … and ${questions.length - MAX_QUESTIONS} more`);
  }

  const version = Number(row.published_version) || 0;
  if (version > 0) {
    const changed = row.draft_updated_at && row.published_at && new Date(row.draft_updated_at) > new Date(row.published_at);
    lines.push(`Published: version ${version}. Participants get that version${changed ? '; the draft was changed after it, and participants see the change only after publishing again' : ''}.`);
  } else {
    lines.push('Published: not yet. The participant link works only after publishing.');
  }

  const brief = mediaLibraryBrief(pool, prefix);
  if (brief.total) {
    lines.push(`Media library: ${brief.total} file(s).`);
    lines.push(...mediaLibraryLines(brief));
  } else {
    lines.push('Media library: empty, the researcher has uploaded no files yet.');
  }

  const plan = imageDrawPlan(config, pool, prefix);
  if (plan.usesImages) {
    const note = clip(config?.spSite?.imageNote, 1200);
    lines.push('How images are drawn:');
    if (note) lines.push(`- Note written with the page: ${note}`);
    imageDrawPlanLines(plan).forEach((line) => lines.push(`- ${line}`));
    const signature = imageUseSignature(plan, { note: String(config?.spSite?.imageNote || '').trim(), siteId: config?.spSite?.id });
    lines.push(config?.imageUseConfirmed?.signature === signature
      ? '- The researcher has confirmed this.'
      : '- The researcher has not confirmed this yet (the "How images are drawn" box on the study page).');
  } else if (questions.length || html) {
    lines.push('How images are drawn: the survey uses no images from the media library.');
  }

  if (html && brief.total) {
    pageMediaGaps(html, pool, prefix).forEach((gap) => lines.push(`Does not fit: ${gap.message}`));
    const unused = unusedLibraryFiles(config?.spSite?.unusedMedia, pool, prefix);
    if (unused.length) {
      lines.push(`Files the page will not show (their names do not fit the way the page finds its images): ${unused.slice(0, 40).join(', ')}${unused.length > 40 ? ', …' : ''}.`);
    }
  }

  return [
    'Study state right now (read by the platform from the study when this message arrived; it is newer than anything said earlier in this conversation):',
    ...lines,
    'Use this to answer what the study and its media library hold. Never ask the researcher to list their files or questions, and never say you cannot see the media library.',
  ].join('\n');
}

/** The study state of a project, '' when there is none or it cannot be read (the run goes on without it). */
export async function loadStudyState(env, { accessToken = null, userId = null, projectId = null, load = loadOwned } = {}) {
  if (!projectId) return '';
  try {
    const row = await load(env, accessToken
      ? { accessToken, userId, projectId }
      : { serviceRole: true, userId, projectId });
    return studyStateText(row);
  } catch {
    return '';
  }
}
