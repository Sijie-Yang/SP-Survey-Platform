import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Card,
  CardContent,
  CircularProgress,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { supabase } from '../lib/supabase';
import { useLanguageRefresh } from '../contexts/RegionContext';
import { tr } from '../lib/adminLang';

// 平台管理 → 平台增长 → 没登录就试用 AI. Data: get_guest_ai_stats() in
// supabase/guest_ai_stats.sql. Loaded on its own, so the rest of the page
// never waits for it.

const cardSx = { borderRadius: 2, boxShadow: '0 2px 12px rgba(0,0,0,0.06)' };
const headSx = { whiteSpace: 'nowrap', fontWeight: 600 };
const DAYS_SHOWN = 14;

export async function getGuestAiStats() {
  if (!supabase) return { data: null, error: tr('Supabase 未配置', 'Supabase is not configured') };
  const { data, error } = await supabase.rpc('get_guest_ai_stats');
  if (error) {
    return {
      data: null,
      error: error.message || String(error),
      missing: /get_guest_ai_stats|does not exist|PGRST202/i.test(`${error.code} ${error.message}`),
    };
  }
  if (!data || typeof data !== 'object') return { data: null, error: tr('没有数据', 'No data') };
  return { data, error: null };
}

const num = (value) => Number(value || 0).toLocaleString();

const hasOutcome = (t) => Number(t?.ok || 0) + Number(t?.failed || 0) > 0;

/** "成功 12 次，失败 1 次，平均等 34 秒" for a period or a day; '' before outcomes were counted. */
export function outcomeText(t) {
  if (!hasOutcome(t)) return '';
  const done = Number(t.ok || 0) + Number(t.failed || 0);
  const wait = Math.round(Number(t.seconds || 0) / done);
  return tr(`成功 ${num(t.ok)} 次，失败 ${num(t.failed)} 次，平均等 ${wait} 秒`, `${num(t.ok)} worked, ${num(t.failed)} failed, ${wait} s wait on average`);
}

