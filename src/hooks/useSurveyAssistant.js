import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { isChineseLanguage, uiPair } from '../lib/uiLanguages';
import { getConversationHistory } from '../lib/conversationHistory';
import { getWorkingMemory } from '../lib/workingMemory';
import { getSessionLearning } from '../lib/sessionLearning';
import { sendChatMessage, validateChatApiKey, triggerMultiAgentReviewStream } from '../lib/chatApi';
import { postProcessAiConfig } from '../lib/designProtocol';
import { withoutSiteHtml } from '../lib/spSite';
import { runSurveyQualityChecks } from '../lib/surveyQualityChecks';
import { addStudyComment, resolveStudyComment, answerAiRunApproval, applyAgentReview, archiveAiSession, estimateAgentReview, cancelAiRun, discardAiInbox, listAiInbox, listAiRunApprovals, steerAiSession, switchSpSchemeEditor } from '../lib/agentApi';
import { loadSurveyConfigForProject } from '../lib/projectManager';
import { buildAssistantModelOptions, clearPendingRun, clearSessionId, clearUndoSnapshot, credentialConfigured, hasAppliedSurveyChange, savedResultsAnalysis, studyChangedByRun, studyCopiedByRun, isPlatformMode as detectPlatformMode, isStaleAssistantRequest, latestRunStatus, loadingStatusFromEvents, parseRoute, readPendingRun, readSessionId, readStoredRoute, shouldReplaceAssistantTranscript, readUndoSnapshot, resolveAssistantRoute, sendBlockReason, writePendingRun, writeSessionId, writeStoredRoute, writeUndoSnapshot, undoBlockedByNewerEdits, pageOfSignature, summarizeDraftDiff } from './surveyAssistantUtils';
import { classifyUserIntent, initialLoadingStatus, shouldPrepareWrite } from './taskIntent';
import { RegionContext } from '../contexts/RegionContext';
import { DEFAULT_REVIEW_SETTINGS, cacheReviewSettings, normalizeClientReviewOptions, normalizeReviewSettings, readCachedReviewSettings, reviewDefaultMessage, reviewOptionsFromSettings } from '../lib/reviewMode';
import { modelAccountProblem, modelAccountText } from '../lib/modelAccountError';
import { useOptionalAuth } from '../contexts/AuthContext';
import { activeRunIn, othersRunStatus, runSenderName } from '../lib/sharedChat';
function loadProjectFlag(projectId, key, fallback) {
  if (!projectId || typeof window === 'undefined') return fallback;
  const stored = window.localStorage.getItem(`${key}_${projectId}`);
  if (stored === null) return fallback;
  return stored === 'true';
}
function loadProjectString(projectId, key, fallback) {
  if (!projectId || typeof window === 'undefined') return fallback;
  return window.localStorage.getItem(`${key}_${projectId}`) || fallback;
}
function loadProjectNumber(projectId, key, fallback) {
  if (!projectId || typeof window === 'undefined') return fallback;
  const stored = window.localStorage.getItem(`${key}_${projectId}`);
  return stored ? parseInt(stored, 10) : fallback;
}
// Two modes: SP-Scheme (writes the study page) and Classic ('agent': question by question).
// Older stored modes (generate / adjust / question / review) open as Classic.
const ASSISTANT_MODES = new Set(['agent', 'spscheme']);
function normalizeAssistantMode(value, fallback = 'agent') {
  if (ASSISTANT_MODES.has(value)) return value;
  return ASSISTANT_MODES.has(fallback) ? fallback : 'agent';
}
/** SP-Scheme studies (a page, or Studio) default to SP-Scheme; classic surveys to Classic. */
export function defaultAssistantMode(surveyConfig, preferred = null) {
  if (preferred && ASSISTANT_MODES.has(preferred)) return preferred;
  return surveyConfig?.spSite?.html ? 'spscheme' : 'agent';
}
/**
 * The mode the Assistant works in for this study. Classic changes a survey question by question, so it
 * cannot work on a study that is one AI page (switching to Classic turns the page into questions first).
 * When the study is a page again some other way (an earlier version was restored, a page was imported),
 * the Assistant works in SP-Scheme mode.
 */
