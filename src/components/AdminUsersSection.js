import React, { Fragment, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  IconButton,
  InputAdornment,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import ContentCopy from '@mui/icons-material/ContentCopy';
import KeyboardArrowDown from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUp from '@mui/icons-material/KeyboardArrowUp';
import Refresh from '@mui/icons-material/Refresh';
import Search from '@mui/icons-material/Search';
import UserStepsSection from './UserStepsSection';
import { ROAD } from '../lib/userStepsView';
import { STATUS, churnSummary, getAdminUsers, matchesSearch, sortRows, userRows } from '../lib/adminUsersView';
import { useLanguageRefresh } from '../contexts/RegionContext';
import { tr } from '../lib/adminLang';

// 平台管理 → 用户: 用户信息 (every account, one row each) and 用户流失
// (who went quiet, where they stopped, who is worth asking).
// Data: get_admin_users() in supabase/admin_users.sql, one request when the tab opens.

const cardSx = { borderRadius: 2, boxShadow: '0 2px 12px rgba(0,0,0,0.06)' };
const headSx = { whiteSpace: 'nowrap', fontWeight: 600 };
const PAGE = 50;

function copy(text) {
  try { navigator.clipboard?.writeText(text); } catch (_) { /* ignore */ }
}

function StatusChip({ status, idle }) {
  return (
    <Tooltip title={`${status.hint}${idle != null ? tr(`（${idle} 天前）`, ` (${idle} days ago)`) : ''}`}>
      <Chip size="small" color={status.color} variant={status.key === 'gone' ? 'outlined' : 'filled'} label={status.label} />
    </Tooltip>
  );
}

function EmailCell({ email }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, maxWidth: 260 }}>
      <Typography variant="body2" noWrap title={email}>{email || '—'}</Typography>
      {email ? (
        <Tooltip title={tr('复制邮箱', 'Copy email')}>
          <IconButton size="small" aria-label={tr(`复制邮箱：${email}`, `Copy email: ${email}`)} onClick={(e) => { e.stopPropagation(); copy(email); }}>
            <ContentCopy sx={{ fontSize: 14 }} />
          </IconButton>
        </Tooltip>
      ) : null}
    </Box>
  );
}

