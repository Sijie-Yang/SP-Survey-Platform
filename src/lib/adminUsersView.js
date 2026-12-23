import { supabase } from './supabase';
import { tr } from './adminLang';
import { ROAD } from './userStepsView';

// 平台管理 → 用户. Data: get_admin_users() in supabase/admin_users.sql.
// Everything that decides a number on screen lives here, as plain functions,
// so the rules are tested and the same everywhere.

const DAY = 24 * 60 * 60 * 1000;

/** The three states, by days since the account last did anything. */
export const STATUS = [
  { key: 'active', max: 7, color: 'success', get label() { return tr('活跃', 'Active'); }, get hint() { return tr('7 天内有动静', 'Something in the last 7 days'); } },
  { key: 'quiet', max: 30, color: 'warning', get label() { return tr('沉默', 'Quiet'); }, get hint() { return tr('8–30 天没有动静', 'Nothing for 8–30 days'); } },
  { key: 'gone', max: Infinity, color: 'default', get label() { return tr('流失', 'Gone'); }, get hint() { return tr('30 天以上没有动静', 'Nothing for more than 30 days'); } },
];

export async function getAdminUsers() {
  if (!supabase) return { data: null, error: tr('Supabase 未配置', 'Supabase is not configured') };
  const { data, error } = await supabase.rpc('get_admin_users');
  if (error) {
    return {
      data: null,
      error: error.message || String(error),
      missing: /get_admin_users|does not exist|PGRST202/i.test(`${error.code} ${error.message}`),
    };
  }
  if (!data || typeof data !== 'object') return { data: null, error: tr('没有数据', 'No data') };
  return { data, error: null };
}

const num = (v) => Number(v) || 0;
const time = (v) => (v ? new Date(v).getTime() : NaN);

/** Whole days between `then` and `now` (0 = today). */
export function daysSince(then, now = Date.now()) {
  const t = time(then);
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / DAY)) : null;
}

export function statusOf(days) {
  if (days == null) return STATUS[2];
  return STATUS.find((s) => days <= s.max) || STATUS[2];
}

/**
 * The furthest step of the road (ROAD in userStepsView) this account reached,
 * or null for "signed up only". Index into ROAD is `depth` (−1 = none).
 */
export function furthestStep(user) {
  const steps = user?.steps || {};
  let depth = -1;
  ROAD.forEach((step, index) => {
    const reached = step.key === 'project' ? num(user?.projects) > 0
      : step.key === 'responses' ? num(user?.responses) > 0
        : step.key === 'publish' ? Boolean(steps.publish) || num(user?.published) > 0
          : step.key === 'ai_message' ? Boolean(steps.ai_message) || num(user?.ai_runs) > 0
          : Boolean(steps[step.key]);
    if (reached) depth = index;
  });
  return { depth, step: depth >= 0 ? ROAD[depth] : null, label: depth >= 0 ? ROAD[depth].label : tr('只注册', 'Signed up only') };
}

/** One table row per account, with everything the table and the churn panel need. */
export function userRow(user, now = Date.now()) {
  const idle = daysSince(user?.last_active || user?.signed_up, now);
  const furthest = furthestStep(user);
  const lived = daysSince(user?.signed_up, now);
  const activeSpan = Number.isFinite(time(user?.last_active)) && Number.isFinite(time(user?.signed_up))
    ? Math.floor((time(user.last_active) - time(user.signed_up)) / DAY) : 0;
  return {
    id: user?.id || '',
    email: user?.email || '',
    signedUp: String(user?.signed_up || '').slice(0, 10),
    lastActive: String(user?.last_active || '').slice(0, 10),
    idle,
    status: statusOf(idle),
    // Came only on the day of sign-up (or the day after) and not since, at least a week ago.
    oneDay: activeSpan <= 1 && lived != null && lived > 7,
    furthest,
    projects: num(user?.projects),
    published: num(user?.published),
    responses: num(user?.responses),
    lastResponse: String(user?.last_response || '').slice(0, 10),
    aiRuns: num(user?.ai_runs),
    steps: user?.steps || {},
    projectList: Array.isArray(user?.project_list) ? user.project_list : [],
    followup: user?.followup || null,
    internal: Boolean(user?.followup?.internal),
  };
}

export function userRows(data, now = Date.now()) {
  return (data?.users || []).map((u) => userRow(u, now));
}

/** Search box: email, user id, project name or project id. */
export function matchesSearch(row, text) {
  const q = String(text || '').trim().toLowerCase();
  if (!q) return true;
  if (row.email.toLowerCase().includes(q) || row.id.toLowerCase().startsWith(q)) return true;
  return row.projectList.some((p) => String(p.name || '').toLowerCase().includes(q) || String(p.id || '').toLowerCase().includes(q));
}

const SORTS = {
  signedUp: (r) => r.signedUp,
  lastActive: (r) => r.lastActive,
  furthest: (r) => r.furthest.depth,
  projects: (r) => r.projects,
  responses: (r) => r.responses,
  aiRuns: (r) => r.aiRuns,
};

export function sortRows(rows, by = 'lastActive', order = 'desc') {
  const key = SORTS[by] || SORTS.lastActive;
  const sign = order === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    if (x < y) return -1 * sign;
    if (x > y) return 1 * sign;
    return a.signedUp < b.signedUp ? 1 : -1;
  });
}

/**
 * The churn panel: how many accounts are in each state, how many came only
 * once, where the quiet and gone accounts stopped, and who is worth a message.
 */
export function churnSummary(rows) {
  const counts = Object.fromEntries(STATUS.map((s) => [s.key, 0]));
  rows.forEach((r) => { counts[r.status.key] += 1; });
  const left = rows.filter((r) => r.status.key !== 'active');
  const stops = [{ key: 'none', label: tr('只注册', 'Signed up only'), depth: -1 }, ...ROAD.map((s, i) => ({ key: s.key, label: s.label, depth: i }))]
    .map((s) => ({ ...s, count: left.filter((r) => r.furthest.depth === s.depth).length }))
    .filter((s) => s.count > 0);
  // Got as far as a project and then went quiet: the people whose reason for leaving
  // is worth asking. Furthest first, then the most recently quiet.
  const worthAsking = left
    .filter((r) => r.projects > 0)
    .sort((a, b) => (b.furthest.depth - a.furthest.depth) || (a.idle - b.idle));
  return {
    total: rows.length,
    counts,
    oneDay: rows.filter((r) => r.oneDay).length,
    leftCount: left.length,
    stops,
    worthAsking,
  };
}