export function modeForStudy(mode, surveyConfig, platformMode = true) {
  return platformMode && mode === 'agent' && surveyConfig?.spSite?.html ? 'spscheme' : mode;
}
export default function useSurveyAssistant({
  currentProject,
  surveyConfig,
  onSurveyConfigChange,
  enabled = true,
  editorSelection = null,
  editorSelectionSourceRef = null,
  hasUnsavedChanges = false,
  lastSavedConfig = null,
  onPrepareWrite = null,
  // For a host with no editor of its own (Studio): saves the survey an undo restores and shows it.
  // Answers { ok, message? }.
  onSaveRestored = null,
  defaultMode = null,
  extraContext = null,
  // Someone else is on this study now (the presence circles): the shared conversation is
  // watched, so their messages, the AI's work on them and their queued messages show here too.
  othersPresent = false
} = {}) {
  const platformMode = detectPlatformMode();
  const currentUserId = useOptionalAuth()?.user?.id || null;
  const language = useContext(RegionContext)?.language || 'en';
  const projectId = currentProject?.id || null;
  const [openaiApiKey, setOpenaiApiKey] = useState(() => platformMode ? '' : typeof window !== 'undefined' ? window.localStorage.getItem('openaiApiKey') || '' : '');
  const [apiKeyValid, setApiKeyValid] = useState(() => platformMode ? false : typeof window !== 'undefined' && window.localStorage.getItem('apiKeyValid') === 'true');
  const [credentialHint, setCredentialHint] = useState('');
  // True once the platform said whether a model is available (platform mode).
  const [credentialsChecked, setCredentialsChecked] = useState(false);
  const [assistantDirectory, setAssistantDirectory] = useState([]);
  const [selectedRoute, setSelectedRoute] = useState('');
  const [selectedEffort, setSelectedEffort] = useState('');
  // The mode the researcher picked (or the study opened in); the mode in use follows the study, see modeForStudy.
  const [pickedMode, setAssistantMode] = useState(() => normalizeAssistantMode(loadProjectString(projectId, 'assistantMode', ''), defaultAssistantMode(surveyConfig, defaultMode)));
  // Right after "switch to Classic" the page that was left can still be here for a moment (the host reads
  // the study again): until the study arrives without it, the picked mode stands.
  const [leavingPage, setLeavingPage] = useState(false);
  const assistantMode = leavingPage ? pickedMode : modeForStudy(pickedMode, surveyConfig, platformMode);
  const [aiSessionId, setAiSessionId] = useState(() => readSessionId(typeof window !== 'undefined' ? window.sessionStorage : null, projectId));
  const [activeRunId, setActiveRunId] = useState(() => readPendingRun(typeof window !== 'undefined' ? window.sessionStorage : null, projectId)?.runId || '');
  const [pendingApproval, setPendingApproval] = useState(null);
  // The tool of a question the researcher just answered "not now" to (read when the run ends).
  const declinedApprovalRef = useRef(null);
  const [userMessage, setUserMessage] = useState('');
  const [steerTarget, setSteerTarget] = useState('next-step');
  // A mode switch that changes the study (page <-> classic) waits for the researcher's answer.
  const [modeSwitch, setModeSwitch] = useState(null);
  const [writeConflict, setWriteConflict] = useState(null);
  const [inboxItems, setInboxItems] = useState([]);
  // A run another person on the study started, followed here: { id, userId, name }.
  const [followedRun, setFollowedRun] = useState(null);
  // Comments on the study still open (shared with everyone on it; kept in its conversation).
  const [comments, setComments] = useState([]);
  // True while this page's own message is out (its own wait reads the run; the watcher stays out).
  const sendingRef = useRef(false);
  const [runDiffs, setRunDiffs] = useState({});
  const [aiUndoAvailable, setAiUndoAvailable] = useState(false);
  // The run whose change the undo takes back: only that run's card offers "Undo this change".
  const [aiUndoRunId, setAiUndoRunId] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState('');
  const [conversationMessages, setConversationMessages] = useState([]);
  const [recommendations, setRecommendations] = useState([]);
  const [contextEnabled, setContextEnabled] = useState(() => loadProjectFlag(projectId, 'contextEnabled', true));
  const [multiAgentReviewEnabled, setMultiAgentReviewEnabled] = useState(() => loadProjectFlag(projectId, 'multiAgentReviewEnabled', false));
  const [reviewMode, setReviewMode] = useState(() => loadProjectString(projectId, 'reviewMode', '1v1'));
  const [maxReviewRounds, setMaxReviewRounds] = useState(() => loadProjectNumber(projectId, 'maxReviewRounds', 3));
  const [customPrompts, setCustomPrompts] = useState(null);
  const [reviewSettings, setReviewSettings] = useState(() => readCachedReviewSettings(null) || {
    ...DEFAULT_REVIEW_SETTINGS
  });
  const [reviewOptions, setReviewOptionsState] = useState(() => reviewOptionsFromSettings(reviewSettings));
  const reviewUserIdRef = useRef(null);
  const reviewSettingsRef = useRef(reviewSettings);
  reviewSettingsRef.current = reviewSettings;
  const [reviewEstimate, setReviewEstimate] = useState(null);
  const [reviewApplying, setReviewApplying] = useState('');
  const conversationHistoryRef = useRef(null);
  const workingMemoryRef = useRef(null);
  const sessionLearningRef = useRef(null);
  const chatEndRef = useRef(null);
  const aiUndoSnapshotRef = useRef(null);
  const isLoadingProjectSettings = useRef(false);
  const lastStatusRef = useRef(null);
  const projectIdRef = useRef(projectId);
  const generationRef = useRef(0);
  const surveyConfigRef = useRef(surveyConfig);
  const defaultModeRef = useRef(defaultMode);
  defaultModeRef.current = defaultMode;
  const onChangeRef = useRef(onSurveyConfigChange);
  const enabledRef = useRef(enabled);
  const handleAssistantModeChange = useCallback(value => {
    const nextMode = normalizeAssistantMode(value);
    setAssistantMode(nextMode);
    if (typeof window !== 'undefined' && projectIdRef.current) {
      window.localStorage.setItem(`assistantMode_${projectIdRef.current}`, nextMode);
    }
  }, []);
  if (projectIdRef.current !== projectId || enabledRef.current !== enabled) {
    if (projectIdRef.current !== projectId || !enabled) {
      generationRef.current += 1;
    }
    projectIdRef.current = projectId;
    enabledRef.current = enabled;
  }
  useEffect(() => {
    surveyConfigRef.current = surveyConfig;
  }, [surveyConfig]);
  const studyHasPage = Boolean(surveyConfig?.spSite?.html);
  useEffect(() => {
    if (!studyHasPage) setLeavingPage(false);
  }, [studyHasPage, projectId]);
  useEffect(() => {
    onChangeRef.current = onSurveyConfigChange;
  }, [onSurveyConfigChange]);
  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);
  const applyResolvedRoute = useCallback((status, nextProjectId) => {
    const stored = readStoredRoute(typeof window !== 'undefined' ? window.sessionStorage : null, nextProjectId);
    const resolved = resolveAssistantRoute({
      directory: status?.directory || lastStatusRef.current?.directory,
      status: status || lastStatusRef.current,
      storedRoute: stored.route,
      storedEffort: stored.effort,
      language
    });
    if (status?.directory) setAssistantDirectory(status.directory);
    setSelectedRoute(resolved.route);
    setSelectedEffort(resolved.effort);
    return resolved;
  }, [language]);
  const applyCredentialStatus = useCallback(status => {
    if (!status) return;
    lastStatusRef.current = status;
    setCredentialsChecked(true);
    if (status.settings) {
      const nextReview = normalizeReviewSettings(status.settings.review_settings);
      reviewUserIdRef.current = status.settings.user_id || null;
      cacheReviewSettings(reviewUserIdRef.current, nextReview);
      setReviewSettings(nextReview);
      setReviewOptionsState(reviewOptionsFromSettings(nextReview));
    }
    const configured = credentialConfigured(status);
    if (configured) {
      setApiKeyValid(true);
      setCredentialHint(status.openai?.hint || status.defaultRoute?.provider || '');
      setOpenaiApiKey('');
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem('openaiApiKey');
        window.localStorage.removeItem('apiKeyValid');
      }
    } else {
      setApiKeyValid(false);
      setCredentialHint('');
    }
    applyResolvedRoute(status, projectIdRef.current);
  }, [applyResolvedRoute]);
  useEffect(() => {
    if (platformMode || !enabled) return undefined;
    if (openaiApiKey && typeof window !== 'undefined') {
      window.localStorage.setItem('openaiApiKey', openaiApiKey);
    }
    return undefined;
  }, [openaiApiKey, platformMode, enabled]);
  useEffect(() => {
    if (platformMode || !enabled) return undefined;
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('apiKeyValid', apiKeyValid.toString());
    }
    return undefined;
  }, [apiKeyValid, platformMode, enabled]);
  useEffect(() => {
    if (!enabled || !platformMode) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const {
          getCredentialStatus
        } = await import('../lib/agentApi');
        const status = await getCredentialStatus();
        if (cancelled || !enabledRef.current) return;
        // No answer is an answer too: the panel stops waiting and says what to do.
        if (!status) { setCredentialsChecked(true); return; }
        applyCredentialStatus(status);
      } catch (err) {
        console.warn('Credential status check failed:', err);
        if (!cancelled) setCredentialsChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, platformMode, projectId, applyCredentialStatus]);
  useEffect(() => {
    setIsLoading(false);
    setLoadingStatus('');
    setUserMessage('');
    sendingRef.current = false;
    setFollowedRun(null);
    setInboxItems([]);
    setComments([]);
    if (!enabled) {
      setAiSessionId('');
      aiUndoSnapshotRef.current = null;
      setAiUndoAvailable(false);
      setAiUndoRunId(null);
      setSelectedRoute('');
      setSelectedEffort('');
      return;
    }
    const storage = typeof window !== 'undefined' ? window.sessionStorage : null;
    setAiSessionId(readSessionId(storage, projectId));
    setActiveRunId(readPendingRun(storage, projectId)?.runId || '');
    const undo = readUndoSnapshot(storage, projectId);
    aiUndoSnapshotRef.current = undo;
    setAiUndoAvailable(Boolean(undo));
    setAiUndoRunId(undo?.runId || null);
    applyResolvedRoute(lastStatusRef.current, projectId);
  }, [enabled, projectId, applyResolvedRoute]);
  useEffect(() => {
    if (!enabled || !platformMode || !projectId || typeof window === 'undefined') return undefined;
    const storage = window.sessionStorage;
    const pending = readPendingRun(storage, projectId);
    let cancelled = false;
    let timer = null;
    let recoveringRun = pending?.status === 'running' || pending?.status === 'queued';
    const startedAt = Number(pending?.startedAt) || Date.now();
    const maxWaitMs = 20 * 60 * 1000;
    if (pending?.status === 'running' || pending?.status === 'queued') {
      setIsLoading(true);
      setLoadingStatus(pending?.status === 'queued' ? 'Queued…' : 'Continuing survey generation…');
    }
    const check = async () => {
      try {
        const {
          getAiSession,
          listAiSessions
        } = await import('../lib/agentApi');
        const storedSessionId = readSessionId(storage, projectId);
        let sessionId = pending?.sessionId || storedSessionId;
        if (!sessionId) {
          const listed = await listAiSessions(projectId);
          sessionId = listed?.sessions?.[0]?.id || '';
        }
        if (!sessionId) {
          if (pending?.status !== 'running') {
            if (pending) {
              clearPendingRun(storage, projectId);
              setIsLoading(false);
              setLoadingStatus('');
            }
            return;
          }
          if (!cancelled && Date.now() - startedAt < maxWaitMs) {
            timer = setTimeout(check, 1500);
          }
          return;
        }
        const detail = await getAiSession(sessionId);
        if (cancelled) return;
        // A conversation the user cleared (here or in another tab) stays cleared.
        if (detail?.session?.status === 'archived') {
          if (readSessionId(storage, projectId) === sessionId) clearSessionId(storage, projectId);
          if (pending?.sessionId === sessionId) clearPendingRun(storage, projectId);
          setAiSessionId(current => current === sessionId ? '' : current);
          if (pending) {
            setIsLoading(false);
            setLoadingStatus('');
          }
          return;
        }
        // The mode is the researcher's own choice for this study: restoring the
        // conversation (here or in the other editor) never switches it.
        if (sessionId !== storedSessionId) {
          writeSessionId(storage, projectId, sessionId);
          setAiSessionId(sessionId);
        }
        if (Array.isArray(detail?.messages) && shouldReplaceAssistantTranscript(conversationHistoryRef.current?.getAllMessages?.() || [], detail.messages)) {
          const restored = conversationHistoryRef.current?.replaceMessages ? conversationHistoryRef.current.replaceMessages(detail.messages) : detail.messages;
          setConversationMessages(restored);
        }
        if (Array.isArray(detail?.comments)) setComments(detail.comments);
        const runEvents = pending?.runId ? (detail?.events || []).filter(event => !event.run_id || event.run_id === pending.runId) : detail?.events;
        const runRecord = pending?.runId ? detail?.runs?.find?.(run => run.id === pending.runId) : detail?.run;
        const status = runRecord?.status || latestRunStatus(runEvents);
        if (status === 'awaiting_approval' && Date.now() - startedAt < maxWaitMs) {
          recoveringRun = true;
          const approvalResult = await listAiRunApprovals(runRecord?.id || pending?.runId);
          if (cancelled) return;
          setPendingApproval(approvalResult?.approvals?.[0] || null);
          writePendingRun(storage, projectId, {
            status: 'running',
            startedAt,
            sessionId,
            runId: runRecord?.id || pending?.runId
          });
          setIsLoading(true);
          setLoadingStatus('Waiting for your approval…');
          timer = setTimeout(check, 1500);
          return;
        }
        if ((status === 'queued' || status === 'running' || !status && (pending?.status === 'running' || pending?.status === 'queued')) && Date.now() - startedAt < maxWaitMs) {
          recoveringRun = true;
          writePendingRun(storage, projectId, {
            status: 'running',
            startedAt,
            sessionId,
            runId: pending?.runId
          });
          setIsLoading(true);
          const live = loadingStatusFromEvents(runEvents);
          setLoadingStatus(live && !/Working on your request|Looking up the current settings|Thinking/.test(live) ? live : 'Continuing survey generation…');
          timer = setTimeout(check, 1500);
          return;
        }
        if ((status === 'queued' || status === 'running') && pending?.runId) {
          await cancelAiRun(pending.runId).catch(() => null);
        }
        if (pending && status === 'completed' && savedResultsAnalysis(runEvents, pending?.runId)) {
          window.dispatchEvent(new CustomEvent('sp-results-analysis-saved', { detail: { projectId, runId: pending?.runId } }));
        }
        if (pending && status === 'completed' && studyChangedByRun(runEvents, pending?.runId)) {
          window.dispatchEvent(new CustomEvent('sp-study-changed', { detail: { projectId, runId: pending?.runId } }));
        }
        if (pending && status === 'completed' && studyCopiedByRun(runEvents, pending?.runId)) {
          window.dispatchEvent(new CustomEvent('sp-studies-changed', { detail: { projectId, runId: pending?.runId } }));
        }
        if (pending && status === 'completed' && hasAppliedSurveyChange(runEvents)) {
          window.dispatchEvent(new CustomEvent('sp-agent-run-complete', {
            detail: {
              projectId,
              sessionId,
              runId: pending?.runId
            }
          }));
        }
        clearPendingRun(storage, projectId);
        if (pending?.runId) setActiveRunId('');
        if (recoveringRun) {
          setIsLoading(false);
          setLoadingStatus('');
        }
      } catch (error) {
        if (!cancelled && (pending || recoveringRun) && Date.now() - startedAt < maxWaitMs) {
          timer = setTimeout(check, 2000);
        } else if (!cancelled && (pending || recoveringRun)) {
          clearPendingRun(storage, projectId);
          setIsLoading(false);
          setLoadingStatus('');
        }
      }
    };
    check();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [enabled, platformMode, projectId, handleAssistantModeChange]);
  // The shared conversation, watched while someone else is on the study (or one of their runs, or a
  // message of this person queued behind one, is still going). One light read every few seconds:
  // the transcript is read again only when something was added.
  const aiSessionIdRef = useRef(aiSessionId);
  aiSessionIdRef.current = aiSessionId;
  const mineQueued = Boolean(currentUserId) && inboxItems.some(item => item?.user_id === currentUserId && item?.target === 'after-run');
  const watching = Boolean(othersPresent || mineQueued || followedRun);
  useEffect(() => {
    if (!enabled || !platformMode || !projectId || !currentUserId || !watching || typeof window === 'undefined') return undefined;
    const storage = window.sessionStorage;
    let stopped = false;
    let timer = null;
    let cursor = 0;
    let following = null;
    const tick = async () => {
      if (stopped) return;
      let delay = 6000;
      try {
        if (!sendingRef.current && !readPendingRun(storage, projectId)) {
          const { getAiSession, listAiSessions } = await import('../lib/agentApi');
          let sessionId = aiSessionIdRef.current;
          if (!sessionId) {
            const listed = await listAiSessions(projectId);
            sessionId = listed?.sessions?.[0]?.id || '';
            if (sessionId && !stopped) {
              writeSessionId(storage, projectId, sessionId);
              setAiSessionId(sessionId);
            }
          }
          if (sessionId && !stopped) {
            const detail = await getAiSession(sessionId, cursor, { light: true });
            if (stopped) return;
            if (detail?.session?.status === 'archived') {
              clearSessionId(storage, projectId);
              setAiSessionId('');
              cursor = 0;
            } else if (detail?.success) {
              if (Array.isArray(detail.messages) && conversationHistoryRef.current?.replaceMessages) {
                setConversationMessages(conversationHistoryRef.current.replaceMessages(detail.messages));
              }
              if (Array.isArray(detail.comments)) setComments(detail.comments);
              cursor = Number(detail.nextCursor) || cursor;
              if (Array.isArray(detail.inbox)) setInboxItems(detail.inbox);
              const active = activeRunIn(detail.runs);
              if (active) {
                const mine = active.user_id === currentUserId;
                const name = mine ? '' : runSenderName(conversationHistoryRef.current?.getAllMessages?.() || [], active.id);
                following = active.id;
                setFollowedRun({ id: active.id, userId: active.user_id || '', name });
                setActiveRunId(active.id);
                setIsLoading(true);
                setLoadingStatus(mine
                  ? (active.status === 'awaiting_approval' ? 'Waiting for your approval…' : 'Continuing survey generation…')
                  : othersRunStatus(name, (en, zh) => uiPair(language, en, zh)));
                if (mine && active.status === 'awaiting_approval') {
                  const approvals = await listAiRunApprovals(active.id).catch(() => null);
                  if (!stopped) setPendingApproval(approvals?.approvals?.[0] || null);
                }
                delay = 2500;
              } else if (following) {
                // The run ended (whoever's it was): the study may have changed, read it again.
                window.dispatchEvent(new CustomEvent('sp-study-changed', { detail: { projectId, runId: following } }));
                window.dispatchEvent(new CustomEvent('sp-agent-run-complete', { detail: { projectId, sessionId, runId: following } }));
                following = null;
                setFollowedRun(null);
                setActiveRunId('');
                setIsLoading(false);
                setLoadingStatus('');
                setPendingApproval(null);
                // The next queued message may start right away.
                delay = 1500;
              }
              if ((detail.inbox || []).some(item => item.user_id === currentUserId)) delay = Math.min(delay, 2500);
            }
          }
        }
      } catch {
        delay = 8000;
      }
      if (!stopped) timer = setTimeout(tick, delay);
    };
    tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      // Nobody else is here any more: a run followed from here is not shown as going on.
      if (following) {
        setFollowedRun(null);
        setActiveRunId('');
        setIsLoading(false);
        setLoadingStatus('');
      }
    };
  }, [enabled, platformMode, projectId, currentUserId, watching, language]);
  useEffect(() => {
    if (!enabled || !projectId) return undefined;
    isLoadingProjectSettings.current = true;
    setContextEnabled(loadProjectFlag(projectId, 'contextEnabled', true));
    setMultiAgentReviewEnabled(loadProjectFlag(projectId, 'multiAgentReviewEnabled', false));
    setReviewMode(loadProjectString(projectId, 'reviewMode', '1v1'));
    setMaxReviewRounds(loadProjectNumber(projectId, 'maxReviewRounds', 3));
    const storedMode = loadProjectString(projectId, 'assistantMode', '');
    const openingMode = normalizeAssistantMode(storedMode, defaultAssistantMode(surveyConfigRef.current, defaultModeRef.current));
    setAssistantMode(openingMode);
    setLeavingPage(false);
    // Remember the opening mode, so the other editor opens this study in the same mode.
    if (!storedMode && typeof window !== 'undefined') window.localStorage.setItem(`assistantMode_${projectId}`, openingMode);
    setReviewOptionsState(reviewOptionsFromSettings(reviewSettingsRef.current));
    const timer = setTimeout(() => {
      isLoadingProjectSettings.current = false;
    }, 100);
    return () => clearTimeout(timer);
  }, [enabled, projectId]);
  useEffect(() => {
    if (!enabled || !projectId || isLoadingProjectSettings.current) return;
    window.localStorage.setItem(`contextEnabled_${projectId}`, contextEnabled.toString());
  }, [enabled, contextEnabled, projectId]);
  useEffect(() => {
    if (!enabled || !projectId || isLoadingProjectSettings.current) return;
    window.localStorage.setItem(`multiAgentReviewEnabled_${projectId}`, multiAgentReviewEnabled.toString());
  }, [enabled, multiAgentReviewEnabled, projectId]);
  useEffect(() => {
    if (!enabled || !projectId || isLoadingProjectSettings.current) return;
    window.localStorage.setItem(`reviewMode_${projectId}`, reviewMode);
  }, [enabled, reviewMode, projectId]);
  useEffect(() => {
    if (!enabled || !projectId || isLoadingProjectSettings.current) return;
    window.localStorage.setItem(`maxReviewRounds_${projectId}`, maxReviewRounds.toString());
  }, [enabled, maxReviewRounds, projectId]);
  useEffect(() => {
    if (!enabled || !projectId || isLoadingProjectSettings.current) return;
    // The researcher's own pick is what is remembered; the mode in use is worked out from it and the study (modeForStudy).
    window.localStorage.setItem(`assistantMode_${projectId}`, pickedMode);
  }, [pickedMode, enabled, projectId]);
  useEffect(() => {
    if (!enabled || !projectId) {
      conversationHistoryRef.current = null;
      workingMemoryRef.current = null;
      sessionLearningRef.current = null;
      setConversationMessages([]);
      setRecommendations([]);
      return undefined;
    }
    conversationHistoryRef.current = getConversationHistory(projectId);
    setConversationMessages(conversationHistoryRef.current.getAllMessages());
    if (!contextEnabled) {
      workingMemoryRef.current = null;
      sessionLearningRef.current = null;
      setRecommendations([]);
      return undefined;
    }
    workingMemoryRef.current = getWorkingMemory(projectId);
    sessionLearningRef.current = getSessionLearning();
    setRecommendations(sessionLearningRef.current.getRecommendations(currentProject?.category || 'general'));
    return undefined;
  }, [enabled, projectId, contextEnabled, currentProject?.category]);
  const assistantModelOptions = useMemo(() => buildAssistantModelOptions(assistantDirectory, {
    language
  }), [assistantDirectory, language]);
  const selectedModelOption = assistantModelOptions.find(route => route.value === selectedRoute);
  const assistantEffortOptions = selectedModelOption?.reasoningEfforts ? Object.keys(selectedModelOption.reasoningEfforts) : [];
  const routeUnavailable = platformMode && apiKeyValid && (!selectedRoute || !selectedModelOption) ? 'Select a configured model before sending. The previous provider may have been removed.' : '';
  const blockReason = sendBlockReason({
    hasProject: Boolean(projectId),
    apiKeyValid,
    platformMode,
    routeUnavailable,
    openaiApiKey
  });
  const persistAssistantDefault = useCallback(async (provider, model, effort) => {
    try {
      const {
        saveAiSettings
      } = await import('../lib/agentApi');
      await saveAiSettings({
        default_provider: provider,
        assistant_provider: provider,
        assistant_model: model,
        assistant_reasoning_effort: effort || null
      });
    } catch {
      // Session selection stays; default save is best-effort.
    }
  }, []);
  const handleAssistantRouteChange = useCallback(value => {
    setSelectedRoute(value);
    const hit = assistantModelOptions.find(route => route.value === value);
    const effort = hit?.defaultEffort || (hit?.reasoningEfforts ? Object.keys(hit.reasoningEfforts)[0] : '');
    setSelectedEffort(effort);
    writeStoredRoute(typeof window !== 'undefined' ? window.sessionStorage : null, projectIdRef.current, value, effort);
    if (hit) persistAssistantDefault(hit.provider, hit.model, effort);
  }, [assistantModelOptions, persistAssistantDefault]);
  const handleAssistantEffortChange = useCallback(effort => {
    setSelectedEffort(effort);
    const {
      provider,
      model
    } = parseRoute(selectedRoute);
    writeStoredRoute(typeof window !== 'undefined' ? window.sessionStorage : null, projectIdRef.current, selectedRoute, effort);
    if (provider && model) persistAssistantDefault(provider, model, effort);
  }, [persistAssistantDefault, selectedRoute]);
  const setReviewOptions = useCallback(patch => {
    setReviewOptionsState(current => normalizeClientReviewOptions({
      ...current,
      ...(typeof patch === 'function' ? patch(current) : patch)
    }));
  }, []);
  const saveReviewSettings = useCallback(async patch => {
    const next = normalizeReviewSettings({
      ...reviewSettingsRef.current,
      ...patch
    });
    setReviewSettings(next);
    setReviewOptionsState(reviewOptionsFromSettings(next));
    cacheReviewSettings(reviewUserIdRef.current, next);
    if (!platformMode) return {
      success: true,
      settings: next
    };
    const {
      saveAiSettings
    } = await import('../lib/agentApi');
    const result = await saveAiSettings({
      review_settings: next
    }).catch(error => ({
      success: false,
      error: error.message
    }));
    return {
      ...result,
      settings: next
    };
  }, [platformMode]);
  useEffect(() => {
    if (!reviewSettings.enabled && assistantMode === 'review') handleAssistantModeChange('agent');
  }, [assistantMode, handleAssistantModeChange, reviewSettings.enabled]);
  useEffect(() => {
    if (!enabled || !platformMode || assistantMode !== 'review' || !projectId) {
      setReviewEstimate(null);
      return undefined;
    }
    const {
      provider,
      model
    } = parseRoute(selectedRoute);
    let cancelled = false;
    const timer = setTimeout(async () => {
      const estimate = await Promise.resolve(estimateAgentReview({
        projectId,
        provider,
        model,
        review: reviewOptions
      })).catch(() => null);
      if (!cancelled) setReviewEstimate(estimate?.success ? estimate : null);
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [assistantMode, currentProject?.draftUpdatedAt, enabled, platformMode, projectId, reviewOptions, selectedRoute]);
  const refreshConversation = useCallback(() => {
    if (conversationHistoryRef.current) {
      setConversationMessages(conversationHistoryRef.current.getAllMessages());
    }
  }, []);
  // The study became an AI page while Classic was the pick for it (an earlier version was restored, a page
  // was imported): the mode follows the study (modeForStudy). Say so once, when it happens, and keep
  // SP-Scheme as the pick. (A line added with the next message is never seen: the run's own transcript
  // takes its place at once. Seen on production, 2026-12-19.)
  const followedStudy = Boolean(enabled && projectId && pickedMode === 'agent' && assistantMode === 'spscheme');
  useEffect(() => {
    if (!followedStudy) return;
    // Classic must be this study's own pick: a study that was just opened can still hold the pick of the one before it.
    if (loadProjectString(projectId, 'assistantMode', '') !== 'agent') return;
    handleAssistantModeChange('spscheme');
    conversationHistoryRef.current?.addMessage('assistant', uiPair(language, 'This study is an AI page now, so the Assistant works in SP-Scheme mode. Classic changes a survey question by question; you can switch to it below.', '这个研究现在是 AI 页面，助手改用 SP-Scheme 模式。经典模式是逐题改问卷的，需要的话可以在下面切换。'), {
      actionType: 'system'
    });
    refreshConversation();
  }, [followedStudy, handleAssistantModeChange, language, projectId, refreshConversation]);
  const handleValidateApiKey = useCallback(async () => {
    setIsLoading(true);
    const result = await validateChatApiKey(openaiApiKey);
    setIsLoading(false);
    if (result.success) {
      setApiKeyValid(true);
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem('openai_api_key', openaiApiKey);
      }
      conversationHistoryRef.current?.addMessage('assistant', '✅ API key validated! I\'m ready to help you create and modify surveys. Just type what you need!', {
        actionType: 'system'
      });
    } else {
      setApiKeyValid(false);
      conversationHistoryRef.current?.addMessage('assistant', '❌ Invalid API key. Please check and try again in settings.', {
        actionType: 'system',
        error: true
      });
    }
    refreshConversation();
  }, [openaiApiKey, refreshConversation]);
  const applySurveyConfig = useCallback((nextConfig, request, metadata = {}) => {
    if (isStaleAssistantRequest(request, {
      projectId: projectIdRef.current,
      generation: generationRef.current
    })) {
      return false;
    }
    // The assistant never sees or rewrites an SP-Scheme page; keep it across its edits.
    const site = surveyConfigRef.current?.spSite;
    if (site?.html && nextConfig && !nextConfig.spSite?.html) nextConfig = { ...nextConfig, spSite: site };
    // A saved survey is the current one from this moment, also where the host reads the study again
    // before it shows it (Studio): a message sent in between starts from this survey.
    if (metadata.persisted && nextConfig) surveyConfigRef.current = nextConfig;
    if (Object.keys(metadata).length) onChangeRef.current?.(nextConfig, metadata);else onChangeRef.current?.(nextConfig);
    return true;
  }, []);
  const handleRevertAiChange = useCallback(async (targetRunId = null) => {
    if (!aiUndoSnapshotRef.current) return;
    const undo = aiUndoSnapshotRef.current;
    if (targetRunId && undo.runId && undo.runId !== targetRunId) {
      conversationHistoryRef.current?.addMessage('assistant', uiPair(language, '⚠️ This result belongs to another task, so it cannot undo the current draft.', '⚠️ 这张结果卡属于另一项任务，不能撤销当前稿。'), {
        actionType: 'system',
        error: true
      });
      refreshConversation();
      return;
    }
    const before = undo.before || undo;
    if (undoBlockedByNewerEdits(undo, postProcessAiConfig(surveyConfigRef.current || {}))) {
      conversationHistoryRef.current?.addMessage('assistant', '⚠️ Cannot revert the last AI change because the editor has newer edits.', {
        actionType: 'system',
        error: true
      });
      refreshConversation();
      return;
    }
    const request = {
      projectId: projectIdRef.current,
      generation: generationRef.current
    };
    const restored = JSON.parse(JSON.stringify(before));
    let persistedRestored = false;
    if (undo.persisted && typeof onPrepareWrite === 'function') {
      const saved = await onPrepareWrite({
        surveyConfig: restored,
        expectedDraftUpdatedAt: undo.draftUpdatedAt
      });
      if (saved?.ok === false) {
        conversationHistoryRef.current?.addMessage('assistant', saved.message || uiPair(language, '⚠️ The undo could not be saved to the draft.', '⚠️ 撤销未能写回已保存草稿。'), {
          actionType: 'system',
          error: true
        });
        refreshConversation();
        return;
      }
      const verified = await loadSurveyConfigForProject(projectIdRef.current).catch(() => null);
      if (!verified || undoBlockedByNewerEdits({
        afterSignature: JSON.stringify(postProcessAiConfig(restored))
      }, postProcessAiConfig(verified))) {
        conversationHistoryRef.current?.addMessage('assistant', uiPair(language, '⚠️ After the undo, the saved draft does not match; it is not marked as restored.', '⚠️ 撤销后回读草稿与目标配置不一致，未标记为已保存恢复。'), {
          actionType: 'system',
          error: true
        });
        refreshConversation();
        return;
      }
      persistedRestored = true;
      applySurveyConfig(restored, request, {
        persisted: true,
        draftUpdatedAt: saved?.draftUpdatedAt || undo.draftUpdatedAt
      });
    } else if (undo.persisted && typeof onSaveRestored === 'function') {
      // A host with no editor of its own (Studio) saves the restored survey itself, shows it, and
      // says how the save went: the note below then says "saved" only when it was.
      const saved = await onSaveRestored(restored, { replacesPage: pageOfSignature(undo.afterSignature) });
      if (!saved || saved.ok === false) {
        conversationHistoryRef.current?.addMessage('assistant', saved?.message || uiPair(language, '⚠️ The undo could not be saved to the draft.', '⚠️ 撤销未能写回已保存草稿。'), {
          actionType: 'system',
          error: true
        });
        refreshConversation();
        return;
      }
      persistedRestored = true;
    } else {
      applySurveyConfig(restored, request);
    }
    aiUndoSnapshotRef.current = null;
    setAiUndoAvailable(false);
    setAiUndoRunId(null);
    clearUndoSnapshot(typeof window !== 'undefined' ? window.sessionStorage : null, projectIdRef.current);
    conversationHistoryRef.current?.addMessage('assistant', persistedRestored ? uiPair(language, 'Restored and saved', '已保存恢复') : uiPair(language, 'Restored in the editor only', '仅恢复到编辑器'), {
      actionType: 'system'
    });
    refreshConversation();
  }, [applySurveyConfig, language, onPrepareWrite, onSaveRestored, refreshConversation]);
  // The researcher picked a mode. Leaving SP-Scheme on a study with a page
  // asks first (the page is kept as a backup, the study becomes classic);
  // coming back offers the backed-up page.
  const requestAssistantModeChange = useCallback(value => {
    const nextMode = normalizeAssistantMode(value);
    const config = surveyConfigRef.current || {};
    if (platformMode && projectIdRef.current && nextMode === 'agent' && config.spSite?.html) {
      setModeSwitch({ to: 'agent' });
      return;
    }
    if (platformMode && projectIdRef.current && nextMode === 'spscheme' && !config.spSite?.html && config.spSchemeBackupAt) {
      setModeSwitch({ to: 'spscheme', backupAt: config.spSchemeBackupAt });
      return;
    }
    handleAssistantModeChange(nextMode);
  }, [handleAssistantModeChange, platformMode]);
  const handleModeSwitchChoice = useCallback(async choice => {
    const pending = modeSwitch;
    if (!pending || pending.busy) return;
    if (choice === 'cancel') {
      setModeSwitch(null);
      return;
    }
    if (choice === 'keep') {
      setModeSwitch(null);
      handleAssistantModeChange(pending.to);
      return;
    }
    const note = (text, error = false) => {
      conversationHistoryRef.current?.addMessage('assistant', text, { actionType: 'system', ...(error ? { error: true } : {}) });
      refreshConversation();
    };
    if (hasUnsavedChanges) {
      setModeSwitch({ ...pending, error: uiPair(language, 'Save the changes in the editor first.', '请先保存编辑器里的修改。') });
      return;
    }
    const projectAtStart = projectIdRef.current;
    setModeSwitch({ ...pending, busy: true, error: '' });
    const result = await switchSpSchemeEditor(projectAtStart, pending.to === 'agent' ? 'classic' : 'spscheme').catch(error => ({ success: false, error: error?.message }));
    if (projectIdRef.current !== projectAtStart) return;
    if (!result?.success) {
      setModeSwitch({ ...pending, busy: false, error: result?.error || uiPair(language, 'The switch failed.', '切换失败。') });
      return;
    }
    const full = await loadSurveyConfigForProject(projectAtStart).catch(() => null);
    if (full) {
      surveyConfigRef.current = full;
      // Straight to the editor: the usual path would keep the old page.
      onChangeRef.current?.(full, { persisted: true, draftUpdatedAt: result.draftUpdatedAt, source: 'assistant' });
    }
    setModeSwitch(null);
    if (pending.to === 'agent') setLeavingPage(true);
    handleAssistantModeChange(pending.to);
    note(pending.to === 'agent'
      ? uiPair(language, 'Switched to Classic. The SP-Scheme page is saved as a backup; the study is now a classic survey and the AI builds it question by question.', '已切换到经典。SP-Scheme 页面已存为备份，研究改为经典问卷，AI 将按经典界面逐题做。')
      : uiPair(language, 'Switched to SP-Scheme and brought back the saved page.', '已切换到 SP-Scheme，并恢复了之前保存的页面。'));
  }, [handleAssistantModeChange, hasUnsavedChanges, language, modeSwitch, refreshConversation]);
  const handleClearHistory = useCallback(() => {
    const storage = typeof window !== 'undefined' ? window.sessionStorage : null;
    if (platformMode) {
      // The id kept for a refresh may be the only copy (state not set yet).
      const sessionId = aiSessionId || readSessionId(storage, projectIdRef.current);
      if (sessionId) Promise.resolve(archiveAiSession(sessionId)).catch(() => null);
      // Forget it here too, or a refresh restores the cleared conversation.
      clearSessionId(storage, projectIdRef.current);
      const pending = readPendingRun(storage, projectIdRef.current);
      if (pending && pending.status !== 'running' && pending.status !== 'queued') clearPendingRun(storage, projectIdRef.current);
      setAiSessionId('');
    }
    conversationHistoryRef.current?.clear();
    setConversationMessages([]);
  }, [aiSessionId, platformMode]);
  const handleDownloadHistory = useCallback(() => {
    const data = conversationHistoryRef.current?.export();
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: 'application/json'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `conversation_${projectIdRef.current || 'project'}_${new Date().toISOString()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, []);
  const handleSendMessage = useCallback(async (override = {}) => {
    const liveEditorSelection = editorSelectionSourceRef?.current || editorSelection;
    const sendMode = override.assistantMode || assistantMode;
    const typed = String(override.message != null ? override.message : userMessage).trim();
    const outgoing = typed || (sendMode === 'review' ? reviewDefaultMessage(language) : '');
    if (!outgoing) return;
    if (sendMode === 'review' && !reviewSettings.enabled) return;
    const reviewWrites = sendMode === 'review' && reviewOptions.applyMode === 'apply';
    const request = {
      projectId: projectIdRef.current,
      generation: generationRef.current
    };
    if (!request.projectId) return;
    const {
      provider: routeProvider,
      model: routeModel
    } = parseRoute(override.route || selectedRoute);
    const selectedProvider = assistantDirectory.find(item => item.id === routeProvider);
    const routeShared = Boolean(assistantModelOptions.find(option => option.provider === routeProvider && option.model === routeModel)?.shared);
    // The server names the problem (error event modelAccount); a failure that came another way is read here.
    const modelAccountForFailure = (failure, provider, model) => failure?.modelAccount || modelAccountProblem(failure, {
      provider,
      model,
      shared: routeShared
    });
    if (platformMode && (!routeProvider || !routeModel || !selectedProvider?.configured)) {
      conversationHistoryRef.current?.addMessage('assistant', '⚠️ Select a configured model before sending. The previous provider may have been removed.', {
        actionType: 'system',
        error: true
      });
      refreshConversation();
      return;
    }
    if (!apiKeyValid && !(openaiApiKey && !platformMode)) {
      conversationHistoryRef.current?.addMessage('assistant', platformMode ? '⚠️ Store an OpenAI / OpenRouter key under AI & Integrations first (toolbar AI button).' : '⚠️ Please configure and validate your API key in settings first.', {
        actionType: 'system',
        error: true
      });
      refreshConversation();
      return;
    }
    const intent = classifyUserIntent(outgoing, sendMode);
    const editorDirty = Boolean(hasUnsavedChanges || liveEditorSelection?.dirty || liveEditorSelection?.pageDirty);
    const prepareWrite = reviewWrites || shouldPrepareWrite({
      assistantMode: sendMode,
      message: outgoing
    });
    if (editorDirty && prepareWrite && !(override.skipConflict && override.workingCopyCommitted)) {
      setWriteConflict({
        message: outgoing,
        assistantMode: sendMode
      });
      return;
    }
    if (prepareWrite && typeof onPrepareWrite === 'function' && !override.workingCopyCommitted) {
      const prepared = await onPrepareWrite();
      if (prepared && prepared.ok === false) {
        conversationHistoryRef.current?.addMessage('assistant', prepared.message || '⚠️ Save or reconcile the editor draft before asking the Assistant to edit.', {
          actionType: 'system',
          error: true
        });
        refreshConversation();
        return;
      }
    }
    if (override.assistantMode) handleAssistantModeChange(sendMode);
    conversationHistoryRef.current?.addMessage('user', outgoing, {
      actionType: 'chat',
      timestamp: new Date().toISOString()
    });
    refreshConversation();
    const currentUserMessage = outgoing;
    if (sendMode === 'review') setReviewOptionsState(reviewOptionsFromSettings(reviewSettings));
    // The survey as it is when this message goes out: what "Undo this change" goes back to. Kept for
    // every message, however the request reads here: the AI can change the survey on a message this
    // page took for a question, and undo then went back to the survey from before an EARLIER change,
    // so that change was lost too (seen on production, 2026-12-18).
    const surveyAtSend = JSON.parse(JSON.stringify(lastSavedConfig || surveyConfigRef.current || {}));
    if (intent.write || reviewWrites) {
      const undo = {
        runId: null,
        before: surveyAtSend,
        afterSignature: null,
        persisted: false,
        draftUpdatedAt: currentProject?.draftUpdatedAt || null
      };
      aiUndoSnapshotRef.current = undo;
      writeUndoSnapshot(typeof window !== 'undefined' ? window.sessionStorage : null, request.projectId, undo);
    }
    const pendingStorage = typeof window !== 'undefined' ? window.sessionStorage : null;
    const pendingStartedAt = Date.now();
    writePendingRun(pendingStorage, request.projectId, {
      status: 'running',
      startedAt: pendingStartedAt,
      sessionId: aiSessionId || ''
    });
    // A message handed over by the page (a comment given to the AI) leaves what is being typed alone.
    if (!override.keepTyped) setUserMessage('');
    sendingRef.current = true;
    setIsLoading(true);
    setLoadingStatus(initialLoadingStatus(sendMode, intent));
    const stillCurrent = () => !isStaleAssistantRequest(request, {
      projectId: projectIdRef.current,
      generation: generationRef.current
    });
    let completedResult = null;
    try {
      const apiHistory = conversationHistoryRef.current?.getFormattedForOpenAI(10) || [];
      let enrichedHistory = apiHistory;
      if (contextEnabled && workingMemoryRef.current && sessionLearningRef.current) {
        enrichedHistory = [{
          role: 'system',
          content: sessionLearningRef.current.getContextForAI(currentProject?.category)
        }, {
          role: 'system',
          content: workingMemoryRef.current.getContextForAI()
        }, ...apiHistory];
      }
      const researchContext = request.projectId ? JSON.parse(window.localStorage.getItem(`researchContext_${request.projectId}`) || '{}') : {};
      const result = completedResult = await sendChatMessage(currentUserMessage, withoutSiteHtml(surveyConfigRef.current), enrichedHistory, openaiApiKey, platformMode ? false : multiAgentReviewEnabled, reviewMode, customPrompts, researchContext, {
        projectId: request.projectId,
        sessionId: aiSessionId || null,
        provider: routeProvider || null,
        model: routeModel || null,
        reasoningEffort: (override.route ? override.effort : selectedEffort) || null,
        assistantMode: sendMode,
        review: sendMode === 'review' ? reviewOptions : null,
        language,
        editorContext: {
          ...(liveEditorSelection || {}),
          hasUnsavedChanges: Boolean(hasUnsavedChanges || liveEditorSelection?.dirty),
          workingCopy: liveEditorSelection?.workingCopy || null,
          baseline: liveEditorSelection?.baseline || null,
          draftUpdatedAt: currentProject?.draftUpdatedAt || null,
          projectId: request.projectId,
          ...(typeof extraContext === 'function' ? extraContext(currentUserMessage) || {} : {})
        },
        onStarted: started => {
          writeSessionId(pendingStorage, request.projectId, started.sessionId);
          writePendingRun(pendingStorage, request.projectId, {
            status: 'running',
            startedAt: pendingStartedAt,
            sessionId: started.sessionId,
            runId: started.runId
          });
          if (stillCurrent()) setAiSessionId(started.sessionId);
          if (stillCurrent()) setActiveRunId(started.runId);
        },
        onSnapshot: snapshot => {
          if (!stillCurrent()) return;
          if (snapshot?.currentRunId) setActiveRunId(snapshot.currentRunId);
          setLoadingStatus(loadingStatusFromEvents(snapshot?.events || [], {
            runId: snapshot?.currentRunId || activeRunId,
            readOnly: !intent.write && !reviewWrites
          }));
          if (Array.isArray(snapshot?.messages) && shouldReplaceAssistantTranscript(conversationHistoryRef.current?.getAllMessages?.() || [], snapshot.messages)) {
            const restored = conversationHistoryRef.current?.replaceMessages ? conversationHistoryRef.current.replaceMessages(snapshot.messages) : snapshot.messages;
            setConversationMessages(restored);
          }
          const run = snapshot?.run;
          if (run?.status === 'awaiting_approval') {
            listAiRunApprovals(run.id).then(result => {
              if (stillCurrent()) setPendingApproval(result?.approvals?.[0] || null);
            });
          } else {
            setPendingApproval(null);
          }
        }
      });
      // Someone on the study had a run going: this message waits its turn behind it. It is listed
      // with the queued messages (and can be taken back) until its turn; the chat follows the runs.
      if (result?.queuedBehind) {
        sendingRef.current = false;
        clearPendingRun(pendingStorage, request.projectId);
        if (result.sessionId) writeSessionId(pendingStorage, request.projectId, result.sessionId);
        if (!stillCurrent()) return undefined;
        if (result.sessionId) setAiSessionId(result.sessionId);
        const shown = conversationHistoryRef.current?.getAllMessages?.() || [];
        const lastIndex = shown.length - 1;
        if (lastIndex >= 0 && shown[lastIndex]?.role === 'user' && shown[lastIndex]?.content === currentUserMessage && conversationHistoryRef.current?.replaceMessages) {
          setConversationMessages(conversationHistoryRef.current.replaceMessages(shown.slice(0, lastIndex)));
        }
        setIsLoading(false);
        setLoadingStatus('');
        const inbox = await Promise.resolve(listAiInbox(result.sessionId || aiSessionId)).catch(() => null);
        if (inbox?.success && stillCurrent()) setInboxItems(inbox.inbox || []);
        return result;
      }
      // The run reports the draft without the page HTML; an SP-Scheme run changed the page,
      // so read the whole saved survey (page included) before showing it. A Classic run that came
      // through the runner reports no survey at all: without this read Studio kept showing the study
      // as it was before the AI saved ("No survey yet" after a first version; seen on production, 2026-12-18).
      if (result?.draftMutated && result?.persisted && request.projectId && (sendMode === 'spscheme' || result.assistantMode === 'spscheme' || !result.surveyConfig)) {
        const full = await loadSurveyConfigForProject(request.projectId).catch(() => null);
        if (full) result.surveyConfig = full;
      }
      if (result.sessionId) {
        writeSessionId(typeof window !== 'undefined' ? window.sessionStorage : null, request.projectId, result.sessionId);
      }
      if (!stillCurrent()) {
        sendingRef.current = false;
        writePendingRun(pendingStorage, request.projectId, {
          status: result.success ? 'completed' : 'failed',
          startedAt: pendingStartedAt,
          sessionId: result.sessionId || aiSessionId || '',
          runId: result.runId || activeRunId || undefined
        });
        return;
      }
      clearPendingRun(pendingStorage, request.projectId);
      setActiveRunId('');
      if (result.sessionId) setAiSessionId(result.sessionId);
      setIsLoading(false);
      setLoadingStatus('');
      if (result.success) {
        const restoredServerTranscript = platformMode && Array.isArray(result.messages) && result.messages.length > 0;
        if (restoredServerTranscript && shouldReplaceAssistantTranscript(conversationHistoryRef.current?.getAllMessages?.() || [], result.messages)) {
          const restored = conversationHistoryRef.current?.replaceMessages ? conversationHistoryRef.current.replaceMessages(result.messages) : result.messages;
          setConversationMessages(restored);
        }
        if (!restoredServerTranscript && result.chainOfThoughts && conversationHistoryRef.current) {
          const step1Key = result.chainOfThoughts.step1_research || result.chainOfThoughts.step1_understanding;
          if (step1Key) {
            conversationHistoryRef.current.addMessage('assistant', `**🧠 Step 1: ${result.intent === 'generate' ? 'Research Analysis' : 'Understanding Adjustment Goal'}**\n\n${step1Key}`, {
              type: 'chain-of-thoughts',
              step: 1,
              intent: result.intent
            });
          }
          const step2Key = result.chainOfThoughts.step2_structure || result.chainOfThoughts.step2_planning;
          if (step2Key) {
            conversationHistoryRef.current.addMessage('assistant', `**📐 Step 2: ${result.intent === 'generate' ? 'Survey Structure Planning' : 'Adjustment Planning'}**\n\n${step2Key}`, {
              type: 'chain-of-thoughts',
              step: 2,
              intent: result.intent
            });
          }
          const step3Key = result.chainOfThoughts.step3_generation || result.chainOfThoughts.step3_execution;
          if (step3Key) {
            conversationHistoryRef.current.addMessage('assistant', `**🔨 Step 3: ${result.intent === 'generate' ? 'Generation' : 'Execution'}**\n\n${step3Key}`, {
              type: 'chain-of-thoughts',
              step: 3,
              intent: result.intent
            });
          }
        }
        if (!restoredServerTranscript) {
          conversationHistoryRef.current?.addMessage('assistant', result.message, {
            actionType: result.intent,
            timestamp: new Date().toISOString()
          });
        }
        if (!restoredServerTranscript && result.multiAgentReview?.conversationMessages) {
          result.multiAgentReview.conversationMessages.forEach(msg => {
            if (conversationHistoryRef.current && msg.content) {
              conversationHistoryRef.current.addMessage(msg.role || 'assistant', msg.content, {
                ...(msg.metadata || {}),
                timestamp: msg.timestamp || new Date().toISOString(),
                isMultiAgent: true
              });
            }
          });
        }
        if (!restoredServerTranscript) refreshConversation();
        if (result.researchContext && request.projectId) {
          window.localStorage.setItem(`researchContext_${request.projectId}`, JSON.stringify(result.researchContext));
          window.dispatchEvent(new CustomEvent('researchContextUpdated', {
            detail: result.researchContext
          }));
        }
        // The AI saved an analysis to the Results page: whoever shows Results reads the project's saved analyses again.
        if (savedResultsAnalysis(result.events || [], result.runId)) {
          window.dispatchEvent(new CustomEvent('sp-results-analysis-saved', { detail: { projectId: request.projectId, runId: result.runId } }));
        }
        // The AI published the study or changed its name, description or response limit: whoever shows
        // the study (its name, "Published", the link's note) reads it again.
        if (studyChangedByRun(result.events || [], result.runId)) {
          window.dispatchEvent(new CustomEvent('sp-study-changed', { detail: { projectId: request.projectId, runId: result.runId } }));
        }
        // The AI made a copy of the study: whoever shows the list of studies reads it again.
        if (studyCopiedByRun(result.events || [], result.runId)) {
          window.dispatchEvent(new CustomEvent('sp-studies-changed', { detail: { projectId: request.projectId, runId: result.runId } }));
        }
        if (result.draftMutated && result.persisted) {
          let afterConfig = result.surveyConfig || null;
          if (!afterConfig) {
            afterConfig = await loadSurveyConfigForProject(request.projectId).catch(() => null);
          }
          const processedAfter = afterConfig ? postProcessAiConfig(afterConfig) : null;
          const before = surveyAtSend;
          const undo = {
            runId: result.runId,
            before,
            afterSignature: processedAfter ? JSON.stringify(processedAfter) : null,
            persisted: true,
            draftUpdatedAt: result.draftUpdatedAt || null
          };
          aiUndoSnapshotRef.current = undo;
          setAiUndoAvailable(true);
          setAiUndoRunId(undo.runId || null);
          writeUndoSnapshot(typeof window !== 'undefined' ? window.sessionStorage : null, request.projectId, undo);
          if (processedAfter) {
            setRunDiffs(current => ({
              ...current,
              [result.runId]: summarizeDraftDiff(before, processedAfter)
            }));
          }
          window.dispatchEvent(new CustomEvent('sp-agent-run-complete', {
            detail: {
              projectId: request.projectId,
              sessionId: result.sessionId,
              runId: result.runId
            }
          }));
        }
        if (result.surveyConfig) {
          const processedConfig = postProcessAiConfig(result.surveyConfig);
          const wasPersisted = result.runtime ? result.persisted === true && result.draftMutated === true : Boolean(result.draftUpdatedAt);
          if (wasPersisted) {
            const undo = {
              runId: result.runId,
              before: surveyAtSend,
              afterSignature: JSON.stringify(processedConfig),
              persisted: true,
              draftUpdatedAt: result.draftUpdatedAt || null
            };
            aiUndoSnapshotRef.current = undo;
            setAiUndoAvailable(true);
            setAiUndoRunId(undo.runId || null);
            writeUndoSnapshot(typeof window !== 'undefined' ? window.sessionStorage : null, request.projectId, undo);
          }
          const persistence = wasPersisted ? {
            persisted: true,
            draftUpdatedAt: result.draftUpdatedAt,
            source: 'assistant'
          } : {};
          if (!applySurveyConfig(processedConfig, request, persistence)) return;
          if (contextEnabled) {
            if (workingMemoryRef.current) {
              if (result.intent === 'generate') {
                workingMemoryRef.current.setSurveyGoal(currentUserMessage);
              }
              workingMemoryRef.current.addIteration(processedConfig, currentUserMessage);
              if (result.intent === 'adjust') {
                workingMemoryRef.current.addDesignDecision(currentUserMessage, 'User requested adjustment');
              }
            }
            sessionLearningRef.current?.recordProjectInteraction(request.projectId, currentProject?.category || 'general', result.intent === 'generate' ? 'generate_survey' : 'adjust_survey');
          }
          if (!platformMode && multiAgentReviewEnabled && (result.intent === 'generate' || result.intent === 'adjust')) {
            setLoadingStatus('Starting Multi-Agent Review...');
            try {
              const customAgents = request.projectId && window.localStorage.getItem(`customAgents_${request.projectId}`) ? JSON.parse(window.localStorage.getItem(`customAgents_${request.projectId}`)) : null;
              const reviewResearchContext = request.projectId ? JSON.parse(window.localStorage.getItem(`researchContext_${request.projectId}`) || '{}') : {};
              await triggerMultiAgentReviewStream(processedConfig, openaiApiKey, reviewMode, maxReviewRounds, (eventType, data) => {
                if (!stillCurrent() || !conversationHistoryRef.current) return;
                switch (eventType) {
                  case 'start':
                    conversationHistoryRef.current.addMessage('system', `\n🔄 **Multi-Agent Review Started**\n\nMode: ${data.mode}\nExperts: ${data.totalAgents}\nMax Rounds: ${data.maxRounds}\n`, {
                      type: 'review-start',
                      isMultiAgent: true
                    });
                    break;
                  case 'round-start':
                    conversationHistoryRef.current.addMessage('system', `\n📋 **Review Round ${data.round}**\n`, {
                      type: 'round-header',
                      isMultiAgent: true,
                      round: data.round
                    });
                    setLoadingStatus(`Review Round ${data.round}...`);
                    break;
                  case 'agent-start':
                    setLoadingStatus(`${data.emoji} ${data.name} reviewing...`);
                    break;
                  case 'agent-review':
                    conversationHistoryRef.current.addMessage('assistant', data.formatted, {
                      type: 'agent-review',
                      isMultiAgent: true,
                      agentId: data.agentId,
                      round: data.round
                    });
                    refreshConversation();
                    break;
                  case 'round-summary':
                    conversationHistoryRef.current.addMessage('assistant', data.formatted, {
                      type: 'round-summary',
                      isMultiAgent: true,
                      round: data.round
                    });
                    refreshConversation();
                    break;
                  case 'revision-start':
                    conversationHistoryRef.current.addMessage('system', `\n🔧 **Survey Designer**: Addressing feedback and revising survey...\n`, {
                      type: 'revision-start',
                      isMultiAgent: true,
                      round: data.round
                    });
                    refreshConversation();
                    setLoadingStatus('Revising survey...');
                    break;
                  case 'revision-thinking':
                    {
                      const stepTitle = data.step === 1 ? 'Understanding Expert Feedback' : data.step === 2 ? 'Planning Changes' : 'Executing Revision';
                      conversationHistoryRef.current.addMessage('assistant', `**${'🧠📐🔨'[data.step - 1]} Revision Step ${data.step}: ${stepTitle}**\n\n${data.content}`, {
                        type: 'revision-thinking',
                        step: data.step,
                        isMultiAgent: true
                      });
                      refreshConversation();
                      break;
                    }
                  case 'revision-complete':
                    if (data.chainOfThoughts) {
                      if (data.chainOfThoughts.step1_understanding) {
                        conversationHistoryRef.current.addMessage('assistant', `**🧠 Revision Step 1: Understanding Expert Feedback**\n\n${data.chainOfThoughts.step1_understanding}`, {
                          type: 'revision-cot',
                          step: 1,
                          isMultiAgent: true
                        });
                      }
                      if (data.chainOfThoughts.step2_planning) {
                        conversationHistoryRef.current.addMessage('assistant', `**📐 Revision Step 2: Planning Changes**\n\n${data.chainOfThoughts.step2_planning}`, {
                          type: 'revision-cot',
                          step: 2,
                          isMultiAgent: true
                        });
                      }
                      if (data.chainOfThoughts.step3_execution) {
                        conversationHistoryRef.current.addMessage('assistant', `**🔨 Revision Step 3: Executing Revision**\n\n${data.chainOfThoughts.step3_execution}`, {
                          type: 'revision-cot',
                          step: 3,
                          isMultiAgent: true
                        });
                      }
                    }
                    conversationHistoryRef.current.addMessage('assistant', '🔧 **Survey Designer**: Survey revised based on expert feedback. Ready for next review round.', {
                      type: 'revision-complete',
                      isMultiAgent: true,
                      round: data.round
                    });
                    refreshConversation();
                    if (data.surveyConfig) {
                      applySurveyConfig(postProcessAiConfig(data.surveyConfig), request);
                    }
                    break;
                  case 'complete':
                    conversationHistoryRef.current.addMessage('system', `\n🎯 **Review Complete**\n\n${data.reason}\n\nFinal Rating: ${data.finalRating}/10\nFinal Verdict: ${data.finalVerdict?.toUpperCase()}\n`, {
                      type: 'review-complete',
                      isMultiAgent: true
                    });
                    refreshConversation();
                    if (data.surveyConfig) {
                      applySurveyConfig(postProcessAiConfig(data.surveyConfig), request);
                    }
                    break;
                  case 'error':
                  case 'agent-error':
                  case 'revision-error':
                    conversationHistoryRef.current.addMessage('system', `❌ Error: ${data.error || data.message}`, {
                      type: 'error',
                      isMultiAgent: true
                    });
                    refreshConversation();
                    break;
                  default:
                    break;
                }
              }, customAgents, currentUserMessage, reviewResearchContext, request.projectId);
            } catch (error) {
              if (stillCurrent()) {
                conversationHistoryRef.current?.addMessage('system', `❌ Multi-Agent Review failed: ${error.message}`, {
                  type: 'error',
                  isMultiAgent: true
                });
                refreshConversation();
              }
            } finally {
              if (stillCurrent()) setLoadingStatus('');
            }
          }
        }
      } else if (stillCurrent()) {
        // Stopped by the researcher: said as that, not as an error.
        const stopped = result.code === 'CANCELLED';
        // "Not now" on the publish question ends the run too: said as what it is.
        const declined = stopped ? declinedApprovalRef.current : null;
        declinedApprovalRef.current = null;
        // The run changed the survey and saved it before it was stopped or told "not now" at its
        // question: show the saved survey. Without this the editor kept the survey from before the
        // change until the page was reloaded (seen on production, 2026-12-18).
        if (result.draftMutated && request.projectId) {
          const saved = await loadSurveyConfigForProject(request.projectId).catch(() => null);
          if (saved && stillCurrent()) {
            const savedConfig = postProcessAiConfig(saved);
            // The change can be undone like any other the AI saved.
            const undo = {
              runId: result.runId,
              before: surveyAtSend,
              afterSignature: JSON.stringify(savedConfig),
              persisted: true,
              draftUpdatedAt: result.draftUpdatedAt || null
            };
            aiUndoSnapshotRef.current = undo;
            setAiUndoAvailable(true);
            setAiUndoRunId(undo.runId || null);
            writeUndoSnapshot(typeof window !== 'undefined' ? window.sessionStorage : null, request.projectId, undo);
            applySurveyConfig(savedConfig, request, {
              persisted: true,
              ...(result.draftUpdatedAt ? { draftUpdatedAt: result.draftUpdatedAt } : {}),
              source: 'assistant'
            });
          }
        }
        // The researcher's model account refused (no credit, wrong key): said in plain words, with the way out.
        const account = stopped ? null : modelAccountForFailure(result, routeProvider, routeModel);
        // The study was changed elsewhere (an upload, another tab) while the AI was saving: said plainly.
        const conflict = !stopped && result.code === 'DRAFT_WRITE_CONFLICT';
        conversationHistoryRef.current?.addMessage('assistant', declined === 'survey_publish' ? uiPair(language, 'OK, not published. Tell me when you want it published.', '好，先不发布。想发布的时候再跟我说。') : declined === 'survey_delete_media' ? uiPair(language, 'OK, nothing was deleted. The image library is as it was.', '好，没有删除，图片库保持原样。') : declined === 'survey_restore_version' ? uiPair(language, 'OK, nothing was restored. The study is as it was.', '好，没有恢复，问卷保持原样。') : stopped ? uiPair(language, 'Stopped.', '已停止。') : account ? modelAccountText(account, (en, zh) => uiPair(language, en, zh), {
          hasFree: assistantModelOptions.some(option => option.shared)
        }) : conflict ? uiPair(language, 'The study was changed while the AI was saving (for example an upload or another tab), so the AI changed nothing. Send your request again once you are done.', '问卷在 AI 保存时被改动了（比如上传了文件，或在另一个窗口里改过），所以 AI 没有改动任何内容。等你改完后再发一次请求就行。') : `❌ Error: ${result.error}`, {
          actionType: stopped ? 'cancelled' : 'error',
          error: !stopped,
          ...(declined ? {
            declined
          } : {}),
          ...(account ? {
            modelAccount: account
          } : {})
        });
        refreshConversation();
      }
    } catch (error) {
      completedResult = {
        success: false,
        error: error.message
      };
      if (!stillCurrent()) {
        sendingRef.current = false;
        writePendingRun(pendingStorage, request.projectId, {
          status: 'failed',
          startedAt: pendingStartedAt,
          sessionId: aiSessionId || '',
          runId: activeRunId || undefined
        });
        return;
      }
      clearPendingRun(pendingStorage, request.projectId);
      setActiveRunId('');
      setIsLoading(false);
      setLoadingStatus('');
      const account = modelAccountForFailure(error, routeProvider, routeModel);
      conversationHistoryRef.current?.addMessage('assistant', account ? modelAccountText(account, (en, zh) => uiPair(language, en, zh), {
        hasFree: assistantModelOptions.some(option => option.shared)
      }) : `❌ Unexpected error: ${error.message}`, {
        actionType: 'error',
        error: true,
        ...(account ? {
          modelAccount: account
        } : {})
      });
      refreshConversation();
    }
    sendingRef.current = false;
    if (typeof listAiInbox === 'function' && (completedResult?.sessionId || aiSessionId)) {
      const inbox = await Promise.resolve(listAiInbox(completedResult?.sessionId || aiSessionId)).catch(() => null);
      if (inbox?.success) setInboxItems(inbox.inbox || []);
    }
    return stillCurrent() ? completedResult : undefined;
  }, [aiSessionId, apiKeyValid, applySurveyConfig, assistantMode, assistantDirectory, assistantModelOptions, contextEnabled, currentProject?.category, customPrompts, maxReviewRounds, multiAgentReviewEnabled, openaiApiKey, platformMode, refreshConversation, reviewMode, selectedEffort, selectedRoute, currentProject, editorSelection, editorSelectionSourceRef, handleAssistantModeChange, hasUnsavedChanges, language, lastSavedConfig, onPrepareWrite, reviewOptions, reviewSettings, userMessage]);
  const handleApplyReview = useCallback(async (runId, rounds = []) => {
    if (!runId || reviewApplying) return;
    const request = {
      projectId: projectIdRef.current,
      generation: generationRef.current
    };
    const storage = typeof window !== 'undefined' ? window.sessionStorage : null;
    if (hasUnsavedChanges && typeof onPrepareWrite === 'function') {
      const prepared = await onPrepareWrite();
      if (prepared && prepared.ok === false) {
        conversationHistoryRef.current?.addMessage('assistant', prepared.message || '⚠️ Save or reconcile the editor draft before applying review revisions.', {
          actionType: 'system',
          error: true
        });
        refreshConversation();
        return;
      }
    }
    setReviewApplying(`${runId}:${rounds.join(',') || 'all'}`);
    const before = JSON.parse(JSON.stringify(surveyConfigRef.current || lastSavedConfig || {}));
    try {
      const result = await applyAgentReview(runId, rounds);
      if (isStaleAssistantRequest(request, {
        projectId: projectIdRef.current,
        generation: generationRef.current
      })) return;
      if (Array.isArray(result?.messages) && result.messages.length) {
        const restored = conversationHistoryRef.current?.replaceMessages ? conversationHistoryRef.current.replaceMessages(result.messages) : result.messages;
        setConversationMessages(restored);
      }
      if (!result?.success) {
        const conflict = result?.status === 409 && result?.code === 'DRAFT_WRITE_CONFLICT';
        conversationHistoryRef.current?.addMessage('assistant', conflict ? uiPair(language, '⚠️ The draft changed after this review, so the revision was not applied. Run the review again.', '⚠️ 评审后草稿已被修改，未应用修订。请重新运行评审。') : `⚠️ ${result?.error || 'Applying the review revision failed.'}`, {
          actionType: 'system',
          error: true
        });
        refreshConversation();
        return;
      }
      const afterConfig = result.surveyConfig || (await loadSurveyConfigForProject(request.projectId).catch(() => null));
      if (!afterConfig) return;
      const processed = postProcessAiConfig(afterConfig);
      const undo = {
        runId,
        before,
        afterSignature: JSON.stringify(processed),
        persisted: true,
        draftUpdatedAt: result.draftUpdatedAt || null
      };
      aiUndoSnapshotRef.current = undo;
      setAiUndoAvailable(true);
      setAiUndoRunId(undo.runId || null);
      writeUndoSnapshot(storage, request.projectId, undo);
      setRunDiffs(current => ({
        ...current,
        [runId]: summarizeDraftDiff(before, processed)
      }));
      applySurveyConfig(processed, request, {
        persisted: true,
        draftUpdatedAt: result.draftUpdatedAt,
        source: 'assistant'
      });
      window.dispatchEvent(new CustomEvent('sp-agent-run-complete', {
        detail: {
          projectId: request.projectId,
          sessionId: aiSessionId,
          runId
        }
      }));
    } finally {
      setReviewApplying('');
    }
  }, [aiSessionId, applySurveyConfig, hasUnsavedChanges, language, lastSavedConfig, onPrepareWrite, refreshConversation, reviewApplying]);
  const handleResolveWriteConflict = useCallback(async action => {
    const pending = writeConflict;
    if (!pending) return;
    if (action === 'save') {
      const prepared = typeof onPrepareWrite === 'function' ? await onPrepareWrite({
        commitWorkingCopy: true
      }) : {
        ok: true
      };
      if (prepared && prepared.ok === false) {
        conversationHistoryRef.current?.addMessage('assistant', prepared.message || '⚠️ Save or reconcile the editor draft before asking the Assistant to edit.', {
          actionType: 'system',
          error: true
        });
        refreshConversation();
        return;
      }
      setWriteConflict(null);
      await handleSendMessage({
        ...pending,
        skipConflict: true,
        workingCopyCommitted: prepared?.committedWorkingCopy !== false
      });
      return;
    }
    setWriteConflict(null);
  }, [handleSendMessage, onPrepareWrite, refreshConversation, writeConflict]);
  // A comment pointing at things on the page, for the others on the study (and the AI, when handed over).
  const handleAddComment = useCallback(async (text, targets = [], options = {}) => {
    const words = String(text || '').trim();
    if (!words || !projectIdRef.current) return { success: false };
    const result = await Promise.resolve(addStudyComment(projectIdRef.current, words, targets, options)).catch(error => ({ success: false, error: error.message }));
    if (result?.success && result.comment) {
      setComments(current => [...current.filter(item => item.id !== result.comment.id), { ...result.comment, createdAt: new Date().toISOString() }]);
      if (result.sessionId && !aiSessionIdRef.current) {
        writeSessionId(typeof window !== 'undefined' ? window.sessionStorage : null, projectIdRef.current, result.sessionId);
        setAiSessionId(result.sessionId);
      }
    }
    return result;
  }, []);
  const handleResolveComment = useCallback(async (commentId, how = 'resolved') => {
    if (!commentId || !projectIdRef.current) return { success: false };
    setComments(current => current.filter(item => item.id !== commentId));
    return Promise.resolve(resolveStudyComment(projectIdRef.current, commentId, how)).catch(error => ({ success: false, error: error.message }));
  }, []);
  const handleDiscardInbox = useCallback(async itemId => {
    const result = await discardAiInbox(itemId);
    if (result?.success) {
      setInboxItems(current => current.filter(item => item.id !== itemId));
    }
  }, []);
  const handleCancelRun = useCallback(async () => {
    const storage = typeof window !== 'undefined' ? window.sessionStorage : null;
    const pending = readPendingRun(storage, projectIdRef.current);
    const runId = activeRunId || pending?.runId;
    if (!runId) return;
    setLoadingStatus('Cancelling…');
    await cancelAiRun(runId);
    clearPendingRun(storage, projectIdRef.current);
    setActiveRunId('');
    setIsLoading(false);
    setLoadingStatus('');
    setPendingApproval(null);
    if (typeof listAiInbox === 'function' && aiSessionId) {
      const inbox = await Promise.resolve(listAiInbox(aiSessionId)).catch(() => null);
      if (inbox?.success) setInboxItems(inbox.inbox || []);
    }
  }, [activeRunId, aiSessionId]);
  const handleApprovalDecision = useCallback(async approved => {
    if (!pendingApproval?.id) return;
    declinedApprovalRef.current = approved ? null : pendingApproval.tool_name || pendingApproval.toolName || null;
    setLoadingStatus(approved ? 'Resuming approved action…' : 'Cancelling denied action…');
    const result = await answerAiRunApproval(pendingApproval.id, approved);
    if (!result?.success || !approved) {
      setIsLoading(false);
      setLoadingStatus('');
    }
    setPendingApproval(null);
  }, [pendingApproval]);
  const handleRunQualityChecks = useCallback(() => {
    const reports = runSurveyQualityChecks(surveyConfigRef.current);
    const lines = reports.flatMap(report => (report.findings || []).map(item => `- [${report.id}] ${item.issue} (${item.questionName || item.pageName || 'survey'}): ${item.suggestion}`));
    conversationHistoryRef.current?.addMessage('assistant', lines.length ? `On-demand design checks (read-only, no draft changes):\n${lines.join('\n')}` : 'On-demand design checks found no issues. The draft was not changed.', {
      actionType: 'quality-check'
    });
    refreshConversation();
  }, [refreshConversation]);
  const handleSteerMessage = useCallback(async () => {
    const content = userMessage.trim();
    if (!content || !aiSessionId || !isLoading) return;
    const liveEditorSelection = editorSelectionSourceRef?.current || editorSelection;
    // Into a run someone else started a message only waits its turn (the server holds to that too).
    const othersRun = Boolean(followedRun && followedRun.userId && followedRun.userId !== currentUserId);
    const target = othersRun || steerTarget === 'after-run' ? 'after-run' : 'next-step';
    const { provider: steerProvider, model: steerModel } = parseRoute(selectedRoute);
    const result = await steerAiSession(aiSessionId, content, target, {
      assistantMode,
      projectId,
      provider: steerProvider || null,
      model: steerModel || null,
      reasoningEffort: selectedEffort || null,
      language,
      parentRunId: activeRunId || null,
      editorContext: {
        questionName: liveEditorSelection?.questionName || null,
        pageName: liveEditorSelection?.pageName || null,
        dirty: Boolean(liveEditorSelection?.dirty || liveEditorSelection?.pageDirty),
        hasUnsavedChanges: Boolean(hasUnsavedChanges || liveEditorSelection?.dirty || liveEditorSelection?.pageDirty)
      }
    });
    if (result?.success) {
      setUserMessage('');
      if (!othersRun) setLoadingStatus(target === 'after-run' ? 'Queued for after this task…' : 'Steering update queued…');
      if (typeof listAiInbox === 'function') {
        const inbox = await Promise.resolve(listAiInbox(aiSessionId)).catch(() => null);
        if (inbox?.success) setInboxItems(inbox.inbox || []);
      }
    }
  }, [activeRunId, aiSessionId, assistantMode, currentUserId, editorSelection, editorSelectionSourceRef, followedRun, hasUnsavedChanges, isLoading, language, projectId, selectedEffort, selectedRoute, steerTarget, userMessage]);
  return {
    enabled,
    isPlatformMode: platformMode,
    messages: conversationMessages,
    userMessage,
    isLoading,
    loadingStatus,
    pendingApproval,
    apiKeyValid,
    credentialsChecked,
    openaiApiKey,
    credentialHint,
    modelOptions: assistantModelOptions,
    selectedRoute,
    selectedEffort,
    assistantMode,
    editorSelection,
    effortOptions: assistantEffortOptions,
    routeUnavailable,
    blockReason,
    canSend: !blockReason && (Boolean(userMessage.trim()) || assistantMode === 'review') && !isLoading,
    reviewOptions,
    reviewSettings,
    reviewEstimate,
    reviewApplying,
    setReviewOptions,
    saveReviewSettings,
    handleApplyReview,
    contextEnabled,
    multiAgentReviewEnabled,
    reviewMode,
    maxReviewRounds,
    recommendations,
    conversationHistoryRef,
    workingMemoryRef,
    sessionLearningRef,
    chatEndRef,
    aiUndoAvailable,
    aiUndoRunId,
    writeConflict,
    inboxItems,
    runDiffs,
    currentProject,
    currentUserId,
    comments,
    handleAddComment,
    handleResolveComment,
    // A run of another person on the study is going on: a message only waits its turn.
    steerLocked: Boolean(followedRun && followedRun.userId && followedRun.userId !== currentUserId),
    setUserMessage,
    setOpenaiApiKey,
    setContextEnabled,
    setMultiAgentReviewEnabled,
    setReviewMode,
    setMaxReviewRounds,
    setCustomPrompts,
    setAssistantMode,
    handleAssistantModeChange,
    requestAssistantModeChange,
    modeSwitch,
    handleModeSwitchChoice,
    handleSendMessage,
    handleCancelRun,
    handleApprovalDecision,
    handleSteerMessage,
    steerTarget,
    setSteerTarget,
    handleValidateApiKey,
    applyCredentialStatus,
    handleAssistantRouteChange,
    handleAssistantEffortChange,
    handleRevertAiChange,
    handleResolveWriteConflict,
    handleDiscardInbox,
    handleRunQualityChecks,
    handleClearHistory,
    handleDownloadHistory
  };
}
export function chatPropsFromAssistant(assistant) {
  if (!assistant) return {};
  return {
    messages: assistant.messages,
    userMessage: assistant.userMessage,
    isLoading: assistant.isLoading,
    loadingStatus: assistant.loadingStatus,
    pendingApproval: assistant.pendingApproval,
    apiKeyValid: assistant.apiKeyValid,
    credentialsChecked: assistant.credentialsChecked,
    openaiApiKey: assistant.openaiApiKey,
    credentialHint: assistant.credentialHint,
    isPlatformMode: assistant.isPlatformMode,
    contextEnabled: assistant.contextEnabled,
    multiAgentReviewEnabled: assistant.multiAgentReviewEnabled,
    reviewMode: assistant.reviewMode,
    maxReviewRounds: assistant.maxReviewRounds,
    recommendations: assistant.recommendations,
    currentProject: assistant.currentProject,
    conversationHistoryRef: assistant.conversationHistoryRef,
    workingMemoryRef: assistant.workingMemoryRef,
    sessionLearningRef: assistant.sessionLearningRef,
    onMessageChange: assistant.setUserMessage,
    onSendMessage: assistant.handleSendMessage,
    onCancelRun: assistant.handleCancelRun,
    onApprovalDecision: assistant.handleApprovalDecision,
    onSteerMessage: assistant.handleSteerMessage,
    steerTarget: assistant.steerTarget,
    onSteerTargetChange: assistant.setSteerTarget,
    editorSelection: assistant.editorSelection,
    onApiKeyChange: assistant.setOpenaiApiKey,
    onValidateApiKey: assistant.handleValidateApiKey,
    onContextToggle: assistant.setContextEnabled,
    onMultiAgentReviewToggle: assistant.setMultiAgentReviewEnabled,
    onReviewModeChange: assistant.setReviewMode,
    onMaxReviewRoundsChange: assistant.setMaxReviewRounds,
    onClearHistory: assistant.handleClearHistory,
    onDownloadHistory: assistant.handleDownloadHistory,
    onPromptsChange: assistant.setCustomPrompts,
    onCredentialsChange: assistant.applyCredentialStatus,
    chatEndRef: assistant.chatEndRef,
    aiUndoAvailable: assistant.aiUndoAvailable,
    aiUndoRunId: assistant.aiUndoRunId,
    writeConflict: assistant.writeConflict,
    inboxItems: assistant.inboxItems,
    currentUserId: assistant.currentUserId,
    steerLocked: assistant.steerLocked,
    runDiffs: assistant.runDiffs,
    onRevertAiChange: assistant.handleRevertAiChange,
    onResolveWriteConflict: assistant.handleResolveWriteConflict,
    onDiscardInbox: assistant.handleDiscardInbox,
    onRunQualityChecks: assistant.handleRunQualityChecks,
    modelOptions: assistant.modelOptions,
    selectedRoute: assistant.selectedRoute,
    selectedEffort: assistant.selectedEffort,
    assistantMode: assistant.assistantMode,
    effortOptions: assistant.effortOptions,
    onRouteChange: assistant.handleAssistantRouteChange,
    onEffortChange: assistant.handleAssistantEffortChange,
    onAssistantModeChange: assistant.requestAssistantModeChange || assistant.handleAssistantModeChange || assistant.setAssistantMode,
    modeSwitch: assistant.modeSwitch,
    onModeSwitchChoice: assistant.handleModeSwitchChoice,
    onClearEditorFocus: assistant.onClearEditorFocus,
    routeUnavailable: assistant.routeUnavailable,
    blockReason: assistant.blockReason,
    reviewOptions: assistant.reviewOptions,
    reviewSettings: assistant.reviewSettings,
    onReviewSettingsChange: assistant.saveReviewSettings,
    reviewEstimate: assistant.reviewEstimate,
    reviewApplying: assistant.reviewApplying,
    onReviewOptionsChange: assistant.setReviewOptions,
    onApplyReview: assistant.handleApplyReview
  };
}