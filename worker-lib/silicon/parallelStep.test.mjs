import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { executeSiliconJob, makeStepLocks, unitsPerStep } from './runner.mjs';
import { encryptApiKey } from '../crypto/byokAesGcm.mjs';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}

const hex = (bytes) => `\\x${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;

describe('one Silicon step answers several units side by side', () => {
  it('unitsPerStep defaults to 4 and is capped at 8', () => {
    assert.equal(unitsPerStep({}), 4);
    assert.equal(unitsPerStep({ SILICON_UNITS_PER_STEP: '2' }), 2);
    assert.equal(unitsPerStep({ SILICON_UNITS_PER_STEP: '50' }), 8);
    assert.equal(unitsPerStep({ SILICON_UNITS_PER_STEP: 'x' }), 4);
  });

  it('step locks run same-key work one at a time and other keys freely', async () => {
    const withLock = makeStepLocks();
    const order = [];
    const slow = (tag, ms) => () => new Promise((resolve) => setTimeout(() => { order.push(tag); resolve(tag); }, ms));
    await Promise.all([
      withLock('a', slow('a1', 30)),
      withLock('a', slow('a2', 1)),
      withLock('b', slow('b1', 5)),
    ]);
    assert.deepEqual(order, ['b1', 'a1', 'a2']);
  });

  it('two personas x 3 trials: model calls overlap, every trial lands on the right response row', async () => {
    const env = {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service',
      SUPABASE_ANON_KEY: 'anon',
      BYOK_ENCRYPTION_KEY: 'a'.repeat(64),
    };
    const sealed = await encryptApiKey(env, 'sk-test', { provider: 'qwen-dashscope' });
    const question = {
      name: 'liking', type: 'rating', title: 'Like?', imageCount: 1, trialCount: 3,
      rateValues: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((value) => ({ value, text: String(value) })),
    };
    const images = ['P01', 'P02', 'P03', 'P04'].map((n) => ({ url: `https://media.example/${n}.jpg`, name: `${n}.jpg`, folder: 'panoramas' }));
    const run = {
      id: 'r1', user_id: 'u1', project_id: 'proj', status: 'running', cancel_requested: false,
      claimed_by: null, lease_expires_at: null, created_at: '2026-12-23T00:00:00Z',
      provider: 'qwen-dashscope', model: 'deepseek-v4.1-flash', reasoning_effort: 'low', seed: 42,
      budget_tokens: 100000, tokens_used: 0, progress_total: 6, progress_processed: 0,
      question_names: ['liking'],
      survey_snapshot: { pages: [{ name: 'p', elements: [question] }] },
      media_snapshot: { source: 'project', images, dataset: {}, availableCount: 4 },
      persona_snapshot: [{ id: 'pa', name: 'A01', prompt: 'You are A.' }, { id: 'pb', name: 'B01', prompt: 'You are B.' }],
    };
    const units = [];
    let n = 0;
    for (const trial of [1, 2, 3]) {
      for (const persona of ['pa', 'pb']) {
        n += 1;
        units.push({ id: `u${n}`, run_id: 'r1', persona_id: persona, repeat_index: 1, question_name: 'liking', trial_index: trial, status: 'pending', created_at: `2026-12-23T00:00:0${n}Z` });
      }
    }
    const responses = [];
    let inFlight = 0;
    let maxInFlight = 0;
    let modelCalls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      const parsed = new URL(url);
      const path = parsed.pathname;
      const method = String(init.method || 'GET').toUpperCase();
      const eq = (key) => parsed.searchParams.get(key)?.replace(/^eq\./, '');
      if (parsed.hostname === 'media.example') {
        return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]), { status: 200, headers: { 'content-type': 'image/jpeg' } });
      }
      if (!parsed.hostname.includes('supabase')) {
        modelCalls += 1;
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 20));
        inFlight -= 1;
        const content = JSON.stringify({ answer: 7, rationale: 'Nice valley.' });
        const chunks = [
          { id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'deepseek-v4.1-flash', choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] },
          { id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'deepseek-v4.1-flash', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
          { id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'deepseek-v4.1-flash', choices: [], usage: { prompt_tokens: 600, completion_tokens: 50, total_tokens: 650 } },
        ];
        const sse = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
        return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      if (path.endsWith('/rpc/claim_silicon_run')) {
        const body = JSON.parse(init.body);
        run.claimed_by = body.p_claimed_by;
        run.lease_expires_at = new Date(Date.now() + 60_000).toISOString();
        return json([run]);
      }
      if (path.endsWith('/rpc/claim_silicon_unit')) {
        const body = JSON.parse(init.body);
        const next = units.find((u) => u.status === 'pending' || u.status === 'unknown');
        if (!next) return json([]);
        Object.assign(next, { status: 'leased', lease_owner: body.p_claimed_by, lease_expires_at: new Date(Date.now() + 60_000).toISOString() });
        return json([{ ...next }]);
      }
      if (path.endsWith('/silicon_runs')) {
        if (method === 'PATCH') Object.assign(run, JSON.parse(init.body));
        if (eq('user_id')) return json([run].filter((r) => ['queued', 'draft', 'running'].includes(r.status)));
        return json([run]);
      }
      if (path.endsWith('/silicon_answer_units')) {
        if (method === 'PATCH') {
          const unit = units.find((u) => u.id === eq('id'));
          const owner = eq('lease_owner');
          if (!unit || (owner && unit.lease_owner !== owner)) return json([]);
          Object.assign(unit, JSON.parse(init.body));
          return json([{ ...unit }]);
        }
        return json(units.map((u) => ({ ...u })));
      }
      if (path.endsWith('/silicon_responses')) {
        if (method === 'POST') {
          const body = JSON.parse(init.body);
          if (responses.some((r) => r.persona_id === body.persona_id && r.repeat_index === body.repeat_index)) return json([]);
          const row = { ...body, id: `resp-${body.persona_id}` };
          responses.push(row);
          return json([row]);
        }
        if (method === 'PATCH') {
          const row = responses.find((r) => r.id === eq('id'));
          // Simulate a slow write so overlapping read-modify-writes would lose trials.
          await new Promise((resolve) => setTimeout(resolve, 5));
          Object.assign(row, JSON.parse(init.body));
          return json([JSON.parse(JSON.stringify(row))]);
        }
        const persona = eq('persona_id');
        return json(responses.filter((r) => !persona || r.persona_id === persona).map((r) => JSON.parse(JSON.stringify(r))));
      }
      if (path.endsWith('/user_ai_provider_credentials')) {
        return json([{ key_ciphertext: hex(sealed.ciphertext), key_nonce: hex(sealed.nonce), provider: 'qwen-dashscope', key_hint: 'test' }]);
      }
      return json([]);
    };
    try {
      let result;
      let steps = 0;
      do {
        result = await executeSiliconJob(env, { runId: 'r1', claimedBy: 'worker-a', disableRedispatch: true });
        steps += 1;
      } while (!result.finished && steps < 10);
      assert.equal(modelCalls, 6);
      assert.ok(maxInFlight >= 2, `model calls overlapped (max ${maxInFlight})`);
      assert.ok(steps <= 3, `finished in ${steps} steps`);
      assert.equal(result.status, "completed", JSON.stringify({ result, run: { status: run.status, error_summary: run.error_summary }, units: units.map((u) => [u.status, u.error]) }));
      assert.ok(units.every((u) => u.status === 'saved'), JSON.stringify(units.map((u) => u.status)));
      for (const persona of ['pa', 'pb']) {
        const row = responses.find((r) => r.persona_id === persona);
        const liking = row.responses.liking;
        const trials = Array.isArray(liking) ? liking : liking.trials;
        assert.equal(trials.filter(Boolean).length, 3, `${persona} kept all three trials: ${JSON.stringify(liking)}`);
      }
      assert.equal(run.tokens_used, 6 * 650);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
