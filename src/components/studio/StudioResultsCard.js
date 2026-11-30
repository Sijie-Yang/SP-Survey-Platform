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
import { StudioBarLabel, useL } from './studioUi';

const ResultsAnalysis = lazy(() => import('../admin/ResultsAnalysis'));

/**
 * The results half of the bar under the study's name: response count,
 * one-click download, and the full analysis in a dialog. The
 * count is what the download holds (practice runs only when the survey
 * includes them). Test fills (the link filled on the platform's sample images)
 * are counted beside it, never in it, with a way to look at them, and one line
 * says which fills count.
 * `onProjectUpdated(patch)` receives what the
 * analysis saved on the project.
 */
export default function StudioResultsCard({ project, config, onProjectUpdated }) {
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

  return (
    <Box data-testid="studio-results" sx={{ flex: '1 1 320px', minWidth: 0, maxWidth: { lg: 440 } }}>
      <StudioBarLabel>{L('Results', '结果')}</StudioBarLabel>
      <Box sx={{ display: 'flex', alignItems: 'center', columnGap: 1.5, rowGap: 0.75, flexWrap: 'wrap' }}>
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, mr: 0.5 }}>
          <Typography component="span" sx={{ fontSize: 28, fontWeight: 800, lineHeight: '32px' }} data-testid="studio-response-count">
            {count === undefined ? <CircularProgress size={18} aria-label={L('Loading', '加载中')} /> : (count ?? '–')}
          </Typography>
          <Typography component="span" variant="body2" color="text.secondary">{L('responses', '份回答')}</Typography>
        </Box>
        {!none && (
          <>
            <Button size="small" variant="outlined" startIcon={<InsightsOutlined />} onClick={() => setOpen(true)} disabled={count === undefined}>
              {L('View analysis', '查看分析')}
            </Button>
            <Button size="small" variant="outlined" startIcon={<DownloadOutlined />} onClick={download} disabled={downloading || count === undefined}>
              {downloading ? L('Preparing…', '正在准备…') : L('Download data', '下载数据')}
            </Button>
          </>
        )}
      </Box>
      {tests > 0 && (
        <Typography variant="caption" component="p" sx={{ mt: 0.75, mb: 0, color: 'warning.dark' }} data-testid="studio-test-fills">
          {L(
            `Plus ${tests} test fill(s): filled through the link on the platform's sample images, before the study had images of its own. Not counted in the results.`,
            `另有 ${tests} 份试填：研究还没有自己的图片时，用链接在平台示例图片上填的。不计入结果。`,
          )}
          {' '}
          <Link component="button" type="button" onClick={() => setOpen('tests')} sx={{ verticalAlign: 'baseline', fontSize: 'inherit' }} data-testid="studio-test-fills-open">
            {L('Look at them', '查看')}
          </Link>
        </Typography>
      )}
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.75, mb: 0 }} data-testid="studio-what-counts">
        {L(
          'Every fill through the link counts as a response, your own too. Fills in the preview are not saved.',
          '用链接填的每一份都算回答，你自己填的也算。预览里填的不保存。',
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
    </Box>
  );
}
