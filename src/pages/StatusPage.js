import React, { useCallback, useEffect, useState } from 'react';
import { Box, Button, Container, Link, Paper, Stack, Typography } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import PublicHeader, { PublicFooter } from '../components/layout/PublicHeader';
import { useRegion } from '../contexts/RegionContext';

// Live platform status from GET /api/health (worker-lib/health.mjs).
// The 90-day history and outage emails come from the outside monitor.
export const HISTORY_URL = 'https://sp-survey.betteruptime.com';
const REFRESH_MS = 60 * 1000;

const p = (en, zh) => ({ en, zh });

export const STATUS_PARTS = [
  { key: 'database', name: p('Database', '数据库'), about: p('Accounts, surveys and responses', '账号、问卷和回答') },
  { key: 'storage', name: p('Media storage', '图片存储'), about: p('Images and files shown in surveys', '问卷里的图片和文件') },
  { key: 'queue', name: p('AI Assistant queue', 'AI 助手队列'), about: p('Runs of the built-in AI Assistant', '内置 AI 助手的任务') },
  { key: 'freeModel', name: p('Free AI model', '免费 AI 模型'), about: p('The model the platform offers for free', '平台免费提供的模型') },
];

const STATE = {
  ok: { color: 'success.main', label: p('Operational', '正常') },
  slow: { color: 'warning.main', label: p('Slow', '变慢') },
  down: { color: 'error.main', label: p('Down', '故障') },
  not_configured: { color: 'text.disabled', label: p('Not set up', '未配置') },
  unknown: { color: 'text.disabled', label: p('Checking…', '检查中…') },
};

function stateOf(status) {
  return STATE[status] || STATE.unknown;
}

/** Fetch /api/health; a 503 still carries the parts. No answer at all = site down. */
export async function loadHealth(fetchImpl = fetch) {
  try {
    const res = await fetchImpl('/api/health', { cache: 'no-store' });
    const body = await res.json();
    if (!body || !body.components) throw new Error('bad answer');
    return body;
  } catch {
    return { status: 'down', unreachable: true, components: {}, checkedAt: new Date().toISOString() };
  }
}

function Dot({ color, size = 12 }) {
  return <Box component="span" sx={{ display: 'inline-block', width: size, height: size, borderRadius: '50%', bgcolor: color, flexShrink: 0 }} />;
}

export default function StatusPage({ fetchImpl }) {
  const { language } = useRegion();
  const zh = language === 'zh';
  const text = (value) => (zh ? value.zh : value.en);
  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setHealth(await loadHealth(fetchImpl || fetch));
    setLoading(false);
  }, [fetchImpl]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const overall = health ? health.status : 'unknown';
  const headline = {
    ok: p('All systems operational', '所有服务运行正常'),
    slow: p('Some services are slow', '部分服务变慢'),
    down: p('Some services are having problems', '部分服务出现故障'),
    unknown: p('Checking…', '检查中…'),
  }[overall] || p('Checking…', '检查中…');
  const checked = health?.checkedAt
    ? new Date(health.checkedAt).toLocaleString(zh ? 'zh-CN' : 'en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', day: 'numeric', month: 'short' })
    : '';

  const rows = [
    {
      key: 'website',
      name: p('Website', '网站'),
      about: p('sp-survey.org and survey links', 'sp-survey.org 和问卷链接'),
      status: health ? (health.unreachable ? 'down' : 'ok') : 'unknown',
    },
    ...STATUS_PARTS.map((part) => ({
      ...part,
      status: health ? (health.components[part.key]?.status || (health.unreachable ? 'down' : 'unknown')) : 'unknown',
      ms: health?.components[part.key]?.ms,
    })),
  ];

  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', bgcolor: 'background.default' }}>
      <PublicHeader />
      <Container maxWidth="md" sx={{ flex: 1, py: { xs: 5, md: 8 } }}>
        <Typography variant="h4" component="h1" fontWeight={800} sx={{ mb: 3 }}>
          {zh ? '平台运行状态' : 'Platform status'}
        </Typography>

        <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 }, mb: 3, borderColor: stateOf(overall).color, borderWidth: 2 }}>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Dot color={stateOf(overall).color} size={16} />
            <Typography variant="h6" component="p" fontWeight={700} data-testid="status-headline">{text(headline)}</Typography>
          </Stack>
          <Box sx={{ mt: 1, display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {checked ? (zh ? `检查时间：${checked}，每分钟自动刷新` : `Checked ${checked}, refreshes every minute`) : ''}
            </Typography>
            <Button size="small" startIcon={<RefreshIcon />} onClick={refresh} disabled={loading} sx={{ ml: -0.5 }}>
              {zh ? '刷新' : 'Refresh'}
            </Button>
          </Box>
        </Paper>

        <Paper variant="outlined">
          {rows.map((row, index) => {
            const state = stateOf(row.status);
            return (
              <Stack
                key={row.key}
                direction="row"
                alignItems="center"
                spacing={2}
                data-testid={`status-row-${row.key}`}
                sx={{ px: { xs: 2, sm: 3 }, py: 2, borderTop: index ? 1 : 0, borderColor: 'divider' }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography fontWeight={600}>{text(row.name)}</Typography>
                  <Typography variant="body2" color="text.secondary">{text(row.about)}</Typography>
                </Box>
                <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
                  <Stack direction="row" spacing={1} alignItems="center" justifyContent="flex-end">
                    <Dot color={state.color} />
                    <Typography fontWeight={600} sx={{ color: state.color }}>{text(state.label)}</Typography>
                  </Stack>
                  {typeof row.ms === 'number' && row.status !== 'not_configured' ? (
                    <Typography variant="caption" color="text.secondary">
                      {row.ms < 1000 ? `${row.ms} ms` : `${(row.ms / 1000).toFixed(1)} s`}
                    </Typography>
                  ) : null}
                </Box>
              </Stack>
            );
          })}
        </Paper>

        <Typography variant="body2" color="text.secondary" sx={{ mt: 3, lineHeight: 1.7 }}>
          {zh
            ? '数据库和图片存储每分钟检查一次，免费 AI 模型每 30 分钟实际调用一次。'
            : 'Database and media storage are checked every minute; the free AI model is called once every 30 minutes.'}
          {' '}
          <Link href={HISTORY_URL} target="_blank" rel="noopener noreferrer">
            {zh ? '查看过去 90 天的记录' : 'See the last 90 days'}
          </Link>
        </Typography>
      </Container>
      <PublicFooter />
    </Box>
  );
}
