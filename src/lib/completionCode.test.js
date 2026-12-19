import { completionCodeOn, isUsableCompletionCode, participantCompletionCode, studyCompletionCode } from './completionCode';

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

describe('codes are off unless turned on', () => {
  const gen = (id) => `G-${id}`;
  test('off by default: no code', () => {
    expect(completionCodeOn({})).toBe(false);
    expect(participantCompletionCode({}, 'p1', gen)).toBe('');
  });
  test('switch on: a code of each participant\'s own', () => {
    expect(participantCompletionCode({ completionCodeOn: true }, 'p1', gen)).toBe('G-p1');
  });
  test('a fixed code counts as on, and wins over the random one', () => {
    expect(completionCodeOn({ completionCode: 'HX1' })).toBe(true);
    expect(participantCompletionCode({ completionCode: 'HX1' }, 'p1', gen)).toBe('HX1');
    expect(participantCompletionCode({ completionCodeOn: true, completionCode: 'HX1' }, 'p1', gen)).toBe('HX1');
  });
  test('an unusable fixed code does not turn codes on', () => {
    expect(participantCompletionCode({ completionCode: 'not a code!' }, 'p1', gen)).toBe('');
  });
});
