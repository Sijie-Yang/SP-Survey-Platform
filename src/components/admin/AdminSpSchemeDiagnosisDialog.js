import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  LinearProgress, List, ListItem, ListItemIcon, ListItemText, Stack, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import { CheckCircle, CloudDownload, ErrorOutline, WarningAmber } from '@mui/icons-material';
import {
  SP_SCHEME_KIND_LABELS, buildDiagnosisFiles, diagnoseSpSchemeProject, diagnosisZipName, summarizeResponses,
} from '../../lib/spSchemeDiagnosis';
import { createResponseLoadSession, fetchAdminResponsePage } from '../../lib/adminResults';
import { fetchUrlBytes } from '../../lib/mediaLibraryDownload';
import { downloadZip } from '../../lib/zipDownload';
import { useLanguageRefresh } from '../../contexts/RegionContext';
import { tr } from '../../lib/adminLang';

const ICONS = {
  ok: <CheckCircle color="success" fontSize="small" />,
  warn: <WarningAmber color="warning" fontSize="small" />,
  error: <ErrorOutline color="error" fontSize="small" />,
};

const SAMPLE_SIZE = 5;

/** Admin: what an uploaded-page project really serves and records, plus a ZIP of the upload. */
export default function AdminSpSchemeDiagnosisDialog({ project, autoDownload = false, onClose }) {
  const language = useLanguageRefresh();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const diagnosis = useMemo(() => (project ? diagnoseSpSchemeProject(project) : null), [project, language]); // eslint-disable-line react-hooks/exhaustive-deps
  const [responses, setResponses] = useState({ loading: true, count: null, rows: [], error: '' });
  const [download, setDownload] = useState({ busy: false, done: 0, total: 0, message: '', error: '' });
  const started = useRef(false);

  useEffect(() => {
    if (!project) return undefined;
    let cancelled = false;
    setResponses({ loading: true, count: null, rows: [], error: '' });
    const session = createResponseLoadSession();
    fetchAdminResponsePage(project.id, 0, null, session)
      .then((rows) => {
        if (cancelled) return;
        const sorted = [...(rows || [])].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
        setResponses({ loading: false, count: session.total ?? sorted.length, rows: sorted.slice(0, SAMPLE_SIZE), error: '' });
      })
      .catch((err) => { if (!cancelled) setResponses({ loading: false, count: null, rows: [], error: err.message || tr('读取答卷失败', "Failed to read responses") }); });
    return () => { cancelled = true; };
  }, [project]);

  const handleDownload = async () => {
    if (!project || download.busy) return;
    setDownload({ busy: true, done: 0, total: 0, message: '', error: '' });
    try {
      const { files, mediaReport } = await buildDiagnosisFiles(project, {
        responseCount: responses.count,
        responses: responses.rows,
        fetchBytes: fetchUrlBytes,
        onProgress: ({ done, total }) => setDownload((d) => ({ ...d, done, total })),
      });
      downloadZip(diagnosisZipName(project), files);
      const extra = [
        mediaReport.skipped ? tr(`${mediaReport.skipped} 个图片超出上限没打包`, `${mediaReport.skipped} images over the limit were not packed`) : '',
        mediaReport.failed.length ? tr(`${mediaReport.failed.length} 个图片下载失败`, `${mediaReport.failed.length} images failed to download`) : '',
      ].filter(Boolean).join('，');
      setDownload({ busy: false, done: 0, total: 0, error: '', message: tr(`已下载，含 ${mediaReport.saved} 个图片${extra ? `（${extra}，见包里的 README.md）` : ''}。`, `Downloaded, with ${mediaReport.saved} images${extra ? ` (${extra}, see README.md in the package)` : ''}.`) });
    } catch (err) {
      setDownload({ busy: false, done: 0, total: 0, message: '', error: err.message || tr('打包失败', "Packing failed") });
    }
  };

  useEffect(() => {
    if (autoDownload && !responses.loading && !started.current) {
      started.current = true;
      handleDownload();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoDownload, responses.loading]);

  if (!project || !diagnosis) return null;
  const kindInfo = diagnosis.kind ? SP_SCHEME_KIND_LABELS[diagnosis.kind] : null;
  const samples = summarizeResponses(responses.rows);
  const canDownload = diagnosis.kind === 'site' || diagnosis.kind === 'asIs' || Boolean(project.config?.spSite?.html);

  return (
    <Dialog open onClose={download.busy ? undefined : onClose} fullScreen={fullScreen} fullWidth maxWidth="md" aria-labelledby="sp-scheme-diagnosis-title">
      <DialogTitle id="sp-scheme-diagnosis-title" sx={{ overflowWrap: 'anywhere' }}>
        {tr("SP-Scheme 诊断 · ", "SP-Scheme diagnosis · ")}{project.name || tr('未命名项目', "Untitled project")}
        <Typography component="span" display="block" variant="caption" color="text.secondary">{project.id}</Typography>
      </DialogTitle>
      <DialogContent dividers>
        {kindInfo && (
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
            <Chip size="small" color={kindInfo.color} label={kindInfo.label} />
            {diagnosis.draftDiffers && <Chip size="small" color="warning" variant="outlined" label={tr("草稿未发布", "Draft not published")} />}
          </Stack>
        )}
        <List dense disablePadding>
          {diagnosis.checks.map((c, i) => (
            <ListItem key={i} alignItems="flex-start" disableGutters>
              <ListItemIcon sx={{ minWidth: 30, mt: 0.5 }}>{ICONS[c.level]}</ListItemIcon>
              <ListItemText primary={c.title} secondary={c.detail || null} />
            </ListItem>
          ))}
        </List>

        <Typography variant="subtitle2" sx={{ mt: 2, mb: 0.5 }}>{tr("答卷", "Responses")}</Typography>
        {responses.loading && <Stack direction="row" spacing={1} alignItems="center"><CircularProgress size={16} /><Typography variant="body2">{tr("正在读取答卷…", "Reading responses…")}</Typography></Stack>}
        {responses.error && <Alert severity="warning">{responses.error}</Alert>}
        {!responses.loading && !responses.error && (
          <>
            <Typography variant="body2">{tr("共 ", "Total: ")}{responses.count ?? 0}{tr(" 份。", " .")}{responses.count ? tr(`最近 ${samples.length} 份里记下了：`, `The latest ${samples.length} recorded:`) : tr('还没有人提交过。', "Nobody has submitted yet.")}</Typography>
            {samples.map((s) => (
              <Typography key={s.id || s.createdAt} variant="caption" display="block" color="text.secondary" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
                {s.createdAt ? new Date(s.createdAt).toLocaleString(tr('zh-CN', 'en-US')) : '?'}{tr('：', ': ')}
                {s.questions.length}{tr(" 个题目有答案", " questions answered")}
                {s.requests ? tr(`，${s.requests} 条页面请求`, `, ${s.requests} page requests`) : ''}
                {s.pageState.length ? tr(`，页面存储 ${s.pageState.length} 项`, `, ${s.pageState.length} page storage items`) : ''}
                {s.mediaLists.length ? tr(`，平台填入的图片列表 ${s.mediaLists.length} 个`, `, ${s.mediaLists.length} image lists filled by the platform`) : ''}
                {s.trialsWithImages ? tr(`，${s.trialsWithImages} 条带展示图片`, `, ${s.trialsWithImages} with shown images`) : ''}
              </Typography>
            ))}
          </>
        )}

        <Box sx={{ mt: 2 }}>
          <Typography variant="body2" color="text.secondary">
            {tr("下载包会把用户上传的东西拼回来：参与者看到的页面 index.html、页面能拿到的图库图片（按文件夹）、页面里嵌的数据文件、项目设置、最近几份答卷，以及这份诊断（README.md）。平台不保存上传的原始文件，所以这是重建的。", "The package rebuilds what the user uploaded: the page participants see (index.html), the library images the page can get (by folder), data files embedded in the page, project settings, the latest responses, and this diagnosis (README.md). The platform does not keep the original upload, so this is a rebuild.")}
          </Typography>
          {download.busy && (
            <Box sx={{ mt: 1 }}>
              <LinearProgress variant={download.total ? 'determinate' : 'indeterminate'} value={download.total ? (download.done / download.total) * 100 : 0} />
              <Typography variant="caption">{download.total ? tr(`正在下载图片 ${download.done}/${download.total}`, `Downloading images ${download.done}/${download.total}`) : tr('正在打包…', "Packing…")}</Typography>
            </Box>
          )}
          {download.message && <Alert severity="success" sx={{ mt: 1 }}>{download.message}</Alert>}
          {download.error && <Alert severity="error" sx={{ mt: 1 }}>{download.error}</Alert>}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={download.busy} sx={{ minHeight: 44 }}>{tr("关闭", "Close")}</Button>
        {canDownload && (
          <Button variant="contained" startIcon={<CloudDownload />} onClick={handleDownload} disabled={download.busy || responses.loading} sx={{ minHeight: 44 }}>
            {tr("下载上传文件和诊断", "Download uploads and diagnosis")}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
