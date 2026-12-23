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
  MenuItem,
  Select,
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
import NotificationsOff from '@mui/icons-material/NotificationsOff';
import NotificationsActive from '@mui/icons-material/NotificationsActive';
import ChatBubbleOutline from '@mui/icons-material/ChatBubbleOutline';
import ExpandMore from '@mui/icons-material/ExpandMore';
import ExpandLess from '@mui/icons-material/ExpandLess';
import PersonOff from '@mui/icons-material/PersonOff';
import Person from '@mui/icons-material/Person';
import UserStepsSection from './UserStepsSection';
import { ROAD } from '../lib/userStepsView';
import { STATUS, churnSummary, getAdminUsers, matchesSearch, sortRows, userRows } from '../lib/adminUsersView';
import { COLD_DAYS, MIN_RESPONSES, PAPER, STAGES, messageFor, nextSteps, setUserFollowup, stageOf } from '../lib/adminFollowup';
import { useLanguageRefresh } from '../contexts/RegionContext';
import { tr } from '../lib/adminLang';

// 平台管理 → 用户: 下一步 (who to contact next and what to do, by the SOP in
// src/lib/adminFollowup.js), 用户信息 (every account, one row each) and 用户流失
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

const PHASE_COLOR = { early: 'default', middle: 'info', late: 'warning', paper: 'success' };

function StageChip({ stage }) {
  return (
    <Tooltip title={stage.when}>
      <Chip size="small" color={PHASE_COLOR[stage.phase] || 'default'} variant="outlined" label={`${stage.phaseLabel} · ${stage.label}`} />
    </Tooltip>
  );
}

function PaperSelect({ row, onAction, busy }) {
  return (
    <Select
      size="small"
      value={row.followup?.paper_status || 'none'}
      disabled={busy}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => onAction(row, 'paper', e.target.value)}
      inputProps={{ 'aria-label': tr('论文进展', 'Paper progress') }}
      sx={{ minWidth: 110, fontSize: 13, '& .MuiSelect-select': { py: 0.5 } }}
    >
      {PAPER.map((p) => <MenuItem key={p.key} value={p.key}>{tr('论文：', 'Paper: ')}{p.label}</MenuItem>)}
    </Select>
  );
}

function MuteButton({ row, onAction, busy }) {
  const muted = Boolean(row.followup?.muted);
  return (
    <Tooltip title={muted ? tr('恢复提醒', 'Remind again') : tr('不打扰：不再出现在下一步里', 'Do not disturb: leave out of Next steps')}>
      <span>
        <IconButton size="small" disabled={busy} aria-label={muted ? tr('恢复提醒', 'Remind again') : tr('不打扰', 'Do not disturb')} onClick={(e) => { e.stopPropagation(); onAction(row, 'mute', muted ? 'false' : 'true'); }}>
          {muted ? <NotificationsActive fontSize="small" /> : <NotificationsOff fontSize="small" />}
        </IconButton>
      </span>
    </Tooltip>
  );
}

function InternalButton({ row, onAction, busy }) {
  const on = row.internal;
  const label = on ? tr('取消内部账号', 'Not an internal account') : tr('标为内部账号（自己人或测试号，所有列表和统计都不算）', 'Mark as internal (our own or a test account; left out of all lists and counts)');
  return (
    <Tooltip title={label}>
      <span>
        <IconButton size="small" disabled={busy} aria-label={on ? tr('取消内部账号', 'Not an internal account') : tr('标为内部账号', 'Mark as internal')} onClick={(e) => { e.stopPropagation(); onAction(row, 'internal', on ? 'false' : 'true'); }}>
          {on ? <Person fontSize="small" /> : <PersonOff fontSize="small" />}
        </IconButton>
      </span>
    </Tooltip>
  );
}

function CopyMessageButton({ row, stage }) {
  const text = messageFor(row, stage);
  if (!text) return null;
  return (
    <Tooltip title={<Box sx={{ whiteSpace: 'pre-wrap' }}>{tr('复制话术：', 'Copy message: ')}{text}</Box>}>
      <IconButton size="small" aria-label={tr('复制话术', 'Copy message')} onClick={(e) => { e.stopPropagation(); copy(text); }}>
        <ChatBubbleOutline fontSize="small" />
      </IconButton>
    </Tooltip>
  );
}

