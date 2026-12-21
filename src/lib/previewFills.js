/**
 * A fill finished in the researcher's own preview is kept as a test fill: it is
 * never part of the results, the response count or a download, and the Results
 * page shows it under "Test fills" (practiceRows.js). It is marked
 * `test_fill_source: 'preview'` so it can be told from a fill through the link
 * on the platform's sample images.
 */
import { saveSurveyResponse, supabase } from './supabase';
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

const RECORDS_BATCH = 200;
const defaultRpc = (name, args) => (supabase ? supabase.rpc(name, args) : Promise.resolve({ data: null, error: new Error('offline') }));

/**
 * What the page recorded along the way in the preview (SPSite.addRecord, SPSite.gaze, SPSite.mark: the
 * preview keeps them in memory) goes to the platform with the fill, marked as a test, exactly where a fill
 * through the link keeps them. So whatever Results draws from such records (an attention map, a route)
 * can be looked at from a preview fill alone. Files sent in a preview are not kept.
 * Resolves { ok, added }; never throws.
 */
export async function savePreviewRecords({ projectId, participantId, records = [] }, { rpc = defaultRpc } = {}) {
  const items = (Array.isArray(records) ? records : []).filter((r) => r && typeof r.list === 'string' && r.list && !r.list.startsWith('_'));
  if (!projectId || !participantId || !items.length) return { ok: true, added: 0 };
  const who = { p_project_id: projectId, p_participant_id: participantId, p_token: `${token('pvtoken')}_${Math.random().toString(36).slice(2, 14)}` };
  try {
    // The first call makes the participant's progress row and marks it as a test.
    const made = await rpc('save_participant_progress', { ...who, p_draft: { surveyData: {} }, p_survey_json: null, p_is_test: true });
    if (made?.error || !made?.data?.ok) return { ok: false, added: 0 };
    let added = 0;
    for (let at = 0; at < items.length; at += RECORDS_BATCH) {
      // eslint-disable-next-line no-await-in-loop
      const res = await rpc('add_participant_records', { ...who, p_items: items.slice(at, at + RECORDS_BATCH).map((r) => ({ list: r.list, item: r.item, at: r.at })) });
      if (res?.error || !res?.data?.ok) return { ok: false, added };
      added += Number(res.data.added) || 0;
    }
    return { ok: true, added };
  } catch {
    return { ok: false, added: 0 };
  }
}

/** Save one preview fill (and what its page recorded along the way). Resolves { success, error }; never throws. */
export async function savePreviewFill(args, { save = saveSurveyResponse, rpc = defaultRpc } = {}) {
  try {
    if (!args?.projectId) return { success: false, error: new Error('No study') };
    if (!args.responses || !Object.keys(args.responses).length) return { success: false, error: new Error('No answers') };
    const response = await previewFillResponse(args);
    // Before the response: saving the response closes the participant's progress.
    const kept = await savePreviewRecords({ projectId: args.projectId, participantId: response.participant_id, records: args.records }, { rpc });
    const result = await save(response);
    return result?.success && args.records?.length ? { ...result, recordsKept: kept.ok ? kept.added : 0, recordsFailed: !kept.ok } : result;
  } catch (error) {
    return { success: false, error };
  }
}

export function isPreviewFill(row) {
  return row?.survey_metadata?.test_fill_source === PREVIEW_FILL_SOURCE;
}
