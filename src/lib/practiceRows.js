/**
 * Rows that are not study data, and where they count.
 *
 * - Researcher practice: one question tried in the editor
 *   (`practice_mode` with `practice_question`). In the results only when the
 *   survey or the Results filter includes practice, and then only for that question.
 * - Test fill: the whole survey filled through the link while the study had no
 *   images of its own, on the platform's sample images
 *   (`practice_reason: 'preview_media_library'`). Never in the results, the
 *   response count or a download; shown only under the "practice and test
 *   fills" source, where it counts for every question.
 */

export const TEST_FILL_REASON = 'preview_media_library';

export function isPracticeRow(row) {
  return row?.survey_metadata?.practice_mode === true;
}

export function isTestFill(row) {
  return isPracticeRow(row) && row.survey_metadata.practice_reason === TEST_FILL_REASON;
}

/** Whether the row belongs to the study's results (silicon runs are filtered elsewhere). */
export function rowIsResult(row, includePractice = false) {
  if (!isPracticeRow(row)) return true;
  if (isTestFill(row)) return false;
  return includePractice === true;
}

/** Whether a row that is shown counts toward one question. */
export function rowCountsForQuestion(row, questionName) {
  // Several versions looked at together (mergedVersions.js): a response does not
  // count toward a question its version did not have.
  if (row?._spAsked && !row._spAsked.has(questionName)) return false;
  if (!isPracticeRow(row)) return true;
  const practised = row.survey_metadata.practice_question;
  return !practised || practised === questionName;
}
