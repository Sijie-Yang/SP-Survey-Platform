import { supabase } from './supabase';
import { tr } from './adminLang';

// Admin view of supabase/user_steps.sql → get_user_steps(): how far along the
// road the accounts of each sign-up week got. Admin-only, loaded on demand.

/**
 * The road, in order. `recorded` steps are noted by the browser from the day
 * the SQL was run; the others are read from data the platform always had.
 */
export const ROAD = [
  { key: 'open', get label() { return tr('打开工作台', "Open workspace"); }, recorded: true, get hint() { return tr('打开过 Studio 或经典编辑器', "Opened Studio or the classic editor"); } },
  { key: 'project', get label() { return tr('建项目', "Create project"); }, recorded: false, get hint() { return tr('现在名下有项目', "Has a project now"); } },
  { key: 'ai_message', get label() { return tr('发 AI 消息', "Message the AI"); }, recorded: false, get hint() { return tr('给内置 AI 助手发过消息', "Sent a message to the built-in AI assistant"); } },
  { key: 'upload', get label() { return tr('上传图片', "Upload images"); }, recorded: true, get hint() { return tr('上传过自己的图片或其他媒体', "Uploaded own images or other media"); } },
  { key: 'test_fill', get label() { return tr('试填', "Test fill"); }, recorded: true, get hint() { return tr('用示例图片把链接填过一份', "Filled the link once with sample images"); } },
  { key: 'publish', get label() { return tr('发布', "Publish"); }, recorded: false, get hint() { return tr('发布过一个版本', "Published a version"); } },
  { key: 'responses', get label() { return tr('收到回答', "Got responses"); }, recorded: false, get hint() { return tr('收到过真实回答（不含试填和自己的练习）', "Received real responses (excluding test fills and own practice)"); } },
  { key: 'results_view', get label() { return tr('看结果', "View results"); }, recorded: true, get hint() { return tr('打开过有数据的结果分析', "Opened results analysis with data"); } },
  { key: 'export', get label() { return tr('导出', "Export"); }, recorded: true, get hint() { return tr('下载过结果数据', "Downloaded result data"); } },
];

export async function getUserSteps() {
  if (!supabase) return { data: null, error: tr('Supabase 未配置', "Supabase is not configured") };
  const { data, error } = await supabase.rpc('get_user_steps');
  if (error) {
    return {
      data: null,
      error: error.message || String(error),
      missing: /get_user_steps|does not exist|PGRST202/i.test(`${error.code} ${error.message}`),
    };
  }
  if (!data || typeof data !== 'object') return { data: null, error: tr('没有数据', "No data") };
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
    furthest: furthest ? furthest.label : tr('只注册', "Signed up only"),
  };
}
