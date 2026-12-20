import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { activeRunOf, authorOf, cleanAuthor, projectAccess } from './projectAccess.mjs';
import { cancelRun, getSession, listSessions } from './sessions.mjs';
import { queueBehindActiveRun, queuedPayload, runDesignerChat, startNextQueued } from './designerChat.mjs';
import { eventsToUiMessages } from './events.mjs';

const env = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-role' };
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

/**
 * A stand-in database for one shared study: p1 belongs to "owner", "helper" is invited,
 * "stranger" is not. `rows` adds answers by table.
 */
async function withStudy(rows, fn) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const text = decodeURIComponent(String(url));
    const call = { url: text, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    if (/\/projects\?id=eq\.p1/.test(text)) return json([{ user_id: 'owner' }]);
    if (/\/project_collaborators\?/.test(text)) return json(/user_id=eq\.helper/.test(text) ? [{ user_id: 'helper' }] : []);
    for (const [pattern, answer] of rows) {
      if (pattern.test(`${call.method} ${text}`)) return json(typeof answer === 'function' ? answer(call) : answer);
    }
    return json([]);
  };
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = original;
  }
}

describe('who is on a study', () => {
  it('owner, invited person, anybody else', async () => {
    await withStudy([], async () => {
      assert.deepEqual(await projectAccess(env, 'owner', 'p1'), { ownerId: 'owner', role: 'owner' });
      assert.deepEqual(await projectAccess(env, 'helper', 'p1'), { ownerId: 'owner', role: 'collaborator' });
      assert.equal(await projectAccess(env, 'stranger', 'p1'), null);
      assert.equal(await projectAccess(env, null, 'p1'), null);
    });
  });

  it('a study row that cannot be read leaves the person as its owner (as before sharing)', async () => {
    const failing = async () => { throw new Error('down'); };
    assert.deepEqual(await projectAccess(env, 'u1', 'p9', { rest: failing }), { ownerId: 'u1', role: 'owner' });
    assert.deepEqual(await projectAccess(env, 'u1', 'p9', { rest: async () => [] }), { ownerId: 'u1', role: 'owner' });
  });

  it('the name beside a message: the name they set, else the start of their email', () => {
    assert.deepEqual(authorOf({ id: 'a', email: 'lin@x.org', user_metadata: { full_name: 'Lin Wei' } }), { id: 'a', name: 'Lin Wei' });
    assert.deepEqual(authorOf({ id: 'a', email: 'lin@x.org' }), { id: 'a', name: 'lin' });
    assert.equal(authorOf(null), null);
    assert.equal(cleanAuthor({ name: 'no id' }), null);
    assert.deepEqual(cleanAuthor({ id: 'a', name: 'Lin', extra: 1 }), { id: 'a', name: 'Lin' });
  });
});

describe('a run going on in the conversation', () => {
  const now = Date.parse('2026-12-20T01:00:00Z');
  it('running, waiting in line or for an answer counts; finished, stale or lease-expired does not', () => {
    const fresh = '2026-12-20T00:59:00Z';
    assert.equal(activeRunOf([{ id: 'r', status: 'running', created_at: fresh }], now)?.id, 'r');
    assert.equal(activeRunOf([{ id: 'r', status: 'awaiting_approval', created_at: fresh }], now)?.id, 'r');
    assert.equal(activeRunOf([{ id: 'r', status: 'completed', created_at: fresh }], now), null);
    assert.equal(activeRunOf([{ id: 'r', status: 'running', created_at: '2026-12-20T00:10:00Z' }], now), null);
    assert.equal(activeRunOf([{ id: 'r', status: 'running', created_at: fresh, lease_expires_at: '2026-12-20T00:59:30Z' }], now), null);
  });
});

describe('one conversation for everyone on the study', () => {
  const session = { id: 's1', user_id: 'owner', project_id: 'p1', status: 'active' };

  it('the invited person reads the owner\'s conversation; a stranger does not', async () => {
    await withStudy([[/GET .*\/ai_sessions\?id=eq\.s1/, [session]]], async () => {
      assert.equal((await getSession(env, 'owner', 's1'))?.id, 's1');
      assert.equal((await getSession(env, 'helper', 's1'))?.id, 's1');
      assert.equal(await getSession(env, 'stranger', 's1'), null);
    });
  });

  it('the study\'s conversations are listed for anyone on it, by study, not by person', async () => {
    await withStudy([[/GET .*\/ai_sessions\?status=eq\.active/, [session]]], async (calls) => {
      const listed = await listSessions(env, 'helper', { projectId: 'p1', mode: 'designer' });
      assert.equal(listed[0]?.id, 's1');
      const read = calls.find((call) => /ai_sessions\?status=eq\.active/.test(call.url));
      assert.doesNotMatch(read.url, /user_id=/);
      assert.deepEqual(await listSessions(env, 'stranger', { projectId: 'p1' }), []);
    });
  });

  it('a user message keeps who sent it', () => {
    const messages = eventsToUiMessages([
      { seq: 1, type: 'user.message', run_id: 'r1', payload: { content: 'Hi', author: { id: 'helper', name: 'Lin' } } },
      { seq: 2, type: 'user.message', run_id: 'r2', payload: { content: 'Old message' } },
    ]);
    assert.deepEqual(messages[0].metadata.author, { id: 'helper', name: 'Lin' });
    assert.equal(messages[1].metadata.author, undefined);
  });
});

