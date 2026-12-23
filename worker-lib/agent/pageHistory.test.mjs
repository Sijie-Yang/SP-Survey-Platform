import test from 'node:test';
import assert from 'node:assert/strict';
import { keepReplacedPage, listPageHistory, PAGE_HISTORY_KEEP, pageHistoryPrefix, readHistoryName, readPageHistory } from './pageHistory.mjs';

function fakeBucket() {
  const objects = new Map();
  return {
    objects,
    async put(key, body) { objects.set(key, typeof body === 'string' ? new TextEncoder().encode(body) : body); },
    async get(key) { const bytes = objects.get(key); return bytes ? { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) } : null; },
    async list({ prefix }) { return { objects: [...objects.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, size: objects.get(key).length })), truncated: false }; },
    async delete(keys) { keys.forEach((k) => objects.delete(k)); },
  };
}
const envWith = (bucket) => ({ R2_BUCKET: bucket });
const at = (iso) => () => new Date(iso);

test('the page that was stored is kept when another page replaces it, with who wrote it and what replaced it', async () => {
  const bucket = fakeBucket();
  const env = envWith(bucket);
  const kept = await keepReplacedPage(env, {
    projectId: 'proj_1',
    previous: { id: 's1', html: '<p>first</p>', writtenBy: 'assistant', importedAt: '2026-12-23T08:59:00.000Z' },
    next: { html: '<p>second</p>' },
    replacedBy: 'assistant',
    now: at('2026-12-23T09:01:00.000Z'),
  });
  assert.equal(kept.kept, true);
  assert.ok(kept.key.startsWith(pageHistoryPrefix('proj_1')));
  const { pages } = await listPageHistory(env, 'proj_1');
  assert.equal(pages.length, 1);
  assert.deepEqual({ replacedAt: pages[0].replacedAt, writtenBy: pages[0].writtenBy, replacedBy: pages[0].replacedBy }, { replacedAt: '2026-12-23T09:01:00.000Z', writtenBy: 'assistant', replacedBy: 'assistant' });
  const page = await readPageHistory(env, 'proj_1', pages[0].name);
  assert.equal(page.html, '<p>first</p>');
  assert.equal(page.savedAt, '2026-12-23T08:59:00.000Z');
  // Another study's name, or a made-up one, reads nothing.
  assert.equal(await readPageHistory(env, 'proj_2', pages[0].name), null);
  assert.equal(await readPageHistory(env, 'proj_1', '../x.json'), null);
});

test('nothing is kept for a first page, for the same page saved again, or without storage', async () => {
  const bucket = fakeBucket();
  const env = envWith(bucket);
  assert.equal((await keepReplacedPage(env, { projectId: 'p', previous: null, next: { html: '<p>a</p>' }, replacedBy: 'upload' })).kept, false);
  assert.equal((await keepReplacedPage(env, { projectId: 'p', previous: { html: '<p>a</p>' }, next: { html: '<p>a</p>' }, replacedBy: 'upload' })).kept, false);
  assert.equal(bucket.objects.size, 0);
  assert.equal((await keepReplacedPage({}, { projectId: 'p', previous: { html: '<p>a</p>' }, next: { html: '<p>b</p>' }, replacedBy: 'upload' })).kept, false);
});

test('a storage failure never reaches the save it belongs to', async () => {
  const env = envWith({ put: async () => { throw new Error('storage down'); } });
  assert.deepEqual(await keepReplacedPage(env, { projectId: 'p', previous: { html: '<p>a</p>' }, next: { html: '<p>b</p>' }, replacedBy: 'upload' }), { kept: false });
});

test('a page that is removed is kept too, and only the newest pages stay', async () => {
  const bucket = fakeBucket();
  const env = envWith(bucket);
  for (let i = 0; i < PAGE_HISTORY_KEEP + 3; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await keepReplacedPage(env, {
      projectId: 'p',
      previous: { html: `<p>${i}</p>` },
      next: i === 0 ? null : { html: `<p>${i + 1}</p>` },
      replacedBy: 'upload',
      now: at(new Date(Date.UTC(2026, 11, 23, 9, 0, i)).toISOString()),
    });
  }
  const { pages } = await listPageHistory(env, 'p');
  assert.equal(pages.length, PAGE_HISTORY_KEEP);
  // Newest first; the three oldest are gone.
  assert.equal((await readPageHistory(env, 'p', pages[0].name)).html, `<p>${PAGE_HISTORY_KEEP + 2}</p>`);
  assert.equal((await readPageHistory(env, 'p', pages[pages.length - 1].name)).html, '<p>3</p>');
});

test('an object name that is not a kept page is not read as one', () => {
  assert.equal(readHistoryName('_page-history/p/notes.txt'), null);
  assert.equal(readHistoryName('20261223T090100000Z__assistant__upload__00ff.json').replacedBy, 'upload');
});
