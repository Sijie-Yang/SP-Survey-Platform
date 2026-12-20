import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  IconButton,
  Tooltip,
  Typography,
} from '@mui/material';
import { InfoOutlined, InsertChartOutlined } from '@mui/icons-material';
import { countStudioResponses, countStudioTestFills } from '../../lib/studioData';
import { studySavesProgress } from '../../lib/participantServices';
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
 * Results as a tab of the study: the classic editor's analysis in its plain
 * Studio look. One bar holds the response count, filter, cite, refresh and the
 * download; the question charts come first. It is there before
 * the first publish too, with a short note on how responses come in.
 * `onProjectUpdated(patch)` receives what the analysis saved on the project.
 */
export default function StudioResultsTab({ project, config, liveConfig = null, counts, published, onProjectUpdated, onOpenShare, onTryFill = null }) {
  const L = useL();
  const { count, tests, reload } = counts;
  // The analysis opens on the results, or on the test fills while they are all
  // there is, so a study without images of its own still shows what its analysis
  // looks like. Its version buttons switch between the two from there.
  const onlyTests = count === 0 && tests > 0;
  const source = onlyTests ? 'practice' : 'human';
  // The preview: test fills shown in place of results that do not exist yet.
  const preview = onlyTests;
  // A page that saves progress (a task over several steps or visits): people part-way through
  // are shown in the analysis below even before anyone has submitted, and named in the count line.
  const savesProgress = studySavesProgress(config);
  const [finished, setFinished] = useState(null);
  const onProgressPeople = useCallback((people) => {
    const list = Array.isArray(people) ? people : [];
    setFinished(list.filter((p) => p.status === 'finished').length);
  }, []);
  // Someone finished while the page was open: count the responses again.
  useEffect(() => { if (finished != null && reload) reload(); }, [finished]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const loading = count === undefined;
  const none = count === 0 && source === 'human' && !savesProgress;
  // The left end of the analysis's bar: how many responses, with what counts on the (i).
  const lead = preview ? null : (
    <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75 }}>
      <Typography component="span" sx={{ fontSize: 28, fontWeight: 800, lineHeight: 1 }} data-testid="studio-response-count">{count ?? '–'}</Typography>
      <Typography component="span" color="text.secondary">{L(count === 1 ? 'response' : 'responses', '份回答')}</Typography>
      <Tooltip
        enterTouchDelay={0}
        leaveTouchDelay={6000}
        title={L(
          'Every fill through the link counts as a response, your own too. A fill finished in the preview is kept as a test fill and does not count.',
          '用链接填的每一份都算回答，你自己填的也算。预览里填完的存为试填，不算回答。',
        )}
      >
        <IconButton size="small" aria-label={L('What counts as a response', '什么算一份回答')} data-testid="studio-what-counts" sx={{ alignSelf: 'center', color: 'text.disabled', p: 0.25 }}>
          <InfoOutlined sx={{ fontSize: 16 }} />
        </IconButton>
      </Tooltip>
    </Box>
  );

  return (
    <Box data-testid="studio-results" sx={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
      {preview && (
        <Alert severity="info" data-testid="studio-results-preview">
          <strong>{L('A preview of your results. ', '结果预览。')}</strong>
          {L(
            `Below is the analysis of your test fills on the newest draft, finished in the preview or filled through the link on the platform's sample images. They are not counted in the results and are not in a download. Responses people give through the link show up here.`,
            `下面是你在最新一版草稿上的试填的分析（在预览里填完的，或用链接在平台示例图片上填的），不计入正式结果，也不在下载的数据里。别人用链接填的回答会显示在这里。`,
          )}
        </Alert>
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
          <Suspense fallback={<Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress aria-label={L('Loading', '加载中')} /></Box>}>
            <ResultsAnalysis
              key={source}
              currentProject={project}
              surveyConfig={config}
              liveSurveyConfig={liveConfig}
              onProjectUpdated={onProjectUpdated}
              initialDataSource={source}
              hideHeader
              studio
              studioLead={lead}
              onProgressPeople={savesProgress ? onProgressPeople : null}
            />
          </Suspense>
        </Box>
      )}
    </Box>
  );
}
