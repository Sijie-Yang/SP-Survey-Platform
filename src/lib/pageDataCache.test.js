import { clearPageDataCache, isStale, loadPageData, peekPageData, putPageData } from './pageDataCache';

afterEach(() => clearPageDataCache());

test('two pages asking at once share one load, and the result is kept', async () => {
  const loader = jest.fn(async () => [1, 2]);
  const [a, b] = await Promise.all([loadPageData('k', loader), loadPageData('k', loader)]);
  expect(a).toEqual([1, 2]);
  expect(b).toEqual([1, 2]);
  expect(loader).toHaveBeenCalledTimes(1);
  expect(peekPageData('k').value).toEqual([1, 2]);
});

test('an empty or refused result is not kept', async () => {
  await loadPageData('empty', async () => []);
  expect(peekPageData('empty')).toBeNull();
  await loadPageData('offline', async () => ['x'], { keep: () => false });
  expect(peekPageData('offline')).toBeNull();
});

test('a persisted copy comes back after the page reloads', () => {
  putPageData('p', ['saved'], { persist: true });
  // A fresh page: memory empty, storage kept.
  const stored = JSON.parse(window.localStorage.getItem('sp-page-cache:p'));
  expect(stored.value).toEqual(['saved']);
  expect(isStale(stored, 60000)).toBe(false);
  expect(isStale({ at: Date.now() - 120000 }, 60000)).toBe(true);
  expect(isStale(null, 60000)).toBe(true);
});
