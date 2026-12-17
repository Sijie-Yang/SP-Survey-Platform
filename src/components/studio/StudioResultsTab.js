import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Link,
  Typography,
} from '@mui/material';
import { ArrowBack, DownloadOutlined, InsertChartOutlined } from '@mui/icons-material';
import { countStudioResponses, countStudioTestFills } from '../../lib/studioData';
import { downloadStudioResults } from '../../lib/studioResults';
import { StudioCard, useL } from './studioUi';

const ResultsAnalysis = lazy(() => import('../admin/ResultsAnalysis'));

/**
 * How many responses the study has: `count` is what the download and the
 * analysis hold (practice runs only when the survey includes them), `tests`
 * the test fills on the platform's sample images (never counted), `latest`
 * the responses to the current published version when earlier versions also
 * have some. undefined while loading, null when it cannot be told.
 */
export function useStudioResponseCounts(project, config) {
  const [count, setCount] = useState(undefined);
  const [tests, setTests] = useState(0);
  const [latest, setLatest] = useState(null);
  const [tick, setTick] = useState(0);
  const includePractice = config?.includeResearcherPractice === true;
  const version = Number(project?.publishedVersion) || 0;
  const id = project?.id;

  useEffect(() => {
    if (!id) return undefined;
    let cancelled = false;
    countStudioResponses(id, { includeResearcherPractice: includePractice })
      .then((n) => { if (!cancelled) setCount(n); })
      .catch(() => { if (!cancelled) setCount(null); });
    setLatest(null);
    if (version > 1) {
      countStudioResponses(id, { includeResearcherPractice: includePractice, version })
        .then((n) => { if (!cancelled) setLatest(n); })
        .catch(() => {});
    }
    countStudioTestFills(id)
      .then((n) => { if (!cancelled) setTests(n || 0); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [id, includePractice, version, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { count, tests, latest, version, reload };
}

/**
 * Results as a tab of the study: one line on what counts, the download, then
 * the same analysis as the classic editor's Results page. It is there before
 * the first publish too, with a short note on how responses come in.
 * `onProjectUpdated(patch)` receives what the analysis saved on the project.
 */
export default function StudioResultsTab({ project, config, counts, published, onProjectUpdated, onOpenShare, onTryFill = null }) {
  const L = useL();
  const { count, tests, latest, version, reload } = counts;
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  // 'human' (the results) or 'practice' (the test fills). Until the researcher
  // picks one: the results, or the test fills while they are all there is, so a
  // study without images of its own still shows what its analysis looks like.
  const [picked, setPicked] = useState(null);
  const onlyTests = count === 0 && tests > 0;
  const source = picked || (onlyTests ? 'practice' : 'human');
  const setSource = (next) => setPicked(typeof next === 'function' ? next(source) : next);
  // The preview: test fills shown in place of results that do not exist yet.
  const preview = onlyTests && source === 'practice';

  // Nothing yet: count again when the researcher comes back from filling the link in another tab.
  useEffect(() => {
    if (count !== 0 || !reload) return undefined;
    const shown = () => { if (document.visibilityState === 'visible') reload(); };
    window.addEventListener('focus', reload);
    document.addEventListener('visibilitychange', shown);
    return () => {
      window.removeEventListener('focus', reload);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [count, reload]);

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

  const loading = count === undefined;
  const none = count === 0 && source === 'human';

  return (
    <Box data-testid="studio-results" sx={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
      {preview && (
        <Alert severity="info" data-testid="studio-results-preview">
          <strong>{L('A preview of your results. ', '结果预览。')}</strong>
          {L(
            `Below is the analysis of your ${tests} test fill(s) on the platform's sample images. They are not counted in the results and are not in a download. Once you have uploaded your own images, the responses you collect show up here.`,
            `下面是你 ${tests} 份试填的分析，用的是平台示例图片，不计入正式结果，也不在下载的数据里。上传自己的图片后，收到的回答会显示在这里。`,
          )}
        </Alert>
      )}
      {!preview && (!none || tests > 0) && (
      <Box sx={{ px: 0.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: { xs: 1.5, sm: 2.5 }, flexWrap: 'wrap' }}>
          <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75 }}>
            <Typography component="span" sx={{ fontSize: 32, fontWeight: 800, lineHeight: 1 }} data-testid="studio-response-count">
              {loading ? <CircularProgress size={20} aria-label={L('Loading', '加载中')} /> : (count ?? '–')}
            </Typography>
            <Typography component="span" color="text.secondary">{L('responses', '份回答')}</Typography>
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ flex: '1 1 260px', minWidth: 0 }} data-testid="studio-what-counts">
            {L(
              'Every fill through the link counts as a response, your own too. Fills in the preview are not saved.',
              '用链接填的每一份都算回答，你自己填的也算。预览里填的不保存。',
            )}
          </Typography>
          {!none && !loading && (
            <Button variant="contained" disableElevation startIcon={<DownloadOutlined />} onClick={download} disabled={downloading} sx={{ whiteSpace: 'nowrap' }}>
              {downloading ? L('Preparing…', '正在准备…') : L('Download data', '下载数据')}
            </Button>
          )}
        </Box>
        {Number.isFinite(latest) && Number.isFinite(count) && latest < count && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }} data-testid="studio-version-count">
            {L(
              `${latest} of them answered the current version (v${version}); ${count - latest} answered an earlier one. The analysis shows one version at a time: pick it at the top of the analysis.`,
              `其中 ${latest} 份答的是当前版本（v${version}），${count - latest} 份答的是更早的版本。分析一次显示一个版本，可以在下面分析的顶部切换。`,
            )}
          </Typography>
        )}
        {tests > 0 && (
          <Typography variant="body2" sx={{ mt: 1, color: 'warning.dark' }} data-testid="studio-test-fills">
            {source === 'practice'
              ? L('You are looking at the test fills. ', '正在看试填。')
              : L(`Plus ${tests} test fill(s) on the platform's sample images, not counted in the results. `, `另有 ${tests} 份试填（在平台示例图片上填的），不计入结果。`)}
            <Link
              component="button"
              type="button"
              onClick={() => setSource((s) => (s === 'practice' ? 'human' : 'practice'))}
              sx={{ verticalAlign: 'baseline', fontSize: 'inherit' }}
              data-testid="studio-test-fills-open"
            >
              {source === 'practice' ? L('Back to the results', '回到结果') : L('Look at them', '查看')}
            </Link>
          </Typography>
        )}
        {error && <Alert severity="error" sx={{ mt: 1.5 }}>{error}</Alert>}
      </Box>
      )}

      {none ? (
        <StudioCard data-testid="studio-results-empty">
          <Box sx={{ textAlign: 'center', py: { xs: 4, sm: 6 }, px: 2, maxWidth: 520, mx: 'auto' }}>
            <InsertChartOutlined sx={{ fontSize: 44, color: 'text.disabled' }} />
            <Typography sx={{ fontWeight: 700, mt: 1 }}>{L('No responses yet', '还没有回答')}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
              {onTryFill
                ? L(
                  'Want to see what the results look like first? Fill the study once yourself. Its image library is still empty, so the link shows the platform\'s sample images: that fill is a test fill, and its analysis shows up here as a preview.',
                  '想先看看结果长什么样？自己填一份就行。图片库还是空的，链接里是平台的示例图片，所以这一份只算试填，它的分析会作为预览显示在这里。',
                )
                : published
                ? L(
                  'Send the participant link. Each response shows up here with charts for every question, and you can download the data.',
                  '把参与者链接发出去。每收到一份回答，这里就会出现每道题的图表，也可以下载数据。',
                )
                : L(
                  'Publish the study and send the participant link. Responses show up here with charts for every question, and you can download the data.',
                  '先发布研究，再把参与者链接发出去。回答会出现在这里，每道题都有图表，也可以下载数据。',
                )}
            </Typography>
            {onTryFill && (
              <Button variant="contained" disableElevation sx={{ mt: 2 }} onClick={onTryFill} data-testid="studio-results-try">
                {L('Fill it once', '试填一份')}
              </Button>
            )}
            {onOpenShare && !onTryFill && (
              <Button variant="outlined" sx={{ mt: 2 }} onClick={onOpenShare}>
                {published ? L('Get the link', '获取链接') : L('How to publish', '怎么发布')}
              </Button>
            )}
          </Box>
        </StudioCard>
      ) : !loading && (
        <Box sx={{ minWidth: 0 }}>
          {source === 'practice' && !preview && (
            <Button size="small" startIcon={<ArrowBack />} onClick={() => setSource('human')} sx={{ mb: 1 }}>
              {L('Back to the results', '回到结果')}
            </Button>
          )}
          <Suspense fallback={<Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress aria-label={L('Loading', '加载中')} /></Box>}>
            <ResultsAnalysis
              key={source}
              currentProject={project}
              surveyConfig={config}
              onProjectUpdated={onProjectUpdated}
              initialDataSource={source}
              hideHeader
              hideTestFillNote
            />
          </Suspense>
        </Box>
      )}
    </Box>
  );
}
