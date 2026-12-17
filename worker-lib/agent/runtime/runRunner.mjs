/**
 * Runs an Assistant run at once, in a Durable Object of its own (class AgentRunner in worker.js),
 * instead of through the shared run queue.
 *
 * Why: measured on production 2026-12-17, a message waited about 5 s in the queue before its run
 * started when nobody else was using the Assistant, and until the runs ahead of it had finished
 * when somebody was (19 to 46 s): the queue adds consumers only after a batch ends, and one run is
 * one batch. One object per run starts within milliseconds and never waits for another run.
 *
 * The object keeps a short list of jobs for its run (the first leg, then what follows a
 * checkpoint or an approval) and runs them one at a time from its alarm, with the same executor
 * the queue consumer uses. The functions here take the object's storage, so they run in Node tests.
 */

export const RUNNER_MAX_ATTEMPTS = 5;
const JOBS = 'jobs';

/** Jobs that start at once: Assistant runs. Bench and simulated-participant jobs stay on the queue. */
export function isRunnerJob(job) {
  return job?.kind === 'designer' && Boolean(job?.runId);
}

/** Put a job on the object's list and make sure an alarm runs it. */
export async function enqueueRunnerJob(storage, job, { delaySeconds = 0, now = Date.now } = {}) {
  const jobs = (await storage.get(JOBS)) || [];
  jobs.push({ job, queuedAt: now(), attempts: 0 });
  await storage.put(JOBS, jobs);
  // While an alarm is running, getAlarm() is null: the alarm set here fires after it has ended.
  if ((await storage.getAlarm()) == null) {
    await storage.setAlarm(now() + Math.max(0, Number(delaySeconds) || 0) * 1000);
  }
  return { pending: jobs.length };
}

/**
 * One alarm: run the job at the head of the list. As in the queue consumer, an error marked
 * retryable: false (the run recorded its own failure) is final, any other error is tried again
 * (thrown, so the platform fires the alarm again with a growing pause) up to RUNNER_MAX_ATTEMPTS.
 * An attempt is counted before it runs, so an object that is restarted mid-run does not try for ever.
 */
export async function runNextRunnerJob(storage, execute, { now = Date.now } = {}) {
  const jobs = (await storage.get(JOBS)) || [];
  const head = jobs[0];
  if (!head) {
    await storage.deleteAll();
    return { ran: false, left: 0 };
  }
  let error = null;
  let ran = false;
  const startedAt = now();
  if (head.attempts < RUNNER_MAX_ATTEMPTS) {
    head.attempts += 1;
    await storage.put(JOBS, jobs);
    ran = true;
    try {
      await execute(head.job);
    } catch (caught) {
      error = caught;
    }
  }
  if (error && error.retryable !== false && head.attempts < RUNNER_MAX_ATTEMPTS) throw error;
  // Read again: a continuation may have been added while the job ran.
  const left = ((await storage.get(JOBS)) || []).slice(1);
  if (left.length) {
    await storage.put(JOBS, left);
    await storage.setAlarm(now());
  } else {
    // Nothing more to do for this run: the object leaves no storage behind.
    await storage.deleteAll();
  }
  // waitedMs: from the dispatch to the start of this attempt (the time the queue used to add).
  return { ran, failed: Boolean(error), left: left.length, waitedMs: Math.max(0, startedAt - head.queuedAt), ranMs: Math.max(0, now() - startedAt) };
}
