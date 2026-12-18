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

function Tile({ label, visitors, tries, kept }) {
  return (
    <Box sx={{ flex: '1 1 140px', p: 1.5, borderRadius: 1.5, bgcolor: 'action.hover' }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="h5" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>
        {num(visitors)}
        <Typography component="span" variant="body2" color="text.secondary">{tr(' 人', ' people')}</Typography>
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {tr(`用了 ${num(tries)} 次`, `${num(tries)} tries`)}
        {kept == null ? '' : tr(`，${num(kept)} 人注册后带走`, `, ${num(kept)} signed up and kept it`)}
      </Typography>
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

  return (
    <Box sx={{ mt: 4 }} data-testid="guest-trial">
      <Box sx={{ mb: 1.5 }}>
        <Typography variant="subtitle1" fontWeight={700}>{tr('没登录就试用 AI', 'AI tries without an account')}</Typography>
        <Typography variant="body2" color="text.secondary">
          {tr(
            '首页输入框没登录的人：多少人让 AI 写或改了页面，用了几次（每次写或改算一次）；“带走”= 之后注册并把页面带进 Studio。一个人按“同一网络、同一天”算，换天再来算两次。',
            'Visitors not signed in on the homepage box: how many had the AI write or change a page, and how many tries (each write or change is one). "Kept" = signed up afterwards and took the page into Studio. A person = same network on the same day, so coming back another day counts again.',
          )}
          {d?.since ? tr(` 从 ${d.since} 开始有记录。`, ` Recorded since ${d.since}.`) : ''}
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
              <Tile label={tr('今天（UTC）', 'Today (UTC)')} visitors={totals.d1?.visitors} tries={totals.d1?.tries} />
              <Tile label={tr('近 7 天', 'Last 7 days')} visitors={totals.d7?.visitors} tries={totals.d7?.tries} kept={kept.d7} />
              <Tile label={tr('近 30 天', 'Last 30 days')} visitors={totals.d30?.visitors} tries={totals.d30?.tries} kept={kept.d30} />
              <Tile label={tr('累计', 'All time')} visitors={totals.all?.visitors} tries={totals.all?.tries} kept={kept.all} />
            </Box>
            {days.length ? (
              <Box sx={{ overflowX: 'auto', mt: 2 }}>
                <Table size="small" data-testid="guest-trial-days">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={headSx}>{tr('日期（UTC）', 'Day (UTC)')}</TableCell>
                      <TableCell align="right" sx={headSx}>{tr('人', 'People')}</TableCell>
                      <TableCell align="right" sx={headSx}>{tr('次', 'Tries')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {days.map((row) => (
                      <TableRow key={row.day}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.day}</TableCell>
                        <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{num(row.visitors)}</TableCell>
                        <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{num(row.tries)}</TableCell>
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
