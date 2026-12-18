import { supabase } from './supabase';

// Which steps of the road a researcher has reached (supabase/user_steps.sql):
// one row per account per step, with the first day, the last day and the
// number of days. No content, no project, no page address.
//
// It must never slow the platform down, so recording
//   - is never awaited: the call returns at once and nothing waits for it;
//   - runs when the browser is idle, after the action itself is done;
//   - is sent at most once a day per step (remembered in this browser), so
//     an ordinary day costs a handful of tiny requests at most;
//   - fails silently (the SQL not run yet, offline, signed out).

// 'guest_keep': signed up after trying the AI on the homepage without an
// account, and Studio took that page or description (guest_ai_stats.sql).
export const USER_STEPS = ['open', 'ai_message', 'upload', 'test_fill', 'publish', 'results_view', 'export', 'guest_keep'];

const MEMO_PREFIX = 'sp-user-steps:';
const memory = new Map();

const today = () => new Date().toISOString().slice(0, 10);

function readMemo(userId) {
  if (memory.has(userId)) return memory.get(userId);
  let memo = {};
  try {
    const parsed = JSON.parse(window.localStorage.getItem(MEMO_PREFIX + userId) || '{}');
    if (parsed && typeof parsed === 'object') memo = parsed;
  } catch { /* a browser without storage still records, once per page load */ }
  memory.set(userId, memo);
  return memo;
}

function writeMemo(userId, memo) {
  memory.set(userId, memo);
  try { window.localStorage.setItem(MEMO_PREFIX + userId, JSON.stringify(memo)); } catch { /* see readMemo */ }
}

async function send(step) {
  const { data } = await supabase.auth.getSession();
  const userId = data?.session?.user?.id;
  if (!userId) return false;
  const memo = readMemo(userId);
  const day = today();
  if (memo[step] === day) return false;
  // Remembered before sending: a failed call is not repeated on every action.
  writeMemo(userId, { ...memo, [step]: day });
  await supabase.rpc('record_user_step', { p_step: step });
  return true;
}

function whenIdle(run) {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 5000 });
  } else {
    setTimeout(run, 1500);
  }
}

/** Note that the signed-in researcher reached `step`. Returns at once; never throws. */
export function recordUserStep(step) {
  try {
    if (!supabase || !USER_STEPS.includes(step)) return;
    whenIdle(() => { send(step).catch(() => {}); });
  } catch { /* never in the way of the action */ }
}

// For tests.
export const userStepsInternals = { send, memory, MEMO_PREFIX };
