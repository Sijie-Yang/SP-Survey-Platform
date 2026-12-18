/**
 * What a researcher does with the study's own buttons, done for them by the
 * Assistant: Publish, and the Settings window (name, description, response limit).
 *
 * Plain code on purpose, like survey_set_completion_code: each action changes
 * exactly what it names and never the page. Before these tools existed a
 * request such as "rename the study" was read as a change to the survey, and in
 * SP-Scheme mode that rewrote the whole page.
 *
 * The functions are pure but for the `io` they are handed, so they are tested
 * without a database.
 */
import { flatElements } from '../../src/lib/spSiteCore.js';
import { pageMediaGaps } from '../../src/lib/spSchemeMediaBrief.js';

export const PUBLISH_TOOL = 'survey_publish';
export const STUDY_SETTINGS_TOOL = 'survey_update_settings';
export const STUDY_ACTION_TOOLS = Object.freeze([PUBLISH_TOOL, STUDY_SETTINGS_TOOL]);

const NAME_MAX = 160;
const DESCRIPTION_MAX = 2000;
const LIMIT_MAX = 1000000;

export const PUBLISH_DESCRIPTION = 'Publish this study: what the Publish button does. The saved survey becomes a new version, and everyone who opens the participant link from then on gets that version; later changes reach participants only after publishing again. Call it when the researcher asks to publish (or to publish again after a change). It takes no arguments you must fill; the platform reads the study itself. It never changes the survey. When the researcher asks for a change AND to publish, make the change first and publish after it is saved. The result says whether it was published and gives the participant link; when it was not published it says why (for example no images uploaded yet): tell the researcher that, and do not say it is published. The platform may first ask the researcher to confirm with a button; you then get the result after they press it.';

export const PUBLISH_PARAMETERS = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    changeSummary: { type: 'string', description: 'Optional: one short line on what is new in this version, for the version list.' },
  },
});

export const STUDY_SETTINGS_DESCRIPTION = 'Change this study\'s settings: what the Settings window does. Pass only what the researcher asked to change. name: the study\'s name in the researcher\'s own list (participants do not see it; the title participants read is part of the survey page and is changed there, not here). description: the researcher\'s own note about the study (only they see it). responseLimit: the survey closes by itself once this many responses are in; pass 0 to remove the limit. This never changes the page or the questions, so never rewrite the page for such a request. For a completion code use survey_set_completion_code instead.';

export const STUDY_SETTINGS_PARAMETERS = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string', description: 'The new name of the study, as the researcher gave it.' },
    description: { type: 'string', description: 'The new description (the researcher\'s own note). "" clears it.' },
    responseLimit: { type: 'integer', description: 'How many responses to collect before the survey closes by itself. 0 removes the limit.' },
  },
});

function fail(message, code, path) {
  return Object.assign(new Error(message), { status: 400, code, path });
}

function hasSurvey(config) {
  return Boolean(config?.spSite?.html) || flatElements(config?.pages).length > 0;
}

/** The limit as stored: a whole number ≥ 1, or null for none. */
function storedLimit(config) {
  const n = Number(config?.responseQuota);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
}

/**
 * Publish the saved draft as a new version.
 *
 * @param {{ changeSummary?: string }} args
 * @param {{ read: Function, publish: Function, changeFailed?: Function }} io
 *   read() → { surveyConfig, draftUpdatedAt, publishedVersion, urls, library?, mediaPrefix? }
 *   publish({ expectedDraftUpdatedAt, summary }) → { publishedVersion, publishedAt } (throws with code
 *     MEDIA_LIBRARY_EMPTY when the survey shows images and the library holds none)
 *   changeFailed() → true when a change asked for in this same message was not saved
 */
