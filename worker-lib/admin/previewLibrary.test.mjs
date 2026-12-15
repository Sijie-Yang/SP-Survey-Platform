import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewLibraryTool, sourceKey } from './previewLibrary.mjs';

const env = { R2_PUBLIC_URL: 'https://media.sp-survey.org', R2_BUCKET: { put() {} } };

function fakeRest(row) {
  const calls = [];
  const rest = async (_env, req) => {
    calls.push(req);
    if (req.method === 'PATCH') {
      if (!req.query.includes(`revision=eq.${row.revision}`)) return [];
      row.revision += 1;
      row.preloaded_images = req.body.preloaded_images;
      return [{ ...row }];
    }
    return [{ ...row }];
  };
  return { rest, calls };
}

test('only files already on the platform can be copied in', () => {
  assert.equal(sourceKey(env, 'https://media.sp-survey.org/templates/t1/night/a%201.jpg'), 'templates/t1/night/a 1.jpg');
  assert.equal(sourceKey(env, 'templates/t1/a.png'), 'templates/t1/a.png');
  assert.equal(sourceKey(env, 'https://evil.example/templates/a.jpg'), null);
  assert.equal(sourceKey(env, 'user1/proj/a.jpg'), null);
  assert.equal(sourceKey(env, 'templates/../user1/a.jpg'), null);
  assert.equal(sourceKey(env, 'templates/t1/data.csv'), null);
});

test('add copies into the set folder and records the files; remove takes the set out', async () => {
  const row = { revision: 3, preloaded_images: [{ key: 'skill-preview/a.jpg', url: 'u', name: 'a.jpg', folder: '' }] };
  const { rest } = fakeRest(row);
  const copied = [];
  const deps = {
    rest,
    copy: async (_e, pairs) => { copied.push(...pairs); return { copied: pairs.map((p) => p.to), error: null }; },
    list: async () => ({ objects: [] }),
    remove: async (_e, prefix, keys) => ({ prefix, keys }),
  };
  assert.equal((await previewLibraryTool(env, { action: 'add', set: 'night', sources: ['templates/t/x.jpg'] }, deps)).code, 'CONFIRM_REQUIRED');
  assert.equal((await previewLibraryTool(env, { action: 'add', set: '夜景', sources: ['templates/t/x.jpg'], confirm: true }, deps)).code, 'BAD_REQUEST');
  const out = await previewLibraryTool(env, { action: 'add', set: 'night', sources: ['templates/t/x.jpg', 'templates/u/x.jpg', 'bad'], confirm: true }, deps);
  assert.equal(out.added, 2);
  assert.deepEqual(out.rejected, ['bad']);
  assert.deepEqual(copied.map((p) => p.to), ['skill-preview/night/x.jpg', 'skill-preview/night/x_2.jpg']);
  assert.equal(row.revision, 4);
  assert.deepEqual(row.preloaded_images.map((i) => i.folder), ['', 'night', 'night']);
  const listed = await previewLibraryTool(env, { action: 'list' }, deps);
  assert.deepEqual(listed.sets.map((s) => [s.set, s.count]), [['', 1], ['night', 2]]);
  const removed = await previewLibraryTool(env, { action: 'remove', set: 'night', confirm: true }, deps);
  assert.equal(removed.removed, 2);
  assert.deepEqual(row.preloaded_images.map((i) => i.key), ['skill-preview/a.jpg']);
});
