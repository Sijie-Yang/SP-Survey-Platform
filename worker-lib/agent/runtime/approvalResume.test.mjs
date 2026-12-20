import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { answerRunApproval, checkpointForJob, withApprovedToolCall } from './approvals.mjs';
import { eventsToUiMessages } from './events.mjs';
import { cancelRun, savedSoFar } from './sessions.mjs';

const env = () => ({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-role' });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A stand-in database: records every request, answers the few this path makes. */
async function withFakeDatabase(run, fn) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const call = { url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    if (call.url.includes('/ai_run_approvals') && call.method === 'PATCH') {
      return json([{ id: 'ap-1', run_id: 'run-1', session_id: 's-1', tool_call_id: 'call-9', tool_name: 'survey_publish' }]);
    }
    if (call.url.includes('/ai_runs') && call.method === 'GET') return json([run]);
    if (call.url.includes('/ai_events') && call.method === 'GET') return json([{ seq: 7 }]);
    return json([{}]);
  };
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = original;
  }
}

describe('the researcher answers the "publish now?" question', () => {
  it('yes: the run gives its claim back and its stored checkpoint carries the go-ahead', async () => {
    await withFakeDatabase({ checkpoint: { step: 2, pendingToolCall: { id: 'call-9', name: 'survey_publish', args: {} } } }, async (calls) => {
      const decision = await answerRunApproval(env(), 'user-1', 'ap-1', true);
      assert.equal(decision.resume, true);
      const patch = calls.find((call) => call.url.includes('/ai_runs') && call.method === 'PATCH');
      assert.equal(patch.body.status, 'queued');
      // Without these two the next part (another claim name) could not take the run for 90 s and gave up.
      assert.equal(patch.body.claimed_by, null);
      assert.equal(patch.body.lease_expires_at, null);
      assert.deepEqual(patch.body.checkpoint.approvedToolCalls, ['call-9']);
      assert.equal(patch.body.checkpoint.pendingToolCall.id, 'call-9');
      assert.equal(patch.body.checkpoint.step, 2);
      // No "cancelled" is written for a yes.
      assert.equal(calls.some((call) => call.body?.type === 'run.status' || call.body?.event_type === 'run.status'), false);
    });
  });

  it('no: the run ends, gives its claim back, and its last word names what was turned down', async () => {
    await withFakeDatabase({ checkpoint: { step: 2 } }, async (calls) => {
      const decision = await answerRunApproval(env(), 'user-1', 'ap-1', false);
      assert.equal(decision.resume, false);
      const patch = calls.find((call) => call.url.includes('/ai_runs') && call.method === 'PATCH');
      assert.equal(patch.body.status, 'cancelled');
      assert.equal(patch.body.claimed_by, null);
      assert.ok(patch.body.finished_at);
      assert.equal('checkpoint' in patch.body, false);
      const written = JSON.stringify(calls.map((call) => call.body));
      assert.match(written, /run\.status/);
      assert.match(written, /"declined":"survey_publish"/);
    });
  });

  it('a go-ahead is added once, and the stored checkpoint wins over the job\'s copy', () => {
    assert.deepEqual(withApprovedToolCall({ a: 1, approvedToolCalls: ['x'] }, 'x'), { a: 1, approvedToolCalls: ['x'] });
    assert.deepEqual(withApprovedToolCall(null, 'x'), { approvedToolCalls: ['x'] });
    // Stored checkpoint without the go-ahead (an older worker wrote it), job made at the "yes".
    assert.deepEqual(
      checkpointForJob({ step: 3, pendingToolCall: { id: 'c' } }, { step: 1, approvedToolCalls: ['c'] }),
      { step: 3, pendingToolCall: { id: 'c' }, approvedToolCalls: ['c'] },
    );
    const stored = { step: 3 };
    assert.equal(checkpointForJob(stored, { step: 1 }), stored);
    assert.deepEqual(checkpointForJob({}, { step: 1 }), { step: 1 });
    assert.equal(checkpointForJob(null, null), null);
  });

  it('the chat\'s steps of a run that was answered "not now" are over and say what was turned down', () => {
    const messages = eventsToUiMessages([
      { seq: 1, type: 'user.message', runId: 'run-1', payload: { content: '上线吧' } },
      { seq: 2, type: 'tool.call', runId: 'run-1', payload: { id: 'call-9', name: 'survey_publish', args: {} } },
      { seq: 3, type: 'approval.ask', runId: 'run-1', payload: { toolCallId: 'call-9', toolName: 'survey_publish', risk: 'publish' } },
      { seq: 4, type: 'approval.answer', runId: 'run-1', payload: { toolCallId: 'call-9', approved: false } },
      { seq: 5, type: 'run.status', runId: 'run-1', payload: { status: 'cancelled', declined: 'survey_publish' } },
    ]);
    const steps = messages.find((message) => message.role === 'assistant');
    assert.equal(steps.metadata.declined, 'survey_publish');
    assert.equal(steps.tools.some((tool) => tool.status === 'running'), false);
  });
});

