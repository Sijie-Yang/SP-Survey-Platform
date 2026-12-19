import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DATA_DOWNLOAD_RULE, DATA_DOWNLOAD_TOOL, TEST_FILL_REASON, countDownloadRows, dataDownload,
} from '../dataDownload.mjs';
import { TEST_FILL_REASON as CLIENT_TEST_FILL_REASON } from '../../../src/lib/practiceRows.js';
import { classifyUserIntent } from './taskIntent.mjs';
import { classifyUserIntent as classifyOnClient } from '../../../src/hooks/taskIntent.js';
import { notDoneReminder } from './designerChat.mjs';
import { getAssistantModePolicy } from './modes.mjs';
import { PLATFORM_FACTS } from './studyState.mjs';

/** A counter over made-up rows: { practice, testFill }. */
function counter(rows, log = []) {
  return async (filters) => {
    log.push(filters);
    if (!filters) return rows.length;
    if (filters['survey_metadata->>practice_reason']) return rows.filter((r) => r.testFill).length;
    if (filters['survey_metadata->>practice_mode']) return rows.filter((r) => r.practice || r.testFill).length;
    throw new Error('unexpected filter');
  };
}
const real = (n) => Array.from({ length: n }, () => ({}));

test('the test-fill marker is the one the site uses', () => {
  assert.equal(TEST_FILL_REASON, CLIENT_TEST_FILL_REASON);
});

test('responses are counted as the Results tab counts them', async () => {
  const rows = [...real(12), { practice: true }, { practice: true }, { testFill: true }];
  assert.deepEqual(await countDownloadRows({}, counter(rows)), { responses: 12, testFills: 1 });
  // The survey includes the researcher's practice runs: only test fills are left out.
  assert.deepEqual(await countDownloadRows({ includeResearcherPractice: true }, counter(rows)), { responses: 14, testFills: 1 });
  assert.deepEqual(await countDownloadRows({}, counter([])), { responses: 0, testFills: 0 });
  assert.deepEqual(await countDownloadRows({}, async () => null), { responses: null, testFills: null });
});

test('a study with responses gets the download and nothing is written', async () => {
  const io = { read: async () => ({ id: 'p1', published_version: 2, survey_config_draft: { pages: [] } }), count: counter([...real(5), { testFill: true }]) };
  const result = await dataDownload({}, io);
  assert.equal(result.success, true);
  assert.equal(result.dataDownload, true);
  assert.equal(result.responses, 5);
  assert.equal(result.testFillsNotCounted, 1);
  assert.deepEqual(result.files, ['responses_wide.csv', 'responses_raw.json']);
  assert.equal(result.summary, 'The data download is ready: 5 response(s)');
  // No link and nothing that looks like one goes to the model or into the conversation.
  assert.doesNotMatch(JSON.stringify(result), /https?:|token|\/api\//i);
  assert.deepEqual(Object.keys(io), ['read', 'count']);
});

test('a page imported as it is lists its own files', async () => {
  const result = await dataDownload({}, { read: async () => ({ survey_config: { spSite: { convertedFrom: 'html' } } }), count: counter(real(2)) });
  assert.ok(result.files.includes('README.txt'));
});

test('no responses: no download, and the reason is told', async () => {
  const none = await dataDownload({}, { read: async () => ({ published_version: 0, survey_config_draft: {} }), count: counter([]) });
  assert.equal(none.dataDownload, false);
  assert.equal(none.nothingToDownload, 'no_responses');
  assert.equal(none.summary, 'Nothing to download yet: no responses');
  assert.match(none.note, /not published yet/);
  // Only test fills: still nothing to download, and they are named.
  const fills = await dataDownload({}, { read: async () => ({ published_version: 1, survey_config_draft: {} }), count: counter([{ testFill: true }, { testFill: true }]) });
  assert.equal(fills.dataDownload, false);
  assert.equal(fills.testFillsNotCounted, 2);
  assert.match(fills.note, /2 test fill/);
});

test('a count that cannot be read still gives the download, without a number', async () => {
  const result = await dataDownload({}, { read: async () => ({ survey_config_draft: {} }), count: async () => null });
  assert.equal(result.dataDownload, true);
  assert.equal('responses' in result, false);
  assert.equal(result.summary, 'The data download is ready');
  assert.match(result.note, /do not state one/);
});

test('a study the researcher may not open is never counted', async () => {
  let counted = 0;
  await assert.rejects(dataDownload({}, { read: async () => { throw Object.assign(new Error('Not found'), { status: 404 }); }, count: async () => { counted += 1; return 3; } }), /Not found/);
  assert.equal(counted, 0);
});

test('asking for the data is its own intent, in both copies of the classifier', () => {
  const yes = ['把数据导出给我', '帮我下载数据', '导出答卷', '我想下载结果', '把结果打包发我', 'export the data', 'Can you give me the CSV of the responses?', 'download the responses please'];
  const no = ['现在有多少份答卷', '下载图片', '把问卷导出成 html', '导出分析图', '不要导出数据', '给我看看数据说明了什么', '帮我分析一下结果', '把这个研究复制一份', 'what do the results show', 'add a question about data privacy'];
  for (const classify of [classifyUserIntent, classifyOnClient]) {
    for (const message of yes) {
      const intent = classify(message, 'spscheme');
      assert.equal(intent.dataDownload, true, message);
      assert.equal(Boolean(intent.draftWrite), false, message);
    }
    for (const message of no) assert.equal(Boolean(classify(message, 'spscheme').dataDownload), false, message);
  }
});

test('the run is reminded when the data was asked for and not offered', () => {
  const remind = notDoneReminder({ intent: { dataDownload: true }, hasStudyTools: true });
  assert.match(remind('Here you go.', { succeeded: [] }), new RegExp(DATA_DOWNLOAD_TOOL));
  assert.equal(remind('Here you go.', { succeeded: [DATA_DOWNLOAD_TOOL] }), '');
});

test('the Assistant is told about the download in its mode text, rule and facts', () => {
  assert.match(getAssistantModePolicy('spscheme').systemPrompt, /survey_download_data/);
  assert.match(DATA_DOWNLOAD_RULE, /dataDownload: true/);
  assert.match(PLATFORM_FACTS, /Download data/);
});
