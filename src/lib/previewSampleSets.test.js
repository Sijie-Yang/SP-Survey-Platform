import { sampleSetFor } from './previewSampleSets';
import { sitePreviewMediaFolders } from './spSite';

const available = ['night', 'window', 'park'];

test('a folder is filled from the set its words point to', () => {
  expect(sampleSetFor({ folder: 'night_streets', available })).toBe('night');
  expect(sampleSetFor({ folder: '窗景', available })).toBe('window');
  expect(sampleSetFor({ folder: 'images', examples: ['night01.jpg'], available })).toBe('night');
  expect(sampleSetFor({ folder: 'images', html: '<title>夜间街景安全感</title>', available })).toBe('night');
  expect(sampleSetFor({ folder: 'images', html: '<title>Street safety</title>', available })).toBe('');
  expect(sampleSetFor({ folder: 'night', available: [] })).toBe('');
});

test('a night page is previewed with night samples, a day folder of the same page with general ones', () => {
  const pool = [
    { url: 'https://m/skill-preview/a.jpg', name: 'a.jpg', type: 'image', folder: '' },
    { url: 'https://m/skill-preview/night/n1.jpg', name: 'n1.jpg', type: 'image', folder: 'night' },
    { url: 'https://m/skill-preview/window/w1.jpg', name: 'w1.jpg', type: 'image', folder: 'window' },
  ];
  const one = sitePreviewMediaFolders(pool, { spSite: { html: "<title>夜间街景</title><script>SPSite.getMedia('images')</script>" } });
  expect(new Set(one.images.map((m) => m.url))).toEqual(new Set(['https://m/skill-preview/night/n1.jpg']));
  expect(one.images[0].folder).toBe('');
  const two = sitePreviewMediaFolders(pool, { spSite: { html: "<title>白天与夜间</title><script>SPSite.getMedia('day');SPSite.getMedia('night')</script>" } });
  expect(new Set(two.night.map((m) => m.url))).toEqual(new Set(['https://m/skill-preview/night/n1.jpg']));
  expect(new Set(two.day.map((m) => m.url))).toEqual(new Set(['https://m/skill-preview/a.jpg']));
  // A page with its own empty image list keeps the general samples.
  expect(sitePreviewMediaFolders(pool, { spSite: { html: '<script>const PHOTO_URLS = [];</script>' } })[''].map((m) => m.url)).toEqual(['https://m/skill-preview/a.jpg']);
});

test('street pictures stay the general samples; street sounds come from the street set', () => {
  const pool = [
    { url: 'https://m/skill-preview/a.jpg', name: 'a.jpg', type: 'image', folder: '' },
    { url: 'https://m/skill-preview/s.mp3', name: 's.mp3', type: 'audio', folder: '' },
    { url: 'https://m/skill-preview/street/t.mp3', name: 't.mp3', type: 'audio', folder: 'street' },
  ];
  const images = sitePreviewMediaFolders(pool, { spSite: { html: "<title>Street safety</title><img><script>SPSite.getMedia('streets')</script>" } });
  expect(images.streets[0].url).toBe('https://m/skill-preview/a.jpg');
  const sounds = sitePreviewMediaFolders(pool, { spSite: { html: "<title>城市声景</title><script>new Audio(SPSite.getMedia('sounds')[0].url)</script>" } });
  expect(sounds.sounds[0].url).toBe('https://m/skill-preview/street/t.mp3');
});

test('a page that draws more files than the usual samples gets that many, each under its own name and address', () => {
  const few = Array.from({ length: 40 }, (_, i) => ({ url: `https://m/skill-preview/s${i}.jpg`, name: `s${i}.jpg`, folder: '' }));
  const html = "<img><script>SPSite.draw('images', 50)</script>";
  const images = sitePreviewMediaFolders(few, { spSite: { html } }).images;
  expect(images).toHaveLength(50);
  expect(new Set(images.map((m) => m.name)).size).toBe(50);
  expect(new Set(images.map((m) => m.url)).size).toBe(50);
  expect(images[40].url).toBe('https://m/skill-preview/s0.jpg#2');
  // A page that asks for no more than the usual number is given what it got before.
  expect(sitePreviewMediaFolders(few, { spSite: { html: "<img><script>SPSite.draw('images', 6)</script>" } }).images).toHaveLength(40);
  // Never more than the cap.
  expect(sitePreviewMediaFolders(few, { spSite: { html: "<img><script>SPSite.draw('images', 5000)</script>" } }).images.length).toBeLessThanOrEqual(200);
});
