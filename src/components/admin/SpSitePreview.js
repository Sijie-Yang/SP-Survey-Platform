import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Badge, Box, Button, Popover, Tooltip, Typography } from '@mui/material';
import { AdsClick, ChatBubbleOutline, ListAlt, SkipNext } from '@mui/icons-material';
import SpSiteFrame from '../SpSiteFrame';
import { createMemoryServices } from '../../lib/participantServices';
import { buildSiteQuestions, siteMatchLevel, siteMediaFolders, sitePreviewMediaFolders } from '../../lib/spSite';
import { completionCodeOn, studyCompletionCode } from '../../lib/completionCode';
import { applyPageState, captureRecord, pageSaysFinished } from '../SpSiteSurvey';
import { RegionContext } from '../../contexts/RegionContext';
import { uiPair } from '../../lib/uiLanguages';
import { detectPageLanguage, pageHasText } from '../../lib/pageLanguage';
import { participantChrome } from '../../lib/participantChrome';
import { surveyUiStrings } from '../../lib/surveyLocale';
import SpSiteContents from '../SpSiteContents';
import { SP_SITE_PREVIEW_TOOLS_SOURCE } from '../../lib/spSitePreviewTools';
import { SP_SITE_PICK_SOURCE } from '../../lib/spSitePick';

// With pointing (Studio): the "next screen" helper and the pointer, in one script.
const PREVIEW_AND_PICK_SOURCE = `${SP_SITE_PREVIEW_TOOLS_SOURCE}\n${SP_SITE_PICK_SOURCE}`;

const VIEWPORT_WIDTH = { mobile: 390, tablet: 820 };

// A pick button that is on: filled in its own colour, the same size as when it is off.
const PRESSED_SX = { bgcolor: 'currentColor', '&:hover': { bgcolor: 'currentColor' }, '& .sp-pick-word, & .MuiButton-startIcon': { color: '#fff' } };
/** The button's word; "Cancel" takes its place while the button is on, in the room the word takes. */
function PickLabel({ on, off, cancel }) {
  return (
    <Box component="span" sx={{ position: 'relative', display: 'inline-block' }}>
      <Box component="span" sx={{ visibility: on ? 'hidden' : 'visible' }}>{off}</Box>
      {on && <Box component="span" className="sp-pick-word" sx={{ position: 'absolute', inset: 0, textAlign: 'center', whiteSpace: 'nowrap' }}>{cancel}</Box>}
    </Box>
  );
}

/**
 * Builder preview of an SP-Scheme site: the same page participants get, with
 * media drawn the same way. Answers are checked and shown, never submitted.
 * `hideImportNotice` drops the long notice about how the page was imported
 * (Studio says it in its own words) and instead says in one line when the
 * preview shows the platform's sample images.
 * `onPoint` (Studio) adds the "point it out to the AI" button: press it, click
 * something on the page, and `onPoint` gets what was clicked.
 * `onComment` (Studio) adds a separate "comment" button that works the same way: the
 * clicked thing goes to `onComment`, for a comment to the people on the study.
 * `quiet` (Studio) keeps everything in the one bar above the page: the line that
 * explains "next screen" moves into that button's tooltip and the sample-images
 * note takes its place; `barEnd` is put at the right end of the bar. The bar's note
 * (which screen this is, what a click will do) has a line of its own under the buttons.
 */
