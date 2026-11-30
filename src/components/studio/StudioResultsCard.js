import React, { Suspense, lazy, useEffect, useState } from 'react';
import {
  Alert,
  AppBar,
  Box,
  Button,
  CircularProgress,
  Dialog,
  IconButton,
  Link,
  Toolbar,
  Tooltip,
  Typography,
} from '@mui/material';
import { Close, DownloadOutlined, InsightsOutlined } from '@mui/icons-material';
import { countStudioResponses, countStudioTestFills } from '../../lib/studioData';
import { downloadStudioResults } from '../../lib/studioResults';
import { StudioCard, useL } from './studioUi';

const ResultsAnalysis = lazy(() => import('../admin/ResultsAnalysis'));

/**
 * Response count, one-click download, and the full analysis in a dialog. The
 * count is what the download holds (practice runs only when the survey
 * includes them). Test fills (the link filled on the platform's sample images)
 * are counted beside it, never in it, with a way to look at them, and one line
 * says which fills count.
 * `status` is projectStatus(); `onProjectUpdated(patch)` receives what the
 * analysis saved on the project.
 */
export default function StudioResultsCard({ project, config, status, localMode = false, onProjectUpdated }) {
  const L = useL();
  const [count, setCount] = useState(undefined);
  const [tests, setTests] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  // false, true (the results) or 'tests' (the test fills).
  const [open, setOpen] = useState(false);

  const includePractice = config?.includeResearcherPractice === true;
  useEffect(() => {
    let cancelled = false;
    setCount(undefined);
    countStudioResponses(project.id, { includeResearcherPractice: includePractice })
      .then((n) => { if (!cancelled) setCount(n); })
      .catch(() => { if (!cancelled) setCount(null); });
    setTests(0);
    countStudioTestFills(project.id)
      .then((n) => { if (!cancelled) setTests(n || 0); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [project.id, includePractice]);

  const download = async () => {
    setDownloading(true);
    setError('');
    try {
      await downloadStudioResults({ project, config });
    } catch (err) {
      setError(L(`The data could not be downloaded: ${err?.message || err}`, `下载数据失败：${err?.message || err}`));
    } finally {
      setDownloading(false);
    }
  };

  const none = count === 0;
  const canOpen = localMode || (status?.state && status.state !== 'draft');

  return (
    <StudioCard title={L('Results', '结果')} data-testid="studio-results">
      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1 }}>
        <Typography component="span" sx={{ fontSize: 30, fontWeight: 800, lineHeight: 1.1 }} data-testid="studio-response-count">
          {count === undefined ? <CircularProgress size={20} aria-label={L('Loading', '加载中')} /> : (count ?? '–')}
        </Typography>
        <Typography component="span" variant="body2" color="text.secondary">{L('responses', '份回答')}</Typography>
      </Box>
      {tests > 0 && (
        <Typography variant="body2" sx={{ mt: 0.75, color: 'warning.dark' }} data-testid="studio-test-fills">
          {L(
            `Plus ${tests} test fill(s): filled through the link on the platform's sample images, before the study had images of its own. Not counted in the results.`,
            `另有 ${tests} 份试填：研究还没有自己的图片时，用链接在平台示例图片上填的。不计入结果。`,
          )}
          {' '}
          <Link component="button" type="button" onClick={() => setOpen('tests')} sx={{ verticalAlign: 'baseline' }} data-testid="studio-test-fills-open">
            {L('Look at them', '查看')}
          </Link>
        </Typography>
      )}
      {none ? (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
          {canOpen
            ? L('No responses yet. Send the link to participants.', '还没有回答。把链接发给参与者。')
            : L('No responses yet. After you publish, send the link to participants.', '还没有回答。发布后把链接发给参与者。')}
        </Typography>
      ) : (
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1.5 }}>
          <Button size="small" variant="outlined" startIcon={<DownloadOutlined />} onClick={download} disabled={downloading || count === undefined}>
            {downloading ? L('Preparing…', '正在准备…') : L('Download data', '下载数据')}
          </Button>
          <Button size="small" variant="outlined" startIcon={<InsightsOutlined />} onClick={() => setOpen(true)} disabled={count === undefined}>
            {L('View analysis', '查看分析')}
          </Button>
        </Box>
      )}
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.25, mb: 0 }} data-testid="studio-what-counts">
        {L(
          'What counts: every fill through the link is a response, your own too. Fills in the preview below are not saved.',
          '哪些算回答：用链接填的每一份都算，你自己填的也算。在下面预览里填的不保存。',
        )}
      </Typography>
      {error && <Alert severity="error" sx={{ mt: 1.5 }}>{error}</Alert>}

      <Dialog fullScreen open={Boolean(open)} onClose={() => setOpen(false)}>
        <AppBar position="sticky" color="inherit" elevation={0} sx={{ bgcolor: 'background.paper', borderBottom: '1px solid', borderColor: 'divider' }}>
          <Toolbar sx={{ gap: 1 }}>
            <Typography variant="h6" sx={{ fontWeight: 700, flex: 1, minWidth: 0 }} noWrap>
              {L(`Results · ${project.name || ''}`, `结果 · ${project.name || ''}`)}
            </Typography>
            <Tooltip title={L('Close', '关闭')}>
              <IconButton edge="end" onClick={() => setOpen(false)} aria-label={L('Close', '关闭')}><Close /></IconButton>
            </Tooltip>
          </Toolbar>
        </AppBar>
        <Box sx={{ p: { xs: 1.5, sm: 3 }, bgcolor: 'background.default', flex: 1 }}>
          {open && (
            <Suspense fallback={<Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress aria-label={L('Loading', '加载中')} /></Box>}>
              <ResultsAnalysis currentProject={project} surveyConfig={config} onProjectUpdated={onProjectUpdated} initialDataSource={open === 'tests' ? 'practice' : 'human'} />
            </Suspense>
          )}
        </Box>
      </Dialog>
    </StudioCard>
  );
}