describe('a run changed the survey, then asked "publish now?", and was told "not now" or stopped', () => {
  const saved = { step: 2, latestDraft: { surveyConfig: { pages: [] }, draftUpdatedAt: '2026-12-18T11:24:26.185+00:00' } };

  it('not now: the run\'s last word says the change is saved, with the draft\'s time', async () => {
    await withFakeDatabase({ checkpoint: saved }, async (calls) => {
      await answerRunApproval(env(), 'user-1', 'ap-1', false);
      const last = calls.map((call) => call.body).find((body) => (body?.p_type || body?.type) === 'run.status');
      const payload = last.p_payload || last.payload || {};
      assert.equal(payload.status, 'cancelled');
      assert.equal(payload.declined, 'survey_publish');
      assert.equal(payload.persisted, true);
      assert.equal(payload.draftMutated, true);
      assert.equal(payload.draftUpdatedAt, '2026-12-18T11:24:26.185+00:00');
    });
  });

  it('stopped at the question: the same is said', async () => {
    await withFakeDatabase({ id: 'run-1', user_id: 'user-1', session_id: 's-1', status: 'awaiting_approval', checkpoint: saved }, async (calls) => {
      await cancelRun(env(), 'user-1', 'run-1');
      const last = calls.map((call) => call.body).find((body) => (body?.p_type || body?.type) === 'run.status');
      const payload = last.p_payload || last.payload || {};
      assert.equal(payload.status, 'cancelled');
      assert.equal(payload.persisted, true);
      assert.equal(payload.draftUpdatedAt, '2026-12-18T11:24:26.185+00:00');
    });
  });

  it('nothing saved, or a write that left the page as it was: nothing is claimed', () => {
    assert.deepEqual(savedSoFar({ step: 2 }), {});
    assert.deepEqual(savedSoFar(null), {});
    assert.deepEqual(savedSoFar({ latestDraft: { draftUpdatedAt: 't', unchanged: true } }), {});
    assert.deepEqual(savedSoFar({ latestDraft: { surveyConfig: {} } }), {});
  });

  it('the chat\'s card for that run reads "saved", not "check not finished"', () => {
    const messages = eventsToUiMessages([
      { seq: 1, type: 'user.message', runId: 'run-1', payload: { content: '改一下，然后可以给大家看了吧' } },
      { seq: 2, type: 'tool.call', runId: 'run-1', payload: { id: 'call-1', name: 'survey_apply_operations', args: {} } },
      { seq: 3, type: 'tool.result', runId: 'run-1', payload: { id: 'call-1', name: 'survey_apply_operations', ok: true, result: { summary: 'Applied 1 operation(s) and saved' } } },
      { seq: 4, type: 'approval.ask', runId: 'run-1', payload: { toolCallId: 'call-9', toolName: 'survey_publish', risk: 'publish' } },
      { seq: 5, type: 'approval.answer', runId: 'run-1', payload: { toolCallId: 'call-9', approved: false } },
      { seq: 6, type: 'run.status', runId: 'run-1', payload: { status: 'cancelled', declined: 'survey_publish', ...savedSoFar(saved) } },
    ]);
    const steps = messages.find((message) => message.role === 'assistant');
    assert.equal(steps.metadata.persisted, true);
    assert.equal(steps.metadata.verifyFailed, false);
    assert.equal(steps.metadata.draftUpdatedAt, '2026-12-18T11:24:26.185+00:00');
  });
});

