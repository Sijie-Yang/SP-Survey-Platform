/**
 * "任务进度" on the Results page, for studies whose page saves progress: who is
 * part-way and who has finished, what each person sent along the way (photos,
 * lists), and who holds which place in the study's shared tables, with a button
 * to free a place. The same data goes to the AI analysis panels, where the
 * researcher asks for any other view (a map of routes, photos by step…).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Chip, Collapse, FormControlLabel, Switch, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Link, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { ExpandLess, ExpandMore, Refresh } from '@mui/icons-material';
import { supabase } from '../../lib/supabase';
import { GAZE_LIST, MARKS_LIST, VIEW_LIST, loadStudyProgress, progressPeople, releaseSharedCell, sharedTables } from '../../lib/studyProgress';
import { participantFileUrl } from '../../lib/participantFileView';
import { PhotoRow } from './ProgressBlocks';

/** How often the open Results page reads the progress again (ms). */
export const PROGRESS_REFRESH_MS = 30000;

/**
 * Loads the progress data of a study (when `enabled`), reloads on demand, and reads it again
 * every PROGRESS_REFRESH_MS while the page is open and on screen, so a task under way shows up
 * without pressing anything. A reload that finds nothing new keeps the same object, so panels
 * drawn from it are not redrawn.
 */
