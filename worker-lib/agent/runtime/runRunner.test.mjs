import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dispatchAgentRun } from './runDispatcher.mjs';
import { enqueueRunnerJob, isRunnerJob, runNextRunnerJob, RUNNER_MAX_ATTEMPTS } from './runRunner.mjs';

/** A Durable Object's storage, as far as the runner uses it. */
function fakeStorage() {
  const data = new Map();
  let alarm = null;
  return {
    get: async (key) => (data.has(key) ? structuredClone(data.get(key)) : undefined),
    put: async (key, value) => { data.set(key, structuredClone(value)); },
    deleteAll: async () => { data.clear(); },
    getAlarm: async () => alarm,
    setAlarm: async (at) => { alarm = at; },
    // The platform clears the alarm when it fires.
    fire() { alarm = null; },
    get size() { return data.size; },
    get alarm() { return alarm; },
  };
}

const JOB = { kind: 'designer', runId: 'run-1', userId: 'u1', sessionId: 's1' };

describe('a run of its own object (AgentRunner)', () => {
  it('takes Assistant runs only: bench and simulated-participant jobs stay on the queue', () => {
    assert.equal(isRunnerJob(JOB), true);
    assert.equal(isRunnerJob({ kind: 'designer' }), false);
    assert.equal(isRunnerJob({ kind: 'silicon', runId: 'x' }), false);
    assert.equal(isRunnerJob({ kind: 'model-bench', benchId: 'b' }), false);
    assert.equal(isRunnerJob({ runId: 'x' }), false);
  });

  it('runs the job from its alarm and leaves nothing behind', async () => {
    const storage = fakeStorage();
    let clock = 1000;
    const now = () => clock;
    assert.deepEqual(await enqueueRunnerJob(storage, JOB, { now }), { pending: 1 });
    assert.equal(storage.alarm, 1000);
    storage.fire();
    clock = 1004;
    const ran = [];
    const done = await runNextRunnerJob(storage, async (job) => { ran.push(job.runId); }, { now });
    assert.deepEqual(ran, ['run-1']);
    assert.deepEqual(done, { ran: true, failed: false, left: 0, waitedMs: 4, ranMs: 0 });
    assert.equal(storage.size, 0);
    assert.equal(storage.alarm, null);
  });

  it('a later start waits its turn: the pause asked for is kept, and one alarm is enough', async () => {
    const storage = fakeStorage();
    const now = () => 5000;
    await enqueueRunnerJob(storage, JOB, { delaySeconds: 3, now });
    assert.equal(storage.alarm, 8000);
    await enqueueRunnerJob(storage, { ...JOB, checkpoint: { step: 3 } }, { now });
    assert.equal(storage.alarm, 8000);
  });

  it('what follows a checkpoint is added while the first leg runs, and runs right after it', async () => {
    const storage = fakeStorage();
    await enqueueRunnerJob(storage, JOB);
    storage.fire();
    const legs = [];
    const execute = async (job) => {
      legs.push(job.checkpoint?.step || 0);
      // The run's own code sends the continuation to the same object while this leg is still running.
      if (!job.checkpoint) await enqueueRunnerJob(storage, { ...job, checkpoint: { step: 3 } });
    };
    const first = await runNextRunnerJob(storage, execute);
    assert.equal(first.left, 1);
    assert.notEqual(storage.alarm, null);
    storage.fire();
    const second = await runNextRunnerJob(storage, execute);
    assert.deepEqual(legs, [0, 3]);
    assert.equal(second.left, 0);
    assert.equal(storage.size, 0);
  });

  it('an error the run recorded itself is final; any other is tried again, five times at most', async () => {
    const final = fakeStorage();
    await enqueueRunnerJob(final, JOB);
    const done = await runNextRunnerJob(final, async () => { throw Object.assign(new Error('model failed'), { retryable: false }); });
    assert.equal(done.failed, true);
    assert.equal(final.size, 0);

    const flaky = fakeStorage();
    await enqueueRunnerJob(flaky, JOB);
    let tries = 0;
    const execute = async () => { tries += 1; throw new Error('database timeout'); };
    for (let i = 1; i < RUNNER_MAX_ATTEMPTS; i += 1) {
      // Thrown on, so the platform fires the alarm again; the job stays at the head of the list.
      // eslint-disable-next-line no-await-in-loop
      await assert.rejects(runNextRunnerJob(flaky, execute), /database timeout/);
      assert.equal((await flaky.get('jobs')).length, 1);
    }
    const last = await runNextRunnerJob(flaky, execute);
    assert.equal(tries, RUNNER_MAX_ATTEMPTS);
    assert.equal(last.failed, true);
    assert.equal(flaky.size, 0);
  });

  it('an object restarted in the middle of a run does not try for ever', async () => {
    const storage = fakeStorage();
    await enqueueRunnerJob(storage, JOB);
    // Five attempts that never came back (each counted before it ran).
    const jobs = await storage.get('jobs');
    jobs[0].attempts = RUNNER_MAX_ATTEMPTS;
    await storage.put('jobs', jobs);
    const done = await runNextRunnerJob(storage, async () => assert.fail('must not run again'));
    assert.equal(done.ran, false);
    assert.equal(storage.size, 0);
  });

  it('an alarm with nothing to do clears up', async () => {
    const storage = fakeStorage();
    assert.deepEqual(await runNextRunnerJob(storage, async () => assert.fail('nothing to run')), { ran: false, left: 0 });
  });
});

