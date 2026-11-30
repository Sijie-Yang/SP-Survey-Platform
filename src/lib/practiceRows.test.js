import { isTestFill, rowCountsForQuestion, rowIsResult } from './practiceRows';

const formal = { survey_metadata: {} };
const practice = { survey_metadata: { practice_mode: true, practice_question: 'safety' } };
const testFill = { survey_metadata: { practice_mode: true, practice_question: null, practice_reason: 'preview_media_library' } };

test('a formal response counts for every question', () => {
  expect(rowCountsForQuestion(formal, 'safety')).toBe(true);
  expect(rowCountsForQuestion({}, 'age')).toBe(true);
});

test('researcher practice counts only for the question practised', () => {
  expect(rowCountsForQuestion(practice, 'safety')).toBe(true);
  expect(rowCountsForQuestion(practice, 'age')).toBe(false);
  expect(isTestFill(practice)).toBe(false);
});

test('a whole-survey test fill on sample images counts for every question once practice rows are included', () => {
  expect(isTestFill(testFill)).toBe(true);
  expect(rowCountsForQuestion(testFill, 'safety')).toBe(true);
  expect(rowCountsForQuestion(testFill, 'age')).toBe(true);
  expect(isTestFill(formal)).toBe(false);
});

test('a test fill is never a result; researcher practice only when included', () => {
  expect(rowIsResult(formal)).toBe(true);
  expect(rowIsResult(practice)).toBe(false);
  expect(rowIsResult(practice, true)).toBe(true);
  expect(rowIsResult(testFill)).toBe(false);
  expect(rowIsResult(testFill, true)).toBe(false);
});
