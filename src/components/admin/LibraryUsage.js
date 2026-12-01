import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  IconButton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TableSortLabel,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import OpenInNew from '@mui/icons-material/OpenInNew';
import { getLibraryUsage } from '../../lib/libraryUsage';

// 平台管理 → 模板与论文: which templates and papers people look at and use.
// Data: get_library_usage() in supabase/library_usage.sql. Admin only.

const fmt = new Intl.NumberFormat('zh-CN');
const num = (v) => fmt.format(Number(v) || 0);
const PAGE = 30;

const TEMPLATE_COLS = [
  { key: 'preview', label: '预览', tip: '打开模板预览的次数（每个浏览器标签页每个模板算一次）' },
  { key: 'download', label: '下载', tip: '下载模板 ZIP 的次数' },
  { key: 'use', label: '点使用', tip: '点「使用」打开「从模板开始」的次数（含未登录、未完成的）' },
  { key: 'projects', label: '建项目', tip: '用这个模板建成的项目数（不含管理员自己的；有历史数据）' },
  { key: 'responses', label: '收到回答', tip: '这些项目收到的正式回答数（不含试填）' },
];

const PAPER_COLS = [
  { key: 'open', label: '打开原文', tip: '在论文库或模板库点开论文原文的次数' },
  { key: 'template', label: '点模板', tip: '在论文库点这篇论文关联模板的次数' },
];

function useSorted(rows, initialKey) {
  const [sortKey, setSortKey] = useState(initialKey);
  const sorted = useMemo(() => {
    const list = [...(rows || [])];
    list.sort((a, b) => (Number(b[sortKey]) || 0) - (Number(a[sortKey]) || 0));
    return list;
  }, [rows, sortKey]);
  return [sorted, sortKey, setSortKey];
}

function RankTable({ title, note, rows, cols, initialKey, nameOf, linkOf, openTip, hideEmpty }) {
  const [sorted, sortKey, setSortKey] = useSorted(rows, initialKey);
  const [limit, setLimit] = useState(PAGE);
  const visible = hideEmpty
    ? sorted.filter((r) => cols.some((c) => Number(r[c.key]) > 0))
    : sorted;
  const shown = visible.slice(0, limit);
  return (
    <Card variant="outlined">
      <CardContent sx={{ pb: '12px !important' }}>
        <Typography variant="subtitle1" fontWeight={700}>{title}</Typography>
        {note && <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>{note}</Typography>}
        {!visible.length ? (
          <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>还没有数据。</Typography>
        ) : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ width: 36 }}>#</TableCell>
                  <TableCell>名称</TableCell>
                  {cols.map((c) => (
                    <TableCell key={c.key} align="right" sx={{ whiteSpace: 'nowrap' }}>
                      <Tooltip title={c.tip}>
                        <TableSortLabel active={sortKey === c.key} direction="desc" onClick={() => setSortKey(c.key)}>
                          {c.label}
                        </TableSortLabel>
                      </Tooltip>
                    </TableCell>
                  ))}
                  <TableCell sx={{ width: 40 }} />
                </TableRow>
              </TableHead>
              <TableBody>
                {shown.map((row, i) => (
                  <TableRow key={row.id} hover>
                    <TableCell sx={{ color: 'text.secondary' }}>{i + 1}</TableCell>
                    <TableCell sx={{ maxWidth: 420 }}>
                      <Typography variant="body2" noWrap title={nameOf(row)}>{nameOf(row)}</Typography>
                    </TableCell>
                    {cols.map((c) => (
                      <TableCell
                        key={c.key}
                        align="right"
                        sx={{ fontWeight: sortKey === c.key ? 700 : 400, color: Number(row[c.key]) ? 'text.primary' : 'text.disabled' }}
                      >
                        {num(row[c.key])}
                      </TableCell>
                    ))}
                    <TableCell padding="none">
                      {linkOf(row) && (
                        <Tooltip title={openTip}>
                          <IconButton size="small" href={linkOf(row)} target="_blank" rel="noopener noreferrer" aria-label={openTip}>
                            <OpenInNew fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
        {visible.length > limit && (
          <Button size="small" sx={{ mt: 1 }} onClick={() => setLimit((v) => v + PAGE * 3)}>
            显示更多（共 {visible.length}）
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

export default function LibraryUsage() {
  const [days, setDays] = useState(null);
  const [state, setState] = useState({ loading: true, data: null, error: '', missing: false });

  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: '' }));
    getLibraryUsage(days).then((res) => {
      setState({ loading: false, data: res.data, error: res.error || '', missing: !!res.missing });
    });
  }, [days]);

  useEffect(() => { load(); }, [load]);

  const { data, loading, error, missing } = state;
  const since = data?.clicks_since;

  return (
    <Box sx={{ display: 'grid', gap: 2 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <ToggleButtonGroup size="small" exclusive value={days === null ? 'all' : String(days)} onChange={(_, v) => { if (v) setDays(v === 'all' ? null : Number(v)); }}>
          <ToggleButton value="all">全部</ToggleButton>
          <ToggleButton value="30">近 30 天</ToggleButton>
          <ToggleButton value="7">近 7 天</ToggleButton>
        </ToggleButtonGroup>
        <Tooltip title="刷新">
          <span>
            <IconButton size="small" onClick={load} disabled={loading} aria-label="刷新"><RefreshIcon fontSize="small" /></IconButton>
          </span>
        </Tooltip>
        {loading && <CircularProgress size={18} />}
        <Typography variant="caption" color="text.secondary" sx={{ ml: { sm: 'auto' } }}>
          {since ? `点击从 ${since} 开始记录；「建项目」「收到回答」含之前的历史。` : '点击还没有记录；「建项目」「收到回答」含历史。'}
          管理员自己的点击和项目不计。
        </Typography>
      </Box>

      {missing && (
        <Alert severity="info">
          需要先在 Supabase SQL Editor 运行 <code>supabase/library_usage.sql</code>，这里才有数据。
        </Alert>
      )}
      {error && !missing && <Alert severity="error" action={<Button size="small" onClick={load}>重试</Button>}>{error}</Alert>}

      {data && (
        <>
          <RankTable
            title="模板"
            note="点列名可按该列排序。"
            rows={data.templates}
            cols={TEMPLATE_COLS}
            initialKey="projects"
            nameOf={(r) => r.name || r.id}
            linkOf={(r) => `/templates?q=${encodeURIComponent(r.id)}`}
            openTip="在模板库打开"
            hideEmpty
          />
          <RankTable
            title="论文"
            note="只列出有人点过的论文。"
            rows={data.papers}
            cols={PAPER_COLS}
            initialKey="open"
            nameOf={(r) => [r.title, r.year].filter(Boolean).join(' · ')}
            linkOf={(r) => r.paper_url || (r.doi ? `https://doi.org/${r.doi}` : null)}
            openTip="打开论文原文"
          />
        </>
      )}
    </Box>
  );
}
