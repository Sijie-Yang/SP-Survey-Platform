import { roundsWarnings, roundsWarningPlain } from './roundsCheck';

const rating = (name, extra = {}) => ({
  type: 'imagerating', name, title: `第 ${name.slice(-2)} 张街景：在这样的街道上步行，您觉得有多安全？`, choices: [], rateMin: 1, rateMax: 7,
  imageCount: 1, isRequired: true, imageSelectionMode: 'huggingface_random', randomImageSelection: true, excludePreviouslyUsedImages: true, ...extra,
});
const survey = (elements) => ({ pages: [{ name: 'consent_page', elements: [{ type: 'consent', name: 'consent' }] }, { name: 'ratings', elements }] });

test('ten copies of one rating question (as the built-in AI wrote them): one warning that names the first and the last', () => {
  const names = Array.from({ length: 10 }, (_, i) => `safety_rating_${String(i + 1).padStart(2, '0')}`);
  const found = roundsWarnings(survey(names.map((name) => rating(name))));
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ code: 'ROUNDS_COPIES', path: 'surveyConfig.pages[1].elements[0]' });
  expect(found[0].message).toContain('"safety_rating_01" to "safety_rating_10" are 10 copies');
  expect(found[0].message).toContain('trialCount 10');
  expect(roundsWarningPlain(found[0].message, true)).toContain('“作答轮数”设为 10');
  expect(roundsWarningPlain(found[0].message)).toContain('"Number of trials" to 10');
});

test('one rating over ten images on screen: a warning that says what participants would get', () => {
  const found = roundsWarnings(survey([rating('safety_rating', { imageCount: 10 })]));
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ code: 'ROUNDS_ONE_ANSWER', path: 'surveyConfig.pages[1].elements[0].imageCount' });
  expect(found[0].message).toContain('trialCount 10');
  expect(roundsWarningPlain(found[0].message, true)).toContain('共用一个回答');
  expect(roundsWarningPlain(found[0].message)).toContain('"Number of trials" to 10');
  expect(roundsWarningPlain('Page has no questions.')).toBe('');
});

test('the platform\'s way, and designs that are meant, give no warning', () => {
  // One question in ten rounds.
  expect(roundsWarnings(survey([rating('safety_rating', { trialCount: 10 })]))).toEqual([]);
  // Two different questions about an image, and two questions only.
  expect(roundsWarnings(survey([rating('safe_01'), { ...rating('lively_01'), title: '这条街看起来有多热闹？' }]))).toEqual([]);
  expect(roundsWarnings(survey([rating('safe_01'), rating('safe_02')]))).toEqual([]);
  // A pair to choose from, a whole set drawn on purpose, and a ranking of four.
  expect(roundsWarnings(survey([{ type: 'imagepicker', name: 'pick', imageCount: 2, trialCount: 8 }]))).toEqual([]);
  expect(roundsWarnings(survey([rating('street_views', { imageCount: 4, mediaAssignmentMode: 'set' })]))).toEqual([]);
  expect(roundsWarnings(survey([{ type: 'imageranking', name: 'rank', imageCount: 4 }]))).toEqual([]);
  // Copies that differ in a setting are not copies.
  expect(roundsWarnings(survey([rating('a_01'), rating('a_02', { rateMax: 5 }), rating('a_03', { mediaFolders: ['night'] })]))).toEqual([]);
  expect(roundsWarnings(null)).toEqual([]);
});

test('three copies of a pairwise choice are found too, and other pages are left alone', () => {
  const pick = (name) => ({ type: 'imagepicker', name, title: 'Which street looks safer?', imageCount: 2, choices: [] });
  const found = roundsWarnings(survey([pick('pair_1'), pick('pair_2'), pick('pair_3'), { type: 'text', name: 'why' }]));
  expect(found.map((w) => w.code)).toEqual(['ROUNDS_COPIES']);
  expect(found[0].message).toContain('imageCount stays 2');
});

test('a survey that is one page of its own lays out its images itself', () => {
  const config = { ...survey([rating('views', { imageCount: 4 })]), spSite: { id: 's', html: '<html></html>' } };
  expect(roundsWarnings(config)).toEqual([]);
});
