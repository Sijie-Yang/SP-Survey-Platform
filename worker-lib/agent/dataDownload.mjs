/**
 * "Give me the data", done for the researcher by the Assistant.
 *
 * The tool reads how many responses the download holds and says what is in it. The file itself is
 * built in the researcher's browser when they press the "Download data" button shown with the reply:
 * the same download as the Results tab's own button, with the researcher's own sign-in. So no link to
 * the data is ever written into the conversation, and the button keeps working later (it then holds
 * the responses there are at that moment).
 *
 * Nothing is written: not the survey, not the settings, not the responses.
 */

export const DATA_DOWNLOAD_TOOL = 'survey_download_data';

/** The practice rows that are test fills on the platform's sample images (src/lib/practiceRows.js). */
export const TEST_FILL_REASON = 'preview_media_library';

export const DATA_DOWNLOAD_DESCRIPTION = [
  'Give the researcher the download of this study\'s collected responses ("把数据导出给我", "下载数据", "export the data", "give me the CSV").',
  'It reads how many responses the download holds and puts a "Download data" (下载数据) button with your reply; the researcher presses it and gets one ZIP: responses_wide.csv (one row per participant, one column per answer) and responses_raw.json (everything as recorded).',
  'It is the same download as the Results tab\'s own button. Test fills on the platform\'s sample images are never in it. Nothing in the study is changed.',
  'It takes no arguments. You never see the file\'s contents: for what the answers show, use survey_results_summary.',
].join(' ');

export const DATA_DOWNLOAD_PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  properties: {},
};

export const DATA_DOWNLOAD_RULE = `When the researcher asks for the data itself (下载数据 / 导出数据 / 把数据给我 / export / download the responses / the CSV), call ${DATA_DOWNLOAD_TOOL}: the platform puts a "Download data" (下载数据) button with your reply. Say that the download is there only when the tool result has dataDownload: true; then tell how many responses it holds and that the button shown with your reply downloads them as one ZIP (a table with one row per participant, and the raw records). Write no link and no file yourself, and never paste response data into the reply as a stand-in for the file. When the result says there are no responses yet, say so and how responses come in. A question about what the answers show is not a download: answer it from survey_results_summary.`;

export const DATA_DOWNLOAD_NOT_DONE_NOTE = `The researcher asked for the study's data and no download was offered in this run. Call ${DATA_DOWNLOAD_TOOL} now, or say plainly that there is nothing to download and why.`;

function wholeNumber(value) {
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

/**
 * How many responses the download holds, counted as the Results tab counts them: researcher practice
 * runs only when the survey includes them, test fills never.
 * `count(filters)` resolves to the number of stored responses that match (null when it cannot be told).
 */
export async function countDownloadRows(config = {}, count) {
  const total = wholeNumber(await count(null));
  if (total === null) return { responses: null, testFills: null };
  const testFills = total ? wholeNumber(await count({ 'survey_metadata->>practice_reason': `eq.${TEST_FILL_REASON}` })) : 0;
  if (!total) return { responses: 0, testFills: 0 };
  const left = config?.includeResearcherPractice === true
    ? testFills
    : wholeNumber(await count({ 'survey_metadata->>practice_mode': 'eq.true' }));
  return { responses: left === null ? null : Math.max(0, total - left), testFills };
}

/**
 * @param {object} io
 * @param {() => Promise<object>} io.read      the study's row (throws when the researcher may not open it)
 * @param {(filters: object|null) => Promise<number|null>} io.count
 */
export async function dataDownload(args, io) {
  const row = await io.read();
  const config = row?.survey_config_draft ?? row?.survey_config ?? {};
  const published = Number(row?.published_version) > 0;
  const { responses, testFills } = await countDownloadRows(config, io.count);
  const asIs = Boolean(config?.spSite?.convertedFrom);
  const files = asIs
    ? ['README.txt', 'responses_wide.csv', 'responses_raw.json', 'references.bib', 'CITATION.cff']
    : ['responses_wide.csv', 'responses_raw.json'];

  if (responses === 0) {
    return {
      success: true,
      summary: 'Nothing to download yet: no responses',
      dataDownload: false,
      nothingToDownload: 'no_responses',
      responses: 0,
      ...(testFills ? { testFillsNotCounted: testFills } : {}),
      published,
      note: [
        'This study has no responses yet, so there is no data to download and no button is shown.',
        testFills ? `${testFills} test fill(s) on the platform's sample images exist; they are never part of the data.` : '',
        published
          ? 'Responses come in when participants fill the participant link.'
          : 'The study is not published yet. Responses come in once participants fill the participant link.',
      ].filter(Boolean).join(' '),
    };
  }

  return {
    success: true,
    summary: responses === null ? 'The data download is ready' : `The data download is ready: ${responses} response(s)`,
    dataDownload: true,
    ...(responses === null ? {} : { responses }),
    ...(testFills ? { testFillsNotCounted: testFills } : {}),
    files,
    note: [
      'A "Download data" (下载数据) button is shown with your reply. It downloads one ZIP built in the researcher\'s browser at the moment they press it, so it holds the responses there are then.',
      responses === null ? 'The number of responses could not be read just now; do not state one.' : '',
      testFills ? `${testFills} test fill(s) on the platform's sample images are not in the download.` : '',
      'Nothing in the study was changed.',
    ].filter(Boolean).join(' '),
  };
}