export async function publishStudy(args, { read, publish, changeFailed = null }) {
  if (typeof changeFailed === 'function' && changeFailed()) {
    return {
      summary: 'Not published: the change before it was not saved',
      published: false,
      reason: 'change_not_saved',
      note: 'A change asked for in this message was not saved, so nothing was published: publishing now would send out the survey without it. Tell the researcher what stopped the change. Publish only once it is saved, or when they ask again to publish as it is.',
    };
  }
  const draft = await read();
  const config = draft?.surveyConfig || {};
  const before = Number(draft?.publishedVersion) || 0;
  if (!hasSurvey(config)) {
    return {
      summary: 'Not published: there is no survey yet',
      published: false,
      reason: 'empty',
      note: 'The study has no survey yet, so there is nothing to publish. Offer to make the survey first.',
    };
  }
  // The page reads a folder the media library does not have: participants would get no image there.
  const html = typeof config?.spSite?.html === 'string' ? config.spSite.html : '';
  const missing = html && Array.isArray(draft?.library)
    ? pageMediaGaps(html, draft.library, draft.mediaPrefix || null).filter((gap) => gap.kind === 'folders').flatMap((gap) => gap.items)
    : [];
  if (missing.length) {
    return {
      summary: 'Not published: an image folder the page reads is missing',
      published: false,
      reason: 'folder_missing',
      folders: missing,
      note: `The page takes images from ${missing.map((f) => `folder "${f}"`).join(', ')}, and the study's media library has no such folder, so participants would see no image there. Nothing was published. Tell the researcher to upload images into ${missing.length > 1 ? 'those folders' : 'that folder'} on the study page (or ask for the page to be fitted to the folders they have), then publish.`,
    };
  }
  let released;
  try {
    released = await publish({
      expectedDraftUpdatedAt: draft?.draftUpdatedAt || null,
      summary: String(args?.changeSummary || '').trim().slice(0, 300) || null,
    });
  } catch (error) {
    if (error?.code !== 'MEDIA_LIBRARY_EMPTY') throw error;
    return {
      summary: 'Not published: no images uploaded yet',
      published: false,
      reason: 'images',
      note: 'The survey shows images from the study\'s media library and that library is still empty; a published version never uses the platform\'s sample pictures, so participants would see no image. Nothing was published. Tell the researcher to upload their images on the study page first (say into which folder when the study state names one), then publish.',
    };
  }
  const version = Number(released?.publishedVersion) || before + 1;
  const link = draft?.urls?.participant || draft?.urls?.liveSurvey || '';
  return {
    summary: `Published as version ${version}`,
    published: true,
    publishedVersion: version,
    previousVersion: before || null,
    publishedAt: released?.publishedAt || null,
    participantUrl: link || null,
    pageChanged: false,
    note: `Everyone who opens the participant link now gets version ${version}${before ? ` (before: version ${before})` : ''}. Changes made after this reach participants only after publishing again. Tell the researcher it is published${link ? ' and give them the participant link' : ''}, in one or two plain sentences.`,
  };
}

/**
 * Change name, description and/or the response limit.
 *
 * @param {{ name?: string, description?: string, responseLimit?: number|string|null }} args
 * @param {{ read: Function, saveProject: Function, saveDraft: Function }} io
 *   read() → { project: { name, description }, surveyConfig, draftUpdatedAt, publishedVersion }
 *   saveProject({ name?, description? }) → { project }
 *   saveDraft({ surveyConfig, expectedDraftUpdatedAt, writer }) → { draftUpdatedAt, surveyConfig }
 */