export function useStudyProgress(projectId, enabled, rows, { everyMs = PROGRESS_REFRESH_MS } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [checkedAt, setCheckedAt] = useState(null);
  const last = useRef('');
  const reload = useCallback(async ({ quiet = false } = {}) => {
    if (!enabled || !projectId || !supabase) return;
    if (!quiet) setLoading(true);
    try {
      const next = await loadStudyProgress(supabase, projectId);
      const key = JSON.stringify(next);
      if (key !== last.current) { last.current = key; setData(next); }
      setError('');
      setCheckedAt(new Date());
    } catch (err) {
      if (!quiet) setError(err?.message || String(err));
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [enabled, projectId]);
  useEffect(() => { last.current = ''; setData(null); setCheckedAt(null); reload(); }, [reload]);
  useEffect(() => {
    if (!enabled || !projectId || !everyMs) return undefined;
    const tick = () => { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') reload({ quiet: true }); };
    const timer = setInterval(tick, everyMs);
    const onShow = () => { if (document.visibilityState === 'visible') reload({ quiet: true }); };
    document.addEventListener('visibilitychange', onShow);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onShow); };
  }, [enabled, projectId, everyMs, reload]);
  const people = useMemo(() => (data ? progressPeople(data, rows) : []), [data, rows]);
  const tables = useMemo(() => (data ? sharedTables(data.cells) : []), [data]);
  return { data, people, tables, error, loading, reload, checkedAt };
}

const when = (iso, zh) => {
  if (!iso) return '–';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '–' : d.toLocaleString(zh ? 'zh-CN' : undefined, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const shortId = (id) => (String(id).length > 14 ? `${String(id).slice(0, 6)}…${String(id).slice(-4)}` : String(id));
const noteText = (note) => (note == null ? '' : typeof note === 'object' && !Array.isArray(note) ? Object.entries(note).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ') : typeof note === 'object' ? JSON.stringify(note) : String(note));

const isPicture = (f) => /^image\//i.test(String(f?.type || '')) || (!f?.type && /\.(jpe?g|png|webp|gif|heic)$/i.test(String(f?.name || '')));
const sizeText = (bytes) => {
  const n = Number(bytes) || 0;
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
};

/** One line per list; the time marks a lab study keeps (SPSite.mark) are named as such. */
export function listSummary(name, items, zh) {
  if (name === MARKS_LIST) {
    const syncs = items.filter((m) => m?.mark === 'sync').length;
    return zh ? `时间标记 ${items.length} 个（同步闪 ${syncs} 次）` : `${items.length} time marks (${syncs} sync flash${syncs === 1 ? '' : 'es'})`;
  }
  if (name === GAZE_LIST) {
    const points = items.reduce((n, g) => n + (Array.isArray(g?.points) ? g.points.length : 0), 0);
    const parts = new Set(items.map((g) => `${g?.name ?? ''}|${g?.screen ?? ''}`)).size;
    return zh ? `注视记录 ${parts} 段（${points} 个点）` : `${parts} gaze recording${parts === 1 ? '' : 's'} (${points} points)`;
  }
  if (name === VIEW_LIST) {
    const points = items.reduce((n, g) => n + (Array.isArray(g?.points) ? g.points.length : 0), 0);
    const parts = new Set(items.map((g) => `${g?.name ?? ''}|${g?.screen ?? ''}`)).size;
    const vr = items.some((g) => g?.mode === 'vr');
    return zh ? `全景观看 ${parts} 张（${points} 个朝向点${vr ? '，用了头显' : ''}）` : `${parts} panorama${parts === 1 ? '' : 's'} viewed (${points} direction points${vr ? ', in a headset' : ''})`;
  }
  return zh ? `${name} ${items.length} 条` : `${name} ${items.length}`;
}

/** A file that is not a picture (a device's export): its name, size and a download link; fetched only when pressed. */
function FileLink({ projectId, file, zh }) {
  const [state, setState] = useState('');
  const download = async (e) => {
    e.preventDefault();
    setState('busy');
    try {
      const url = await participantFileUrl(projectId, file.id);
      const a = document.createElement('a');
      a.href = url; a.download = file.name || 'file';
      document.body.appendChild(a); a.click(); a.remove();
      setState('');
    } catch (err) {
      setState(zh ? `下载失败：${err.message}` : `Download failed: ${err.message}`);
    }
  };
  return <Typography variant="body2" data-testid="participant-file-link">
    <Link href="#" onClick={download}>{file.name || file.id}</Link>
    <Box component="span" sx={{ color: 'text.secondary' }}>{` · ${sizeText(file.size)}${file.label ? ` · ${file.label}` : ''}${state === 'busy' ? (zh ? ' · 正在下载…' : ' · downloading…') : state ? ` · ${state}` : ''}`}</Box>
  </Typography>;
}

function PersonRow({ one, projectId, zh }) {
  const [open, setOpen] = useState(false);
  const listNames = Object.keys(one.lists);
  const photos = one.files.filter(isPicture);
  const otherFiles = one.files.filter((f) => !isPicture(f));
  return <>
    <TableRow hover data-testid="progress-person">
      <TableCell sx={{ width: 36, p: 0.5 }}><IconButton size="small" onClick={() => setOpen((v) => !v)} aria-label={zh ? '展开' : 'Expand'}>{open ? <ExpandLess fontSize="small" /> : <ExpandMore fontSize="small" />}</IconButton></TableCell>
      <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }} title={one.participant_id}>{shortId(one.participant_id)}</TableCell>
      <TableCell><Chip size="small" color={one.status === 'finished' ? 'success' : one.status === 'opened' ? 'default' : 'warning'} variant="outlined"
        label={one.status === 'finished' ? (zh ? '已完成' : 'Finished') : one.status === 'opened' ? (zh ? '只打开过' : 'Only opened') : (zh ? '进行中' : 'In progress')} /></TableCell>
      <TableCell>{when(one.started_at, zh)}</TableCell>
      <TableCell>{when(one.updated_at, zh)}</TableCell>
      <TableCell align="right">{listNames.reduce((n, k) => n + one.lists[k].length, 0)}</TableCell>
      <TableCell align="right">{one.files.length}</TableCell>
      <TableCell>{one.shared.map((s) => `${s.table} · ${s.cell}`).join('，') || '–'}</TableCell>
    </TableRow>
    <TableRow>
      <TableCell colSpan={8} sx={{ py: 0, borderBottom: open ? undefined : 'none' }}>
        <Collapse in={open} unmountOnExit>
          <Box sx={{ py: 1.5 }}>
            {listNames.length > 0 && <Typography variant="body2" sx={{ mb: 1 }}>
              {zh ? '记录：' : 'Lists: '}{listNames.map((k) => listSummary(k, one.lists[k], zh)).join(zh ? '，' : ', ')}
            </Typography>}
            {one.history.length > 0 && <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {zh ? `改过 ${one.history.length} 次答案（每次改之前的值都留着，在导出里）。` : `${one.history.length} answer changes (each earlier value is kept, see the export).`}
            </Typography>}
            {photos.length > 0 && <PhotoRow projectId={projectId} size={110} items={photos.map((f) => ({ file: f.id, label: [f.label, when(f.at, zh)].filter(Boolean).join(' · ') }))} />}
            {otherFiles.length > 0 && <Box sx={{ mt: photos.length ? 1 : 0, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              {otherFiles.map((f) => <FileLink key={f.id} projectId={projectId} file={f} zh={zh} />)}
            </Box>}
            {!listNames.length && !one.files.length && !one.history.length && <Typography variant="body2" color="text.secondary">{zh ? '只有答案，没有别的记录。' : 'Answers only, nothing else recorded.'}</Typography>}
          </Box>
        </Collapse>
      </TableCell>
    </TableRow>
  </>;
}

export default function StudyProgressSection({ projectId, progress, zh, inProgressAnswers = null, folded = false, open: openProp, onOpenChange = null }) {
  // Folded: one button (who is part-way, who finished) that opens the table. With `open` and
  // `onOpenChange` the button lives in the caller's row and nothing is drawn here while shut.
  const [openOwn, setOpenOwn] = useState(!folded);
  const controlled = typeof onOpenChange === 'function';
  const open = controlled ? Boolean(openProp) : openOwn;
  const setOpen = controlled ? onOpenChange : setOpenOwn;
  const { people: allPeople, tables, error, loading, reload, data, checkedAt } = progress;
  const [showAll, setShowAll] = useState(false);
  const [freeing, setFreeing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [freeError, setFreeError] = useState('');
  const people = allPeople.filter((p) => !p.is_test);
  const tests = allPeople.length - people.length;
  const going = people.filter((p) => p.status === 'in_progress').length;
  const finishedCount = people.filter((p) => p.status === 'finished').length;
  // Opened the link and saved nothing: listed apart, behind one button, so the table holds people doing the task.
  const opened = people.filter((p) => p.status === 'opened');
  const [showOpened, setShowOpened] = useState(false);
  const working = people.filter((p) => p.status !== 'opened');
  const listed = showOpened ? people : working;
  const shown = showAll ? listed : listed.slice(0, 20);

  const free = async () => {
    setBusy(true);
    setFreeError('');
    try { await releaseSharedCell(supabase, projectId, freeing); setFreeing(null); await reload({ quiet: true }); } catch (err) { setFreeError(err?.message || String(err)); } finally { setBusy(false); }
  };

  if (!open && controlled) return error ? <Alert severity="warning" sx={{ mb: 2 }}>{error}</Alert> : null;
  if (!open) {
    return <Box data-testid="study-progress" sx={{ mb: 2 }}>
      <Button size="small" color="inherit" onClick={() => setOpen(true)} endIcon={<ExpandMore />} data-testid="study-progress-open"
        sx={{ textTransform: 'none', px: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 5, maxWidth: '100%', textAlign: 'left' }}>
        <Box component="span" sx={{ fontWeight: 700, mr: 1 }}>{zh ? '任务进度' : 'Task progress'}</Box>
        {data && !data.missing && <Box component="span" sx={{ color: 'text.secondary' }}>
          {zh ? `${going} 人进行中 · ${finishedCount} 人已完成` : `${going} in progress · ${finishedCount} finished`}
        </Box>}
      </Button>
      {inProgressAnswers?.on && <Typography variant="caption" color="text.secondary" sx={{ ml: 1.5 }} data-testid="study-progress-included">
        {zh ? `图表也算上 ${inProgressAnswers.count} 位未提交者已填的答案` : `Charts also count what ${inProgressAnswers.count} not yet submitted ${inProgressAnswers.count === 1 ? 'has' : 'have'} answered`}
      </Typography>}
      {error && <Alert severity="warning" sx={{ mt: 1 }}>{error}</Alert>}
    </Box>;
  }

  return <Box data-testid="study-progress" sx={{ mb: 3, p: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1, flexWrap: 'wrap' }}>
      <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{zh ? '任务进度' : 'Task progress'}</Typography>
      {data && !data.missing && <Typography variant="caption" color="text.secondary">
        {zh ? `${going} 人进行中 · ${finishedCount} 人已完成${opened.length ? ` · ${opened.length} 人只打开过` : ''}${tests ? ` · 另有 ${tests} 次试填没算` : ''}` : `${going} in progress · ${finishedCount} finished${opened.length ? ` · ${opened.length} only opened the link` : ''}${tests ? ` · ${tests} test fills left out` : ''}`}
      </Typography>}
      <Box sx={{ flex: 1 }} />
      {checkedAt && <Typography variant="caption" color="text.secondary" data-testid="study-progress-checked">
        {zh ? `每 30 秒自动更新 · ${checkedAt.toLocaleTimeString('zh-CN', { hour12: false })}` : `Updates every 30 s · ${checkedAt.toLocaleTimeString()}`}
      </Typography>}
      <Button size="small" startIcon={<Refresh />} onClick={() => reload()} disabled={loading}>{zh ? '刷新' : 'Refresh'}</Button>
      {folded && <IconButton size="small" aria-label={zh ? '收起任务进度' : 'Fold task progress'} onClick={() => setOpen(false)} data-testid="study-progress-fold"><ExpandLess /></IconButton>}
    </Box>
    {inProgressAnswers && <FormControlLabel sx={{ mb: 1, ml: 0 }} data-testid="study-progress-include"
      control={<Switch size="small" checked={inProgressAnswers.on} onChange={(e) => inProgressAnswers.onChange(e.target.checked)} />}
      label={<Typography variant="body2">{zh
        ? `下面的题目图表和 AI 面板也算上 ${inProgressAnswers.count} 位还没提交的人已经填的答案（下载的数据和回答数只算已提交的）`
        : `Count what ${inProgressAnswers.count} ${inProgressAnswers.count === 1 ? 'person' : 'people'} not yet submitted have answered so far in the question charts and AI panels below (downloads and the response count are submitted responses only)`}</Typography>} />}
    {error && <Alert severity="warning" sx={{ mb: 1 }}>{error}</Alert>}
    {data?.missing && <Alert severity="info">{zh ? '平台还没有开启中途保存（数据库还没更新）。' : 'Saving progress is not switched on for the platform yet (database not updated).'}</Alert>}
    {data && !data.missing && !people.length && <Typography variant="body2" color="text.secondary">{zh ? '还没有人开始。' : 'Nobody has started yet.'}</Typography>}
    {!working.length && opened.length > 0 && !showOpened && <Typography variant="body2" color="text.secondary">{zh ? '还没有人开始做，只有人打开过链接。' : 'Nobody has started yet; people have only opened the link.'}</Typography>}
    {listed.length > 0 && <Box sx={{ overflowX: 'auto' }}>
      <Table size="small">
        <TableHead><TableRow>
          <TableCell />
          <TableCell>{zh ? '参与者' : 'Participant'}</TableCell>
          <TableCell>{zh ? '状态' : 'Status'}</TableCell>
          <TableCell>{zh ? '开始' : 'Started'}</TableCell>
          <TableCell>{zh ? '最后保存' : 'Last saved'}</TableCell>
          <TableCell align="right">{zh ? '记录' : 'Records'}</TableCell>
          <TableCell align="right">{zh ? '照片/文件' : 'Files'}</TableCell>
          <TableCell>{zh ? '占用的位置' : 'Places held'}</TableCell>
        </TableRow></TableHead>
        <TableBody>{shown.map((one) => <PersonRow key={one.participant_id} one={one} projectId={projectId} zh={zh} />)}</TableBody>
      </Table>
      {listed.length > shown.length && <Button size="small" onClick={() => setShowAll(true)}>{zh ? `显示全部 ${listed.length} 人` : `Show all ${listed.length}`}</Button>}
    </Box>}
    {opened.length > 0 && <Button size="small" color="inherit" sx={{ mt: 0.5, color: 'text.secondary' }} onClick={() => setShowOpened((v) => !v)} data-testid="study-progress-opened">
      {showOpened
        ? (zh ? `不显示只打开过链接的 ${opened.length} 人` : `Hide the ${opened.length} who only opened the link`)
        : (zh ? `还有 ${opened.length} 人只打开过链接，什么都没填（点开看）` : `${opened.length} more only opened the link and saved nothing (show)`)}
    </Button>}
    {tables.map((t) => <Box key={t.table} sx={{ mt: 2 }} data-testid="shared-table">
      <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.5 }}>{zh ? `共享表「${t.table}」现在被占用的位置` : `Shared table "${t.table}": places held now`}</Typography>
      <Table size="small">
        <TableBody>{t.cells.flatMap((c) => c.holders.map((h) => <TableRow key={`${c.cell}|${h.participant_id}`}>
          <TableCell sx={{ fontWeight: 600 }}>{c.cell}</TableCell>
          <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }} title={h.participant_id}>{shortId(h.participant_id)}</TableCell>
          <TableCell sx={{ maxWidth: 320, overflowWrap: 'anywhere' }}>{noteText(h.note)}</TableCell>
          <TableCell>{when(h.at, zh)}</TableCell>
          <TableCell align="right"><Button size="small" color="warning" data-testid="shared-free" onClick={() => setFreeing({ tbl: t.table, cell: c.cell, participant_id: h.participant_id })}>{zh ? '释放' : 'Free'}</Button></TableCell>
        </TableRow>))}</TableBody>
      </Table>
    </Box>)}
    <Dialog open={Boolean(freeing)} onClose={() => !busy && setFreeing(null)}>
      <DialogTitle>{zh ? '释放这个位置？' : 'Free this place?'}</DialogTitle>
      <DialogContent>
        <Typography variant="body2">{freeing && (zh
          ? `「${freeing.tbl}」里的「${freeing.cell}」会空出来，别人可以选。这位参与者的页面下次打开时会看到它已不在自己名下。`
          : `"${freeing.cell}" in "${freeing.tbl}" becomes free for others. This participant's page will see it is no longer theirs the next time it looks.`)}</Typography>
        {freeError && <Alert severity="error" sx={{ mt: 1 }}>{freeError}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setFreeing(null)} disabled={busy}>{zh ? '取消' : 'Cancel'}</Button>
        <Button color="warning" variant="contained" onClick={free} disabled={busy} data-testid="shared-free-confirm">{zh ? '释放' : 'Free'}</Button>
      </DialogActions>
    </Dialog>
  </Box>;
}
