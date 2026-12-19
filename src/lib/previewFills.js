/**
 * A fill finished in the researcher's own preview is kept as a test fill: it is
 * never part of the results, the response count or a download, and the Results
 * page shows it under "Test fills" (practiceRows.js). It is marked
 * `test_fill_source: 'preview'` so it can be told from a fill through the link
 * on the platform's sample images.
 */
import { saveSurveyResponse } from './supabase';
import { surveyRevision } from './surveyRevision';
import { TEST_FILL_REASON } from './practiceRows';

export const PREVIEW_FILL_SOURCE = 'preview';

function token(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

/** The response saved for one preview fill (no network). */
export async function previewFillResponse({ projectId, config, resolvedConfig = null, responses = {}, skipped = false, draftUpdatedAt = null, now = new Date() }) {
  const revision = await surveyRevision(config, resolvedConfig);
  const participantId = token('preview');
  return {
    project_id: projectId,
    participant_id: participantId,
    responses: responses || {},
    displayed_images: [],
    survey_metadata: {
      completion_time: now.toISOString(),
      completion_code: token('PV'),
      completion_code_shown: false,
      project_id: projectId,
      survey_revision: revision.id,
      survey_response_contract: revision.contract,
      published_version: null,
      survey_draft_updated_at: draftUpdatedAt || null,
      practice_mode: true,
      practice_reason: TEST_FILL_REASON,
      test_fill_source: PREVIEW_FILL_SOURCE,
      ...(skipped ? { preview_skipped: true } : {}),
    },
  };
}

/** Save one preview fill. Resolves { success, error }; never throws. */
export async function savePreviewFill(args, { save = saveSurveyResponse } = {}) {
  try {
    if (!args?.projectId) return { success: false, error: new Error('No study') };
    if (!args.responses || !Object.keys(args.responses).length) return { success: false, error: new Error('No answers') };
    return await save(await previewFillResponse(args));
  } catch (error) {
    return { success: false, error };
  }
}

export function isPreviewFill(row) {
  return row?.survey_metadata?.test_fill_source === PREVIEW_FILL_SOURCE;
}