describe('stopping and waiting', () => {
  const run = { id: 'r1', user_id: 'owner', session_id: 's1', project_id: 'p1', status: 'running' };

  it('anyone on the study can stop the run; a stranger cannot', async () => {
    await withStudy([[/GET .*\/ai_runs\?id=eq\.r1/, [run]]], async (calls) => {
      const stopped = await cancelRun(env, 'helper', 'r1');
      assert.equal(stopped.success, true);
      assert.equal(stopped.idle, false);
      const patch = calls.find((call) => call.method === 'PATCH' && /ai_runs/.test(call.url));
      assert.equal(patch.body.status, 'cancelled');
      // Only the person who pressed Stop loses their queued messages.
      const voided = calls.find((call) => call.method === 'PATCH' && /ai_agent_inbox/.test(call.url));
      assert.match(voided.url, /user_id=eq\.helper/);
    });
    await withStudy([[/GET .*\/ai_runs\?id=eq\.r1/, [run]]], async (calls) => {
      const refused = await cancelRun(env, 'stranger', 'r1');
      assert.equal(refused.success, false);
      assert.equal(calls.some((call) => call.method === 'PATCH'), false);
    });
  });

  it('a message sent while another person\'s run goes on waits behind it, with the sender\'s name and model', async () => {
    const running = { id: 'r1', user_id: 'owner', status: 'running', created_at: new Date().toISOString() };
    await withStudy([
      [/GET .*\/ai_sessions\?project_id=eq\.p1/, [{ id: 's1', project_id: 'p1', user_id: 'owner' }]],
      [/GET .*\/ai_runs\?session_id=eq\.s1/, [running]],
      [/POST .*\/ai_agent_inbox/, (call) => [{ id: 'in-1', ...call.body }]],
    ], async (calls) => {
      const waiting = await queueBehindActiveRun(env, 'helper', {
        projectId: 'p1',
        message: 'Make the title shorter',
        assistantMode: 'spscheme',
        provider: 'deepseek',
        model: 'deepseek-v4.1-flash',
        author: { id: 'helper', name: 'Lin' },
      });
      assert.equal(waiting.sessionId, 's1');
      assert.equal(waiting.behindRunId, 'r1');
      const insert = calls.find((call) => call.method === 'POST' && /ai_agent_inbox/.test(call.url)).body;
      assert.equal(insert.user_id, 'helper');
      assert.equal(insert.target, 'after-run');
      assert.equal(insert.content, 'Make the title shorter');
      assert.deepEqual(insert.payload.author, { id: 'helper', name: 'Lin' });
      assert.equal(insert.payload.model, 'deepseek-v4.1-flash');
    });
  });

  it('nothing going on: the message starts at once', async () => {
    await withStudy([
      [/GET .*\/ai_sessions\?project_id=eq\.p1/, [{ id: 's1', project_id: 'p1', user_id: 'owner' }]],
      [/GET .*\/ai_runs\?session_id=eq\.s1/, [{ id: 'r0', status: 'completed' }]],
    ], async () => {
      assert.equal(await queueBehindActiveRun(env, 'helper', { projectId: 'p1', message: 'Hi' }), null);
    });
    // A follow-up of a run is never queued again.
    assert.equal(await queueBehindActiveRun(env, 'helper', { projectId: 'p1', message: 'Hi', _parentRunId: 'r1' }), null);
  });

  it('the next queued message runs as the person who sent it, on their model', async () => {
    const queued = {
      id: 'in-1',
      user_id: 'helper',
      content: 'Make the title shorter',
      target: 'after-run',
      status: 'queued',
      payload: queuedPayload({ assistantMode: 'spscheme', projectId: 'p1', provider: 'openrouter', model: 'gemma', author: { id: 'helper', name: 'Lin' } }),
    };
    await withStudy([[/GET .*\/ai_agent_inbox/, [queued]]], async () => {
      const started = [];
      await startNextQueued(env, {
        sessionId: 's1',
        fallbackUserId: 'owner',
        body: { projectId: 'p1', provider: 'deepseek', model: 'deepseek-v4.1-flash', author: { id: 'owner', name: 'Peter' }, editorContext: { mine: true } },
        parentRunId: 'r1',
      }, { start: async (_env, userId, body) => { started.push({ userId, body }); return { ok: true }; } });
      assert.equal(started.length, 1);
      assert.equal(started[0].userId, 'helper');
      assert.equal(started[0].body.message, 'Make the title shorter');
      assert.equal(started[0].body.provider, 'openrouter');
      assert.equal(started[0].body.model, 'gemma');
      assert.deepEqual(started[0].body.author, { id: 'helper', name: 'Lin' });
      // The owner's editor state is not handed to another person's message.
      assert.equal(started[0].body.editorContext, null);
      assert.equal(started[0].body._parentRunId, 'r1');
      assert.equal(started[0].body._inboxId, 'in-1');
    });
  });

  it('a stranger cannot send to the study\'s AI', async () => {
    await withStudy([], async (calls) => {
      await assert.rejects(
        runDesignerChat(env, 'stranger', { message: 'Hi', projectId: 'p1', assistantMode: 'agent' }),
        (error) => error.code === 'PROJECT_NOT_FOUND',
      );
      assert.equal(calls.some((call) => /ai_sessions|ai_runs/.test(call.url)), false);
    });
  });
});

