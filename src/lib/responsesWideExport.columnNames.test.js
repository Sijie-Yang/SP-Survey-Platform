import { buildResponsesWideCsv } from './responsesWideExport';
import { buildResponsesWideCsv as buildWorkerCsv } from '../../worker-lib/results/wideExport.mjs';
import { answerColumnNamer } from './exportColumns';

// A page that asks participants to type a "completion_code" (as an AI-written
// page did for a researcher who pays through a panel). The platform has its own
// column of that name: the code it showed this participant after submitting.
const questions = [
  { name: 'completion_code', type: 'text' },
  { name: 'age', type: 'text' },
];
const rows = [
  { participant_id: 'p1', created_at: '2026-12-18T01:00:00Z', survey_metadata: { completion_code: '2XX7JCR' }, responses: { completion_code: '450120261217', age: '31' } },
  { participant_id: 'p2', created_at: '2026-12-18T02:00:00Z', survey_metadata: { completion_code: '1BU601N' }, responses: { completion_code: 'typed wrong', age: '45' } },
];

function table(csv) {
  const [header, ...lines] = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  const names = header.split(',');
  return { names, records: lines.map((line) => Object.fromEntries(line.split(',').map((v, i) => [names[i], v]))) };
}

describe.each([
  ['Results page export', buildResponsesWideCsv],
  ['download ZIP / connector export', buildWorkerCsv],
])('%s: a question named like a platform column', (_label, build) => {
  const { names, records } = table(build(rows, questions, { pages: [{ elements: questions }] }));

  test('no column name appears twice', () => {
    expect(new Set(names).size).toBe(names.length);
  });

  test('the platform column keeps the platform value', () => {
    expect(records.map((r) => r.completion_code)).toEqual(['2XX7JCR', '1BU601N']);
  });

  test('the answer is kept beside it as <name>__answer', () => {
    expect(names).toContain('completion_code__answer');
    expect(records.map((r) => r.completion_code__answer)).toEqual(['450120261217', 'typed wrong']);
  });

  test('other questions keep their own names', () => {
    expect(names).toContain('age');
    expect(names).not.toContain('age__answer');
    expect(records.map((r) => r.age)).toEqual(['31', '45']);
  });
});

test('answerColumnNamer renames only names that are taken', () => {
  const col = answerColumnNamer(['participant_id', 'created_at']);
  expect(col('created_at')).toBe('created_at__answer');
  expect(col('age')).toBe('age');
});
