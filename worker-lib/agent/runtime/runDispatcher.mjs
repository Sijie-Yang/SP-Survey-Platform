import { isRunnerJob } from './runRunner.mjs';

const MAX_QUEUE_ATTEMPTS = 5;

const newClaim = (prefix, runId) => `${prefix}:${runId}:${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}`;

/** Run one job: what the queue consumer and a run's own object (AgentRunner) both call. */
export async function executeAgentJob(job, env, ctx) {
  return execute(job, env, ctx);
}

async function execute(job, env, ctx) {
  if (job?.kind === 'model-bench') {
    const { runModelBenchJob } = await import('../modelBench.mjs');
    return runModelBenchJob(env, job);
  }
  if (job?.kind === 'silicon') {
    const { executeSiliconJob } = await import('../../silicon/runner.mjs');
    return executeSiliconJob(env, job, ctx);
  }
  const { executeQueuedDesignerRun } = await import('./designerChat.mjs');
  return executeQueuedDesignerRun(env, job, ctx);
}

export async function dispatchAgentRun(env, ctx, job, { executeRun = execute, delaySeconds = 0 } = {}) {
  const delay = Math.max(0, Number(delaySeconds) || 0);
  const nextJob = {
    ...job,
    claimedBy: job.claimedBy || (job.runId ? newClaim('queue', job.runId) : job.claimedBy),
  };
  const options = { contentType: 'json' };
  if (delay > 0) options.delaySeconds = delay;

  // An Assistant run starts at once in an object of its own (runRunner.mjs) and does not wait in the
  // queue. If the object cannot be reached, the job goes to the queue as before, under another claim
  // name: should the object have taken the job after all, only one of the two can claim the run.
  if (isRunnerJob(nextJob) && env.AGENT_RUNNER?.idFromName) {
    const runnerJob = job.claimedBy ? nextJob : { ...nextJob, claimedBy: newClaim('runner', job.runId) };
    try {
      const stub = env.AGENT_RUNNER.get(env.AGENT_RUNNER.idFromName(String(job.runId)));
      await stub.start(runnerJob, delay);
      return { dispatch: 'runner', delaySeconds: delay, claimedBy: runnerJob.claimedBy };
    } catch (error) {
      console.warn('[agent runner] start failed, using the queue', error?.message || error);
    }
  }

  if (env.AGENT_QUEUE?.send) {
    await env.AGENT_QUEUE.send(nextJob, options);
    return { dispatch: 'queue', delaySeconds: delay, claimedBy: nextJob.claimedBy };
  }

  const start = () => executeRun(nextJob, env, ctx).catch(() => null);

  // Local Worker/dev fallback keeps the same asynchronous HTTP contract.
  if (ctx?.waitUntil) {
    ctx.waitUntil(delay > 0
      ? new Promise((resolve) => { setTimeout(() => resolve(start()), delay * 1000); })
      : start());
    return { dispatch: 'waitUntil', delaySeconds: delay, claimedBy: nextJob.claimedBy };
  }

  if (delay > 0) {
    await new Promise((resolve) => { setTimeout(resolve, delay * 1000); });
  }
  await executeRun(nextJob, env, ctx);
  return { dispatch: 'inline', delaySeconds: delay, claimedBy: nextJob.claimedBy };
}

export async function processAgentQueue(batch, env, { executeRun = execute } = {}) {
  for (const message of batch.messages || []) {
    try {
      await executeRun(message.body, env);
      message.ack();
    } catch (error) {
      if ((message.attempts || 1) >= MAX_QUEUE_ATTEMPTS || error?.retryable === false) {
        message.ack();
      } else {
        message.retry();
      }
    }
  }
}
