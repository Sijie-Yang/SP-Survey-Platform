import {
  ALL_FILES,
  filesInFolder,
  libraryFiles,
  libraryRef,
  moveFiles,
  objectsToDelete,
  searchFiles,
  withFolder,
  withoutFiles,
  withoutFolder,
} from './studioMedia';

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

test('search finds files by every word typed, capitals ignored', () => {
  const files = libraryFiles(project);
  expect(searchFiles(files, '').length).toBe(4);
  expect(searchFiles(files, 'A.JPG').map((f) => f.name)).toEqual(['a.jpg']);
  expect(searchFiles(files, 'jpg b').map((f) => f.name)).toEqual(['b.jpg']);
  expect(searchFiles(files, 'nothing')).toEqual([]);
});

test('moving changes only where the library lists a file; its stored place and link stay', () => {
  const { preloadedImages, moved } = moveFiles(project.preloadedImages, ['u1/p1/c__3.jpg', 'u1/p1/streets/b__1.jpg'], 'streets', project);
  expect(moved).toBe(1); // b.jpg is already there
  const c = preloadedImages.find((e) => e.name === 'c.jpg');
  expect(c).toMatchObject({ key: 'u1/p1/c__3.jpg', url: 'https://m/u1/p1/c__3.jpg', folder: 'streets', logicalFolder: 'streets' });
  expect(filesInFolder(libraryFiles({ ...project, preloadedImages }), 'streets').map((f) => f.name)).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
});

test('moving to no folder takes a file out of its folder even though its stored path has one', () => {
  const { preloadedImages, moved } = moveFiles(project.preloadedImages, ['u1/p1/clips/d__4.mp4'], '', project);
  expect(moved).toBe(1);
  expect(filesInFolder(libraryFiles({ ...project, preloadedImages }), '').map((f) => f.name)).toEqual(['c.jpg', 'd.mp4']);
});

test('a new folder joins the folder list once; removing it takes it out again', () => {
  const added = withFolder({ mediaFolders: ['streets'] }, ' night / wet ');
  expect(added.mediaFolders).toEqual(['night/wet', 'streets']);
  expect(withFolder(added, 'night/wet')).toBe(added);
  expect(withoutFolder(added, 'night/wet').mediaFolders).toEqual(['streets']);
});
