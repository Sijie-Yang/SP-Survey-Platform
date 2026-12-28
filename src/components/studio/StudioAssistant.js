import React, { useEffect, useRef, useState } from 'react';
import { Box, Button, Chip, CircularProgress, IconButton, Tooltip, Typography } from '@mui/material';
import { AdsClick, AutoAwesome, CheckCircle, DeleteSweepOutlined, RadioButtonUnchecked, SettingsOutlined } from '@mui/icons-material';
import ChatAssistant from '../admin/ChatAssistant';
import ConfirmDialog from '../layout/ConfirmDialog';
import useSurveyAssistant, { chatPropsFromAssistant } from '../../hooks/useSurveyAssistant';
import { chatHeaderSx } from '../../lib/chatLook';
import { firstRunStage, liveProgressLine, localizeLoadingStatus } from '../../lib/assistantStatus';
import { useRegion } from '../../contexts/RegionContext';
import { StudioCard, StudioPanelHeader, useL } from './studioUi';
import { walkFactsFor } from './StudioWalkCheck';
import { messageWithPointed, pointedLabel, pointedMark } from '../../lib/spSitePick';
import { roundMessage, roundOutcome, takeRound } from '../../lib/studyNotes';
import { pageWriteFacts } from '../../hooks/surveyAssistantUtils';
import { startFirstVersionInBackground } from '../../lib/studioFirstRunBackground';

const EMPTY = [];

const PENDING_KEY = 'sp-studio-assistant-prompt:';

/** The new-study box hands its first message to the study's assistant through this. */
export function queueStudioAssistantPrompt(projectId, text, mode = 'spscheme') {
  try {
    window.sessionStorage.setItem(`${PENDING_KEY}${projectId}`, String(text || ''));
    window.sessionStorage.setItem(`${PENDING_KEY}${projectId}:mode`, mode);
  } catch {
    // Without storage the researcher types the message again.
  }
}

function takePendingPrompt(projectId) {
  try {
    const key = `${PENDING_KEY}${projectId}`;
    const text = window.sessionStorage.getItem(key) || '';
    const mode = window.sessionStorage.getItem(`${key}:mode`) || 'spscheme';
    window.sessionStorage.removeItem(key);
    window.sessionStorage.removeItem(`${key}:mode`);
    return text ? { text, mode } : null;
  } catch {
    return null;
  }
}

const MODEL_WAIT_MS = 15000;

/** Whether the component is on screen now (React's test unmount in development comes back at once). */
export function useStillShown() {
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => { shown.current = false; };
  }, []);
  return shown;
}

/**
 * The researcher left the new-study screen before the first request went to the AI:
 * it is sent from here (or kept for the study's chat box when no model is ready).
 */
export function handOverFirstRun({ project, request, mode = 'spscheme', config = null, language = 'en' }) {
  return startFirstVersionInBackground({ project, request, mode, config, language, fallback: queueStudioAssistantPrompt });
}

/**
 * The wait for a first version as four stages with a tick each: which one is
 * running, what it is doing right now (the run's own live line) and how long
 * it has taken, so the wait reads as progress and not as a spinner.
 */
export function FirstRunStages({ stage, detail = '', seconds = 0 }) {
  const L = useL();
  const stages = [
    L('Reading your description', '读懂你的描述'),
    L('Writing the survey page', '写问卷页面'),
    L('The platform checks the page and has faults put right', '平台检查页面，有问题就让 AI 改'),
    L('Saving and opening the study', '保存，打开研究'),
  ];
  return (
    <Box data-testid="studio-first-run-stages" sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
      {stages.map((label, index) => {
        const done = index < stage;
        const active = index === stage;
        return (
          <Box key={label} data-testid={`studio-first-run-stage-${index}`} data-state={done ? 'done' : active ? 'active' : 'waiting'} sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
            <Box sx={{ width: 20, height: 24, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              {done && <CheckCircle sx={{ fontSize: 18, color: 'success.main' }} />}
              {active && <CircularProgress size={14} />}
              {!done && !active && <RadioButtonUnchecked sx={{ fontSize: 16, color: 'text.disabled' }} />}
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: active ? 700 : 400, color: done || active ? 'text.primary' : 'text.disabled', lineHeight: '24px' }}>
                {label}
              </Typography>
              {active && detail && (
                <Typography variant="caption" color="text.secondary" data-testid="studio-first-run-detail" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                  {detail}
                </Typography>
              )}
            </Box>
          </Box>
        );
      })}
      <Typography variant="caption" color="text.secondary" data-testid="studio-first-run-time">
        {L(`${seconds} s so far · usually half a minute to two minutes`, `已用 ${seconds} 秒 · 一般半分钟到两分钟`)}
      </Typography>
    </Box>
  );
}