export default function SpSitePreview({ config: baseConfig, spSite, mediaPool = [], previewLibrary = false, viewport = 'desktop', height = '78vh', hideImportNotice = false, onPoint = null, onComment = null, onContents = null, contentsOpen = false, commentCount = 0, quiet = false, barEnd = null, saveFill = null, participant = false, marks = null, onWhere = null, goTo = null }) {
  // participant: the page alone, as on a survey link (the template try link, /templates/<id>):
  // no preview tools, no notices, required answers checked; nothing is saved (saveFill stays null).
  const language = useContext(RegionContext)?.language || 'en';
  const L = (en, zh) => uiPair(language, en, zh);
  // Memoized so media are drawn once per preview run, not on every render.
  const config = useMemo(() => ({ ...baseConfig, spSite: spSite || baseConfig?.spSite }), [baseConfig, spSite]);
  const [run, setRun] = useState(0);
  const questions = useMemo(() => buildSiteQuestions(config), [config, run]); // eslint-disable-line react-hooks/exhaustive-deps
  const [answers, setAnswers] = useState({});
  const [completed, setCompleted] = useState(false);
  const [problems, setProblems] = useState([]);
  const [captured, setCaptured] = useState([]);
  const [pageState, setPageState] = useState({});
  const media = useMemo(() => (previewLibrary ? sitePreviewMediaFolders(mediaPool, config) : siteMediaFolders(mediaPool, config)), [mediaPool, previewLibrary, config]);
  const match = useMemo(() => siteMatchLevel(config), [config]);
  // The language the viewer is reading on the page (it may offer several), found by the same
  // rules as on the survey link (lib/pageLanguage.js): the thank-you screen is written in it,
  // as participants get it, not in the site's language.
  const studyLanguage = config?.locale || 'en';
  const [pageLanguage, setPageLanguage] = useState('');
  const onPage = (page) => {
    if (!pageHasText(page)) return;
    const found = detectPageLanguage(page, studyLanguage);
    if (found) setPageLanguage(found);
  };
  const endLanguage = pageLanguage || studyLanguage;
  const endText = surveyUiStrings(endLanguage);
  const endChrome = participantChrome(endLanguage);
  const converted = Boolean(config?.spSite?.convertedFrom);
  // A page recorded as it is stays on screen after it submits; any other page is
  // replaced by the platform's own thank-you page (see SurveyApp's siteStaysOpen).
  const pageStays = converted || match.level === 'none';
  // Codes only when the researcher turned them on; the study's one code for everyone, when set (completionCode.js).
  const codeOn = completionCodeOn(config);
  const studyCode = studyCompletionCode(config);
  const width = VIEWPORT_WIDTH[viewport] || '100%';
  const control = useRef(null);
  const [skipping, setSkipping] = useState(false);
  const [skipNote, setSkipNote] = useState('');
  // Required answers are checked as on the survey link until the viewer skips
  // a screen; from then on the page may finish with questions left empty.
  const [usedSkip, setUsedSkip] = useState(false);
  const completedRef = useRef(false);
  completedRef.current = completed;
  const runRef = useRef(0);
  runRef.current = run;

  // The page's contents (SPSite.screens) and the screen on show (SPSite.showing). With contents,
  // "next screen" opens the next one in the list and nothing is filled in for the researcher.
  const [screens, setScreens] = useState([]);
  const [current, setCurrent] = useState('');
  const currentRef = useRef('');
  currentRef.current = current;
  // The round on show (from 0) of a screen with rounds, and which such screens are unfolded in the contents.
  const [currentRound, setCurrentRound] = useState(0);
  // The page on show (from 0) inside one round, for a screen whose rounds hold several pages (steps).
  const [currentStep, setCurrentStep] = useState(0);
  const [contentsAt, setContentsAt] = useState(null);
  const openScreen = async (id, round = null, step = null) => {
    if (!control.current?.showScreen) return;
    const startedIn = runRef.current;
    setSkipNote('');
    setUsedSkip(true);
    const result = await control.current.showScreen(id, round, step);
    if (runRef.current !== startedIn) return;
    if (!result?.ok) {
      const title = screens.find((item) => item.id === id)?.title || id;
      setSkipNote(L(`The page could not open "${title}": ${result?.error || 'no answer'}`, `页面打不开「${title}」：${result?.error || '没有回应'}`));
      return;
    }
    // A page that draws the screen without saying so still moved there.
    setCurrent(id);
    if (round != null) { setCurrentRound(round); setCurrentStep(step || 0); }
  };

  // One press = the next screen. With contents: the next screen in the list. Without (pages made
  // before contents were asked for): the helper inside the page fills what is empty, presses its
  // forward button and fast-forwards timers.
  const skip = async () => {
    if (screens.length) {
      const at = screens.findIndex((item) => item.id === currentRef.current);
      if (at >= screens.length - 1) { setSkipNote(L('This is the last screen.', '已经是最后一屏了。')); return; }
      await openScreen(screens[at + 1].id);
      return;
    }
    if (!control.current || skipping) return;
    const startedIn = runRef.current;
    setSkipping(true);
    setUsedSkip(true);
    setSkipNote('');
    const result = await control.current.skip();
    if (runRef.current !== startedIn) return; // restarted meanwhile
    setSkipping(false);
    if (!result?.moved) {
      setSkipNote(completedRef.current
        ? L('This is the last screen.', '已经是最后一屏了。')
        : L('This screen could not be skipped automatically. Answer it by hand, then press again.', '这一屏没法自动跳过，请手动作答一下再点。'));
    }
  };

  // Pointing: the next click in the page is handed to onPoint ('ai') or onComment ('comment')
  // instead of answering anything.
  const [pointFor, setPointFor] = useState('');
  const pointing = Boolean(pointFor);
  const canPick = Boolean(onPoint || onComment);
  const setPick = (purpose) => {
    setPointFor(purpose || '');
    control.current?.pick?.(Boolean(purpose));
  };
  useEffect(() => {
    if (!pointing) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') { setPointFor(''); control.current?.pick?.(false); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pointing]);

  // What the page records along the way in this run (lists, eye tracking, time marks): kept in memory, and
  // saved with the test fill when the run is finished, so Results can draw them from a preview fill too.
  const services = useMemo(() => createMemoryServices(), [run]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => services.dispose(), [services]);
  const servicesRef = useRef(services);
  servicesRef.current = services;
  // A finished preview run is kept as a test fill (previewFills.js), once per run.
  const [fillState, setFillState] = useState('');
  const savedRunRef = useRef(-1);
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const usedSkipRef = useRef(usedSkip);
  usedSkipRef.current = usedSkip;
  useEffect(() => {
    if (!completed || !saveFill || savedRunRef.current === run) return;
    if (!Object.keys(answersRef.current).length) return;
    savedRunRef.current = run;
    const startedIn = run;
    setFillState('saving');
    Promise.resolve(saveFill({ responses: answersRef.current, skipped: usedSkipRef.current, records: servicesRef.current?.peek?.().records || [] }))
      .then((result) => { if (runRef.current === startedIn) setFillState(result?.success ? 'saved' : 'failed'); })
      .catch(() => { if (runRef.current === startedIn) setFillState('failed'); });
  }, [completed, saveFill, run]);

  const restart = () => {
    setFillState('');
    setPointFor('');
    setAnswers({});
    setCompleted(false);
    setProblems([]);
    setCaptured([]);
    setPageState({});
    setSkipNote('');
    setSkipping(false);
    setUsedSkip(false);
    setScreens([]);
    setCurrent('');
    setCurrentRound(0);
    setCurrentStep(0);
    setContentsAt(null);
    setRun((n) => n + 1);
  };

  const shownAt = screens.findIndex((item) => item.id === current);
  // Where the preview is now, for a note on the whole screen and for the note of a clicked thing.
  const whereNow = useMemo(() => {
    const item = shownAt >= 0 ? screens[shownAt] : null;
    if (!item) return null;
    const steps = Array.isArray(item.steps) ? item.steps : [];
    const step = Math.min(currentStep, Math.max(0, steps.length - 1));
    return {
      screenId: item.id, title: item.title, round: Math.min(currentRound, item.rounds - 1), rounds: item.rounds,
      ...(steps.length > 1 ? { step, steps: steps.length, stepTitle: steps[step] || '' } : {}),
      index: shownAt, total: screens.length,
    };
  }, [screens, shownAt, currentRound, currentStep]);
  const onWhereRef = useRef(onWhere);
  onWhereRef.current = onWhere;
  useEffect(() => { onWhereRef.current?.(whereNow, screens); }, [whereNow, screens]);
  // The numbers of the open notes, on the things they are about: sent again when the page or its screen changes
  // (a page that has just loaded has heard nothing yet).
  useEffect(() => {
    if (!marks) return undefined;
    control.current?.marks?.(marks);
    const again = setTimeout(() => control.current?.marks?.(marks), 600);
    return () => clearTimeout(again);
  }, [marks, run, screens, current, currentRound, currentStep]);
  // A note in the list was pressed: its screen (and round) is opened.
  const goKey = goTo?.key;
  useEffect(() => {
    if (!goKey || !goTo?.screenId || !screens.some((item) => item.id === goTo.screenId)) return;
    openScreen(goTo.screenId, goTo.round == null ? null : goTo.round, goTo.step == null ? null : goTo.step);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goKey]);
  const whereNote = shownAt >= 0
    ? (
      <span data-testid="sp-site-preview-where">
        {L(`Screen ${shownAt + 1} of ${screens.length}: ${screens[shownAt].title}`, `第 ${shownAt + 1} 屏 / 共 ${screens.length} 屏：${screens[shownAt].title}`)}
        {screens[shownAt].rounds > 1 ? L(` · round ${Math.min(currentRound, screens[shownAt].rounds - 1) + 1} of ${screens[shownAt].rounds}`, ` · 第 ${Math.min(currentRound, screens[shownAt].rounds - 1) + 1} 轮 / 共 ${screens[shownAt].rounds} 轮`) : ''}
        {whereNow?.steps > 1 ? L(` · step ${whereNow.step + 1} of ${whereNow.steps}${whereNow.stepTitle ? `: ${whereNow.stepTitle}` : ''}`, ` · 第 ${whereNow.step + 1} 步 / 共 ${whereNow.steps} 步${whereNow.stepTitle ? `：${whereNow.stepTitle}` : ''}`) : ''}
      </span>
    )
    : '';
  const contentsHelp = L('Opens the next screen of the page\'s contents. Nothing is filled in for you: answer what you like, and the page\'s own buttons work as in the survey.', '打开目录里的下一屏，不会替你填任何答案：想答就自己答，页面自己的按钮和正式问卷一样。');
  const skipHelp = screens.length ? contentsHelp : quiet
    ? (saveFill
      ? L('Preview only: skips this screen without answering or waiting. A finished preview is kept as a test fill, never part of the results; the survey link runs as a real survey.', '仅预览：不用作答、不用等计时，直接跳到下一屏。预览填完会存为试填，不计入结果；调查链接仍按正式调查运行。')
      : L('Preview only: skips this screen without answering or waiting. Nothing you enter here is saved as a response; the survey link runs as a real survey.', '仅预览：不用作答、不用等计时，直接跳到下一屏。在这里填的内容不会算作回答，调查链接仍按正式调查运行。'))
    : L('Preview only: skips this screen without answering or waiting. The survey link runs as a real survey.', '仅预览：不用作答、不用等计时，直接跳到下一屏。调查链接仍按正式调查运行。');
  const previewSends = saveFill
    ? { en: 'A finished preview is kept as a test fill, never part of the results.', zh: '预览填完会存为试填，不计入结果。' }
    : { en: 'Nothing is submitted from the preview.', zh: '预览不会提交数据。' };
  const fillNote = fillState ? <span data-testid="sp-site-fill-state">{{
    saving: L('Saving this preview as a test fill…', '正在把这次预览存为试填…'),
    saved: L('Saved as a test fill: see it under "Test fills" on Results. It is not part of the results.', '已存为试填：在结果页“试填”里能看，不计入结果。'),
    failed: L('This preview could not be saved as a test fill.', '这次预览没能存为试填。'),
  }[fillState]}</span> : '';
  const barNote = pointFor === 'comment'
    ? L('Now click the place on the page you want to comment on, or drag over the words you mean. Esc cancels.', '现在点一下页面上要评论的地方，或拖选要说的那几个字。按 Esc 取消。')
    : pointing ? L('Now click what you want changed on the page below. Esc cancels.', '现在点一下页面上想改的地方，按 Esc 取消。') : skipNote || fillNote || whereNote || (quiet ? '' : skipHelp);
  // Only for a page that shows pictures at all (a field task that takes photos has none to show).
  const showsImages = /SPSite\s*\.\s*(?:getMedia|draw)\s*\(/.test(String(config?.spSite?.html || ''))
    || /"imageCount"\s*:\s*[1-9]|"type"\s*:\s*"image/.test(JSON.stringify(config?.pages || []));
  const sampleNote = previewLibrary && showsImages
    ? <span data-testid="sp-site-sample-images">{L('Shown with the platform\'s sample images. Upload your own.', '现在显示的是平台示例图片，请上传自己的图片。')}</span>
    : '';


  return (
    <Box data-testid="sp-site-preview">
      {!participant && quiet && sampleNote && (
        // Its own line under the walk-through's: the bar has no room for it beside its buttons.
        <Typography variant="caption" color="warning.dark" component="div" noWrap sx={{ mb: 0.75 }}>{sampleNote}</Typography>
      )}
      {!participant && hideImportNotice && previewLibrary && !quiet && (
        <Alert severity="info" sx={{ mb: 1.5 }} data-testid="sp-site-sample-images">
          {L("The preview uses the platform's sample images. Upload your own images.", '预览用的是平台示例图片，请上传自己的图片。')}
        </Alert>
      )}
      {!participant && !hideImportNotice && <Alert severity={!converted && match.level === 'full' ? 'info' : 'warning'} sx={{ mb: 1.5 }} data-testid="sp-site-match">
        {converted && L(
          'This page was imported as it is (it does not match SP-Scheme). Participants see exactly this page; what it saves and sends is recorded as it is and nothing is analysed, so export the records and analyse them yourself. ' + previewSends.en,
          '这个页面是原样导入的（不符合 SP-Scheme）。参与者看到的就是这个页面；它保存和发出的数据原样记录，平台不做分析，请导出记录后自行分析。' + previewSends.zh,
        )}
        {!converted && match.level === 'full' && L(
          `This page was imported with SP-Scheme. Participants see exactly this page; all ${match.total} questions use platform types and can be analysed on the Results page. ${previewSends.en}`,
          `这个页面由 SP-Scheme 导入。参与者看到的就是这个页面；全部 ${match.total} 道题都是平台题型，可在结果页分析。${previewSends.zh}`,
        )}
        {!converted && match.level === 'partial' && L(
          `This page was imported with SP-Scheme. ${match.native} question(s) use platform types and can be analysed; ${match.custom} are recorded as the page sends them (type "custom") and must be analysed by you from the export.`,
          `这个页面由 SP-Scheme 导入。${match.native} 道题是平台题型，可以分析；另外 ${match.custom} 道题按页面自己的格式原样记录（custom），平台不分析，需要你导出后自行处理。`,
        )}
        {!converted && match.level === 'custom' && L(
          `This page was imported with SP-Scheme. All ${match.total} questions are recorded as the page sends them (type "custom"): the platform stores and exports them but does not analyse them.`,
          `这个页面由 SP-Scheme 导入。全部 ${match.total} 道题按页面自己的格式原样记录（custom）：平台只保存和导出，不做分析，需要你自行处理。`,
        )}
        {!converted && match.level === 'none' && L(
          'This page declares no questions. The platform records every request the page sends, as it is, and exports it; nothing is analysed. Participants finish with the bar under the page, or when the page sends its own "finish" request.',
          '这个页面没有声明任何题目。平台会原样记录页面发出的每个请求并导出，不做任何分析。参与者通过页面下方的提交栏完成，或者页面自己发出“完成”请求时自动完成。',
        )}
      </Alert>}
      {!participant && problems.length > 0 && (
        <Alert severity="warning" sx={{ mb: 1.5 }} data-testid="sp-site-problems">
          <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
            {L(
              'The page reported problems. If it is stuck, send these lines back to the model that built it.',
              '页面报告了以下问题。如果页面卡住，请把这些内容发回给生成页面的模型修正。',
            )}
          </Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5, fontSize: 13, wordBreak: 'break-word' }}>
            {problems.map((p) => <li key={p.message}>{p.message}</li>)}
          </Box>
        </Alert>
      )}
      {!participant && <Box sx={{ width, maxWidth: '100%', mx: 'auto', mb: 1, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }} data-testid="sp-site-preview-skipbar">
        <Tooltip title={quiet ? skipHelp : ''}>
          <span>
            <Button size="small" variant="contained" startIcon={<SkipNext />} onClick={skip} disabled={skipping || pointing} data-testid="sp-site-preview-skip">
              {L('Next screen', '下一页')}
            </Button>
          </span>
        </Tooltip>
        {screens.length > 0 && (
          <>
            {/* Studio keeps the contents in a column beside the survey: there the button opens and folds that column. */}
            <Button
              size="small"
              variant="outlined"
              startIcon={<ListAlt />}
              onClick={(event) => (onContents ? onContents() : setContentsAt(event.currentTarget))}
              disabled={pointing}
              aria-pressed={onContents ? Boolean(contentsOpen) : undefined}
              sx={onContents && contentsOpen ? { bgcolor: 'action.selected' } : undefined}
              data-testid="sp-site-preview-contents"
            >
              {L('Contents', '目录')}
            </Button>
            <Popover anchorEl={contentsAt} open={Boolean(contentsAt)} onClose={() => setContentsAt(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
              <SpSiteContents
                screens={screens}
                current={whereNow}
                onOpen={(id, round, step) => { setContentsAt(null); openScreen(id, round, step); }}
                L={L}
                sx={{ py: 0.75, minWidth: 260, maxWidth: 420, maxHeight: '70vh', overflowY: 'auto' }}
              />
            </Popover>
          </>
        )}
        <Button size="small" onClick={restart}>{L('Restart', '重新开始')}</Button>
        {/* While one of the two is on, the row keeps its shape: the other button stays (off), and the
            pressed one keeps its width. A row that got shorter let the tools at its end wrap back,
            and the page moved under the pointer just before the click (production 2026-12-24). */}
        {onPoint && (
          <Tooltip title={pointing ? '' : L('Click what you want changed on the page, then tell the AI how', '点一下页面上想改的地方，再告诉 AI 怎么改')}>
            <span>
              <Button
                size="small"
                variant="outlined"
                color={pointFor === 'ai' ? 'error' : 'primary'}
                startIcon={<AdsClick />}
                onClick={() => setPick(pointing ? '' : 'ai')}
                disabled={skipping || pointFor === 'comment'}
                aria-pressed={pointFor === 'ai'}
                sx={pointFor === 'ai' ? PRESSED_SX : undefined}
                data-testid="sp-site-preview-point"
              >
                <PickLabel on={pointFor === 'ai'} off={L('Point it out to the AI', '指给 AI')} cancel={L('Cancel', '取消')} />
              </Button>
            </span>
          </Tooltip>
        )}
        {onComment && (
          <Tooltip title={pointing ? '' : L('Click a place on the page and leave a comment for the people on this study', '点一下页面上的地方，给研究里的其他人留评论')}>
            <span>
              <Badge badgeContent={pointing ? 0 : commentCount} color="warning" max={99} data-testid="sp-site-preview-comment-count">
                <Button
                  size="small"
                  variant="outlined"
                  color={pointFor === 'comment' ? 'warning' : 'inherit'}
                  startIcon={<ChatBubbleOutline />}
                  onClick={() => setPick(pointing ? '' : 'comment')}
                  disabled={skipping || pointFor === 'ai'}
                  aria-pressed={pointFor === 'comment'}
                  sx={pointFor === 'comment' ? PRESSED_SX : undefined}
                  data-testid="sp-site-preview-comment"
                >
                  <PickLabel on={pointFor === 'comment'} off={L('Comment', '评论')} cancel={L('Cancel', '取消')} />
                </Button>
              </Badge>
            </span>
          </Tooltip>
        )}
        {barEnd && <Box sx={{ ml: 'auto', display: 'flex', alignItems: 'center' }}>{barEnd}</Box>}
        {/* Its own line under the buttons: beside them a long screen title is squeezed into a narrow column. */}
        <Typography variant="caption" component="div" color={pointing ? 'error.main' : (skipNote ? 'warning.main' : 'text.secondary')} sx={{ flexBasis: '100%', order: 10, minWidth: 0, minHeight: 20, fontWeight: pointing ? 600 : 400, ...(barNote || canPick ? {} : { display: 'none' }) }} data-testid="sp-site-preview-skipnote">
          {barNote}
        </Typography>
      </Box>}
      <Box sx={{ position: 'relative', width, maxWidth: '100%', height, mx: 'auto', overflow: 'hidden', ...(participant ? {} : { border: '1px solid', borderColor: 'divider', borderRadius: 1 }) }}>
        {completed && !pageStays && (
          // What the survey link shows at this point. Without it the page's own last
          // words stay on screen ("Submitting…", often), and look like a submit that hangs.
          <Box
            data-testid="sp-site-preview-end"
            sx={{ position: 'absolute', inset: 0, zIndex: 2, bgcolor: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', p: 3, gap: 1.5, overflow: 'auto' }}
          >
            <Typography variant="caption" sx={{ px: 1.25, py: 0.25, borderRadius: 5, bgcolor: 'grey.100', color: 'text.secondary' }}>
              {participant
                ? endChrome.tryNotRecorded
                : L('Preview: what participants see after submitting', '预览：参与者提交后看到的页面')}
            </Typography>
            <Typography variant="h4" sx={{ fontWeight: 600 }} lang={endLanguage} data-testid="sp-site-preview-end-title">{endText.participantThanks}</Typography>
            {codeOn && (
              <Typography variant="body1" sx={{ fontWeight: 600 }}>
                {studyCode
                  ? <>{endText.participantCompletionCode} <strong data-testid="sp-site-preview-end-code">{studyCode}</strong></>
                  : L('Completion code: one per participant, shown here', '完成码：每位参与者一个，显示在这里')}
              </Typography>
            )}
            {!participant && <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 440 }}>
              {L(
                'The survey ends here and the answers are submitted. The platform shows this page in place of the survey page, so whatever the page itself says last ("Submitting…") is not seen. ' + previewSends.en,
                '问卷到这里结束，答案提交成功。平台会用这一页换掉问卷页面，所以页面自己最后那句话（比如“正在提交…”）参与者看不到。' + previewSends.zh,
              )}
            </Typography>}
            <Button size="small" variant="outlined" onClick={restart} data-testid="sp-site-preview-end-restart">
              {participant ? endChrome.tryAgain : L('Preview again', '重新预览')}
            </Button>
          </Box>
        )}
        <SpSiteFrame
          key={run}
          previewScript={canPick ? PREVIEW_AND_PICK_SOURCE : SP_SITE_PREVIEW_TOOLS_SOURCE}
          // A preview never stops the researcher: the page may finish with questions left empty.
          // The try link asks for required answers as the survey link does.
          requireAnswers={participant}
          controlRef={control}
          onScreens={(list) => setScreens(list)}
          onPage={onPage}
          onShowing={(id, round, step) => { setCurrent(id); setCurrentRound(round || 0); setCurrentStep(step || 0); }}
          onPicked={(target) => {
            if (!pointFor) return;
            const purpose = pointFor;
            setPointFor('');
            if (purpose === 'comment') onComment?.({ ...target, where: whereNow });
            else onPoint?.(target);
          }}
          onPickCancelled={() => setPointFor('')}
          services={services}
          html={config.spSite.html}
          allowedHosts={config.spSite.allowedHosts || []}
          questions={questions}
          media={media}
          survey={{ title: config.title || '', description: config.description || '', language: config.locale || 'en', preview: true }}
          onAnswer={(name, stored) => setAnswers((prev) => {
            const next = { ...prev };
            if (stored == null) delete next[name];
            else next[name] = stored;
            return next;
          })}
          onComplete={() => setCompleted(true)}
          onProblem={(p) => setProblems((prev) => (prev.some((x) => x.message === p.message) ? prev : [...prev, p].slice(-20)))}
          onCapture={(request) => setCaptured((prev) => [...prev, captureRecord(request)].slice(-200))}
          onState={(area, key, value) => {
            setPageState((prev) => applyPageState(prev, area, key, value));
            if ((converted || match.level === 'none') && area !== 'sp-media' && pageSaysFinished(value)) setCompleted(true);
          }}
          title={config.title || 'Survey preview'}
        />
      </Box>
      {!participant && <Box sx={{ mt: 1.5, p: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 1, bgcolor: 'grey.50' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
          <Typography variant="subtitle2" sx={{ flex: 1 }}>
            {completed
              ? (pageStays
                ? L('Preview finished: the participant would now submit these answers, and the page stays on screen.', '预览完成：参与者此时会自动提交这些数据，页面保持显示。')
                : L('Preview finished: the participant would now submit these answers and see the platform\'s thank-you page.', '预览完成：参与者此时会提交这些答案，然后看到平台的感谢页。'))
              : L('Recorded so far', '目前记录的数据')}
          </Typography>
        </Box>
        {questions.length > 0 ? (
          <Box
            component="pre"
            data-testid="sp-site-preview-answers"
            sx={{ m: 0, maxHeight: 240, overflow: 'auto', fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}
          >
            {Object.keys(answers).length ? JSON.stringify(answers, null, 2) : L('(no answers yet)', '（还没有答案）')}
          </Box>
        ) : !Object.keys(pageState).length && !captured.length && (
          <Typography variant="body2" color="text.secondary">
            {L('Nothing recorded yet. What the page saves and sends appears here as you answer.', '还没有记录。作答时，页面保存和发出的数据会显示在这里。')}
          </Typography>
        )}
        {Object.keys(pageState).length > 0 && (
          <Box sx={{ mt: 1.5 }} data-testid="sp-site-preview-state">
            <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
              {L('What the page saved (its own storage, latest value)', '页面自己保存的数据（最新一版）')}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
              {L('Stored on each response under __sp_page_state and included in the export.', '存在每份回答的 __sp_page_state 里并随导出一起输出。')}
            </Typography>
            <Box component="pre" sx={{ m: 0, maxHeight: 200, overflow: 'auto', fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
              {JSON.stringify(pageState, null, 2)}
            </Box>
          </Box>
        )}
        {(captured.length > 0 || match.level === 'none') && (
          <Box sx={{ mt: 1.5 }} data-testid="sp-site-preview-captured">
            <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
              {L(`Requests recorded as sent by the page (${captured.length})`, `页面发出、原样记录的请求（${captured.length} 条）`)}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
              {L('Stored on each response under __sp_requests and included in the export; the platform does not analyse them.', '存在每份回答的 __sp_requests 里并随导出一起输出；平台不分析这些数据。')}
            </Typography>
            <Box component="pre" sx={{ m: 0, maxHeight: 200, overflow: 'auto', fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
              {captured.length ? JSON.stringify(captured, null, 2) : L('(nothing recorded yet)', '（还没有记录）')}
            </Box>
          </Box>
        )}
      </Box>}
    </Box>
  );
}