export async function updateStudySettings(args, { read, saveProject, saveDraft }) {
  const wantsName = args?.name !== undefined && args?.name !== null;
  const wantsDescription = args?.description !== undefined && args?.description !== null;
  const wantsLimit = args?.responseLimit !== undefined && args?.responseLimit !== null && args?.responseLimit !== '';
  if (!wantsName && !wantsDescription && !wantsLimit) {
    throw fail('Pass at least one of name, description, responseLimit. Nothing was changed.', 'NO_SETTING_GIVEN', '');
  }
  const name = wantsName ? String(args.name).trim() : '';
  if (wantsName && !name) throw fail('The name cannot be empty. Nothing was changed.', 'INVALID_STUDY_NAME', 'name');
  if (wantsName && name.length > NAME_MAX) throw fail(`The name is too long (at most ${NAME_MAX} characters). Nothing was changed.`, 'INVALID_STUDY_NAME', 'name');
  const description = wantsDescription ? String(args.description).trim() : '';
  if (wantsDescription && description.length > DESCRIPTION_MAX) throw fail(`The description is too long (at most ${DESCRIPTION_MAX} characters). Nothing was changed.`, 'INVALID_STUDY_DESCRIPTION', 'description');
  let limit = null;
  if (wantsLimit) {
    const n = Number(args.responseLimit);
    if (!Number.isInteger(n) || n < 0 || n > LIMIT_MAX) {
      throw fail(`responseLimit must be a whole number from 1 to ${LIMIT_MAX}, or 0 for no limit. Nothing was changed.`, 'INVALID_RESPONSE_LIMIT', 'responseLimit');
    }
    limit = n === 0 ? null : n;
  }

  const draft = await read();
  const config = draft?.surveyConfig || {};
  const beforeName = String(draft?.project?.name || '');
  const beforeDescription = String(draft?.project?.description || '');
  const beforeLimit = storedLimit(config);
  const published = Number(draft?.publishedVersion) > 0;

  const changed = {};
  const previous = {};
  const same = [];
  const projectPatch = {};
  if (wantsName) {
    if (name === beforeName) same.push('name');
    else { projectPatch.name = name; changed.name = name; previous.name = beforeName; }
  }
  if (wantsDescription) {
    if (description === beforeDescription) same.push('description');
    else { projectPatch.description = description; changed.description = description; previous.description = beforeDescription; }
  }
  const limitChanges = wantsLimit && limit !== beforeLimit;
  if (wantsLimit && !limitChanges) same.push('responseLimit');
  if (limitChanges) { changed.responseLimit = limit; previous.responseLimit = beforeLimit; }

  if (!Object.keys(changed).length) {
    return {
      summary: 'The settings already were as asked',
      saved: true,
      settingUnchanged: true,
      settings: { name: beforeName, description: beforeDescription, responseLimit: beforeLimit },
      pageChanged: false,
      note: 'Nothing needed changing: the study already had these settings. Say so.',
    };
  }

  if (Object.keys(projectPatch).length) await saveProject(projectPatch);
  let saved = null;
  if (limitChanges) {
    // The limit lives with the survey draft (the Settings window saves it there too); the page is untouched.
    saved = await saveDraft({
      surveyConfig: { ...config, responseQuota: limit },
      expectedDraftUpdatedAt: draft?.draftUpdatedAt,
      writer: { tool: STUDY_SETTINGS_TOOL },
    });
  }

  const parts = [];
  if (changed.name !== undefined) parts.push(`Name set to "${changed.name}"`);
  if (changed.description !== undefined) parts.push(changed.description ? 'Description changed' : 'Description cleared');
  if (limitChanges) parts.push(limit ? `Response limit set to ${limit}` : 'Response limit removed');
  const notes = [];
  if (limitChanges) {
    notes.push(limit
      ? `The survey closes by itself once ${limit} responses are in.`
      : 'There is no response limit now: the survey stays open until the researcher closes it.');
    if (published) notes.push('The study is published: the new limit counts for participants after the researcher publishes again (say so, and offer to publish).');
  }
  if (changed.name !== undefined) notes.push('The name is what the researcher sees in their list of studies; participants do not see it.');
  if (same.length) notes.push(`Already as asked, not changed: ${same.join(', ')}.`);
  notes.push('The page and the questions were not changed.');
  return {
    summary: parts.join('; '),
    saved: true,
    changed,
    previous,
    settings: {
      name: changed.name ?? beforeName,
      description: changed.description ?? beforeDescription,
      responseLimit: limitChanges ? limit : beforeLimit,
    },
    pageChanged: false,
    ...(limitChanges && published ? { needsPublish: true } : {}),
    note: notes.join(' '),
    // Only a change of the limit touches the draft; the loop then reads it back like any saved change.
    ...(saved ? { draftUpdatedAt: saved?.draftUpdatedAt || null, surveyConfig: saved?.surveyConfig || { ...config, responseQuota: limit } } : {}),
  };
}

/** What both system prompts say about these two actions. */
export const STUDY_ACTIONS_RULE = 'Publishing and the study\'s settings are the researcher\'s own buttons, and you can press them for them: survey_publish publishes the study (when they ask to publish, or to publish again after a change), and survey_update_settings changes its name, its description or its response limit (how many responses before the survey closes by itself). Neither changes the survey, so never rewrite the page or the questions for such a request. Publish only when the researcher asks for it: after a change they did not ask to publish, say that it reaches participants after publishing and offer to do it. After publishing, give the participant link from the result. When a result says nothing was published or saved, say that and why, in plain words.';

/** Asked to publish or to change a setting, and the reply came without the call. */
export const PUBLISH_NOT_DONE_NOTE = '[Platform] The researcher asked to publish, and survey_publish was not called, so nothing is published. If you mean to publish, call survey_publish now. If there is a reason not to (they only asked a question, or something has to be done first), say plainly that it is not published yet and what is needed. Never say it is published without the call.';
export const SETTINGS_NOT_DONE_NOTE = '[Platform] The researcher asked to change a setting of the study (its name, description or response limit), and survey_update_settings was not called, so nothing was changed. If you mean to change it, call survey_update_settings now with only what they asked for. If you need something from them first (the new name, the number), ask for it and say nothing was changed yet.';