describe('the part of a run that carries on after "yes" gets the run\'s own request', () => {
  it('a run is stored WITH its request (the insert names only columns the table has)', async () => {
    const { createRun } = await import('./sessions.mjs');
    const posts = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      const body = init.body ? JSON.parse(init.body) : null;
      if (String(url).includes('/ai_runs') && init.method === 'POST') {
        posts.push(body);
        // As the database answers: a key that is not a column refuses the whole insert.
        const columns = new Set(['session_id', 'user_id', 'project_id', 'status', 'provider', 'model', 'started_at', 'assistant_mode', 'request_payload', 'updated_at', 'parent_run_id', 'inbox_id']);
        const unknown = Object.keys(body).filter((key) => !columns.has(key));
        if (unknown.length) return json({ code: 'PGRST204', message: `Could not find the '${unknown[0]}' column of 'ai_runs'` }, 400);
        return json([{ id: 'run-1', ...body }], 201);
      }
      return json([{}]);
    };
    try {
      const run = await createRun(env(), {
        sessionId: 's-1', userId: 'user-1', projectId: 'p-1', provider: 'x', model: 'y', status: 'queued', assistantMode: 'spscheme',
        requestPayload: { message: '上线吧', projectId: 'p-1', assistantMode: 'spscheme' },
      });
      assert.equal(posts.length, 1, 'the first insert goes through');
      assert.equal(run.request_payload.message, '上线吧');
      assert.equal(run.assistant_mode, 'spscheme');
    } finally {
      globalThis.fetch = original;
    }
  });

  it('a stored request is used as it is', async () => {
    const { requestForResume } = await import('./approvals.mjs');
    const stored = { message: '上线吧', projectId: 'p-1', assistantMode: 'agent', editorContext: { walkCheck: { verdict: 'passed' } } };
    assert.equal(requestForResume({ id: 'run-1', request_payload: stored }, []), stored);
  });

  it('a run stored without its request gets it back from its row and its message in the log', async () => {
    const { requestForResume } = await import('./approvals.mjs');
    const run = { id: 'run-2', request_payload: {}, project_id: 'p-1', provider: 'qwen-dashscope', model: 'deepseek-v4.1-flash', assistant_mode: 'agent' };
    const events = [
      { type: 'user.message', run_id: 'run-1', payload: { content: 'an earlier message', assistantMode: 'spscheme' } },
      { type: 'user.message', run_id: 'run-2', payload: { content: '嗯，那就让大家看到新的问法吧', assistantMode: 'agent', taskId: 'run-2' } },
      { type: 'approval.ask', run_id: 'run-2', payload: {} },
    ];
    assert.deepEqual(requestForResume(run, events), {
      message: '嗯，那就让大家看到新的问法吧',
      projectId: 'p-1',
      provider: 'qwen-dashscope',
      model: 'deepseek-v4.1-flash',
      assistantMode: 'agent',
    });
    // Nothing to go by: the message is empty, and the run then fails with a word (next test), not in silence.
    assert.equal(requestForResume({ id: 'run-3', request_payload: {} }, events).message, '');
  });

  it('a part that fails before the run\'s own handling records the failure: the chat does not wait for ever', async () => {
    const { executeQueuedDesignerRun } = await import('./designerChat.mjs');
    const calls = [];
    const original = globalThis.fetch;
    let status = 'queued';
    globalThis.fetch = async (url, init = {}) => {
      const call = { url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null };
      calls.push(call);
      if (call.url.includes('/rpc/claim_ai_run')) { status = 'running'; return json([{ id: 'run-1', status, claimed_by: 'runner:run-1:b', checkpoint: {} }]); }
      if (call.url.includes('/ai_runs') && call.method === 'PATCH') { if (call.body?.status) status = call.body.status; return json([{ id: 'run-1', status }]); }
      if (call.url.includes('/ai_runs')) return json([{ id: 'run-1', status, user_id: 'user-1', session_id: 's-1' }]);
      if (call.url.includes('/ai_session_events') && call.method === 'GET') return json([{ seq: 3 }]);
      return json([{}]);
    };
    try {
      await assert.rejects(
        executeQueuedDesignerRun({ ...env(), APP_URL: 'https://sp-survey.org' }, {
          kind: 'designer', userId: 'user-1', sessionId: 's-1', runId: 'run-1', claimedBy: 'runner:run-1:b',
          body: {}, // what the live site handed over: a stored request with nothing in it
        }),
        (error) => /message is required/.test(error.message) && error.retryable === false,
      );
      assert.equal(status, 'failed');
      const written = JSON.stringify(calls.filter((call) => call.method === 'POST').map((call) => call.body));
      assert.match(written, /run\.status/);
      assert.match(written, /"status":"failed"/);
      assert.match(written, /message is required/);
    } finally {
      globalThis.fetch = original;
    }
  });
});