function FollowupBox({ row, onAction, busy }) {
  const [note, setNote] = useState(row.followup?.note || '');
  const stage = stageOf(row);
  const log = Array.isArray(row.followup?.log) ? row.followup.log : [];
  return (
    <Box sx={{ mb: 1.5, p: 1.5, borderRadius: 1, bgcolor: 'background.paper' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 1 }}>
        <StageChip stage={stage} />
        <PaperSelect row={row} onAction={onAction} busy={busy} />
        <CopyMessageButton row={row} stage={stage} />
        <MuteButton row={row} onAction={onAction} busy={busy} />
        <InternalButton row={row} onAction={onAction} busy={busy} />
        {row.internal ? <Typography variant="caption" color="text.secondary">{tr('内部账号', 'Internal')}</Typography> : null}
        {row.followup?.muted ? <Typography variant="caption" color="text.secondary">{tr('不打扰', 'Do not disturb')}</Typography> : null}
      </Box>
      <Typography variant="body2" sx={{ mb: 1 }}>{stage.todo}</Typography>
      <TextField
        size="small"
        fullWidth
        multiline
        minRows={1}
        maxRows={4}
        value={note}
        disabled={busy}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => { if (note !== (row.followup?.note || '')) onAction(row, 'note', note); }}
        placeholder={tr('备注（离开输入框自动保存）', 'Note (saved when you leave the box)')}
        sx={{ mb: log.length ? 1 : 0 }}
      />
      {log.length ? (
        <Typography variant="caption" color="text.secondary">
          {tr('联系记录：', 'Contacts: ')}{log.slice(0, 6).map((e) => `${String(e.at || '').slice(0, 10)} ${stageLabel(e.stage)}`).join(tr('；', '; '))}
        </Typography>
      ) : null}
    </Box>
  );
}

function stageLabel(key) {
  const s = STAGES.find((x) => x.key === key);
  return s ? s.label : key || '';
}

