import { pageMediaFolderNames, sitePreviewMediaFolders } from './spSite';

const pool = [
  { url: 'https://media.example/preview/a.jpg', name: 'a.jpg', type: 'image' },
  { url: 'https://media.example/preview/b.jpg', name: 'b.jpg' },
  { url: 'https://media.example/preview/c.mp4', name: 'c.mp4', type: 'video' },
];
const page = (body) => `<html><body><script>${body}</script></body></html>`;

describe('sitePreviewMediaFolders', () => {
  it('gives every folder the page asks for the whole preview library', () => {
    const media = sitePreviewMediaFolders(pool, { spSite: { html: page("SPSite.getMedia('streets'); SPSite.getMedia(\"other/\")"), mediaFolders: [] } });
    expect(Object.keys(media).sort()).toEqual(['other', 'streets']);
    expect(media.streets.map((m) => m.name)).toEqual(['a.jpg', 'b.jpg']);
  });

  it('includes linked folders and falls back to the root', () => {
    expect(Object.keys(sitePreviewMediaFolders(pool, { spSite: { html: page('SPSite.getMedia(name)'), mediaFolders: ['images'] } }))).toEqual(['images']);
    expect(Object.keys(sitePreviewMediaFolders(pool, { spSite: { html: page('SPSite.getMedia(name)') } }))).toEqual(['']);
  });

  it('puts the library at the root for a page with its own empty image list', () => {
    const media = sitePreviewMediaFolders(pool, { spSite: { html: page('const PHOTO_URLS = [];') } });
    expect(Object.keys(media)).toEqual(['']);
    expect(media[''].length).toBe(2);
  });

  it('hands the samples to the page under the names its rule accepts', () => {
    const config = { spSite: { html: page("SPSite.getMedia('streets')"), exampleFiles: ['s1_before.jpg', 's1_after.jpg', 's2_before.jpg'] } };
    const media = sitePreviewMediaFolders(pool, config);
    expect(media.streets.map((m) => m.name)).toEqual(['s1_before.jpg', 's1_after.jpg', 's2_before.jpg']);
    // Two sample pictures, used in turn.
    expect(media.streets.map((m) => m.url)).toEqual([
      'https://media.example/preview/a.jpg',
      'https://media.example/preview/b.jpg',
      'https://media.example/preview/a.jpg',
    ]);
    // A page with its own empty image list keeps the samples as they are.
    expect(sitePreviewMediaFolders(pool, { spSite: { html: page('const PHOTO_URLS = [];'), exampleFiles: ['x.jpg'] } })[''].map((m) => m.name)).toEqual(['a.jpg', 'b.jpg']);
  });

  it('gives nothing when the preview library is empty', () => {
    expect(sitePreviewMediaFolders([], { spSite: { html: page("SPSite.getMedia('streets')") } })).toEqual({});
  });

  it('reads literal getMedia folder names', () => {
    expect(pageMediaFolderNames("SPSite.getMedia('a'); SPSite . getMedia( `b/c` ); SPSite.getMedia(x)")).toEqual(['a', 'b/c']);
  });
});

describe('exampleNamesFor', () => {
  const { exampleNamesFor } = require('./spSite');
  it('gives each folder the examples that name it, counted on to the wanted number', () => {
    const examples = ['street01_day.jpg', 'street02_day.jpg', 'street01_night.jpg', 'street02_night.jpg'];
    expect(exampleNamesFor(examples, 'night', 6)).toEqual(['street01_night.jpg', 'street02_night.jpg', 'street03_night.jpg', 'street04_night.jpg', 'street05_night.jpg', 'street06_night.jpg']);
    expect(exampleNamesFor(examples, 'day', 3)).toEqual(['street01_day.jpg', 'street02_day.jpg', 'street03_day.jpg']);
  });
  it('keeps pairs together and uses all examples when none names the folder', () => {
    const pairs = ['s01_before.jpg', 's01_after.jpg', 's02_before.jpg', 's02_after.jpg'];
    expect(exampleNamesFor(pairs, 'streets', 8)).toEqual([...pairs, 's03_before.jpg', 's03_after.jpg', 's04_before.jpg', 's04_after.jpg']);
    expect(exampleNamesFor(['photo.jpg'], '', 3)).toEqual(['photo.jpg', 'photo_2.jpg', 'photo_3.jpg']);
    expect(exampleNamesFor(pairs, 'streets', 2)).toEqual(pairs);
  });
});

it('a night folder in the preview gets night names, as many as the sample pictures', () => {
  const twelve = Array.from({ length: 12 }, (_, i) => ({ url: `https://media.example/preview/${i}.jpg`, name: `${i}.jpg`, type: 'image' }));
  const config = { spSite: { html: page("SPSite.getMedia('day'); SPSite.getMedia('night')"), exampleFiles: ['street01_day.jpg', 'street02_day.jpg', 'street01_night.jpg', 'street02_night.jpg'] } };
  const media = sitePreviewMediaFolders(twelve, config);
  expect(media.night).toHaveLength(12);
  expect(media.night.every((m) => /_night\.jpg$/.test(m.name))).toBe(true);
  expect(media.day.every((m) => /_day\.jpg$/.test(m.name))).toBe(true);
});
