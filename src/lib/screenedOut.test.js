import { evaluateResponseQuality, isScreenedOut, QUALITY_FLAG_LABELS } from './quality';
import { buildQuestionSummaryRows } from './questionSummaryExport';
import { defaultMethodForQuestion, methodsForQuestion } from './analysisMethods';

const config = { pages: [{ name: 'p', elements: [{ type: 'radiogroup', name: 'live_here', choices: ['yes', 'no'] }, { type: 'custom', name: 'naturalness' }] }] };

test('a response the page ended early is flagged as screened out, and only that one', () => {
  const screened = { id: 'a', responses: { live_here: 'no' }, survey_metadata: { sp_site: { id: 's1', ended: 'screened_out' } } };
  const full = { id: 'b', responses: { live_here: 'yes', naturalness: { trials: [{ value: 80 }] } }, survey_metadata: { sp_site: { id: 's1' } } };
  expect(isScreenedOut(screened)).toBe(true);
  expect(isScreenedOut(full)).toBe(false);
  expect(evaluateResponseQuality(screened, config, [screened, full])).toEqual(['screened_out']);
  expect(evaluateResponseQuality(full, config, [screened, full])).toEqual([]);
  expect(QUALITY_FLAG_LABELS.screened_out).toBe('Screened out (ended early)');
});

test('a screened-out response is not also called too fast, and does not pull the usual time down', () => {
  const timed = (id, seconds, ended) => ({ id, responses: { live_here: ended ? 'no' : 'yes' }, survey_metadata: { timing: { total_seconds: seconds }, sp_site: ended ? { ended: 'screened_out' } : {} } });
  const all = [timed('a', 4, true), timed('b', 5, true), timed('c', 3, true), timed('d', 300), timed('e', 280), timed('f', 60)];
  expect(evaluateResponseQuality(all[0], config, all)).toEqual(['screened_out']);
  // Median of the full responses is 280 s: 60 s is under a third of it. With the screened-out ones counted in, it would not be.
  expect(evaluateResponseQuality(all[5], config, all)).toEqual(['too_fast']);
  expect(evaluateResponseQuality(all[3], config, all)).toEqual([]);
});

test('an attention check declared on an imported page flags the wrong answer', () => {
  const survey = { pages: [{ name: 'p', elements: [{ type: 'radiogroup', name: 'attention_check', isAttentionCheck: true, expectedAnswer: 'strongly_agree', choices: ['agree', 'strongly_agree'] }] }] };
  const row = (answer) => ({ id: answer, responses: { attention_check: { type: 'radiogroup', answer, shown_images: [] } }, survey_metadata: {} });
  expect(evaluateResponseQuality(row('agree'), survey, [])).toEqual(['failed_attention']);
  expect(evaluateResponseQuality(row('strongly_agree'), survey, [])).toEqual([]);
});

test('a custom question is only counted in the typed summary: no text-length or agreement numbers', () => {
  const question = config.pages[0].elements[1];
  const rows = [80, 20, 55].map((value, i) => ({ id: `r${i}`, participant_id: `p${i}`, responses: { naturalness: { trials: [{ value, shown_images: ['park_01.jpg'] }, { value: value / 2, shown_images: ['park_02.jpg'] }] } } }));
  const summary = buildQuestionSummaryRows(question, rows);
  const metrics = [...new Set(summary.map((row) => row.metric))];
  expect(metrics).toEqual(['count']);
  expect(methodsForQuestion(question).map((m) => m.id)).toEqual(['custom_record']);
  expect(defaultMethodForQuestion(question).notes).toMatch(/AI analysis/);
  // Free text keeps its length statistics.
  const text = buildQuestionSummaryRows({ type: 'comment', name: 'why' }, [{ id: 'x', participant_id: 'p', responses: { why: 'because' } }]);
  expect(text.some((row) => row.metric_key === 'length_chars' || /length_chars/.test(JSON.stringify(row)))).toBe(true);
});
