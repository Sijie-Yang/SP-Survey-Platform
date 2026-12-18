import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Dialog, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { getWikiPage, listSubmissions, reviewSubmission, submissionHistory } from '../../lib/contentSubmissionStore';
import { builtinWikiSource, sameWikiContent } from '../../lib/wikiSource';
import WikiMarkdown from '../docs/WikiMarkdown';
import { useLanguageRefresh } from '../../contexts/RegionContext';
import { tr } from '../../lib/adminLang';

const statuses = { get pending() { return tr('待审核', "Pending"); }, get changes_requested() { return tr('待作者修改', "Changes requested"); }, get rejected() { return tr('未通过', "Rejected"); }, get approved() { return tr('已发布', "Published"); } };
export default function ContentSubmissionManagement() {
  useLanguageRefresh();
  const [rows, setRows] = useState([]); const [filter, setFilter] = useState('pending');
  const [selected, setSelected] = useState(null); const [current, setCurrent] = useState(null); const [events, setEvents] = useState([]);
  const [note, setNote] = useState(''); const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(false);
  const [error, setError] = useState(''); const [detailError, setDetailError] = useState(''); const [detailLoading, setDetailLoading] = useState(false);
  const load = useCallback(async () => { setLoading(true); setError(''); try { setRows(await listSubmissions({ status: filter })); } catch (e) { setError(e.missingSchema ? tr('投稿数据库尚未初始化。请按 docs/sp-wiki.md 应用 supabase/wiki_submissions.sql。', "The submissions database is not set up. Apply supabase/wiki_submissions.sql as described in docs/sp-wiki.md.") : e.message); } finally { setLoading(false); } }, [filter]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!selected) return undefined;
    let active = true; setDetailLoading(true); setDetailError(''); setCurrent(null); setEvents([]);
    Promise.all([selected.kind === 'doc_edit' ? getWikiPage(selected.target_key, selected.language).then(p => p || builtinWikiSource(selected.target_key, selected.language)) : Promise.resolve(null), submissionHistory(selected.id)])
      .then(([page, history]) => { if (active) { setCurrent(page); setEvents(history); } })
      .catch(e => { if (active) setDetailError(e.message); }).finally(() => { if (active) setDetailLoading(false); });
    return () => { active = false; };
  }, [selected]);
  const stale = selected?.kind === 'doc_edit' && (!current || current.revision !== selected.base_revision || (selected.base_revision === 0 && !sameWikiContent(current, selected.base_content)));
  const decide = async decision => {
    setBusy(true); setDetailError('');
    try { await reviewSubmission(selected, decision, note); setSelected(null); await load(); } catch (e) { setDetailError(e.code === '40001' ? tr('申请或文档版本已改变，请关闭后刷新。文档冲突时应退回作者合并修改。', "The submission or the document version changed. Close and refresh. On a document conflict, send it back so the author merges the changes.") : e.message); } finally { setBusy(false); }
  };
  return <Box>
    <Typography variant="h5" fontWeight={700}>{tr("SP-Wiki · Doc / News 审核", "SP-Wiki · Doc / News review")}</Typography>
    <Typography color="text.secondary" sx={{ my: 1 }}>{tr("审核通过会直接发布对应语言的文档版本或新闻。普通用户只能提交申请；原始稿件和审核操作保留在记录中。", "Approving publishes the doc version or news item in that language directly. Ordinary users can only submit; the original draft and review actions stay on record.")}</Typography>
    <Stack direction="row" gap={2} sx={{ my: 2 }}><TextField size="small" select label={tr("审核状态", "Review status")} value={filter} onChange={e => setFilter(e.target.value)} sx={{ minWidth: 180 }}><MenuItem value="all">{tr("全部（最近 200 条）", "All (latest 200)")}</MenuItem>{Object.entries(statuses).map(([value,label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}</TextField><Button onClick={load}>{tr("刷新", "Refresh")}</Button></Stack>
    {error && <Alert severity="error">{error}</Alert>}{loading && <CircularProgress />}{!loading && !rows.length && !error && <Typography>{tr("暂无投稿。", "No submissions.")}</Typography>}
    {rows.map(row => <Box key={row.id} sx={{ p: 2, border: 1, borderColor: 'divider', borderRadius: 2, mb: 2 }}><Typography fontWeight={700}>{row.title}</Typography><Typography variant="body2">{row.kind} · {row.language.toUpperCase()} · {row.contributor_name} · {statuses[row.status]} · {new Date(row.updated_at).toLocaleString()}</Typography><Button onClick={() => { setSelected(row); setNote(''); }}>{tr("查看内容与审核", "View content and review")}</Button></Box>)}
    {selected && <Dialog open onClose={() => { if (!busy) setSelected(null); }} fullWidth maxWidth="xl"><DialogTitle>{selected.title}<Button disabled={busy} sx={{ float: 'right' }} onClick={() => setSelected(null)}>{tr("关闭", "Close")}</Button></DialogTitle><DialogContent>
      <Typography variant="body2">{selected.contributor_name} · {selected.language.toUpperCase()} · {selected.kind}{tr(" · 申请版本 ", " · submitted version ")}{selected.version}</Typography>
      <Typography sx={{ my: 1, whiteSpace: 'pre-wrap' }}>{tr("投稿说明：", "Submission note: ")}{selected.change_reason}</Typography><Typography sx={{ mb: 2, whiteSpace: 'pre-wrap' }}>{tr("来源与授权：", "Source and licence: ")}{selected.source_notes || tr('未填写', "Not filled in")}{tr(" · 作者已确认发布授权", " · author confirmed the publishing licence")}</Typography>
      {detailLoading && <CircularProgress />}{detailError && <Alert severity="error" sx={{ my: 2 }}>{detailError}</Alert>}
      {!detailLoading && stale && <Alert severity="warning" sx={{ my: 2 }}>{tr("原文已更新或无法确认。请退回修改，要求作者载入最新原文并合并；当前申请不能直接发布。", "The original text changed or cannot be confirmed. Send it back and ask the author to load the latest text and merge; this submission cannot be published as is.")}</Alert>}
      {selected.kind === 'doc_edit' && <Box component="details" sx={{ my: 2 }}><summary>{tr("作者开始修改时的原文（社区版本 ", "Original text when the author started editing (community version ")}{selected.base_revision}{tr("）", ")")}</summary><Typography fontWeight={700}>{selected.base_content?.title}</Typography><Typography>{selected.base_content?.summary}</Typography><WikiMarkdown body={selected.base_content?.body} /></Box>}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: selected.kind === 'doc_edit' ? '1fr 1fr' : '1fr' }, gap: 2, my: 2 }}>
        {selected.kind === 'doc_edit' && <Box sx={{ p: 2, border: 1, borderColor: 'divider', minWidth: 0, maxHeight: '55vh', overflow: 'auto' }}><Typography variant="h6">{tr("当前公开原文", "Current public text")}</Typography><Typography fontWeight={700}>{current?.title}</Typography><Typography>{current?.summary}</Typography><WikiMarkdown body={current?.body} /></Box>}
        <Box sx={{ p: 2, border: 1, borderColor: 'divider', minWidth: 0, maxHeight: '55vh', overflow: 'auto' }}><Typography variant="h6">{tr("拟发布内容", "Content to publish")}</Typography><Typography fontWeight={700}>{selected.title}</Typography><Typography>{selected.summary}</Typography><WikiMarkdown body={selected.body} /></Box>
      </Box>
      {selected.status === 'pending' ? <><TextField fullWidth multiline minRows={2} label={tr("审核反馈（退回或拒绝时必填，作者可见）", "Review feedback (required when sending back or rejecting, visible to the author)")} value={note} onChange={e => setNote(e.target.value)} inputProps={{ maxLength: 4000 }} disabled={busy} /><Stack direction="row" gap={1} flexWrap="wrap" sx={{ mt: 2 }}><Button variant="contained" disabled={busy || detailLoading || !!detailError || stale} onClick={() => decide('approved')}>{tr("审核通过并发布", "Approve and publish")}</Button><Button disabled={busy || note.trim().length < 3} onClick={() => decide('changes_requested')}>{tr("退回修改", "Send back for changes")}</Button><Button color="error" disabled={busy || note.trim().length < 3} onClick={() => decide('rejected')}>{tr("拒绝", "Reject")}</Button></Stack></> : <Alert severity="info">{statuses[selected.status]} · {selected.review_note || tr('无附加反馈', "No extra feedback")}</Alert>}
      {selected.published_url && <Button href={selected.published_url} target="_blank" rel="noopener noreferrer">{tr("查看发布结果", "View published result")}</Button>}
      <Box component="details" sx={{ mt: 3 }}><summary>{tr("投稿与审核记录（", "Submission and review history (")}{events.length}{tr("）", ")")}</summary>{events.map((event,i) => <Box key={i} component="details" sx={{ my: 1 }}><summary>{new Date(event.created_at).toLocaleString()} · {event.action} · v{event.snapshot.version}</summary><Typography>{event.snapshot.review_note}</Typography><Typography>{event.snapshot.title}</Typography><WikiMarkdown body={event.snapshot.body} /></Box>)}</Box>
    </DialogContent></Dialog>}
  </Box>;
}
