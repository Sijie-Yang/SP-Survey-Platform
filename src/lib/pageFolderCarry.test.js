import { carryOldPageFolders, foldersPageStillUses, pageUsesImages } from './pageFolderCarry';

const site = (html, extra = {}) => ({ spSite: { id: 's', html, ...extra }, pages: [] });

test('pages that show images in any of the four ways', () => {
  expect(pageUsesImages(site('<script>SPSite.getMedia("streets")</script>'))).toBe(true);
  expect(pageUsesImages(site('<script>const PHOTO_URLS = [];</script>'))).toBe(true);
  expect(pageUsesImages({ ...site('<p></p>'), pages: [{ elements: [{ type: 'imagepicker', name: 'q', imageCount: 2 }] }] })).toBe(true);
  expect(pageUsesImages({ ...site('<p></p>'), pages: [{ elements: [{ type: 'custom', name: 'q', mediaSlots: [{ count: 1 }] }] }] })).toBe(true);
  expect(pageUsesImages({ ...site('<script>const choices = ["a"];</script>'), pages: [{ elements: [{ type: 'ranking', name: 'r' }] }] })).toBe(false);
});

test('a folder the page names in its code is kept even without image questions', () => {
  const config = site('<img src="streets/a.jpg">', { mediaFolders: ['streets', 'old'] });
  expect(foldersPageStillUses(config)).toEqual(['streets']);
});

test('a rewritten page keeps the old folders only while it shows images', () => {
  const base = site('<script>SPSite.getMedia("streets")</script>', { mediaFolders: ['streets'] });
  const withImages = carryOldPageFolders(site('<script>const photos = [];</script>'), base, null);
  expect(withImages.spSite.mediaFolders).toEqual(['streets']);
  const textOnly = carryOldPageFolders(site('<p>Questions only</p>'), base, null);
  expect(textOnly.spSite.mediaFolders).toBeUndefined();
  // The new page's own folders or upload plan win.
  expect(carryOldPageFolders(site('<p></p>', { mediaFolders: ['new'] }), base, null).spSite.mediaFolders).toEqual(['new']);
});
