import React, { useEffect, useRef, useState } from 'react';
import { Alert, AlertTitle, Box, Button, CircularProgress, Typography } from '@mui/material';
import { AutoAwesome, CheckCircleOutline } from '@mui/icons-material';
import { walkStudyPage } from '../../lib/spSiteWalk';
import { useL } from './studioUi';

// One walk per page and library, kept for the session (a walk takes a few seconds).
const walked = new Map();
/** Tests reset the kept results. */
export function forgetWalks() { walked.clear(); }

// Certain dead ends: going in circles, a value the question refuses, a script error. A plain
// refusal or halt can also be a screen the helper cannot work, so those only advise.
const DEAD_KINDS = new Set(['loop', 'mismatch', 'broken']);

const AUTO_FIX_WINDOW_MS = 10 * 60 * 1000;
const AUTO_FIX_MAX = 2;

function autoFixCount(projectId) {
  try { return Number(window.sessionStorage.getItem(`sp_walk_autofix:${projectId}`)) || 0; } catch { return AUTO_FIX_MAX; }
}
function countAutoFix(projectId) {
  try { window.sessionStorage.setItem(`sp_walk_autofix:${projectId}`, String(autoFixCount(projectId) + 1)); } catch { /* no storage: no automatic request */ }
}

/** The walk reached the end and none of the study's images was ever on screen. */
export const walkSawNoImage = (result) => Boolean(result?.finished && result.imagesGiven > 0 && result.imagesSeen === 0);

/** What the walk found, as the message the researcher sends to the AI (their language). */
export function walkFixRequest(result, L) {
  if (walkSawNoImage(result)) {
    return L(
      'The platform walked through the page to the end, and none of the images it handed to the page was ever on screen. Please check how the page shows its images: images the platform draws are in question.media (or question.trials[i].media), images the page draws itself come from SPSite.getMedia(folder); show them with their url. If the page is not meant to show images, tell me so and change nothing.',
      '平台自动把页面走到了提交，但平台交给页面的图片一张也没有出现在屏幕上。请检查页面是怎么显示图片的：平台抽的图在 question.media（或 question.trials[i].media）里，页面自己取的图来自 SPSite.getMedia(folder)，要用它们的 url 显示。如果这个页面本来就不显示图片，请告诉我，不要改动。',
    );
  }
  const stuck = result?.stuck || {};
  const screen = stuck.screen ? L(`the screen "${stuck.screen}"`, `「${stuck.screen}」这一屏`) : L('one screen', '某一屏');
  const button = stuck.button ? L(` after pressing "${stuck.button}"`, `，按“${stuck.button}”之后`) : L('', '');
  const answered = (stuck.answered || []).length
    ? L(` Recorded so far: ${stuck.answered.join(', ')}.`, `已经记录的题目：${stuck.answered.join('、')}。`)
    : '';
  const errors = (result?.problems || []).length && stuck.kind !== 'broken'
    ? L(` Script errors on the page: ${result.problems.slice(0, 3).join(' | ')}.`, `页面的脚本错误：${result.problems.slice(0, 3).join(' | ')}。`)
    : '';
  const what = stuck.kind === 'mismatch'
    ? L(
      `The platform walked through the page and tried the lowest and highest answer of each slider. At ${screen}${button} the page records a value its own question does not accept (${stuck.error}), so participants who give that answer are stuck. Make the page and the question in the sp-scheme block agree: give the question the same range as the page (rateMin / rateMax for a rating), or record the value in the shape the question expects.`,
      `平台自动把页面走了一遍，并且对每个滑块分别试了最低和最高的答案。在${screen}${button}，页面记录的值不被它自己声明的题目接受（${stuck.error}），选这个答案的参与者会卡住。请让页面和 sp-scheme 里的题目一致：题目的范围要和页面一样（评分题用 rateMin / rateMax），或者按题目要求的格式记录。`,
    )
    : stuck.kind === 'broken'
      ? L(
        `The page stops with a script error (${stuck.error}) and the platform could not walk through it to the end; participants may see only "Loading…".`,
        `页面运行时出了脚本错误（${stuck.error}），平台没能把它走到提交；参与者可能只看到“Loading…”。`,
      )
      : stuck.kind === 'refused'
    ? L(
      `The platform walked through the page and could not reach the end. It stops at ${screen}${button}: what the page records there is refused (${stuck.error}), so the page does not go on.`,
      `平台自动把页面走了一遍，没能走到提交。停在${screen}${button}：页面在这里记录的答案被平台拒绝了（${stuck.error}），所以走不下去。`,
    )
    : L(
      `The platform walked through the page and could not reach the end. It stops at ${screen}${button}: the page stays on this screen, so nothing after it can be reached.`,
      `平台自动把页面走了一遍，没能走到提交。停在${screen}${button}：页面一直留在这一屏，后面的内容到不了。`,
    );
  return what + answered + errors + L(
    ' Please fix it: every screen must lead to the next one once it is answered (a repeated task after a fixed number of rounds), and the last screen calls SPSite.complete(). Change nothing else.',
    '请修好：每一屏答完之后都要进入下一屏（重复的任务做完规定的轮数后进入下一屏），最后一屏调用 SPSite.complete()。其他内容不要改。',
  );
}

