import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fetchAllResponses } from './resultsHandlers.mjs';

const PROJECT_ID = 'proj_big_1';
const env = { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a' };

const contractOf = (version) => ({
  questions: [{ name: 'pick', type: 'imagepicker', images: Array.from({ length: 50 }, (_, i) => `https://media.sp-survey.org/u/p/v${version}_${i}.jpg`) }],
});

function makeRows(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: `r${String(i).padStart(4, '0')}`,
    project_id: PROJECT_ID,
    participant_id: `P${i}`,
    created_at: new Date(Date.UTC(2026, 8, 1, 0, i)).toISOString(),
    responses: { pick: `v_${i}` },
    displayed_images: null,
    // Keys in the order the database returns them (shorter first).
    survey_metadata: {
      seq: i,
      survey_revision: i < 400 ? 'rev-1' : 'rev-2',
      ...(i === 7 ? {} : { survey_response_contract: contractOf(i < 400 ? 1 : 2) }),
      a_key_longer_than_the_contract_key: true,
    },
  }));
}

/** The database as the Worker sees it: key pages by cursor, rows by id, and the slim-rows function. */
function stubDb(rows, { rpc = true, breakId = null, dropId = null } = {}) {
  const original = globalThis.fetch;
  const calls = { rpc: 0, contractsSent: 0, plain: 0, reads: [], maxAtOnce: 0 };
  let running = 0;
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const sorted = [...rows].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.pathname.endsWith('/rest/v1/rpc/survey_response_rows')) {
      if (!rpc) return json({ code: 'PGRST202', message: 'no such function' }, 404);
      calls.rpc += 1;
      const { p_ids: ids, p_known_contracts: known } = JSON.parse(init.body);
      calls.reads.push(ids.length);
      running += 1;
      calls.maxAtOnce = Math.max(calls.maxAtOnce, running);
      await new Promise((resolve) => setTimeout(resolve, 2));
      running -= 1;
      const picked = sorted.filter((r) => ids.includes(String(r.id)) && r.id !== dropId);
      const contracts = {};
      const refs = [];
      const out = picked.map((r) => {
        const contract = r.survey_metadata.survey_response_contract;
        if (!contract) { refs.push(null); return r; }
        const key = createHash('md5').update(JSON.stringify(contract)).digest('hex');
        refs.push(key);
        if (!known.includes(key)) contracts[key] = contract;
        const { survey_response_contract: _omit, ...meta } = r.survey_metadata;
        return { ...r, survey_metadata: meta };
      });
      calls.contractsSent += Object.keys(contracts).length;
      return json({ rows: out, refs, contracts });
    }
    if (u.pathname.endsWith('/rest/v1/survey_responses')) {
      const ids = u.searchParams.get('id');
      if (ids) {
        calls.plain += 1;
        if (breakId && ids.includes(JSON.stringify(breakId))) return json({ message: 'statement timeout' }, 500);
        return json(sorted.filter((r) => ids.includes(JSON.stringify(r.id))));
      }
      const after = /created_at\.lt\."([^"]+)"/.exec(u.searchParams.get('or') || '')?.[1];
      const rest = after ? sorted.filter((r) => r.created_at < after) : sorted;
      return json(rest.slice(0, Number(u.searchParams.get('limit'))).map(({ id, created_at, project_id }) => ({ id, created_at, project_id })));
    }
    return json([]);
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