describe('dispatching to the run\'s own object', () => {
  const runnerEnv = (started, { fail = false } = {}) => ({
    AGENT_RUNNER: {
      idFromName: (name) => `id:${name}`,
      get: (id) => ({
        start: async (job, delay) => {
          if (fail) throw new Error('object unreachable');
          started.push({ id, job, delay });
          return { pending: 1 };
        },
      }),
    },
    AGENT_QUEUE: { send: async (job) => { started.push({ queue: true, job }); } },
  });

  it('an Assistant run starts in its object, not in the queue', async () => {
    const started = [];
    const out = await dispatchAgentRun(runnerEnv(started), null, JOB);
    assert.equal(out.dispatch, 'runner');
    assert.equal(started.length, 1);
    assert.equal(started[0].id, 'id:run-1');
    assert.match(started[0].job.claimedBy, /^runner:run-1:/);
    assert.equal(out.claimedBy, started[0].job.claimedBy);
  });

  it('a continuation keeps the claim name it came with', async () => {
    const started = [];
    await dispatchAgentRun(runnerEnv(started), null, { ...JOB, claimedBy: 'runner:run-1:abc', checkpoint: { step: 3 } });
    assert.equal(started[0].job.claimedBy, 'runner:run-1:abc');
  });

  it('bench and simulated-participant jobs still go to the queue', async () => {
    const started = [];
    const out = await dispatchAgentRun(runnerEnv(started), null, { kind: 'silicon', runId: 'sil-1' });
    assert.equal(out.dispatch, 'queue');
    assert.equal(started[0].queue, true);
  });

  it('an object that cannot be reached: the queue takes the job, under another claim name', async () => {
    const started = [];
    const out = await dispatchAgentRun(runnerEnv(started, { fail: true }), null, JOB);
    assert.equal(out.dispatch, 'queue');
    assert.equal(started.length, 1);
    assert.match(started[0].job.claimedBy, /^queue:run-1:/);
  });

  it('without the binding (self-hosted, tests) nothing changes', async () => {
    const sent = [];
    const out = await dispatchAgentRun({ AGENT_QUEUE: { send: async (job) => sent.push(job) } }, null, JOB);
    assert.equal(out.dispatch, 'queue');
    assert.equal(sent.length, 1);
  });
});