describe('comments on a study', async () => {
  const { addStudyComment, openComments, resolveStudyComment } = await import('./studyComments.mjs');

  it('open comments: added ones, minus resolved ones, oldest first', () => {
    const events = [
      { seq: 1, type: 'comment.add', payload: { id: 'c1', text: 'Title too long', targets: [{ kind: 'heading', text: 'Street safety' }], author: { id: 'lin', name: 'Lin' } }, created_at: 't1' },
      { seq: 2, type: 'user.message', payload: { content: 'hi' } },
      { seq: 3, type: 'comment.add', payload: { id: 'c2', text: 'Bigger buttons' } },
      { seq: 4, type: 'comment.resolve', payload: { id: 'c1', how: 'ai' } },
    ];
    assert.deepEqual(openComments(events).map((c) => c.id), ['c2']);
    assert.equal(openComments(events.slice(0, 3))[0].author.name, 'Lin');
    // Comments never become chat messages.
    assert.equal(eventsToUiMessages(events).length, 1);
  });

  it('a comment goes into the study\'s conversation with its sender and what it points at', async () => {
    await withStudy([
      [/GET .*\/ai_sessions\?project_id=eq\.p1/, [{ id: 's1', project_id: 'p1', user_id: 'owner' }]],
    ], async (calls) => {
      const made = await addStudyComment(env, 'helper', {
        projectId: 'p1',
        text: '  Title too long  ',
        targets: [{ kind: 'heading', text: 'Street safety', junk: 'x' }],
        author: { id: 'helper', name: 'Lin' },
      });
      assert.equal(made.sessionId, 's1');
      assert.equal(made.comment.text, 'Title too long');
      assert.equal(made.comment.targets[0].text, 'Street safety');
      assert.equal(made.comment.targets[0].junk, undefined);
      const write = calls.find((call) => call.method === 'POST' && /append_ai_session_event|ai_session_events/.test(call.url));
      assert.ok(write, 'the comment is written as an event');
      assert.equal(write.body.p_type || write.body.type, 'comment.add');
    });
  });

  it('anyone on the study can resolve; a stranger can neither comment nor resolve', async () => {
    await withStudy([
      [/GET .*\/ai_sessions\?project_id=eq\.p1/, [{ id: 's1', project_id: 'p1', user_id: 'owner' }]],
    ], async (calls) => {
      await resolveStudyComment(env, 'helper', { projectId: 'p1', commentId: 'c1', how: 'ai', author: { id: 'helper', name: 'Lin' } });
      const write = calls.find((call) => call.method === 'POST' && /append_ai_session_event|ai_session_events/.test(call.url));
      assert.equal(write.body.p_type || write.body.type, 'comment.resolve');
      await assert.rejects(addStudyComment(env, 'stranger', { projectId: 'p1', text: 'x' }), (error) => error.code === 'PROJECT_NOT_FOUND');
      await assert.rejects(resolveStudyComment(env, 'stranger', { projectId: 'p1', commentId: 'c1' }), (error) => error.code === 'PROJECT_NOT_FOUND');
    });
  });
});

it('a session read does not swallow the queued-messages route', async () => {
  const { isSessionRead } = await import('../router.mjs');
  assert.equal(isSessionRead('/api/agent/sessions/s1'), true);
  assert.equal(isSessionRead('/api/agent/sessions/s1/inbox'), false);
});
