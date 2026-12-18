import { CHUNK_RELOAD_GAP_MS, CHUNK_RELOADS_A_MINUTE, chunkUrlFromError, isChunkLoadError, recoverFromChunkError } from './chunkRecovery';

const chunkError = () => Object.assign(
  new Error('Loading chunk 146 failed.\n(missing: https://sp-survey.org/static/js/146.03eb8ccb.chunk.js)'),
  { name: 'ChunkLoadError', request: 'https://sp-survey.org/static/js/146.03eb8ccb.chunk.js' },
);
const memory = () => { const data = {}; return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); } }; };

describe('a part of the app failed to load', () => {
  test('that error is told from any other', () => {
    expect(isChunkLoadError(chunkError())).toBe(true);
    expect(isChunkLoadError(new Error('Loading CSS chunk 12 failed.'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://x/y.js'))).toBe(true);
    expect(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'pages')"))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });

  test('the file is taken from the error, and only when it is this site\'s own', () => {
    const origin = 'https://sp-survey.org';
    expect(chunkUrlFromError(chunkError(), origin)).toBe('https://sp-survey.org/static/js/146.03eb8ccb.chunk.js');
    expect(chunkUrlFromError(new Error('Loading chunk 146 failed.\n(missing: https://sp-survey.org/static/js/146.x.chunk.js)'), origin))
      .toBe('https://sp-survey.org/static/js/146.x.chunk.js');
    expect(chunkUrlFromError({ request: '/static/js/7.a.chunk.js' }, origin)).toBe('https://sp-survey.org/static/js/7.a.chunk.js');
    expect(chunkUrlFromError({ request: 'https://elsewhere.example/x.js' }, origin)).toBe('');
    expect(chunkUrlFromError(new Error('boom'), origin)).toBe('');
  });

  test('the file is fetched past the cache, then the page is reloaded', async () => {
    const calls = [];
    const fetchFile = jest.fn(async (url, init) => { calls.push(['fetch', url, init.cache]); });
    const reload = jest.fn(() => calls.push(['reload']));
    const error = chunkError();
    error.request = `${window.location.origin}/static/js/146.03eb8ccb.chunk.js`;
    const done = await recoverFromChunkError(error, { storage: memory(), now: 1000000, fetchFile, reload });
    expect(done).toBe(true);
    expect(calls).toEqual([['fetch', `${window.location.origin}/static/js/146.03eb8ccb.chunk.js`, 'reload'], ['reload']]);
  });

  test('a reload that did not help is not tried again within a minute', async () => {
    const storage = memory();
    const reload = jest.fn();
    const fetchFile = jest.fn(async () => {});
    expect(await recoverFromChunkError(chunkError(), { storage, now: 1000000, fetchFile, reload })).toBe(true);
    expect(await recoverFromChunkError(chunkError(), { storage, now: 1000000 + 5000, fetchFile, reload })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    // Later (the next update of the site, say) it is tried again.
    expect(await recoverFromChunkError(chunkError(), { storage, now: 1000000 + CHUNK_RELOAD_GAP_MS + 1, fetchFile, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  test('a page that needs several files: each file gets its own try, a few in a minute at most', async () => {
    const storage = memory();
    const reload = jest.fn();
    const fetchFile = jest.fn(async () => {});
    const of = (n) => ({ name: 'ChunkLoadError', message: `Loading chunk ${n} failed.`, request: `/static/js/${n}.chunk.js` });
    for (let n = 1; n <= CHUNK_RELOADS_A_MINUTE; n += 1) {
      expect(await recoverFromChunkError(of(n), { storage, now: 1000 + n, fetchFile, reload })).toBe(true);
    }
    expect(await recoverFromChunkError(of(99), { storage, now: 2000, fetchFile, reload })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(CHUNK_RELOADS_A_MINUTE);
  });

  test('another kind of error is left alone; a failed fetch still reloads; no storage, no reload', async () => {
    const reload = jest.fn();
    expect(await recoverFromChunkError(new Error('boom'), { storage: memory(), reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(await recoverFromChunkError(chunkError(), { storage: memory(), now: 5, fetchFile: async () => { throw new Error('offline'); }, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    // Storage that cannot be written (private mode): the reload could not be counted, so it is not started.
    const closed = { getItem: () => null, setItem: () => { throw new Error('denied'); } };
    expect(await recoverFromChunkError(chunkError(), { storage: closed, reload })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
