import { displayLink, wrapLines, wrapTokens } from './sharePoster';

const measure = (s) => Array.from(s).length * 10;

test('Chinese breaks between characters, English between words', () => {
  expect(wrapTokens('街景 street view')).toEqual(['街', '景', ' ', 'street ', 'view']);
  expect(wrapLines('one two three four', 100, 3, measure)).toEqual(['one two', 'three four']);
  expect(wrapLines('一二三四五六七八九十', 40, 3, measure)).toEqual(['一二三四', '五六七八', '九十']);
});

test('text past the last line ends in "…"', () => {
  const lines = wrapLines('one two three four five six', 90, 2, measure);
  expect(lines).toHaveLength(2);
  expect(lines[1].endsWith('…')).toBe(true);
  expect(measure(lines[1])).toBeLessThanOrEqual(90);
});

test('link shown without https://', () => {
  expect(displayLink('https://sp-survey.org/templates/a/')).toBe('sp-survey.org/templates/a');
});