/**
 * The new-study box after "Make it with AI": the built-in Assistant (same
 * session the study page shows later) writes the first version while the
 * researcher stays here. `onDone` opens the study: after the first answer,
 * at once when no model is available (the message waits in the chat box),
 * or when the researcher chooses to open it early (the run keeps going).
 * A study made from a template passes its `config`, the `mode` that fits it
 * (classic templates: 'agent') and its own `title`.
 */
export function StudioFirstRun({ project, request, onDone, config = null, mode = 'spscheme', title = '' }) {
  const L = useL();
  const { t, language } = useRegion();
  const assistant = useSurveyAssistant({
    currentProject: project,
    surveyConfig: config || project?.survey_config_draft || project?.survey_config || {},
    defaultMode: mode,
    onSurveyConfigChange: () => {},
  });
  const { apiKeyValid, credentialsChecked, handleSendMessage, loadingStatus, messages } = assistant;
  const started = useRef(false);
  const finished = useRef(false);
  // Leaving this screen before the request went out (another page, the classic editor)
  // must not lose it: it is sent from here instead.
  const shown = useStillShown();
  const leaving = useRef(null);
  leaving.current = { project, request, mode, config, language };
  useEffect(() => () => {
    setTimeout(() => {
      if (shown.current || started.current || finished.current) return;
      finished.current = true;
      handOverFirstRun(leaving.current);
    }, 0);
  }, [shown]);
  const [timedOut, setTimedOut] = useState(false);
  // The stage shown (it never goes back) and the seconds since this screen opened.
  const live = [...(messages || [])].reverse().find((item) => item?.role !== 'user')?.metadata?.live || null;
  const stageSeen = useRef(0);
  stageSeen.current = firstRunStage(loadingStatus, live, stageSeen.current);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const startedAt = Date.now();
    const clock = setInterval(() => setSeconds(Math.round((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(clock);
  }, []);
  const finish = (handOver = false) => {
    if (finished.current) return;
    finished.current = true;
    if (handOver) queueStudioAssistantPrompt(project.id, request, mode);
    onDone?.();
  };

  useEffect(() => {
    const timer = setTimeout(() => setTimedOut(true), MODEL_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (started.current || finished.current) return;
    if (apiKeyValid) {
      started.current = true;
      Promise.resolve(handleSendMessage?.({ message: request, assistantMode: mode }))
        .catch(() => null)
        .then(() => finish(false));
    } else if (credentialsChecked || timedOut) {
      // No model: open the study with the message in its chat box.
      finish(true);
    }
  });

  return (
    <Box data-testid="studio-first-run" sx={{ display: 'flex', flexDirection: 'column', gap: 1.25, py: 1 }}>
      <Typography sx={{ fontWeight: 700 }}>
        {title || L('The AI is writing the first version of your study…', 'AI 正在写研究的第一版…')}
      </Typography>
      <FirstRunStages
        stage={stageSeen.current}
        seconds={seconds}
        detail={liveProgressLine(live, language) || localizeLoadingStatus(loadingStatus, t)}
      />
      <Box>
        <Button size="small" onClick={() => finish(!started.current)}>
          {L('Open the study now (the AI keeps working)', '先打开研究（AI 会继续写）')}
        </Button>
      </Box>
    </Box>
  );
}

/**
 * The platform's built-in Assistant inside a Studio study: the same chat,
 * sessions, model choice and history as the classic editor's sidebar,
 * opening in SP-Scheme mode (Classic for classic studies). `onSaved` reloads the study after a saved change;
 * `onSaveConfig` stores a change the assistant made only locally (an undo).
 * `ask` ({ id, text }) is a message another card sends for the researcher
 * (the image library's "fit the page to my images"): a new id sends it once.
 * `draft` ({ id, text }) only fills the message box, for the researcher to
 * finish and send ("Change it" under how images are drawn).
 * `pointed` is what the researcher pointed at in the preview (labels over the
 * message box; sent with the next message, then cleared with `onPointedChange([])`).
 */
export default function StudioAssistant({ project, config, defaultMode = 'spscheme', onSaved, onSaveConfig, ask = null, draft = null, bare = false, card = false, pointed = EMPTY, onPointedChange = null, onModelAccount = null, othersPresent = false, commentsApi = null, onCommentsChange = null , onNotesState = null}) {
  const L = useL();
  const { language } = useRegion();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const walkFacts = useRef(null);
  walkFacts.current = (message) => walkFactsFor(project, config, message);
  // What the researcher pointed at for the message being sent (read once, by extraContext).
  const sendingPointed = useRef(null);
  // A round of notes handed to the AI in one go: on its way (sendingRound), and waiting for its result (roundRef).
  const sendingRound = useRef(false);
  const roundRef = useRef(null);
  const [lastRound, setLastRound] = useState(null);
  const pointedNow = useRef(pointed);
  pointedNow.current = pointed;
  // The researcher undid the AI's last change: the next message tells the AI, once.
  const undoneRef = useRef(false);
  const assistant = useSurveyAssistant({
    currentProject: project,
    surveyConfig: config,
    defaultMode,
    othersPresent,
    // Sent with each message: what the platform's walk-through found on the page as it is now,
    // and what the researcher pointed at in the preview for this message.
    extraContext: (message) => {
      const sent = sendingPointed.current;
      sendingPointed.current = null;
      // The message is on its way: the labels over the box have done their work (a comment handed to
      // the AI brings its own, and leaves the box's labels alone).
      if (sent?.length && sent === pointedNow.current) onPointedChange?.([]);
      const undone = undoneRef.current;
      undoneRef.current = false;
      const round = sendingRound.current;
      sendingRound.current = false;
      return { walkCheck: walkFacts.current?.(message) || null, ...(sent?.length ? { pointed: sent } : {}), ...(round ? { notesRound: true } : {}), ...(undone ? { undoneLastChange: true } : {}) };
    },
    onSurveyConfigChange: (next, meta = {}) => {
      if (meta?.persisted) onSaved?.();
      else if (next) onSaveConfig?.(next);
    },
    // "Undo this change": Studio saves the survey from before the change and shows it. The chat says
    // "restored and saved" only when the save went through (it used to say "in the editor only").
    // `replacesPage`: the page this undo takes back. The save goes through only while that page is
    // still the stored one, so an undo never lands on a page written after it.
    onSaveRestored: async (restored, { replacesPage = null } = {}) => {
      const result = await onSaveConfig?.(restored, { quiet: true, replacesPage });
      if (result?.success) undoneRef.current = true;
      return { ok: Boolean(result?.success), message: result?.error ? `⚠️ ${result.error}` : '' };
    },
  });
  // The latest answer says the researcher's model account refused (no credit, wrong key): the study
  // page says so too, so an empty study is not mistaken for a broken or classic one.
  const latestReply = [...(assistant.messages || [])].reverse().find((item) => item?.role !== 'user');
  const latestAccount = assistant.isLoading ? null : (latestReply?.metadata?.modelAccount || null);
  const accountKey = latestAccount ? `${latestReply.id}:${latestAccount.kind}` : '';
  const accountRef = useRef(latestAccount);
  accountRef.current = latestAccount;
  useEffect(() => {
    onModelAccount?.(accountRef.current);
  }, [accountKey, onModelAccount]);
  const pending = useRef(undefined);
  if (pending.current === undefined) pending.current = project?.id ? takePendingPrompt(project.id) : null;
  const cardRef = useRef(null);
  const askedId = useRef(null);
  if (ask?.id && ask.id !== askedId.current) {
    askedId.current = ask.id;
    pending.current = { text: ask.text, mode: defaultMode };
  }

  // A message typed on the new-study screen: send it once the model is ready,
  // or leave it in the box when no model is available.
  const { apiKeyValid, isLoading, handleSendMessage, setUserMessage } = assistant;
  const askId = ask?.id || null;
  useEffect(() => {
    const next = pending.current;
    if (!next?.text) return;
    if (!apiKeyValid) {
      setUserMessage?.(next.text);
      return;
    }
    if (isLoading) return;
    pending.current = null;
    handleSendMessage?.({ message: next.text, assistantMode: next.mode });
  }, [apiKeyValid, isLoading, handleSendMessage, setUserMessage, askId]);

  const draftId = draft?.id || null;
  const draftText = draft?.text || '';
  useEffect(() => {
    if (!draftId || !draftText) return;
    // Words the researcher already typed stay; the prepared text goes after them.
    setUserMessage?.((typed) => {
      const before = String(typed || '');
      if (!before.trim()) return draftText;
      return before.includes(draftText) ? before : `${before.trimEnd()}\n\n${draftText}`;
    });
    cardRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    // Typing continues at the end of the text.
    const box = cardRef.current?.querySelector?.('textarea');
    if (box) {
      box.focus();
      window.requestAnimationFrame?.(() => { try { box.setSelectionRange(box.value.length, box.value.length); } catch { /* not a text box */ } });
    }
  }, [draftId, draftText, setUserMessage]);

  // The two things the classic editor's assistant keeps in its title row: start
  // the conversation over, and the assistant's settings.
  const hasChat = (assistant.messages?.length || 0) > 0;
  const titleActions = (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25, flexShrink: 0, my: -0.5, mr: -0.5 }} data-testid="studio-assistant-actions">
      {hasChat && (
        <Tooltip title={L('Clear the conversation', '清空对话')}>
          <span>
            <IconButton
              size="small"
              onClick={() => setConfirmClear(true)}
              disabled={Boolean(assistant.isLoading)}
              aria-label={L('Clear the conversation', '清空对话')}
              data-testid="studio-assistant-clear"
            >
              <DeleteSweepOutlined fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
      )}
      <Tooltip title={L('Assistant settings', '助手设置')}>
        <IconButton
          size="small"
          onClick={() => setSettingsOpen(true)}
          aria-label={L('Assistant settings', '助手设置')}
          data-testid="studio-assistant-settings"
        >
          <SettingsOutlined fontSize="small" />
        </IconButton>
      </Tooltip>
    </Box>
  );
  // A message sent while things are pointed at takes them along: one line under the words (so the
  // conversation shows what "this" was) and the things themselves for the platform to find in the code.
  const sendWithPointed = async (override) => {
    // The send button hands over its click event, not a message.
    const given = override && typeof override === 'object' && !override.nativeEvent && !override.target ? override : {};
    const list = pointedNow.current || [];
    const typed = String(given.message != null ? given.message : assistant.userMessage || '').trim();
    if (!list.length || !typed) return assistant.handleSendMessage?.(given);
    sendingPointed.current = list;
    try {
      return await assistant.handleSendMessage?.({ ...given, message: messageWithPointed(typed, list, language) });
    } finally {
      sendingPointed.current = null;
    }
  };
  // "Ask AI to fix": the comment goes to the AI as a message pointing at the same things, then it is closed.
  const handToAi = async (comment) => {
    const targets = Array.isArray(comment.targets) ? comment.targets : [];
    assistant.handleResolveComment?.(comment.id, 'ai');
    sendingPointed.current = targets.length ? targets : null;
    try {
      await assistant.handleSendMessage?.({ message: targets.length ? messageWithPointed(comment.text, targets, language) : comment.text, keepTyped: true });
    } finally {
      sendingPointed.current = null;
    }
  };
  // "Hand all to the AI": every open note in one message, one run. What became of each note is read
  // from the platform's own facts about the page write when the run ends (below), never from the reply.
  const handAllToAi = async (list) => {
    const round = takeRound(list);
    if (!round.withTarget.length && !round.rest.length) return;
    const targets = round.withTarget.map((note) => note.targets[0]);
    roundRef.current = { ...round, replies: (assistant.messages || []).filter((item) => item?.role !== 'user').length, started: false };
    setLastRound(null);
    sendingPointed.current = targets.length ? targets : null;
    sendingRound.current = true;
    try {
      await assistant.handleSendMessage?.({ message: roundMessage(round, language), keepTyped: true });
    } finally {
      sendingPointed.current = null;
      sendingRound.current = false;
    }
  };
  const roundLoading = Boolean(assistant.isLoading);
  const roundMessages = assistant.messages;
  const resolveComment = assistant.handleResolveComment;
  useEffect(() => {
    const round = roundRef.current;
    if (!round) return;
    if (roundLoading) { round.started = true; return; }
    if (!round.started) return;
    // The run is over: its reply is the newest message that is not the researcher's.
    const replies = (roundMessages || []).filter((item) => item?.role !== 'user');
    if (replies.length <= round.replies) return;
    roundRef.current = null;
    const reply = replies[replies.length - 1];
    const items = roundOutcome(round, pageWriteFacts(reply?.tools || reply?.metadata?.tools || []));
    items.filter((item) => item.done).forEach((item) => resolveComment?.(item.id, 'ai'));
    setLastRound({ at: Date.now(), items, left: round.left });
  }, [roundLoading, roundMessages, resolveComment]);
  const pointedChips = pointed.length ? (
    <Box
      data-testid="studio-pointed"
      sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.5, px: 1.25, pt: 1 }}
    >
      <Typography variant="caption" color="text.secondary" sx={{ mr: 0.25 }}>{L('Pointing at', '指着')}</Typography>
      {pointed.map((target, index) => (
        <Chip
          key={`${index}-${target.path || ''}-${target.text || ''}`}
          size="small"
          icon={<AdsClick sx={{ fontSize: 14 }} />}
          label={`${pointed.length > 1 ? `${pointedMark(index)} ` : ''}${pointedLabel(target, language)}`}
          onDelete={() => onPointedChange?.(pointed.filter((_, i) => i !== index))}
          sx={{ maxWidth: '100%', bgcolor: 'rgba(229,55,43,.08)', '& .MuiChip-icon': { color: '#E5372B' } }}
          data-testid="studio-pointed-chip"
        />
      ))}
    </Box>
  ) : null;
  // Comments live in their own place on the study screen (StudioComments), not in the chat: the
  // chat's conversation only keeps them, and hands the study screen what it needs to show and act.
  const comments = assistant.comments || EMPTY;
  useEffect(() => { onCommentsChange?.(comments); }, [comments, onCommentsChange]);
  // For the notes panel: whether the AI is at work (a round cannot be handed over then) and what became of the last round.
  useEffect(() => { onNotesState?.({ busy: roundLoading, lastRound }); }, [roundLoading, lastRound, onNotesState]);
  if (commentsApi) {
    commentsApi.current = {
      add: (text, targets, options) => assistant.handleAddComment?.(text, targets, options),
      resolve: (id) => assistant.handleResolveComment?.(id, 'resolved'),
      handToAi,
      handAllToAi,
    };
  }
  const chat = (
    <ChatAssistant
      variant="content"
      fillHeight
      {...chatPropsFromAssistant(assistant)}
      onSendMessage={sendWithPointed}
      composerTop={pointedChips}
      settingsOpen={settingsOpen}
      onSettingsOpenChange={setSettingsOpen}
    />
  );
  const clearDialog = (
    <ConfirmDialog
      open={confirmClear}
      title={L('Clear the conversation?', '清空对话？')}
      message={L(
        'The messages of this study are removed and the assistant starts fresh. The survey itself does not change.',
        '这个研究的对话记录会被清掉，助手从头开始。问卷本身不会变。',
      )}
      confirmLabel={L('Clear', '清空')}
      cancelLabel={L('Cancel', '取消')}
      confirmColor="error"
      onConfirm={() => { setConfirmClear(false); assistant.handleClearHistory?.(); }}
      onCancel={() => setConfirmClear(false)}
    />
  );

  if (bare) {
    // A panel of the study screen: the chat fills the height it is given.
    return (
      <Box
        ref={cardRef}
        data-testid="studio-assistant"
        sx={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          bgcolor: 'background.paper',
          // As a tab (phone) the chat is a card of its own, like on the try page.
          ...(card ? { border: '1px solid', borderColor: 'divider', borderRadius: '14px', overflow: 'hidden' } : {}),
        }}
      >
        {card ? (
          <Box sx={chatHeaderSx}>
            <AutoAwesome color="primary" fontSize="small" />
            <Typography sx={{ fontWeight: 700, flex: 1, minWidth: 0 }} noWrap>{L('AI assistant', 'AI 助手')}</Typography>
            {titleActions}
          </Box>
        ) : (
          <StudioPanelHeader icon={<AutoAwesome />} title={L('AI assistant', 'AI 助手')}>{titleActions}</StudioPanelHeader>
        )}
        <Box sx={{ flex: 1, minHeight: { xs: 480, lg: 0 }, display: 'flex', flexDirection: 'column' }}>
          {chat}
        </Box>
        {clearDialog}
      </Box>
    );
  }

  return (
    <Box ref={cardRef}>
    <StudioCard
      data-testid="studio-assistant"
      action={titleActions}
      title={(
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
          <AutoAwesome color="primary" sx={{ fontSize: 20 }} />
          {L('AI assistant', 'AI 助手')}
        </Box>
      )}
    >
      <Box sx={{ height: { xs: 520, lg: 600 }, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        {chat}
      </Box>
    </StudioCard>
    {clearDialog}
    </Box>
  );
}