/**
 * Walk-through check on the study page: the platform presses through the
 * saved page in a hidden frame (see spSiteWalk) and says whether a participant
 * can reach the end. A page that cannot be finished is named with the screen
 * it stops at, and the AI is asked to fix it: by the researcher with one
 * click, or by itself once when the AI wrote the page a moment ago.
 * @param {((text: string) => void)|null} onAskAi sends a message to the AI assistant
 */
export default function StudioWalkCheck({ project, config, onAskAi = null, walk = walkStudyPage }) {
  const L = useL();
  const site = config?.spSite;
  const poolCount = Array.isArray(project?.preloadedImages) ? project.preloadedImages.length : 0;
  const key = site?.html ? `${project?.id}:${site.id || site.html.length}:${poolCount}` : '';
  const [result, setResult] = useState(() => (key ? walked.get(key) || null : null));
  const [running, setRunning] = useState(false);
  const [autoAsked, setAutoAsked] = useState(false);
  const latest = useRef({});
  latest.current = { config, project, onAskAi, L };

  useEffect(() => {
    if (!key) { setResult(null); return undefined; }
    const kept = walked.get(key);
    if (kept) { setResult(kept); return undefined; }
    let live = true;
    setResult(null);
    setRunning(true);
    // After the preview has started, so the two do not compete.
    const timer = setTimeout(async () => {
      const { config: c, project: p } = latest.current;
      const prefix = p?.userId ? `${p.userId}/${p.id}/` : null;
      let found;
      try { found = await walk(c, p?.preloadedImages || [], prefix); } catch { found = { ran: false, finished: false, steps: 0, stuck: null, problems: [] }; }
      walked.set(key, found);
      if (!live) return;
      setRunning(false);
      setResult(found);
      // The AI wrote this page a moment ago and it is a dead end: ask it to fix it, once.
      const fresh = Date.now() - Date.parse(c?.spSite?.importedAt || 0) < AUTO_FIX_WINDOW_MS;
      // Only going in circles is certain; a refusal or a halt can also be a screen the helper cannot work.
      const dead = found.ran && !found.finished && DEAD_KINDS.has(found.stuck?.kind);
      if (dead && fresh && latest.current.onAskAi && autoFixCount(p.id) < AUTO_FIX_MAX) {
        countAutoFix(p.id);
        setAutoAsked(true);
        latest.current.onAskAi(walkFixRequest(found, latest.current.L));
      }
    }, 1200);
    return () => { live = false; clearTimeout(timer); setRunning(false); };
  }, [key, walk]);

  if (!key) return null;
  if (running) {
    return (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }} data-testid="studio-walk-running">
        <CircularProgress size={14} />
        <Typography variant="body2" color="text.secondary">{L('Walking through the page once to check it can be finished…', '正在自动把页面走一遍，检查能不能走到提交…')}</Typography>
      </Box>
    );
  }
  if (!result?.ran) return null;
  // Under the text: beside it the button wraps into three lines on a phone.
  const askButton = (label) => (onAskAi ? (
    <Box sx={{ mt: 1 }}>
      <Button color="inherit" variant="outlined" size="small" startIcon={<AutoAwesome />} onClick={() => onAskAi(walkFixRequest(result, L))} data-testid="studio-walk-fix">
        {label}
      </Button>
    </Box>
  ) : null);
  if (walkSawNoImage(result)) {
    return (
      <Alert severity="warning" sx={{ mb: 1.5 }} data-testid="studio-walk-noimage">
        {L(
          `The walk-through reached the end in ${result.steps} steps, but none of the study's images was ever on screen. Please look at the preview below: do the images show?`,
          `自动试走用 ${result.steps} 步走到了提交，但一路上没有看到研究的图片出现在屏幕上。请看一下下面的预览：图片能显示吗？`,
        )}
        {askButton(L('Let AI check it', '让 AI 检查'))}
      </Alert>
    );
  }
  if (result.finished) {
    return (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 1.5, color: 'success.main' }} data-testid="studio-walk-ok">
        <CheckCircleOutline fontSize="small" />
        <Typography variant="body2">{L(`Walk-through passed: the platform pressed through ${result.steps} steps and reached the end.`, `自动试走通过：平台点了 ${result.steps} 步，走到了提交。`)}</Typography>
      </Box>
    );
  }
  const stuck = result.stuck || {};
  if (stuck.kind === 'long') return null;
  const dead = DEAD_KINDS.has(stuck.kind);
  const screen = stuck.screen ? L(`the screen "${stuck.screen}"`, `「${stuck.screen}」这一屏`) : L('one screen', '某一屏');
  const fix = askButton(stuck.kind === 'halt' ? L('Let AI check it', '让 AI 检查') : L('Let AI fix it', '让 AI 修好'));
  if (stuck.kind === 'refused') {
    return (
      <Alert severity="warning" sx={{ mb: 1.5 }} data-testid="studio-walk-refused">
        {L(
          `The automatic walk-through stops at ${screen}: what the page records there is refused (${stuck.error}), so it does not go on. If this screen needs dragging or sorting, the walk-through may simply not manage it: click through the page below once to check.`,
          `自动试走停在${screen}：页面在这里记录的答案被平台拒绝了（${stuck.error}），所以走不下去。如果这一屏需要拖动或排序，也可能只是自动试走不会操作，请自己在下面点一遍确认。`,
        )}
        {fix}
      </Alert>
    );
  }
  if (!dead) {
    return (
      <Alert severity="info" sx={{ mb: 1.5 }} data-testid="studio-walk-halt">
        {L(
          `The automatic walk-through stopped at ${screen} and could not go on by itself (a screen that needs dragging or drawing, for example). Please click through the page below once and check that you reach the end.`,
          `自动试走在${screen}停住了，没能替你继续点下去（比如这一屏需要拖动或画图）。请自己在下面点一遍，确认能走到提交。`,
        )}
        {fix}
      </Alert>
    );
  }
  return (
    <Alert severity="error" sx={{ mb: 1.5 }} data-testid="studio-walk-stuck">
      <AlertTitle>{L('This page cannot be finished', '这个页面走不到最后')}</AlertTitle>
      {stuck.kind === 'mismatch' && L(
        `The walk-through tried the lowest and highest answer at ${screen}, and the platform refused what the page recorded (${stuck.error}). Participants who give that answer would be stuck here.`,
        `自动试走在${screen}试了最低和最高的答案，平台拒绝了页面记录的值（${stuck.error}）。给出这个答案的参与者会卡在这里。`,
      )}
      {stuck.kind === 'broken' && L(
        `The page stops with a script error (${stuck.error}), so participants may see only "Loading…" or a screen that does not go on.`,
        `页面出了脚本错误（${stuck.error}），参与者可能只看到“Loading…”，或者停在某一屏走不下去。`,
      )}
      {stuck.kind === 'loop' && L(
        `The automatic walk-through stops at ${screen}${stuck.button ? `: after pressing "${stuck.button}" the page stays on this screen` : ': the page stays on this screen'}, so nothing after it can be reached. Participants would be stuck here too.`,
        `自动试走停在${screen}${stuck.button ? `：按“${stuck.button}”之后页面一直留在这一屏` : '：页面一直留在这一屏'}，后面的内容到不了。参与者也会卡在这里。`,
      )}
      {autoAsked && (
        <Typography variant="body2" sx={{ mt: 0.5, fontWeight: 600 }} data-testid="studio-walk-auto">
          {L('The AI has been asked to fix it; see the assistant.', '已经自动让 AI 修复，见 AI 助手里的对话。')}
        </Typography>
      )}
      {!autoAsked && fix}
    </Alert>
  );
}
