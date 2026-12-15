import { ALL_FILES, filesInFolder, libraryFiles, libraryRef, objectsToDelete, withoutFiles } from './studioMedia';

const project = {
  id: 'p1',
  userId: 'u1',
  preloadedImages: [
    { key: 'u1/p1/streets/b__1.jpg', url: 'https://m/u1/p1/streets/b__1.jpg', name: 'b.jpg', folder: 'streets' },
    { key: 'u1/p1/streets/night/a__2.jpg', url: 'https://m/u1/p1/streets/night/a__2.jpg', name: 'a.jpg', folder: 'streets/night' },
    { key: 'u1/p1/c__3.jpg', url: 'https://m/u1/p1/c__3.jpg', name: 'c.jpg', folder: '' },
    { key: 'u1/p1/clips/d__4.mp4', url: 'https://m/u1/p1/clips/d__4.mp4', name: 'd.mp4', folder: 'clips' },
  ],
};

test('library files are sorted by name and carry where they are stored', () => {
  const files = libraryFiles(project);
  expect(files.map((f) => f.name)).toEqual(['a.jpg', 'b.jpg', 'c.jpg', 'd.mp4']);
  expect(files[0].ref).toBe('u1/p1/streets/night/a__2.jpg');
  expect(files[3].type).toBe('video');
});

test('a folder shows its own files and its subfolders; the empty choice shows loose files', () => {
  const files = libraryFiles(project);
  expect(filesInFolder(files, ALL_FILES)).toHaveLength(4);
  expect(filesInFolder(files, 'streets').map((f) => f.name)).toEqual(['a.jpg', 'b.jpg']);
  expect(filesInFolder(files, '').map((f) => f.name)).toEqual(['c.jpg']);
});

test('deleting takes the files out of the list and keeps the rest in order', () => {
  const left = withoutFiles(project.preloadedImages, ['u1/p1/c__3.jpg', 'u1/p1/streets/b__1.jpg']);
  expect(left.map((e) => e.name)).toEqual(['a.jpg', 'd.mp4']);
  expect(libraryRef('https://example.org/x.jpg')).toBe('https://example.org/x.jpg');
});

test('stored objects are deleted only when they are the project\'s own and the published version does not show them', () => {
  const refs = ['u1/p1/c__3.jpg', 'u1/p1/streets/b__1.jpg', 'templates/t/x.jpg'];
  const release = { media: { preloadedImages: [{ key: 'u1/p1/streets/b__1.jpg' }] } };
  expect(objectsToDelete(refs, project, release)).toEqual(['u1/p1/c__3.jpg']);
  expect(objectsToDelete(refs, project, undefined)).toEqual(['u1/p1/c__3.jpg', 'u1/p1/streets/b__1.jpg']);
  // The live version could not be read: nothing is deleted.
  expect(objectsToDelete(refs, project, null)).toEqual([]);
});
