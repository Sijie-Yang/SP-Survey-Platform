/**
 * "Version history" → "Restore", done for the researcher by the built-in Assistant.
 *
 * Restoring publishes an earlier version again as a new version: participants get it from then on,
 * and it replaces the draft and the image library's list. That cannot be taken back with one press,
 * so the researcher is always shown which version and presses the button first (the tool's
 * `approvalPreview`); after the yes the tool restores exactly that version, and only when the study
 * is still as it was when they were asked.
 *
 * Pure: reading and the restore itself come in as functions, so every branch is unit-tested.
 */

export const RESTORE_VERSION_TOOL = 'survey_restore_version';

export const RESTORE_VERSION_DESCRIPTION = 'Go back to a version of this study that was published before: what "Version history → Restore" does. Call it with no arguments to list the published versions (number, when, which one participants get now). Call it with version (a number from that list) to restore that version: the researcher is first shown which version and what happens, and presses the button; you do not ask them again in words. Restoring publishes that version again as a new version (participants get it at once) and replaces the current draft and the image library\'s list with that version\'s; responses and the other versions stay. Only published versions exist: a draft that was never published cannot be brought back this way. Never guess the number: when the researcher does not say which version and it is not plain from what they wrote, list the versions and ask.';

export const RESTORE_VERSION_PARAMETERS = Object.freeze({
  type: 'object',
  properties: {
    version: { type: 'integer', description: 'The number of the published version to restore, e.g. 2. Leave out to list the versions.' },
  },
  additionalProperties: false,
});

const LIST_MAX = 20;

const invalid = (message, path = 'version') => Object.assign(new Error(message), { code: 'INVALID_RESTORE_VERSION', path });

function versionOf(args) {
  const raw = args?.version;
  if (raw === undefined || raw === null || raw === '') return null;
  const text = String(raw).trim().replace(/^v(?=\d)/i, '');
  if (!/^\d{1,6}$/.test(text) || Number(text) < 1) {
    throw invalid('version is the number of a published version, e.g. 2. Call the tool with no arguments to see which versions exist.');
  }
  return Number(text);
}

/** The study as the restore sees it: what participants get now, and whether the draft was changed since. */
function facts(draft = {}, versions = []) {
  const live = Number(draft?.publishedVersion) || 0;
  const draftAt = Date.parse(draft?.draftUpdatedAt || '') || 0;
  const publishedAt = Date.parse(draft?.publishedAt || '') || 0;
  const rows = (Array.isArray(versions) ? versions : [])
    .map((row) => ({
      version: Number(row?.version),
      publishedAt: row?.publishedAt || row?.published_at || null,
      restorable: row?.restorable !== false,
    }))
    .filter((row) => Number.isInteger(row.version) && row.version > 0)
    .sort((a, b) => b.version - a.version);
  return {
    live,
    // Saved after the last publish: participants do not see it yet, and a restore replaces it.
    unpublishedChanges: Boolean(live && draftAt && publishedAt && draftAt > publishedAt),
    rows,
    draftUpdatedAt: draft?.draftUpdatedAt || null,
  };
}

/** What the yes was given to: the version, what participants got then, and the draft as it was. */
export function restoreFingerprint({ version, live, draftUpdatedAt }) {
  return `v${version}|live${live}|${draftUpdatedAt || ''}`;
}

function listResult(state, extra = {}) {
  const shown = state.rows.slice(0, LIST_MAX);
  return {
    summary: state.rows.length ? `${state.rows.length} published version(s)` : 'Nothing published yet',
    listed: true,
    restored: false,
    liveVersion: state.live || null,
    unpublishedChanges: state.unpublishedChanges,
    versions: shown.map((row) => ({
      version: row.version,
      publishedAt: row.publishedAt,
      ...(row.version === state.live ? { participantsGetThis: true } : {}),
      ...(row.restorable ? {} : { tooOldToRestore: true }),
    })),
    ...(state.rows.length > shown.length ? { olderVersionsNotListed: state.rows.length - shown.length } : {}),
    pageChanged: false,
    note: state.rows.length
      ? `Nothing was changed. Participants get version ${state.live || '(none)'} now${state.unpublishedChanges ? '; the draft was changed after it and those changes are not published' : ''}. Tell the researcher the versions in plain words (number and when), and ask which one when it is not clear. A version marked tooOldToRestore cannot be restored.`
      : 'Nothing was changed. This study was never published, so there is no earlier version to go back to. Say so; "Undo" under your last change is the only way back for a change that was not published.',
    ...extra,
  };
}

