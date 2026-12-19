import { currentMediaUrl, withCurrentMediaUrls } from './mediaHost';
import { mediaIdentityKey } from './mediaIdentity';

const OLD = 'https://pub-6c5a1831a6254dd88b26e2dc199bfd94.r2.dev';
const NEW = 'https://media.sp-survey.org';

test('an old media address becomes the current one, everything else is untouched', () => {
  expect(currentMediaUrl(`${OLD}/u1/p1/a.jpg`)).toBe(`${NEW}/u1/p1/a.jpg`);
  expect(currentMediaUrl(`<img src="${OLD}/a.jpg"><img src="${OLD}/b.jpg">`)).toBe(`<img src="${NEW}/a.jpg"><img src="${NEW}/b.jpg">`);
  expect(currentMediaUrl(`${NEW}/a.jpg`)).toBe(`${NEW}/a.jpg`);
  expect(currentMediaUrl('https://pub-other.r2.dev/a.jpg')).toBe('https://pub-other.r2.dev/a.jpg');
  expect(currentMediaUrl(null)).toBe(null);
  expect(currentMediaUrl(3)).toBe(3);
});

test('rows are rewritten at any depth, and returned as they are when nothing is old', () => {
  const clean = { a: [{ url: `${NEW}/a.jpg` }], n: 1, when: new Date(0) };
  expect(withCurrentMediaUrls(clean)).toBe(clean);
  const row = { preloaded_images: [{ name: 'a.jpg', url: `${OLD}/a.jpg` }, { name: 'b.jpg', url: `${NEW}/b.jpg` }], survey_config: { spSite: { html: `<img src='${OLD}/a.jpg'>` } }, keep: clean };
  const out = withCurrentMediaUrls(row);
  expect(out).not.toBe(row);
  expect(out.preloaded_images[0].url).toBe(`${NEW}/a.jpg`);
  expect(out.preloaded_images[1]).toBe(row.preloaded_images[1]);
  expect(out.survey_config.spSite.html).toBe(`<img src='${NEW}/a.jpg'>`);
  expect(out.keep).toBe(clean);
  expect(row.preloaded_images[0].url).toBe(`${OLD}/a.jpg`);
});

test('analysis sees one image, whichever address a response recorded', () => {
  expect(mediaIdentityKey(`${OLD}/u1/p1/a.jpg`)).toBe(mediaIdentityKey(`${NEW}/u1/p1/a.jpg`));
  expect(mediaIdentityKey({ url: `${OLD}/u1/p1/a.jpg` })).toBe(`${NEW}/u1/p1/a.jpg`);
  expect(mediaIdentityKey(`${NEW}/u1/p1/a.jpg`)).not.toBe(mediaIdentityKey(`${NEW}/u1/p1/b.jpg`));
});
