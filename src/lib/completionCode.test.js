import { isUsableCompletionCode, studyCompletionCode } from './completionCode';

test('the study\'s fixed code is read from the survey, and only when it is a usable code', () => {
  expect(studyCompletionCode({ completionCode: ' HX-2026_a ' })).toBe('HX-2026_a');
  expect(studyCompletionCode({ completionCode: 450120261217 })).toBe('450120261217');
  expect(studyCompletionCode({})).toBe('');
  expect(studyCompletionCode(null)).toBe('');
  expect(studyCompletionCode({ completionCode: 'two words' })).toBe('');
  expect(studyCompletionCode({ completionCode: '<b>x</b>' })).toBe('');
  // The Prolific setting is another thing: it is used only for participants who come from Prolific.
  expect(studyCompletionCode({ recruitment: { platform: 'prolific', completionCode: 'C1ABC' } })).toBe('');
});

test('what the settings field accepts', () => {
  expect(isUsableCompletionCode('')).toBe(true);
  expect(isUsableCompletionCode('  ')).toBe(true);
  expect(isUsableCompletionCode('C1A2B3')).toBe(true);
  expect(isUsableCompletionCode('完成码')).toBe(false);
  expect(isUsableCompletionCode('a b')).toBe(false);
  expect(isUsableCompletionCode('x'.repeat(65))).toBe(false);
});