/** Why this version cannot be restored, or null when it can (the researcher is then asked). */
function refusal(version, state) {
  if (!state.rows.length) {
    return listResult(state, { summary: 'Nothing restored: nothing was published yet', notRestored: 'never_published' });
  }
  const row = state.rows.find((item) => item.version === version);
  if (!row) {
    return listResult(state, {
      summary: `Nothing restored: there is no version ${version}`,
      notRestored: 'no_such_version',
      askedVersion: version,
      note: `Nothing was changed: this study has no published version ${version}. Tell the researcher which versions exist (see versions) and ask which one they mean. Do not pick one for them.`,
    });
  }
  if (!row.restorable) {
    return listResult(state, {
      summary: `Nothing restored: version ${version} is too old to restore`,
      notRestored: 'too_old',
      askedVersion: version,
      note: `Nothing was changed: version ${version} is from before the platform kept the image list with each version, so it cannot be restored. Say so plainly and name the versions that can be restored (see versions).`,
    });
  }
  if (version === state.live && !state.unpublishedChanges) {
    return listResult(state, {
      summary: `Nothing restored: version ${version} is what participants get now`,
      notRestored: 'already_live',
      askedVersion: version,
      note: `Nothing was changed: version ${version} is the one participants get now, and the draft has no change since it was published, so there is nothing to go back to. Say so; ask whether they mean an earlier version (see versions).`,
    });
  }
  return null;
}

/**
 * What the researcher is asked to confirm, or null when there is nothing to confirm (no version
 * given, or it cannot be restored: the tool then runs and reports why).
 *
 * @param {{ version?: number|string }} args
 * @param {{ read: Function, listVersions: Function }} io
 *   read() → { publishedVersion, publishedAt, draftUpdatedAt }
 *   listVersions() → [{ version, publishedAt, restorable }]
 */
export async function restorePreview(args, { read, listVersions }) {
  const version = versionOf(args);
  if (version === null) return null;
  const state = facts(await read(), await listVersions());
  if (refusal(version, state)) return null;
  const row = state.rows.find((item) => item.version === version);
  return {
    kind: 'restore_version',
    version,
    publishedAt: row.publishedAt,
    liveVersion: state.live,
    // The number the restored version gets (each publish adds one).
    newVersion: (state.rows[0]?.version || state.live) + 1,
    unpublishedChanges: state.unpublishedChanges,
    fingerprint: restoreFingerprint({ version, live: state.live, draftUpdatedAt: state.draftUpdatedAt }),
  };
}

/**
 * List the versions, or restore one the researcher confirmed.
 *
 * @param {{ version?: number|string }} args
 * @param {{ read: Function, listVersions: Function, restore: Function, readAfter?: Function, confirmed?: object|null }} io
 *   restore({ version, expectedDraftUpdatedAt }) → { publishedVersion, publishedAt, draftUpdatedAt }
 *     (throws with a message holding "conflict" when the draft changed, "media manifest" when too old)
 *   readAfter() → { surveyConfig, draftUpdatedAt, urls } (the draft after the restore)
 *   confirmed: the preview the researcher said yes to
 */
