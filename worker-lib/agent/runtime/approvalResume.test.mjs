import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { answerRunApproval, checkpointForJob, withApprovedToolCall } from './approvals.mjs';
import { eventsToUiMessages } from './events.mjs';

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
