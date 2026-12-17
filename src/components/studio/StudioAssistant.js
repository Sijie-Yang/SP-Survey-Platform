import React, { useEffect, useRef, useState } from 'react';
import { Box, Button, IconButton, LinearProgress, Tooltip, Typography } from '@mui/material';
import { AutoAwesome, DeleteSweepOutlined, SettingsOutlined } from '@mui/icons-material';
import ChatAssistant from '../admin/ChatAssistant';
import ConfirmDialog from '../layout/ConfirmDialog';
import useSurveyAssistant, { chatPropsFromAssistant } from '../../hooks/useSurveyAssistant';
import { chatHeaderSx } from '../../lib/chatLook';
import { localizeLoadingStatus } from '../../lib/assistantStatus';
import { useRegion } from '../../contexts/RegionContext';
import { StudioCard, useL } from './studioUi';
import { walkFactsFor } from './StudioWalkCheck';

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
  const { t } = useRegion();
  const assistant = useSurveyAssistant({
    currentProject: project,
    surveyConfig: config || project?.survey_config_draft || project?.survey_config || {},
    defaultMode: mode,
    onSurveyConfigChange: () => {},
  });
  const { apiKeyValid, credentialsChecked, handleSendMessage, loadingStatus } = assistant;
  const started = useRef(false);
  const finished = useRef(false);
  const [timedOut, setTimedOut] = useState(false);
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
      <LinearProgress />
      <Typography variant="body2" color="text.secondary">
        {localizeLoadingStatus(loadingStatus, t) || L('This usually takes one to three minutes. The study opens when it is ready.', '一般需要一到三分钟，写好后会自动打开研究。')}
      </Typography>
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
 */
export default function StudioAssistant({ project, config, defaultMode = 'spscheme', onSaved, onSaveConfig, ask = null, draft = null, bare = false, card = false }) {
  const L = useL();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const walkFacts = useRef(null);
  walkFacts.current = () => walkFactsFor(project, config);
  const assistant = useSurveyAssistant({
    currentProject: project,
    surveyConfig: config,
    defaultMode,
    // Sent with each message: what the platform's walk-through found on the page as it is now.
    extraContext: () => ({ walkCheck: walkFacts.current?.() || null }),
    onSurveyConfigChange: (next, meta = {}) => {
      if (meta?.persisted) onSaved?.();
      else if (next) onSaveConfig?.(next);
    },
  });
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
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25, flexShrink: 0, my: -0.5, mr: -0.5 }}>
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
  const chat = (
    <ChatAssistant
      variant="content"
      fillHeight
      {...chatPropsFromAssistant(assistant)}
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
        <Box sx={chatHeaderSx}>
          <AutoAwesome color="primary" fontSize="small" />
          <Typography sx={{ fontWeight: 700, flex: 1, minWidth: 0 }} noWrap>{L('AI assistant', 'AI 助手')}</Typography>
          {titleActions}
        </Box>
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
