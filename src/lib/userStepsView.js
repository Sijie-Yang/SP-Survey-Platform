import { supabase } from './supabase';

// Admin view of supabase/user_steps.sql → get_user_steps(): how far along the
// road the accounts of each sign-up week got. Admin-only, loaded on demand.

/**
 * The road, in order. `recorded` steps are noted by the browser from the day
 * the SQL was run; the others are read from data the platform always had.
 */
export const ROAD = [
  { key: 'open', label: '打开工作台', recorded: true, hint: '打开过 Studio 或经典编辑器' },
  { key: 'project', label: '建项目', recorded: false, hint: '现在名下有项目' },
  { key: 'ai_message', label: '发 AI 消息', recorded: false, hint: '给内置 AI 助手发过消息' },
  { key: 'upload', label: '上传图片', recorded: true, hint: '上传过自己的图片或其他媒体' },
  { key: 'test_fill', label: '试填', recorded: true, hint: '用示例图片把链接填过一份' },
  { key: 'publish', label: '发布', recorded: false, hint: '发布过一个版本' },
  { key: 'responses', label: '收到回答', recorded: false, hint: '收到过真实回答（不含试填和自己的练习）' },
  { key: 'results_view', label: '看结果', recorded: true, hint: '打开过有数据的结果分析' },
  { key: 'export', label: '导出', recorded: true, hint: '下载过结果数据' },
];

export async function getUserSteps() {
  if (!supabase) return { data: null, error: 'Supabase 未配置' };
  const { data, error } = await supabase.rpc('get_user_steps');
  if (error) {
    return {
      data: null,
      error: error.message || String(error),
      missing: /get_user_steps|does not exist|PGRST202/i.test(`${error.code} ${error.message}`),
    };
  }
  if (!data || typeof data !== 'object') return { data: null, error: '没有数据' };
  return { data, error: null };
}

const num = (v) => Number(v) || 0;

function addDays(day, days) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** 'YYYY-MM-DD' (a Monday) → '12/14 – 12/20'. */
export function weekLabel(week) {
  const short = (day) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(week || '') ? `${short(week)} – ${short(addDays(week, 6))}` : String(week || '');
}

/**
 * Weeks that had sign-ups, newest first. Each cell: `{ value, share }`, or
 * `{ unknown: true }` when the step was not being recorded yet for that week
 * and nothing was noted since (an empty cell there does not mean "nobody").
 */
export function weekRows(data) {
  const since = data?.since || null;
  return (data?.weeks || [])
    .filter((week) => num(week.signups) > 0)
    .map((week) => {
      const signups = num(week.signups);
      const before = !since || addDays(week.week, 6) < since;
      const cells = ROAD.map((step) => {
        const value = step.key === 'project' || step.key === 'responses' ? num(week[step.key]) : num(week.steps?.[step.key]);
        if (step.recorded && before && !value) return { key: step.key, unknown: true };
        return { key: step.key, value, share: signups ? value / signups : 0 };
      });
      return { week: week.week, label: weekLabel(week.week), signups, cells };
    });
}

/**
 * One account: which steps it reached (`true`, a date, `false`, or `null` for
 * "not recorded then") and the furthest one.
 */
export function accountRow(account, since) {
  const steps = account?.steps || {};
  // Recorded steps are known for an account that signed up after recording began, or came back since.
  const known = Boolean(since && (String(account?.signed_up || '') >= since || steps.open));
  const cells = ROAD.map((step) => {
    const reached = step.key === 'project' || step.key === 'responses' ? Boolean(account?.[step.key]) : steps[step.key] || false;
    if (!reached && step.recorded && !known) return { key: step.key, reached: null };
    return { key: step.key, reached };
  });
  let furthest = null;
  cells.forEach((cell, index) => { if (cell.reached) furthest = ROAD[index]; });
  return {
    email: account?.email || '',
    signedUp: account?.signed_up || '',
    lastAt: account?.last_at || '',
    cells,
    furthest: furthest ? furthest.label : '只注册',
  };
}