function Detail({ row, onAction, busy }) {
  return (
    <Box sx={{ py: 1.5, px: 1 }} data-testid={`admin-user-detail-${row.id}`}>
      <FollowupBox row={row} onAction={onAction} busy={busy} />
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
  { key: 'stage', get label() { return tr('阶段', 'Stage'); } },
  { key: 'furthest', sort: true, get label() { return tr('最远走到', 'Furthest step'); } },
  { key: 'projects', sort: true, align: 'right', get label() { return tr('项目', 'Projects'); } },
  { key: 'responses', sort: true, align: 'right', get label() { return tr('真实回答', 'Real responses'); } },
  { key: 'aiRuns', sort: true, align: 'right', get label() { return tr('AI 次数', 'AI runs'); } },
];

function UsersTable({ rows, onAction, busyId }) {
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
                  <TableCell><StageChip stage={stageOf(r)} /></TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{r.furthest.label}</TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {r.projects}{r.published ? <Typography component="span" variant="caption" color="text.secondary">{tr(` · 发布 ${r.published}`, ` · ${r.published} published`)}</Typography> : null}
                  </TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.responses}</TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.aiRuns}</TableCell>
                </TableRow>
                {open === r.id ? (
                  <TableRow>
                    <TableCell colSpan={COLUMNS.length + 1} sx={{ bgcolor: 'action.hover' }}><Detail row={r} onAction={onAction} busy={busyId === r.id} /></TableCell>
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

function InfoPanel({ rows, onAction, busyId }) {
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
          {filtered.length ? <UsersTable rows={filtered} onAction={onAction} busyId={busyId} /> : (
            <Typography variant="body2" color="text.secondary">{tr('没有符合的账号。', 'No matching accounts.')}</Typography>
          )}
        </CardContent>
      </Card>
    </Box>
  );
}

function SopCard() {
  const [open, setOpen] = useState(false);
  return (
    <Card sx={{ ...cardSx, mb: 2 }}>
      <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, cursor: 'pointer' }} onClick={() => setOpen(!open)}>
          <Typography variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>{tr('跟进流程（SOP）', 'Follow-up process (SOP)')}</Typography>
          {open ? <ExpandLess /> : <ExpandMore />}
        </Box>
        <Typography variant="body2" color="text.secondary">
          {tr(`每个人自动落在一个阶段；到了该联系的时候出现在下面。联系完点「已联系」，同一阶段过一段时间才会再提醒。论文进展由你手动改。真实回答不到 ${MIN_RESPONSES} 份按还没收到数据算；${COLD_DAYS} 天以上没动静的不再提醒（论文阶段除外）。`, `Everyone falls into one stage automatically and shows up below when a contact is due. After contacting, press “Contacted”; the same stage asks again only after a while. You set paper progress by hand. Fewer than ${MIN_RESPONSES} real responses counts as no data yet; accounts quiet for more than ${COLD_DAYS} days are not asked again (except the paper stages).`)}
        </Typography>
        {open ? (
          <Box sx={{ overflowX: 'auto', mt: 1.5 }}>
            <Table size="small" data-testid="admin-users-sop">
              <TableHead>
                <TableRow>
                  <TableCell sx={headSx}>{tr('阶段', 'Stage')}</TableCell>
                  <TableCell sx={headSx}>{tr('怎么判断', 'When')}</TableCell>
                  <TableCell sx={headSx}>{tr('做什么', 'What to do')}</TableCell>
                  <TableCell sx={headSx}>{tr('优先级', 'Priority')}</TableCell>
                  <TableCell sx={headSx}>{tr('联系后多久再提醒', 'Asks again after')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {STAGES.filter((st) => st.key !== 'closed').map((st) => (
                  <TableRow key={st.key}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}><StageChip stage={st} /></TableCell>
                    <TableCell sx={{ minWidth: 180 }}>{st.when}</TableCell>
                    <TableCell sx={{ minWidth: 280 }}>{st.todo}</TableCell>
                    <TableCell>P{st.priority}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{st.cooldown === Infinity ? tr('只提醒一次', 'Once only') : tr(`${st.cooldown} 天`, `${st.cooldown} days`)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        ) : null}
      </CardContent>
    </Card>
  );
}

function NextPanel({ rows, onAction, busyId }) {
  const n = useMemo(() => nextSteps(rows), [rows]);
  const [showWaiting, setShowWaiting] = useState(false);
  return (
    <Box data-testid="admin-users-next">
      <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', mb: 2 }}>
        {STAGES.filter((st) => st.key !== 'closed').map((st) => (
          <Tile key={st.key} label={`${st.phaseLabel} · ${st.label}`} value={n.byStage[st.key] || 0} />
        ))}
      </Box>
      <SopCard />
      <Card sx={cardSx}>
        <CardContent sx={{ p: 2.5 }}>
          <Typography variant="subtitle1" fontWeight={700}>{tr(`现在该联系 ${n.due.length} 个人`, `${n.due.length} people to contact now`)}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {tr('从上往下做：越接近论文的越靠前。话术按钮复制一段开场白（中文邮箱给中文，其他给英文），可以改了再发。', 'Work top-down: closer to a paper comes first. The message button copies an opener (Chinese for Chinese mailboxes, else English); edit before sending.')}
          </Typography>
          {n.due.length ? (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" data-testid="admin-users-due">
                <TableHead>
                  <TableRow>
                    <TableCell sx={headSx}>{tr('优先', 'Priority')}</TableCell>
                    <TableCell sx={headSx}>{tr('账号', 'Account')}</TableCell>
                    <TableCell sx={headSx}>{tr('阶段', 'Stage')}</TableCell>
                    <TableCell sx={headSx}>{tr('情况', 'Facts')}</TableCell>
                    <TableCell sx={headSx}>{tr('做什么', 'What to do')}</TableCell>
                    <TableCell sx={headSx} />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {n.due.map(({ row, stage }) => (
                    <TableRow key={row.id}>
                      <TableCell><Chip size="small" color={stage.priority === 1 ? 'error' : stage.priority === 2 ? 'warning' : 'default'} label={`P${stage.priority}`} /></TableCell>
                      <TableCell><EmailCell email={row.email} /></TableCell>
                      <TableCell><StageChip stage={stage} /></TableCell>
                      <TableCell sx={{ minWidth: 200 }}><Typography variant="body2">{factsLine(row)}</Typography></TableCell>
                      <TableCell sx={{ minWidth: 260 }}><Typography variant="body2">{stage.todo}</Typography></TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <CopyMessageButton row={row} stage={stage} />
                        <Button size="small" variant="contained" disableElevation disabled={busyId === row.id} onClick={() => onAction(row, 'contacted', stage.key)} sx={{ mx: 0.5 }}>
                          {tr('已联系', 'Contacted')}
                        </Button>
                        {['ended', 'writing', 'published'].includes(stage.key) ? <PaperSelect row={row} onAction={onAction} busy={busyId === row.id} /> : null}
                        <MuteButton row={row} onAction={onAction} busy={busyId === row.id} />
                        <InternalButton row={row} onAction={onAction} busy={busyId === row.id} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          ) : (
            <Typography variant="body2" color="text.secondary">{tr('现在没有要联系的人。', 'Nobody to contact right now.')}</Typography>
          )}
        </CardContent>
      </Card>
      <Card sx={{ ...cardSx, mt: 2 }}>
        <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
          <Box sx={{ display: 'flex', alignItems: 'center', cursor: 'pointer' }} onClick={() => setShowWaiting(!showWaiting)}>
            <Typography variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>
              {tr(`已联系、等下次 ${n.waiting.length} 个`, `Contacted, waiting ${n.waiting.length}`)}
              <Typography component="span" variant="body2" color="text.secondary">{tr(` · 不打扰 ${n.muted.length} 个`, ` · do not disturb ${n.muted.length}`)}</Typography>
            </Typography>
            {showWaiting ? <ExpandLess /> : <ExpandMore />}
          </Box>
          {showWaiting && n.waiting.length ? (
            <Table size="small" sx={{ mt: 1 }} data-testid="admin-users-waiting">
              <TableBody>
                {n.waiting.map(({ row, stage, nextAt }) => (
                  <TableRow key={row.id}>
                    <TableCell><EmailCell email={row.email} /></TableCell>
                    <TableCell><StageChip stage={stage} /></TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{tr('联系于 ', 'Contacted ')}{String(row.followup?.contacted_at || '').slice(0, 10)}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{nextAt ? tr(`${nextAt} 再提醒`, `Asks again ${nextAt}`) : tr('进入下一阶段时再提醒', 'Asks again at the next stage')}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : null}
        </CardContent>
      </Card>
    </Box>
  );
}

function factsLine(row) {
  const p = row.projectList[0];
  const parts = [];
  if (p) parts.push(p.name || tr('（未命名）', '(untitled)'));
  if (row.published) parts.push(tr(`发布 ${row.published}`, `${row.published} published`));
  if (row.responses) parts.push(tr(`${row.responses} 份真实回答`, `${row.responses} real responses`));
  if (row.lastResponse) parts.push(tr(`最近回答 ${row.lastResponse.slice(5)}`, `latest response ${row.lastResponse.slice(5)}`));
  parts.push(tr(`注册 ${row.signedUp.slice(5)}`, `signed up ${row.signedUp.slice(5)}`));
  if (row.idle != null) parts.push(tr(`${row.idle} 天没动静`, `quiet ${row.idle} days`));
  return parts.join(' · ');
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
  const [view, setView] = useState('next');
  const [busyId, setBusyId] = useState(null);
  const [actionError, setActionError] = useState('');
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

  const [showInternal, setShowInternal] = useState(false);
  const allRows = useMemo(() => (state.data ? userRows(state.data) : []), [state.data]);
  const internalCount = allRows.filter((r) => r.internal).length;
  const rows = useMemo(() => (showInternal ? allRows : allRows.filter((r) => !r.internal)), [allRows, showInternal]);

  // One button press → one set_user_followup call; the answer replaces that account's record.
  const onAction = async (row, action, value) => {
    setBusyId(row.id);
    setActionError('');
    const res = await setUserFollowup(row.id, action, value);
    setBusyId(null);
    if (res.error) { setActionError(tr(`没保存：${res.error}`, `Not saved: ${res.error}`)); return; }
    setState((s) => ({
      ...s,
      data: { ...s.data, users: (s.data?.users || []).map((u) => (u.id === row.id ? { ...u, followup: res.data } : u)) },
    }));
  };

  return (
    <Box data-testid="admin-users">
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2, flexWrap: 'wrap' }}>
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
          <ToggleButton value="next">{tr('下一步', 'Next steps')}</ToggleButton>
          <ToggleButton value="info">{tr('用户信息', 'User info')}</ToggleButton>
          <ToggleButton value="churn">{tr('用户流失', 'Churn')}</ToggleButton>
        </ToggleButtonGroup>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1, minWidth: 200 }}>
          {tr('不含管理员账号。“动静”= 登录、打开工作台、改项目、用 AI，或自己的问卷收到真实回答。', 'Admin accounts excluded. “Activity” = signing in, opening the workspace, changing a project, using the AI, or a real response to one of their studies.')}
        </Typography>
        {internalCount ? (
          <Button size="small" onClick={() => setShowInternal(!showInternal)}>
            {showInternal ? tr(`隐藏 ${internalCount} 个内部账号`, `Hide ${internalCount} internal accounts`) : tr(`已隐藏 ${internalCount} 个内部账号`, `${internalCount} internal accounts hidden`)}
          </Button>
        ) : null}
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
            ? tr('这个页面需要先在 Supabase 运行 supabase/admin_users.sql（加一张跟进记录小表和两个管理员函数，不动用户数据）。', 'This page needs supabase/admin_users.sql run in Supabase first (one small follow-up table and two admin functions; user data untouched).')
            : tr(`加载失败：${state.error || '未知错误'}`, `Failed to load: ${state.error || 'unknown error'}`)}
        </Alert>
      ) : (
        <>
          {actionError ? <Alert severity="error" sx={{ mb: 2 }} onClose={() => setActionError('')}>{actionError}</Alert> : null}
          {view === 'next' ? <NextPanel rows={rows} onAction={onAction} busyId={busyId} />
            : view === 'info' ? <InfoPanel rows={rows} onAction={onAction} busyId={busyId} />
              : <ChurnPanel rows={rows} />}
        </>
      )}
    </Box>
  );
}
