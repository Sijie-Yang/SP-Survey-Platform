import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRunCancellationCheck,
  deriveModelHistory,
  findActiveProjectSession,
  isRunCancellationRequested,
  nextSessionSelection,
} from './sessions.mjs';

describe('session pinning', () => {
  it('inherits defaults on a new session and pins after first request', () => {
    const first = nextSessionSelection(null, { provider: 'deepseek', model: 'deepseek-chat', effort: 'off' });
    assert.equal(first.reason, 'new');
    assert.equal(first.pin, true);
    const locked = nextSessionSelection({
      provider: 'deepseek',
      model: 'deepseek-chat',
      reasoning_effort: 'off',
      selection_locked: true,
    }, { provider: 'openai', model: null });
    assert.equal(locked.provider, 'deepseek');
    assert.equal(locked.reason, 'pinned');
  });

  it('records an explicit model switch without inheriting new defaults silently', () => {
    const switched = nextSessionSelection({
      provider: 'deepseek',
      model: 'deepseek-chat',
      reasoning_effort: 'off',
      selection_locked: true,
    }, { provider: 'openrouter', model: 'openai/gpt-4o', effort: 'high' });
    assert.equal(switched.changed, true);
    assert.equal(switched.reason, 'switch');
    assert.equal(switched.provider, 'openrouter');
    assert.equal(switched.model, 'openai/gpt-4o');
  });

  it('derives resumable model history from session events', () => {
    const history = deriveModelHistory([
      { type: 'user.message', payload: { content: 'Change the title' } },
      {
        type: 'tool.call',
        payload: {
          id: 'write',
          name: 'survey_apply_operations',
          args: { operations: [{ op: 'updateQuestion' }] },
        },
      },
      {
        type: 'tool.result',
        payload: {
          id: 'write',
          name: 'survey_apply_operations',
          ok: true,
          result: { draftUpdatedAt: 'v2' },
        },
      },
    ]);
    assert.deepEqual(history.map((message) => message.role), ['user', 'assistant', 'toolResult']);
    assert.equal(history[1].tool_calls[0].id, 'write');
    assert.equal(history[2].toolCallId, 'write');
  });

  it('reads durable cancellation state and caches cooperative checks', async () => {
    const originalFetch = globalThis.fetch;
    let requests = 0;
    globalThis.fetch = async (url) => {
      requests += 1;
      assert.match(String(url), /ai_runs\?id=eq\.run-1/);
      return new Response(JSON.stringify([{ id: 'run-1', status: 'cancelled' }]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const env = {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role',
    };
    try {
      assert.equal(await isRunCancellationRequested(env, 'run-1'), true);
      let clock = 1000;
      const check = createRunCancellationCheck(env, 'run-1', {
        cacheMs: 500,
        now: () => clock,
      });
      assert.equal(await check(), true);
      clock += 100;
      assert.equal(await check(), true);
      assert.equal(requests, 2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('short-circuits durable cancellation checks when the request signal aborts', async () => {
    const originalFetch = globalThis.fetch;
    let requests = 0;
    globalThis.fetch = async () => {
      requests += 1;
      return new Response('[]', { status: 200 });
    };
    const controller = new AbortController();
    controller.abort();
    try {
      const check = createRunCancellationCheck({
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role',
      }, 'run-1', { signal: controller.signal });
      assert.equal(await check(), true);
      assert.equal(requests, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('one study, one conversation', () => {
  const env = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-role' };
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

  it("finds the study's latest active conversation", async () => {
    const originalFetch = globalThis.fetch;
    const urls = [];
    globalThis.fetch = async (url) => {
      urls.push(String(url));
      return json([{ id: 's-new', project_id: 'p1', status: 'active' }]);
    };
    try {
      const session = await findActiveProjectSession(env, 'u1', 'p1');
      assert.equal(session.id, 's-new');
      assert.equal(urls.length, 1);
      // The study's conversation, whoever on the study started it (no filter on the person).
      assert.match(urls[0], /ai_sessions\?project_id=eq\.p1&mode=eq\.designer&status=eq\.active/);
      assert.doesNotMatch(urls[0], /user_id=/);
      assert.match(urls[0], /order=updated_at\.desc&limit=1/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('starts a new conversation when there is none, no study, or the lookup fails', async () => {
    const originalFetch = globalThis.fetch;
    let requests = 0;
    try {
      globalThis.fetch = async () => { requests += 1; return json([]); };
      assert.equal(await findActiveProjectSession(env, 'u1', 'p1'), null);
      assert.equal(await findActiveProjectSession(env, 'u1', null), null);
      assert.equal(requests, 1);
      globalThis.fetch = async () => new Response('boom', { status: 500 });
      assert.equal(await findActiveProjectSession(env, 'u1', 'p1'), null);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('a message sent without a session id continues that conversation', async () => {
    const { runDesignerChat } = await import('./designerChat.mjs');
    const originalFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
      const text = String(url);
      calls.push(`${init.method || 'GET'} ${text}`);
      // A conversation of another study: the run must stop here, which shows the
      // looked-up conversation is the one the run goes on with.
      if (/ai_sessions\?project_id=eq\.p1/.test(text)) return json([{ id: 's-old', project_id: 'other', status: 'active' }]);
      if (/\/projects\?id=eq\.p1/.test(text)) return json([{ user_id: 'u1' }]);
      return json([]);
    };
    try {
      await assert.rejects(
        runDesignerChat(env, 'u1', { message: 'Change the title', projectId: 'p1', assistantMode: 'agent' }),
        (error) => error.code === 'SESSION_PROJECT_MISMATCH',
      );
      assert.equal(calls.some((call) => /^POST .*\/ai_sessions/.test(call)), false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