describe('reading every response of a study on the server', () => {
  it('gives the same rows as plain rows, with the recorded questions read once per version', async () => {
    const rows = makeRows(511);
    const db = stubDb(rows);
    try {
      const got = await fetchAllResponses(env, PROJECT_ID);
      const plain = [...rows].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      assert.equal(got.length, 511);
      assert.ok(got.every((row, i) => JSON.stringify(row) === JSON.stringify(plain[i])), 'every row equals its plain row');
      // Same key order as a plain row, so anything that serialises a row gives the same text.
      assert.ok(JSON.stringify(got) === JSON.stringify(plain), 'rows serialise to the same text as plain rows');
      // Two versions → each contract held once in memory, and sent a handful of
      // times at most (batches read side by side may each bring a new one), not 511.
      assert.ok(db.calls.contractsSent >= 2 && db.calls.contractsSent <= 6, `contracts sent: ${db.calls.contractsSent}`);
      const held = new Set(got.map((r) => r.survey_metadata.survey_response_contract).filter(Boolean));
      assert.equal(held.size, 2);
      assert.equal(db.calls.plain, 0);
    } finally {
      db.restore();
    }
  });

  it('sizes the batches from the first rows: small rows in large batches, large rows in small ones', async () => {
    const small = stubDb(makeRows(511));
    try {
      await fetchAllResponses(env, PROJECT_ID);
      assert.equal(small.calls.reads[0], 8);
      assert.deepEqual([...small.calls.reads.slice(1)].sort((a, b) => b - a), [200, 200, 103]);
    } finally {
      small.restore();
    }
    // 250 KB of answers per response, as in a study with 80 rounds of image pairs.
    const big = makeRows(60).map((row) => ({ ...row, responses: { pick: Array.from({ length: 2500 }, (_, i) => `https://media.sp-survey.org/u/p/folder/image_${String(i % 900).padStart(4, '0')}__0123456789abcdef0123456789abcdef.jpg`) } }));
    const large = stubDb(big);
    try {
      const got = await fetchAllResponses(env, PROJECT_ID);
      assert.equal(got.length, 60);
      assert.ok(large.calls.reads.slice(1).every((n) => n <= 10), `reads: ${large.calls.reads.join(',')}`);
      assert.ok(large.calls.maxAtOnce > 1 && large.calls.maxAtOnce <= 4, `at once: ${large.calls.maxAtOnce}`);
      assert.ok(got.every((row, i) => JSON.stringify(row) === JSON.stringify([...big].sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[i])), 'rows unchanged and newest first');
    } finally {
      large.restore();
    }
  });

  it('says so when a response disappears while the study is being read', async () => {
    const rows = makeRows(30);
    const db = stubDb(rows, { dropId: rows[20].id });
    try {
      await assert.rejects(fetchAllResponses(env, PROJECT_ID), /changed while loading/);
    } finally {
      db.restore();
    }
  });

  it('reads plain rows where the database has no slim-rows function', async () => {
    const rows = makeRows(95);
    const db = stubDb(rows, { rpc: false });
    try {
      const got = await fetchAllResponses(env, PROJECT_ID);
      assert.deepEqual(got, [...rows].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)));
      assert.equal(new Set(got.map((r) => r.survey_metadata.survey_response_contract).filter(Boolean)).size, 1);
    } finally {
      db.restore();
    }
  });

  it('refuses to analyse when a response cannot be read whole', async () => {
    const rows = makeRows(20);
    const db = stubDb(rows, { rpc: false, breakId: 'r0003' });
    try {
      await assert.rejects(fetchAllResponses(env, PROJECT_ID), (err) => err.code === 'RESPONSES_UNREADABLE');
    } finally {
      db.restore();
    }
  });

  it('an empty study is an empty list', async () => {
    const db = stubDb([]);
    try {
      assert.deepEqual(await fetchAllResponses(env, PROJECT_ID), []);
    } finally {
      db.restore();
    }
  });

  it('fills in how long the read waited for the database when asked', async () => {
    const db = stubDb(makeRows(30));
    try {
      const timing = {};
      const got = await fetchAllResponses(env, PROJECT_ID, { timing });
      assert.equal(got.length, 30);
      assert.equal(timing.rows, 30);
      assert.equal(timing.rowRequests, db.calls.reads.length);
      assert.ok(timing.totalMs >= 0 && timing.requestMs.max >= timing.requestMs.min);
    } finally {
      db.restore();
    }
  });
});