export async function restoreVersion(args, { read, listVersions, restore, readAfter = null, confirmed = null }) {
  const version = versionOf(args);
  const draft = await read();
  const state = facts(draft, await listVersions());
  if (version === null) return listResult(state);
  const refused = refusal(version, state);
  if (refused) return refused;
  const fingerprint = restoreFingerprint({ version, live: state.live, draftUpdatedAt: state.draftUpdatedAt });
  if (!confirmed?.fingerprint) {
    return {
      summary: 'Nothing restored: the researcher has not confirmed',
      restored: false,
      notRestored: 'not_confirmed',
      pageChanged: false,
      note: 'Nothing was changed: a version is restored only after the researcher presses the button on the question the platform shows. Do not say it was restored.',
    };
  }
  const changedNote = `Nothing was changed: the study was changed after the researcher confirmed (something was saved or published in between), so restoring version ${version} now would not be what they agreed to. Tell them so and ask whether they still want it; call the tool again only when they say yes.`;
  if (confirmed.fingerprint !== fingerprint) {
    return { summary: 'Nothing restored: the study changed after the confirm', restored: false, notRestored: 'study_changed', askedVersion: version, pageChanged: false, note: changedNote };
  }
  let released;
  try {
    released = await restore({ version, expectedDraftUpdatedAt: state.draftUpdatedAt });
  } catch (error) {
    const message = String(error?.message || error);
    if (/media manifest/i.test(message)) {
      return listResult(state, {
        summary: `Nothing restored: version ${version} is too old to restore`,
        notRestored: 'too_old',
        askedVersion: version,
        note: `Nothing was changed: version ${version} is from before the platform kept the image list with each version, so it cannot be restored. Say so plainly.`,
      });
    }
    if (/conflict/i.test(message)) {
      return { summary: 'Nothing restored: the study changed just now', restored: false, notRestored: 'study_changed', askedVersion: version, pageChanged: false, note: changedNote };
    }
    throw error;
  }
  const after = typeof readAfter === 'function' ? await readAfter().catch(() => null) : null;
  const newVersion = Number(released?.publishedVersion) || (state.rows[0]?.version || state.live) + 1;
  const link = after?.urls?.participant || after?.urls?.liveSurvey || draft?.urls?.participant || draft?.urls?.liveSurvey || '';
  return {
    summary: `Restored version ${version}; it is published as version ${newVersion}`,
    restored: true,
    restoredVersion: version,
    publishedVersion: newVersion,
    previousVersion: state.live || null,
    publishedAt: released?.publishedAt || null,
    replacedUnpublishedChanges: state.unpublishedChanges,
    participantUrl: link || null,
    // The draft is now that version's survey: the editor shows it.
    ...(after?.surveyConfig ? { surveyConfig: after.surveyConfig } : {}),
    draftUpdatedAt: released?.draftUpdatedAt || after?.draftUpdatedAt || null,
    note: `Version ${version} is published again as version ${newVersion}: everyone who opens the participant link gets it from now on. The draft and the image library's list are now that version's${state.unpublishedChanges ? '; the changes that were saved but not published are gone from the draft' : ''}. Responses and the other versions are kept (version ${state.live} is still in the history and can be restored the same way). Tell the researcher this in two or three plain sentences. Do not call survey_publish: it is already published.`,
  };
}

export const RESTORE_VERSION_RULE = 'Going back to an earlier published version is the researcher\'s "Version history → Restore", and you can do it for them with survey_restore_version: no arguments lists the versions; version restores that one after the researcher presses the button the platform shows (you do not ask again in words, and you never say it is restored before the tool says so). It brings back a PUBLISHED version only, publishes it again as a new version and replaces the draft. "The previous version" means the one published before the one participants get now; when the draft has changes that were never published and the researcher may only want those gone, say what restoring would do and ask which they mean. A change you made in this conversation and that was not published is taken back with "Undo" under your reply, not with this tool. Do not rewrite the page from memory to "go back".';

export const RESTORE_NOT_DONE_NOTE = '[Platform] The researcher asked to go back to an earlier published version, and survey_restore_version was not called, so nothing was restored. If you mean to do it, call survey_restore_version now (no arguments to see the versions, version to restore one; the researcher confirms with a button). If you are not doing it, say plainly that nothing was restored and why. Do not write that it is restored.';
