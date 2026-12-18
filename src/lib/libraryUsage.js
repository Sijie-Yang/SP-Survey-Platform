import { supabase } from './supabase';
import { tr } from './adminLang';

// Template and paper usage counters (supabase/library_usage.sql). Public pages
// call recordLibraryEvent; only the admin page reads the totals. Nothing
// identifying is sent: just which item and what was done. Each item × action
// counts once per browser tab session, and admins' clicks are ignored server-side.

const SESSION_PREFIX = 'sp_lib_evt:';
const seen = new Set();

export function recordLibraryEvent(kind, itemId, action) {
  if (!supabase || !kind || !itemId || !action) return;
  const key = `${kind}:${itemId}:${action}`;
  if (seen.has(key)) return;
  seen.add(key);
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      if (window.sessionStorage.getItem(SESSION_PREFIX + key)) return;
      window.sessionStorage.setItem(SESSION_PREFIX + key, '1');
    }
  } catch { /* storage blocked: the in-memory set still stops repeats on this page */ }
  Promise.resolve(supabase.rpc('record_library_event', { p_kind: kind, p_item: String(itemId), p_action: action }))
    .catch(() => {});
}

/** Admin only. days = null for all time, or e.g. 30. */
export async function getLibraryUsage(days = null) {
  if (!supabase) return { data: null, error: tr('Supabase 未配置', "Supabase is not configured") };
  const { data, error } = await supabase.rpc('get_library_usage', { p_days: days });
  if (error) {
    return {
      data: null,
      error: error.message || String(error),
      missing: /get_library_usage|does not exist|PGRST202/i.test(`${error.code} ${error.message}`),
    };
  }
  if (!data || typeof data !== 'object') return { data: null, error: tr('没有数据', "No data") };
  return { data, error: null };
}

const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));

/** Papers from the offline shortlist have no database id; skip those. */
export function recordPaperEvent(paper, action) {
  if (paper && isUuid(paper.id)) recordLibraryEvent('paper', paper.id, action);
}