function Tile({ label, total = {}, kept, counted }) {
  const outcome = outcomeText(total);
  return (
    <Box sx={{ flex: '1 1 200px', p: 1.5, borderRadius: 1.5, bgcolor: 'action.hover' }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="h5" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>
        {num(total.visitors)}
        <Typography component="span" variant="body2" color="text.secondary">{tr(' 人', ' people')}</Typography>
      </Typography>
      <Typography variant="body2" color="text.secondary">{tr(`用了 ${num(total.tries)} 次`, `${num(total.tries)} tries`)}</Typography>
      {outcome ? <Typography variant="body2" color="text.secondary">{outcome}</Typography> : null}
      {counted ? (
        <Typography variant="body2" color="text.secondary">
          {tr(`${num(total.save_clicks)} 人点了保存`, `${num(total.save_clicks)} pressed Save`)}
          {kept == null ? '' : tr(`，${num(kept)} 人注册后带走`, `, ${num(kept)} signed up and kept it`)}
        </Typography>
      ) : kept == null ? null : (
        <Typography variant="body2" color="text.secondary">{tr(`${num(kept)} 人注册后带走`, `${num(kept)} signed up and kept it`)}</Typography>
      )}
    </Box>
  );
}

export default function GuestTrialSection() {
  useLanguageRefresh();
  const [state, setState] = useState({ loading: true, data: null, error: null, missing: false });

  useEffect(() => {
    let cancelled = false;
    getGuestAiStats()
      .then((res) => { if (!cancelled) setState({ loading: false, missing: false, ...res }); })
      .catch((err) => { if (!cancelled) setState({ loading: false, data: null, error: String(err?.message || err), missing: false }); });
    return () => { cancelled = true; };
  }, []);

  const d = state.data;
  const totals = d?.totals || {};
  const kept = d?.kept || {};
  const days = (d?.days || []).slice(0, DAYS_SHOWN);
  const counted = Boolean(d?.outcome_since);
  const sinceOutcome = (row) => counted && row.day >= d.outcome_since;

  return (
    <Box sx={{ mt: 4 }} data-testid="guest-trial">
      <Box sx={{ mb: 1.5 }}>
        <Typography variant="subtitle1" fontWeight={700}>{tr('没登录就试用 AI', 'AI tries without an account')}</Typography>
        <Typography variant="body2" color="text.secondary">
          {tr(
            '首页输入框没登录的人：多少人让 AI 写或改了页面，用了几次（每次写或改算一次），AI 成功几次、失败几次、等了多久，多少人点了“保存”，多少人注册并把页面带进了 Studio。一个人按“同一网络、同一天”算，换天再来算两次。只记数字，不记他们写的内容。',
            'Visitors not signed in on the homepage box: how many had the AI write or change a page, how many tries (each write or change is one), how many worked or failed and how long they waited, how many pressed Save, and how many signed up and took the page into Studio. A person = same network on the same day, so coming back another day counts again. Numbers only: nothing they wrote is kept.',
          )}
          {d?.since ? tr(` 人数和次数从 ${d.since} 开始有记录。`, ` People and tries are recorded since ${d.since}.`) : ''}
          {d ? (d.outcome_since
            ? tr(`成功、失败、点保存从 ${d.outcome_since} 开始记录。`, ` Worked, failed and Save are recorded since ${d.outcome_since}.`)
            : tr('成功、失败、点保存还没有记录到。', ' Worked, failed and Save are not recorded yet.')) : ''}
        </Typography>
      </Box>
      {state.loading ? (
        <Box sx={{ textAlign: 'center', py: 3 }}><CircularProgress size={24} /></Box>
      ) : !d ? (
        <Alert severity="info">
          {state.missing
            ? tr('需要先在 Supabase 运行 supabase/guest_ai_stats.sql。其他功能不受影响。', 'Run supabase/guest_ai_stats.sql in Supabase first. Nothing else is affected.')
            : tr(`加载失败：${state.error || '未知错误'}`, `Failed to load: ${state.error || 'unknown error'}`)}
        </Alert>
      ) : (
        <Card sx={cardSx}>
          <CardContent sx={{ p: 2.5 }}>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5 }}>
              <Tile label={tr('今天（UTC）', 'Today (UTC)')} total={totals.d1} counted={counted} />
              <Tile label={tr('近 7 天', 'Last 7 days')} total={totals.d7} kept={kept.d7} counted={counted} />
              <Tile label={tr('近 30 天', 'Last 30 days')} total={totals.d30} kept={kept.d30} counted={counted} />
              <Tile label={tr('累计', 'All time')} total={totals.all} kept={kept.all} counted={counted} />
            </Box>
            {days.length ? (
              <Box sx={{ overflowX: 'auto', mt: 2 }}>
                <Table size="small" data-testid="guest-trial-days">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={headSx}>{tr('日期（UTC）', 'Day (UTC)')}</TableCell>
                      <TableCell align="right" sx={headSx}>{tr('人', 'People')}</TableCell>
                      <TableCell align="right" sx={headSx}>{tr('次', 'Tries')}</TableCell>
                      <TableCell align="right" sx={headSx}>{tr('成功', 'Worked')}</TableCell>
                      <TableCell align="right" sx={headSx}>{tr('失败', 'Failed')}</TableCell>
                      <TableCell align="right" sx={headSx}>{tr('平均等', 'Avg wait')}</TableCell>
                      <TableCell align="right" sx={headSx}>{tr('点保存', 'Pressed Save')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {days.map((row) => (
                      <TableRow key={row.day}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.day}</TableCell>
                        <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{num(row.visitors)}</TableCell>
                        <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{num(row.tries)}</TableCell>
                        {sinceOutcome(row) ? (
                          <>
                            <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{num(row.ok)}</TableCell>
                            <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{num(row.failed)}</TableCell>
                            <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                              {hasOutcome(row) ? tr(`${Math.round(row.seconds / (row.ok + row.failed))} 秒`, `${Math.round(row.seconds / (row.ok + row.failed))} s`) : '—'}
                            </TableCell>
                            <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{num(row.save_clicks)}</TableCell>
                          </>
                        ) : (
                          ['a', 'b', 'c', 'd'].map((k) => (
                            <TableCell key={k} align="right"><Typography component="span" variant="body2" color="text.disabled">—</Typography></TableCell>
                          ))
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Box>
            ) : (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>{tr('近 30 天没有人试用。', 'No tries in the last 30 days.')}</Typography>
            )}
          </CardContent>
        </Card>
      )}
    </Box>
  );
}