function Detail({ row }) {
  return (
    <Box sx={{ py: 1.5, px: 1 }} data-testid={`admin-user-detail-${row.id}`}>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
        {tr('用户 ID', 'User ID')} {row.id}
      </Typography>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 1.5 }}>
        {ROAD.filter((s) => s.key !== 'project' && s.key !== 'responses').map((s) => (
          <Chip
            key={s.key}
            size="small"
            variant={row.steps[s.key] ? 'filled' : 'outlined'}
            color={row.steps[s.key] ? 'primary' : 'default'}
            label={row.steps[s.key] ? `${s.label} · ${row.steps[s.key].slice(5)}` : s.label}
          />
        ))}
      </Box>
      {row.projectList.length ? (
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={headSx}>{tr('项目', 'Project')}</TableCell>
              <TableCell sx={headSx}>{tr('建于', 'Created')}</TableCell>
              <TableCell sx={headSx}>{tr('最近修改', 'Last change')}</TableCell>
              <TableCell sx={headSx}>{tr('发布', 'Published')}</TableCell>
              <TableCell align="right" sx={headSx}>{tr('真实回答', 'Real responses')}</TableCell>
              <TableCell sx={headSx}>{tr('最近回答', 'Latest response')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {row.projectList.map((p) => (
              <TableRow key={p.id}>
                <TableCell>
                  <Typography variant="body2">{p.name || tr('（未命名）', '(untitled)')}</Typography>
                  <Typography variant="caption" color="text.secondary">{p.id}</Typography>
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{String(p.created_at || '').slice(0, 10)}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{String(p.updated_at || '').slice(0, 10)}</TableCell>
                <TableCell>{p.published ? tr('已发布', 'Yes') : '—'}</TableCell>
                <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{Number(p.responses) || 0}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{String(p.last_response || '').slice(0, 10) || '—'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <Typography variant="body2" color="text.secondary">{tr('没有项目。', 'No projects.')}</Typography>
      )}
      {row.projects > row.projectList.length ? (
        <Typography variant="caption" color="text.secondary">
          {tr(`只列出最近修改的 ${row.projectList.length} 个，共 ${row.projects} 个。`, `Showing the ${row.projectList.length} most recently changed of ${row.projects}.`)}
        </Typography>
      ) : null}
    </Box>
  );
}

const COLUMNS = [
  { key: 'email', get label() { return tr('账号', 'Account'); } },
  { key: 'signedUp', sort: true, get label() { return tr('注册', 'Signed up'); } },
  { key: 'lastActive', sort: true, get label() { return tr('最近动静', 'Last activity'); } },
  { key: 'status', get label() { return tr('状态', 'Status'); } },
  { key: 'furthest', sort: true, get label() { return tr('最远走到', 'Furthest step'); } },
  { key: 'projects', sort: true, align: 'right', get label() { return tr('项目', 'Projects'); } },
  { key: 'responses', sort: true, align: 'right', get label() { return tr('真实回答', 'Real responses'); } },
  { key: 'aiRuns', sort: true, align: 'right', get label() { return tr('AI 次数', 'AI runs'); } },
];

function UsersTable({ rows }) {
  const [sortBy, setSortBy] = useState('lastActive');
  const [order, setOrder] = useState('desc');
  const [open, setOpen] = useState(null);
  const [limit, setLimit] = useState(PAGE);
  const sorted = useMemo(() => sortRows(rows, sortBy, order), [rows, sortBy, order]);
  const shown = sorted.slice(0, limit);
  const onSort = (key) => {
    if (sortBy === key) setOrder(order === 'desc' ? 'asc' : 'desc');
    else { setSortBy(key); setOrder('desc'); }
  };
  return (
    <>
      <Box sx={{ overflowX: 'auto' }}>
        <Table size="small" data-testid="admin-users-table">
          <TableHead>
            <TableRow>
              <TableCell sx={{ width: 40 }} />
              {COLUMNS.map((c) => (
                <TableCell key={c.key} align={c.align} sx={headSx}>
                  {c.sort ? (
                    <TableSortLabel active={sortBy === c.key} direction={sortBy === c.key ? order : 'desc'} onClick={() => onSort(c.key)}>
                      {c.label}
                    </TableSortLabel>
                  ) : c.label}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {shown.map((r) => (
              <Fragment key={r.id}>
                <TableRow hover sx={{ cursor: 'pointer', '& > td': { borderBottom: open === r.id ? 'unset' : undefined } }} onClick={() => setOpen(open === r.id ? null : r.id)}>
                  <TableCell>
                    <IconButton size="small" aria-label={open === r.id ? tr('收起', 'Collapse') : tr('展开', 'Expand')}>
                      {open === r.id ? <KeyboardArrowUp fontSize="small" /> : <KeyboardArrowDown fontSize="small" />}
                    </IconButton>
                  </TableCell>
                  <TableCell><EmailCell email={r.email} /></TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.signedUp}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.lastActive}</TableCell>
                  <TableCell><StatusChip status={r.status} idle={r.idle} /></TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{r.furthest.label}</TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {r.projects}{r.published ? <Typography component="span" variant="caption" color="text.secondary">{tr(` · 发布 ${r.published}`, ` · ${r.published} published`)}</Typography> : null}
                  </TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.responses}</TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.aiRuns}</TableCell>
                </TableRow>
                {open === r.id ? (
                  <TableRow>
                    <TableCell colSpan={COLUMNS.length + 1} sx={{ bgcolor: 'action.hover' }}><Detail row={r} /></TableCell>
                  </TableRow>
                ) : null}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </Box>
      {sorted.length > limit ? (
        <Button size="small" sx={{ mt: 1 }} onClick={() => setLimit(limit + PAGE)}>
          {tr(`再显示 ${Math.min(PAGE, sorted.length - limit)} 个（共 ${sorted.length} 个）`, `Show ${Math.min(PAGE, sorted.length - limit)} more (${sorted.length} in all)`)}
        </Button>
      ) : null}
    </>
  );
}

function Tile({ label, value, hint, active, onClick }) {
  return (
    <Card
      sx={{ ...cardSx, flex: '1 1 140px', cursor: onClick ? 'pointer' : 'default', outline: active ? 2 : 0, outlineColor: 'primary.main' }}
      onClick={onClick}
    >
      <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
        <Typography variant="caption" color="text.secondary">{label}</Typography>
        <Typography variant="h5" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
        {hint ? <Typography variant="caption" color="text.secondary">{hint}</Typography> : null}
      </CardContent>
    </Card>
  );
}

function InfoPanel({ rows }) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const filtered = rows.filter((r) => (status === 'all' || r.status.key === status) && matchesSearch(r, q));
  return (
    <Box data-testid="admin-users-info">
      <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', mb: 2 }}>
        <Tile label={tr('全部账号', 'All accounts')} value={rows.length} active={status === 'all'} onClick={() => setStatus('all')} />
        {STATUS.map((s) => (
          <Tile key={s.key} label={s.label} value={rows.filter((r) => r.status.key === s.key).length} hint={s.hint} active={status === s.key} onClick={() => setStatus(s.key)} />
        ))}
      </Box>
      <Card sx={cardSx}>
        <CardContent sx={{ p: 2.5 }}>
          <TextField
            size="small"
            fullWidth
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tr('搜邮箱、用户 ID、项目名或项目 ID', 'Search email, user ID, project name or project ID')}
            InputProps={{ startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }}
            sx={{ mb: 1.5, maxWidth: 480 }}
          />
          {filtered.length ? <UsersTable rows={filtered} /> : (
            <Typography variant="body2" color="text.secondary">{tr('没有符合的账号。', 'No matching accounts.')}</Typography>
          )}
        </CardContent>
      </Card>
    </Box>
  );
}

function ChurnPanel({ rows }) {
  const s = useMemo(() => churnSummary(rows), [rows]);
  const max = Math.max(1, ...s.stops.map((x) => x.count));
  const [all, setAll] = useState(false);
  const asking = all ? s.worthAsking : s.worthAsking.slice(0, 15);
  return (
    <Box data-testid="admin-users-churn">
      <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', mb: 2 }}>
        <Tile label={tr('全部账号', 'All accounts')} value={s.total} />
        {STATUS.map((st) => <Tile key={st.key} label={st.label} value={s.counts[st.key]} hint={st.hint} />)}
        <Tile label={tr('只来过一天', 'Came only once')} value={s.oneDay} hint={tr('注册当天之后没再来（注册超过 7 天）', 'Nothing after the sign-up day (signed up 7+ days ago)')} />
      </Box>

      <Card sx={cardSx}>
        <CardContent sx={{ p: 2.5 }}>
          <Typography variant="subtitle1" fontWeight={700}>{tr('沉默和流失的人停在哪一步', 'Where quiet and gone accounts stopped')}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {tr(`${s.leftCount} 个账号 7 天以上没有动静，按它们最远走到的那一步分。`, `${s.leftCount} accounts have done nothing for 7+ days, grouped by the furthest step they reached.`)}
          </Typography>
          <Box data-testid="admin-users-stops">
            {s.stops.map((x) => (
              <Box key={x.key} sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 0.75 }}>
                <Typography variant="body2" sx={{ width: 110, flexShrink: 0 }}>{x.label}</Typography>
                <Box sx={{ flex: 1, bgcolor: 'action.hover', borderRadius: 1, height: 18 }}>
                  <Box sx={{ width: `${(x.count / max) * 100}%`, bgcolor: 'primary.main', opacity: 0.75, borderRadius: 1, height: '100%' }} />
                </Box>
                <Typography variant="body2" sx={{ width: 36, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{x.count}</Typography>
              </Box>
            ))}
          </Box>
        </CardContent>
      </Card>

      <Card sx={{ ...cardSx, mt: 2 }}>
        <CardContent sx={{ p: 2.5 }}>
          <Typography variant="subtitle1" fontWeight={700}>{tr('值得问一问的人', 'Worth asking')}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {tr('建过项目、之后 7 天以上没有动静的账号，走得最远的在前。', 'Accounts that made a project and then did nothing for 7+ days, furthest first.')}
          </Typography>
          {asking.length ? (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" data-testid="admin-users-asking">
                <TableHead>
                  <TableRow>
                    <TableCell sx={headSx}>{tr('账号', 'Account')}</TableCell>
                    <TableCell sx={headSx}>{tr('最远走到', 'Furthest step')}</TableCell>
                    <TableCell sx={headSx}>{tr('最近动静', 'Last activity')}</TableCell>
                    <TableCell sx={headSx}>{tr('最近的项目', 'Latest project')}</TableCell>
                    <TableCell align="right" sx={headSx}>{tr('真实回答', 'Real responses')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {asking.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell><EmailCell email={r.email} /></TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{r.furthest.label}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.lastActive} <StatusChip status={r.status} idle={r.idle} /></TableCell>
                      <TableCell sx={{ maxWidth: 260 }}><Typography variant="body2" noWrap>{r.projectList[0]?.name || '—'}</Typography></TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.responses}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          ) : (
            <Typography variant="body2" color="text.secondary">{tr('没有。', 'None.')}</Typography>
          )}
          {s.worthAsking.length > 15 ? (
            <Button size="small" sx={{ mt: 1 }} onClick={() => setAll(!all)}>
              {all ? tr('收起', 'Show less') : tr(`显示全部 ${s.worthAsking.length} 个`, `Show all ${s.worthAsking.length}`)}
            </Button>
          ) : null}
        </CardContent>
      </Card>

      <UserStepsSection weeksOnly />
    </Box>
  );
}

export default function AdminUsersSection() {
  useLanguageRefresh();
  const [view, setView] = useState('info');
  const [state, setState] = useState({ loading: true, data: null, error: null, missing: false });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true }));
    getAdminUsers()
      .then((res) => { if (!cancelled) setState({ loading: false, missing: false, ...res }); })
      .catch((err) => { if (!cancelled) setState({ loading: false, data: null, error: String(err?.message || err), missing: false }); });
    return () => { cancelled = true; };
  }, [attempt]);

  const rows = useMemo(() => (state.data ? userRows(state.data) : []), [state.data]);

  return (
    <Box data-testid="admin-users">
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2, flexWrap: 'wrap' }}>
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
          <ToggleButton value="info">{tr('用户信息', 'User info')}</ToggleButton>
          <ToggleButton value="churn">{tr('用户流失', 'Churn')}</ToggleButton>
        </ToggleButtonGroup>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1, minWidth: 200 }}>
          {tr('不含管理员账号。“动静”= 登录、打开工作台、改项目、用 AI，或自己的问卷收到真实回答。', 'Admin accounts excluded. “Activity” = signing in, opening the workspace, changing a project, using the AI, or a real response to one of their studies.')}
        </Typography>
        <Tooltip title={tr('刷新', 'Refresh')}>
          <span>
            <IconButton size="small" aria-label={tr('刷新', 'Refresh')} disabled={state.loading} onClick={() => setAttempt((n) => n + 1)}>
              <Refresh fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
      </Box>
      {state.loading && !state.data ? (
        <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={24} /></Box>
      ) : !state.data ? (
        <Alert severity="info">
          {state.missing
            ? tr('这个页面需要先在 Supabase 运行 supabase/admin_users.sql（只加一个只读函数）。', 'This page needs supabase/admin_users.sql run in Supabase first (it only adds one read-only function).')
            : tr(`加载失败：${state.error || '未知错误'}`, `Failed to load: ${state.error || 'unknown error'}`)}
        </Alert>
      ) : view === 'info' ? <InfoPanel rows={rows} /> : <ChurnPanel rows={rows} />}
    </Box>
  );
}
