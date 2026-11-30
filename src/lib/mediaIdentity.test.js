/**
 * @jest-environment node
 */
import { mediaDisplayName, mediaIdentityKey, mediaUploadName, resolveMediaAnswerKey, stimulusUnitKey, stimulusUnitLabel, stimulusUnitLabels } from './mediaIdentity';
import { computeQuestionTrueSkill } from './trueskill';
import { computeQuestionIrr } from './reliability';
import { syntheticResponses, syntheticSurveyConfig } from './__fixtures__/syntheticResults';

test('identity keys drop signatures and hashes and stay stable on repeat calls', () => {
  const signed = 'https://cdn.example.org/a/park.jpg?X-Amz-Signature=abc&v=2&token=t#frag';
  const first = mediaIdentityKey(signed);
  expect(first).toBe('https://cdn.example.org/a/park.jpg?v=2');
  expect(mediaIdentityKey(signed)).toBe(first);
  expect(mediaIdentityKey({ url: signed })).toBe(first);
  expect(mediaIdentityKey('https://cdn.example.org/a/park.jpg?v=2&X-Amz-Expires=1')).toBe(first);
  expect(mediaIdentityKey('/local/park.jpg#x')).toBe('/local/park.jpg');
  expect(resolveMediaAnswerKey('park.jpg', [signed, 'https://cdn.example.org/b/lake.jpg'])).toBe(first);
});

test('analysis over 500 responses parses each distinct media URL once', () => {
  const config = syntheticSurveyConfig();
  const rows = syntheticResponses(500, { config });
  const NativeURL = global.URL;
  let parsed = 0;
  global.URL = class CountingURL extends NativeURL {
    constructor(...args) { super(...args); parsed += 1; }
  };
  try {
    ['safe', 'lively'].forEach((name) => computeQuestionTrueSkill(rows, name));
    config.pages.flatMap((p) => p.elements).forEach((q) => computeQuestionIrr(rows, q));
  } finally {
    global.URL = NativeURL;
  }
  expect(parsed).toBeLessThanOrEqual(config.pages[1].elements[0].selectedImageUrls.length);
});

describe('images are shown by the name they were uploaded with', () => {
  const id = (n) => `0a1b2c3d-1111-2222-3333-44445555666${n}`;
  const a = `https://media.example.org/u/p/streets/street_11__${id(1)}.jpg`;
  const b = `https://media.example.org/u/p/streets/street%2012__${id(2)}.jpg?v=2`;

  test('the storage id is left out of the name, and only of the name', () => {
    expect(mediaUploadName(a)).toBe('street_11.jpg');
    expect(mediaUploadName(b)).toBe('street 12.jpg');
    expect(mediaUploadName(`street_11__${id(1)}`)).toBe('street_11');
    expect(mediaUploadName('plain__name.jpg')).toBe('plain__name.jpg');
    // Identity still tells the two files apart.
    expect(mediaDisplayName(a)).toBe(`street_11__${id(1)}.jpg`);
    expect(mediaIdentityKey(a)).toBe(a);
  });

  test('labels: one image, a group shown together, and values that are not files', () => {
    expect(stimulusUnitLabel(a)).toBe('street_11.jpg');
    expect(stimulusUnitLabel(stimulusUnitKey([a, b]))).toBe('street_11.jpg + street 12.jpg');
    expect(stimulusUnitLabel(`street_11__${id(1)}.jpg`)).toBe('street_11.jpg');
    expect(stimulusUnitLabel('overall')).toBe('overall');
    expect(stimulusUnitLabel('Very good')).toBe('Very good');
  });

  test('two files of one name in one table get their folder, then the stored name', () => {
    const day = `https://media.example.org/u/p/day/1__${id(1)}.jpg`;
    const night = `https://media.example.org/u/p/night/1__${id(2)}.jpg`;
    const twice = `https://media.example.org/u/p/day/1__${id(3)}.jpg`;
    const labels = stimulusUnitLabels([day, night, a]);
    expect(labels.get(day)).toBe('day/1.jpg');
    expect(labels.get(night)).toBe('night/1.jpg');
    expect(labels.get(a)).toBe('street_11.jpg');
    const same = stimulusUnitLabels([day, twice]);
    expect(same.get(day)).toBe(`1__${id(1)}.jpg`);
    expect(same.get(twice)).toBe(`1__${id(3)}.jpg`);
  });
});
