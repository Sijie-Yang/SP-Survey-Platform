import test from 'node:test';
import assert from 'node:assert/strict';
import { handleParticipantFiles, safeFileName, PARTICIPANT_FILE_MAX_COUNT } from './participantFiles.mjs';

const TOKEN = 't'.repeat(32);

function fakeDeps(over = {}) {
  const store = new Map();
  const records = [];
  const deps = {
    store,
    records,
    newId: () => 'aaaaaaaa-1111-2222-3333-444444444444',
    tokenOk: async (project, participant, token) => token === TOKEN,
    countFiles: async () => records.length,
    addFileRecord: async (projectId, participantId, item) => { records.push({ projectId, participantId, item }); },
    researcherToken: async (req) => (req.headers.get('authorization') ? 'jwt' : null),
    findFileForResearcher: async (access, projectId, fileId) => records.find((r) => r.projectId === projectId && r.item.id === fileId)?.item || null,
    findFileForParticipant: async (projectId, participantId, fileId) => records.find((r) => r.projectId === projectId && r.participantId === participantId && r.item.id === fileId)?.item || null,
    put: async (key, body, type) => { store.set(key, { body, contentType: type }); },
    get: async (key) => store.get(key) || null,
    remove: async (key) => { store.delete(key); },
    ...over,
  };
  return deps;
}

function upload(body, headers = {}) {
  return new Request('https://x/api/participant-files', {
    method: 'POST',
    body,
    headers: { 'content-type': 'image/jpeg', 'x-sp-project': 'proj_1', 'x-sp-participant': 'p_1', 'x-sp-token': TOKEN, 'x-sp-file-name': encodeURIComponent('街道 photo.JPG'), 'x-sp-file-label': encodeURIComponent('street'), ...headers },
  });
}

test('other paths are not handled', async () => {
  assert.equal(await handleParticipantFiles(new Request('https://x/api/other'), fakeDeps()), null);
});

test('a participant saves a file; it is listed as theirs and kept outside the image library', async () => {
  const deps = fakeDeps();
  const res = await handleParticipantFiles(upload(new Uint8Array([1, 2, 3])), deps);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.file.size, 3);
  assert.equal(body.file.label, 'street');
  assert.equal(deps.records.length, 1);
  assert.equal(deps.records[0].participantId, 'p_1');
  const key = deps.records[0].item.key;
  assert.match(key, /^_participant-files\/proj_1\/aaaaaaaa-1111-2222-3333-444444444444\/photo\.JPG$/);
  assert.ok(deps.store.has(key));
});

test('a wrong token saves nothing', async () => {
  const deps = fakeDeps();
  const res = await handleParticipantFiles(upload(new Uint8Array([1]), { 'x-sp-token': 'x'.repeat(32) }), deps);
  assert.equal(res.status, 403);
  assert.equal(deps.store.size, 0);
});

test('too many files are refused before anything is stored', async () => {
  const deps = fakeDeps({ countFiles: async () => PARTICIPANT_FILE_MAX_COUNT });
  const res = await handleParticipantFiles(upload(new Uint8Array([1])), deps);
  assert.equal(res.status, 429);
  assert.equal(deps.store.size, 0);
});

test('a file that could not be listed is removed again', async () => {
  const deps = fakeDeps({ addFileRecord: async () => { throw new Error('db down'); } });
  await assert.rejects(() => handleParticipantFiles(upload(new Uint8Array([1])), deps));
  assert.equal(deps.store.size, 0);
});

test('the researcher reads a file back; the participant who saved it too; nobody else', async () => {
  const deps = fakeDeps();
  await handleParticipantFiles(upload(new Uint8Array([7, 8])), deps);
  const id = deps.records[0].item.id;
  const asResearcher = await handleParticipantFiles(new Request(`https://x/api/participant-files?project=proj_1&file=${id}`, { headers: { authorization: 'Bearer a.b.c' } }), deps);
  assert.equal(asResearcher.status, 200);
  assert.equal(asResearcher.headers.get('content-type'), 'image/jpeg');
  const asParticipant = await handleParticipantFiles(new Request(`https://x/api/participant-files?project=proj_1&file=${id}`, { headers: { 'x-sp-project': 'proj_1', 'x-sp-participant': 'p_1', 'x-sp-token': TOKEN } }), deps);
  assert.equal(asParticipant.status, 200);
  const stranger = await handleParticipantFiles(new Request(`https://x/api/participant-files?project=proj_1&file=${id}`, { headers: { 'x-sp-project': 'proj_1', 'x-sp-participant': 'p_2', 'x-sp-token': 'y'.repeat(32) } }), deps);
  assert.equal(stranger.status, 403);
});

test('a record pointing outside its own study is never served', async () => {
  const deps = fakeDeps({ findFileForResearcher: async () => ({ id: 'aaaaaaaa-1111', key: 'user123/proj_9/secret.jpg' }) });
  const res = await handleParticipantFiles(new Request('https://x/api/participant-files?project=proj_1&file=aaaaaaaa-1111', { headers: { authorization: 'Bearer a.b.c' } }), deps);
  assert.equal(res.status, 404);
});

test('file names are made safe and always keep an extension', () => {
  assert.equal(safeFileName('../../etc/passwd'), 'passwd.bin');
  assert.equal(safeFileName('', 'image/png'), 'file.png');
  assert.equal(safeFileName('track.gpx'), 'track.gpx');
});
