import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHealth, runHealthChecks, overallStatus, timedCheck, resetHealthMemoryForTests } from './health.mjs';

const okDeps = (over = {}) => ({
  db: async () => [],
  storage: async () => {},
  queue: async () => ({ configured: true, stuck: false }),
  model: async () => null,
  ...over,
});

test('all parts ok → 200 and status ok', async () => {
  resetHealthMemoryForTests();
  const res = await handleHealth(new Request('https://x/api/health'), okDeps(), { now: 1_000_000 });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'ok');
  assert.deepEqual(Object.keys(body.components).sort(), ['database', 'freeModel', 'queue', 'storage']);
  assert.equal(body.components.database.status, 'ok');
});

test('database failure → 503 with a short code and no error text', async () => {
  resetHealthMemoryForTests();
  const res = await handleHealth(new Request('https://x/api/health'), okDeps({
    db: async () => { throw new Error('secret connection string leaked here'); },
  }), { now: 2_000_000 });
  assert.equal(res.status, 503);
  const text = await res.text();
  assert.ok(!text.includes('secret'));
  const body = JSON.parse(text);
  assert.equal(body.status, 'down');
  assert.equal(body.components.database.code, 'error');
});

test('stuck queue counts as down', async () => {
  resetHealthMemoryForTests();
  const out = await runHealthChecks(okDeps({ queue: async () => ({ configured: true, stuck: true }) }));
  assert.equal(out.status, 'down');
  assert.equal(out.components.queue.code, 'runs_waiting_over_10_min');
});

test('no free model configured is not an outage', async () => {
  resetHealthMemoryForTests();
  const out = await runHealthChecks(okDeps({ model: async () => ({ status: 'not_configured' }) }));
  assert.equal(out.components.freeModel.status, 'not_configured');
  assert.equal(out.status, 'ok');
});

test('a failing free model makes the site not ok', async () => {
  resetHealthMemoryForTests();
  const out = await runHealthChecks(okDeps({ model: async () => { throw new Error('401'); } }));
  assert.equal(out.status, 'down');
});

test('answer reused for 60 s, model call reused for 30 min', async () => {
  resetHealthMemoryForTests();
  let dbCalls = 0;
  let modelCalls = 0;
  const deps = okDeps({
    db: async () => { dbCalls += 1; },
    model: async () => { modelCalls += 1; },
  });
  const t0 = 10_000_000;
  await handleHealth(new Request('https://x/api/health'), deps, { now: t0 });
  await handleHealth(new Request('https://x/api/health'), deps, { now: t0 + 30_000 });
  assert.equal(dbCalls, 1);
  await handleHealth(new Request('https://x/api/health'), deps, { now: t0 + 61_000 });
  assert.equal(dbCalls, 2);
  assert.equal(modelCalls, 1);
  await handleHealth(new Request('https://x/api/health'), deps, { now: t0 + 31 * 60_000 });
  assert.equal(modelCalls, 2);
});

test('slow and timed-out checks', async () => {
  const slow = await timedCheck(() => new Promise((r) => setTimeout(r, 30)), { slowMs: 10 });
  assert.equal(slow.status, 'slow');
  const late = await timedCheck(() => new Promise((r) => setTimeout(r, 200)), { timeoutMs: 20 });
  assert.equal(late.status, 'down');
  assert.equal(late.code, 'timeout');
  assert.equal(overallStatus({ a: { status: 'ok' }, b: { status: 'slow' } }), 'slow');
});

test('?part= answers for one part only', async () => {
  resetHealthMemoryForTests();
  const deps = okDeps({ storage: async () => { throw new Error('x'); } });
  const now = 50_000_000;
  const all = await handleHealth(new Request('https://x/api/health'), deps, { now });
  assert.equal(all.status, 503);
  const db = await handleHealth(new Request('https://x/api/health?part=database'), deps, { now });
  assert.equal(db.status, 200);
  const st = await handleHealth(new Request('https://x/api/health?part=storage'), deps, { now });
  assert.equal(st.status, 503);
  assert.equal((await st.json()).part.status, 'down');
  const bad = await handleHealth(new Request('https://x/api/health?part=nope'), deps, { now });
  assert.equal(bad.status, 400);
});

test('?part=model is ok when no free model is set', async () => {
  resetHealthMemoryForTests();
  const res = await handleHealth(new Request('https://x/api/health?part=model'),
    okDeps({ model: async () => ({ status: 'not_configured' }) }), { now: 60_000_000 });
  assert.equal(res.status, 200);
});
