import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useRegion } from '../../contexts/RegionContext';
import {
  Box,
  Card,
  TextField,
  IconButton,
  Typography,
  Paper,
  CircularProgress,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  FormControlLabel,
  Switch,
  Chip,
  List,
  ListItem,
  ListItemText,
  Divider,
  Tooltip,
  InputAdornment,
  Tabs,
  Tab,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  Alert,
  ButtonGroup,
  Snackbar,
  Stack,
  MenuItem,
  Select,
} from '@mui/material';
import ConfirmDialog from '../layout/ConfirmDialog';
import { isOthersMessage, queuedItemView } from '../../lib/sharedChat';
import {
  ExpandMore,
  Save,
  RestartAlt,
} from '@mui/icons-material';
import {
  ArrowUpward,
  StopCircle,
  Settings,
  SmartToy,
  Clear,
  Download,
  CheckCircle,
  TipsAndUpdates,
  History,
  Close,
  Code,
  Memory,
  WorkHistory,
  Chat,
  Refresh,
  AutoAwesome,
  ContentCopy,
} from '@mui/icons-material';
import { PROMPTS } from '../../config/prompts';
import AgentsEditor from './AgentsEditor';
import { listMcpConnections } from '../../lib/agentApi';
import ModelsSettings from './ModelsSettings';
import AssistantSettingsDialog from './AssistantSettingsDialog';
import {
  collapseRepeatedToolErrors,
  formatToolDiagnostics,
  isDraftWriteTool,
  processHeadline,
  stoppedBeforeSaving,
  pageWriteFacts,
  processTranscriptKey,
  readProcessExpanded,
  shouldShowToolDiagnostics,
  saveStatusFromRun,
  linkToCopyFromTools,
  studyCopyFromTools,
  dataDownloadFromTools,
  removedAnalysesFromTools,
  savedAnalysesFromTools,
  writeProcessExpanded,
  writeResultFromTools,
} from '../../hooks/surveyAssistantUtils';
import ChatMarkdown from './ChatMarkdown';
import ModelAccountNotice from './ModelAccountNotice';
import AssistantCopyLink from './AssistantCopyLink';
import AssistantOpenStudy from './AssistantOpenStudy';
import AssistantDownloadData from './AssistantDownloadData';
import { CHAT_GAP, chatBubbleSx, chatComposerRowSx, chatComposerSx, chatInputSx, chatListSx } from '../../lib/chatLook';
import { ReviewCard, ReviewComposerOptions } from './ReviewPanel';
import { reviewRoleEmoji, reviewRoleLabel } from '../../lib/reviewMode';
import { liveProgressLine, localizeLoadingStatus, replyWithLive, toolLabel, toolSummaryText } from '../../lib/assistantStatus';

function messageTools(msg) {
  const tools = msg?.tools || msg?.metadata?.tools;
  return Array.isArray(tools) ? tools : [];
}

function toolStatusLabel(status, t) {
  if (status === 'running') return t.aiSidebarToolRunning || 'running';
  if (status === 'error') return t.aiSidebarToolError || 'failed';
  if (status === 'unknown') return t.aiSidebarToolUnknown || 'unknown';
  return t.aiSidebarToolDone || 'done';
}

function toolSummary(tool) {
  const result = tool?.result;
  if (typeof result === 'string' && result.trim()) return result.trim();
  if (result && typeof result === 'object' && typeof result.summary === 'string') {
    return result.summary;
  }
  return '';
}

function approvalPreview(approval) {
  return approval?.arguments_preview || approval?.argumentsPreview || approval?.args || {};
}

function approvalTargetText(approval, t) {
  const preview = approvalPreview(approval);
  const projectId = preview.projectId || preview.project_id || approval?.projectId;
  if (!projectId) return '';
  return (t.aiSidebarApprovalProject || 'Project: {project}').replace('{project}', projectId);
}

// The AI asks to publish this study: said in the researcher's words, not as a tool name and a risk.
function isPublishApproval(approval) {
  return (approval?.tool_name || approval?.toolName) === 'survey_publish';
}

/** Why the platform asks before publishing: its walk-through of the page has not passed (Studio sends the verdict). */
function publishWalkNote(approval, t) {
  const walk = approvalPreview(approval).walk;
  if (!walk) return '';
  if (walk === 'running') return t.aiSidebarPublishWalkRunning || 'The automatic walk-through of the page has not finished yet.';
  return t.aiSidebarPublishWalkFailed || 'The automatic walk-through did not pass, so participants may get stuck or skip a part. See the note above the page on the Survey tab.';
}

// The AI asks to delete files from the image library: the platform worked out the list, shown here.
function isDeleteMediaApproval(approval) {
  return (approval?.tool_name || approval?.toolName) === 'survey_delete_media' && approvalPreview(approval).kind === 'delete_media';
}

// The AI asks to go back to an earlier published version: the platform says which one and what happens.
function isRestoreVersionApproval(approval) {
  return (approval?.tool_name || approval?.toolName) === 'survey_restore_version' && approvalPreview(approval).kind === 'restore_version';
}

function approvalPreviewText(approval) {
  const preview = approvalPreview(approval);
  const keys = ['confirm', 'versionLabel', 'publishedVersion', 'name', 'skillId', 'path'];
  const parts = keys
    .filter((key) => preview[key] != null && preview[key] !== '')
    .map((key) => `${key}=${typeof preview[key] === 'object' ? JSON.stringify(preview[key]) : preview[key]}`);
  const count = Array.isArray(preview.ids) ? preview.ids.length : (preview.count ?? preview.deleteCount);
  if (count != null && count !== '') parts.push(`count=${count}`);
  return parts.join(' · ');
}

/**
 * ChatAssistant Component
 * A ChatGPT-style interface for survey generation/adjustment
 */
export default function ChatAssistant({
  messages = [],
  userMessage,
  isLoading,
  loadingStatus = '',
  pendingApproval = null,
  apiKeyValid,
  // False while the platform is still asking which models this account has.
  credentialsChecked = true,
  openaiApiKey,
  credentialHint = '',
  isPlatformMode = false,
  assistantMode = 'agent',
  onAssistantModeChange,
  modeSwitch = null,
  onModeSwitchChoice,
  contextEnabled,
  multiAgentReviewEnabled = false,
  reviewMode = '1v1',
  maxReviewRounds = 3,
  currentProject,
  conversationHistoryRef,
  workingMemoryRef,
  sessionLearningRef,
  onMessageChange,
  onSendMessage,
  onCancelRun,
  onApprovalDecision,
  onSteerMessage,
  onApiKeyChange,
  onValidateApiKey,
  onContextToggle,
  onMultiAgentReviewToggle,
  onReviewModeChange,
  onMaxReviewRoundsChange,
  onClearHistory,
  onDownloadHistory,
  onPromptsChange,
  onCredentialsChange,
  chatEndRef,
  aiUndoAvailable = false,
  aiUndoRunId = null,
  writeConflict = null,
  inboxItems = [],
  runDiffs = {},
  onRevertAiChange,
  onResolveWriteConflict,
  onDiscardInbox,
  onRunQualityChecks,
  modelOptions = [],
  selectedRoute = '',
  selectedEffort = '',
  effortOptions = [],
  onRouteChange,
  onEffortChange,
  routeUnavailable = '',
  blockReason = '',
  variant = 'content',
  onOpenSilicon,
  fillHeight = false,
  settingsOpen: settingsOpenProp,
  onSettingsOpenChange,
  editorSelection = null,
  onClearEditorFocus,
  steerTarget = 'next-step',
  onSteerTargetChange,
  // The study's conversation is shared: whose messages are whose, and whether a run another
  // person started is going on (then a message only waits its turn).
  currentUserId = null,
  steerLocked = false,
  // Shown inside the message box, above the text field (Studio: what the researcher pointed at).
  composerTop = null,
  reviewOptions = null,
  reviewSettings = null,
  onReviewSettingsChange,
  reviewEstimate = null,
  reviewApplying = '',
  onReviewOptionsChange,
  onApplyReview,
}) {
  const { t, language } = useRegion();
  const navigate = useNavigate();
  // The run a message belongs to. A reply read back from the server may carry no run id of its own:
  // it then belongs to the run of the request above it.
  const runIdOfMessage = (index) => {
    const own = messages?.[index];
    if (own?.runId || own?.metadata?.runId) return own.runId || own.metadata.runId;
    if (own?.role === 'user') return null;
    for (let at = index - 1; at >= 0; at -= 1) {
      const item = messages[at];
      if (item?.runId || item?.metadata?.runId) return item.runId || item.metadata.runId;
      if (item?.role === 'user') return null;
    }
    return null;
  };
  // "Undo this change" takes back one run's change, so exactly one card offers it: the card of that
  // run. When the run of the undo or of the card is not known, it is the latest card with a change;
  // a card known to belong to another run never offers an undo it cannot do.
  const undoCardIndex = (() => {
    if (!aiUndoAvailable) return -1;
    let latestChange = -1;
    for (let at = (messages || []).length - 1; at >= 0; at -= 1) {
      const item = messages[at];
      if (!item || item.role === 'user') continue;
      if (!writeResultFromTools(collapseRepeatedToolErrors(messageTools(item)))) continue;
      if (latestChange < 0) latestChange = at;
      if (!aiUndoRunId) break;
      if (runIdOfMessage(at) === aiUndoRunId) return at;
    }
    if (latestChange < 0) return -1;
    return !aiUndoRunId || !runIdOfMessage(latestChange) ? latestChange : -1;
  })();
  const [internalSettingsOpen, setInternalSettingsOpen] = React.useState(false);
  const settingsOpen = settingsOpenProp ?? internalSettingsOpen;
  const setSettingsOpen = onSettingsOpenChange || setInternalSettingsOpen;
  const [activeTab, setActiveTab] = React.useState(0);
  const [codexConnected, setCodexConnected] = React.useState(false);
  const [codexStatusLoading, setCodexStatusLoading] = React.useState(Boolean(isPlatformMode));
  const [conversationData, setConversationData] = React.useState(null);
  const [workingMemoryData, setWorkingMemoryData] = React.useState(null);
  const [sessionLearningData, setSessionLearningData] = React.useState(null);

  React.useEffect(() => {
    let cancelled = false;
    if (!isPlatformMode) {
      setCodexConnected(false);
      setCodexStatusLoading(false);
      return undefined;
    }
    setCodexStatusLoading(true);
    Promise.resolve()
      .then(() => (typeof listMcpConnections === 'function' ? listMcpConnections() : { connections: [] }))
      .then((result) => {
        if (cancelled) return;
        setCodexConnected(Boolean(result?.connections?.length));
      })
      .catch(() => {
        if (!cancelled) setCodexConnected(false);
      })
      .finally(() => {
        if (!cancelled) setCodexStatusLoading(false);
      });
    return () => { cancelled = true; };
  }, [isPlatformMode, apiKeyValid]);
  
  // States for managing prompts (per project)
  const [prompts, setPrompts] = React.useState(() => {
    if (!currentProject?.id) return PROMPTS;
    const stored = localStorage.getItem(`customPrompts_${currentProject.id}`);
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        // Validate that stored prompts have all required keys and non-empty values
        if (parsed.generate && parsed.adjust && parsed.question && parsed.intentDetection &&
            parsed.generate.length > 200 && parsed.adjust.length > 200) {
          console.log('✅ Loaded custom prompts for project:', currentProject.id);
          return parsed;
        } else {
          console.log('⚠️ Stored prompts incomplete, using defaults');
          localStorage.removeItem(`customPrompts_${currentProject.id}`);
          return PROMPTS;
        }
      } catch (e) {
        console.log('⚠️ Failed to parse stored prompts, using defaults');
        localStorage.removeItem(`customPrompts_${currentProject.id}`);
        return PROMPTS;
      }
    }
    console.log('✅ Using default prompts for project:', currentProject.id);
    return PROMPTS;
  });
  const [promptsModified, setPromptsModified] = React.useState(false);
  const [promptSnackbar, setPromptSnackbar] = React.useState({ open: false, message: '', severity: 'success' });
  const [confirmDialog, setConfirmDialog] = React.useState(null);
  const sendBlocked = Boolean(blockReason || !apiKeyValid || routeUnavailable || isLoading);
  // The first second after opening: models are not known yet, so say nothing
  // about setting one up (most accounts have one).
  const checkingModels = Boolean(isPlatformMode && !credentialsChecked && !apiKeyValid);
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);

  React.useEffect(() => {
    if (!isLoading) {
      setElapsedSeconds(0);
      return undefined;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.max(1, Math.round((Date.now() - startedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isLoading]);

  // States for Research Context (per project)
  const [researchContext, setResearchContext] = React.useState(() => {
    if (!currentProject?.id) {
      return {
        topic: '',
        requirements: '',
        scenario: 'street view',
        customScenarios: []
      };
    }
    const stored = localStorage.getItem(`researchContext_${currentProject.id}`);
    if (stored) {
      try {
        return JSON.parse(stored);
      } catch (e) {
        return {
          topic: '',
          requirements: '',
          scenario: 'street view',
          customScenarios: []
        };
      }
    }
    return {
      topic: '',
      requirements: '',
      scenario: 'street view',
      customScenarios: []
    };
  });
  const [newScenario, setNewScenario] = React.useState('');
  const [processOpen, setProcessOpen] = React.useState({});
  const [diffOpen, setDiffOpen] = React.useState({});
  const [hasNewMessages, setHasNewMessages] = React.useState(false);
  const stickToBottomRef = React.useRef(true);
  // A message that arrives while the chat is open rises in once; history
  // loaded in a batch (or a switched conversation) just appears.
  const seenMessageIdsRef = React.useRef(new Set());
  const enterMessageIdsRef = React.useRef(new Set());
  {
    const fresh = messages.filter((m) => m?.id && !seenMessageIdsRef.current.has(m.id));
    if (fresh.length) {
      if (seenMessageIdsRef.current.size > 0 && fresh.length <= 2) {
        fresh.forEach((m) => enterMessageIdsRef.current.add(m.id));
      }
      fresh.forEach((m) => seenMessageIdsRef.current.add(m.id));
    }
  }
  const scrollBoxRef = React.useRef(null);
  
  // Flag to prevent saving during project switch
  const isLoadingProjectData = React.useRef(false);
  
  // Predefined scenario options
  const predefinedScenarios = [
    'general purpose',
    'street view',
    'building facade',
    'window view',
    'aerial view'
  ];

  // Listen for research context updates from AI
  React.useEffect(() => {
    const handleResearchContextUpdate = (event) => {
      console.log('🔬 Research context updated from AI:', event.detail);
      setResearchContext(event.detail);
    };

    window.addEventListener('researchContextUpdated', handleResearchContextUpdate);
    
    return () => {
      window.removeEventListener('researchContextUpdated', handleResearchContextUpdate);
    };
  }, []);

  React.useEffect(() => {
    const box = scrollBoxRef.current;
    if (!box) return undefined;
    const onScroll = () => {
      const distance = box.scrollHeight - box.scrollTop - box.clientHeight;
      stickToBottomRef.current = distance < 48;
      if (stickToBottomRef.current) setHasNewMessages(false);
    };
    box.addEventListener('scroll', onScroll, { passive: true });
    return () => box.removeEventListener('scroll', onScroll);
  }, []);

  React.useEffect(() => {
    const box = scrollBoxRef.current;
    if (!box) return;
    if (stickToBottomRef.current) {
      if (typeof chatEndRef?.current?.scrollIntoView === 'function') {
        chatEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      }
      setHasNewMessages(false);
    } else {
      setHasNewMessages(true);
    }
  }, [messages, isLoading, loadingStatus, chatEndRef]);

  React.useEffect(() => {
    const box = scrollBoxRef.current;
    const viewport = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!box || !viewport) return undefined;
    let lastHeight = viewport.height;
    const onResize = () => {
      const next = viewport.height;
      if (Math.abs(next - lastHeight) < 24) return;
      lastHeight = next;
      if (stickToBottomRef.current) return;
      const saved = box.scrollTop;
      requestAnimationFrame(() => {
        box.scrollTop = saved;
      });
    };
    viewport.addEventListener('resize', onResize);
    return () => viewport.removeEventListener('resize', onResize);
  }, []);
  
  // Notify parent when prompts change
  React.useEffect(() => {
    if (onPromptsChange) {
      onPromptsChange(prompts);
    }
    // Debug: log prompts length
    console.log('📝 Current prompts:', {
      generate: prompts.generate?.length || 0,
      adjust: prompts.adjust?.length || 0,
      question: prompts.question?.length || 0,
      intentDetection: prompts.intentDetection?.length || 0
    });
  }, [prompts, onPromptsChange]);
  
  // Save research context to localStorage when it changes (per project)
  React.useEffect(() => {
    if (currentProject?.id && !isLoadingProjectData.current) {
      localStorage.setItem(`researchContext_${currentProject.id}`, JSON.stringify(researchContext));
      console.log('💾 Research context saved for project:', currentProject.id, researchContext);
    }
  }, [researchContext, currentProject?.id]);

  // Reload settings when project changes
  React.useEffect(() => {
    if (currentProject?.id) {
      isLoadingProjectData.current = true;
      
      // Load prompts for this project
      const storedPrompts = localStorage.getItem(`customPrompts_${currentProject.id}`);
      if (storedPrompts) {
        try {
          const parsed = JSON.parse(storedPrompts);
          if (parsed.generate && parsed.adjust && parsed.question && parsed.intentDetection) {
            setPrompts(parsed);
            console.log('✅ Loaded prompts for project:', currentProject.id);
          } else {
            setPrompts(PROMPTS);
          }
        } catch (e) {
          setPrompts(PROMPTS);
        }
      } else {
        setPrompts(PROMPTS);
      }

      // Load research context for this project
      const storedResearch = localStorage.getItem(`researchContext_${currentProject.id}`);
      if (storedResearch) {
        try {
          setResearchContext(JSON.parse(storedResearch));
          console.log('✅ Loaded research context for project:', currentProject.id);
        } catch (e) {
          setResearchContext({
            topic: '',
            requirements: '',
            scenario: 'street view',
            customScenarios: []
          });
        }
      } else {
        setResearchContext({
          topic: '',
          requirements: '',
          scenario: 'street view',
          customScenarios: []
        });
      }
      
      setPromptsModified(false);
      
      // Re-enable saving after a brief delay to ensure all state updates complete
      setTimeout(() => {
        isLoadingProjectData.current = false;
      }, 100);
    }
  }, [currentProject?.id]);
  
  const reviewActive = Boolean(isPlatformMode && assistantMode === 'review' && reviewSettings?.enabled !== false);
  const handleKeyPress = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (isLoading && userMessage.trim()) onSteerMessage?.();
      else if (!sendBlocked && (userMessage.trim() || reviewActive)) onSendMessage();
    }
  };
  
  const handlePromptChange = (key, value) => {
    setPrompts(prev => ({ ...prev, [key]: value }));
    setPromptsModified(true);
  };
  
  const handleSavePrompts = () => {
    if (currentProject?.id) {
      localStorage.setItem(`customPrompts_${currentProject.id}`, JSON.stringify(prompts));
      setPromptsModified(false);
      setPromptSnackbar({ open: true, message: 'Prompts saved successfully for this project!', severity: 'success' });
    } else {
      setPromptSnackbar({ open: true, message: 'No project selected', severity: 'warning' });
    }
  };
  
  const handleClearClick = () => {
    setConfirmDialog({
      title: t.aiClearHistoryTitle,
      message: t.aiClearHistoryMessage,
      confirmLabel: t.aiClearHistoryConfirm,
      confirmColor: 'error',
      onConfirm: () => {
        setConfirmDialog(null);
        onClearHistory?.();
      },
    });
  };

  const composerPlaceholder = isLoading
    ? (t.aiSidebarSteerPlaceholder || 'Add an instruction to the running Agent…')
    : blockReason === 'no-project'
    ? t.aiSidebarSelectProject
    : ((apiKeyValid && !routeUnavailable) || checkingModels
      ? (reviewActive ? (t.aiReviewPlaceholder || t.aiSidebarComposerPlaceholder) : t.aiSidebarComposerPlaceholder)
      : t.aiSidebarComposerDisabled);

  const emptyTitle = t.aiSidebarEmptyTitle;
  const emptyBody = blockReason === 'no-project'
    ? t.aiSidebarNoProject
    : (apiKeyValid ? t.aiSidebarEmptyReady : (checkingModels ? '' : t.aiSidebarEmptyConnect));

  const handleResetPrompts = () => {
    setConfirmDialog({
      title: 'Reset prompts',
      message: 'Are you sure you want to reset all prompts to default values for this project?',
      confirmLabel: 'Reset',
      confirmColor: 'error',
      onConfirm: () => {
        setConfirmDialog(null);
        setPrompts(PROMPTS);
        if (currentProject?.id) {
          localStorage.removeItem(`customPrompts_${currentProject.id}`);
        }
        setPromptsModified(false);
        setPromptSnackbar({ open: true, message: 'Prompts reset to defaults!', severity: 'info' });
      },
    });
  };

  const addCustomScenario = () => {
    const scenario = newScenario.trim().toLowerCase();
    if (!scenario || [...predefinedScenarios, ...researchContext.customScenarios].includes(scenario)) return;
    setResearchContext({
      ...researchContext,
      scenario,
      customScenarios: [...researchContext.customScenarios, scenario],
    });
    setNewScenario('');
  };

  const chatBody = (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        flex: fillHeight ? 1 : undefined,
        minHeight: 0,
        height: fillHeight ? '100%' : undefined,
        bgcolor: 'background.paper',
      }}
    >
      <Box
        sx={{
          flex: 1,
          minHeight: fillHeight ? 0 : 280,
          height: fillHeight ? undefined : 400,
          overflowY: 'auto',
          ...chatListSx,
        }}
        ref={scrollBoxRef}
      >
        {editorSelection?.questionName || editorSelection?.pageName ? (
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5, flexWrap: 'wrap' }}>
            <Chip
              size="small"
              label={[
                editorSelection.pageName ? `页 ${editorSelection.pageName}` : null,
                editorSelection.questionName ? `题 ${editorSelection.questionName}` : null,
                editorSelection.dirty ? '尚未保存' : null,
              ].filter(Boolean).join(' · ')}
              onDelete={onClearEditorFocus}
            />
          </Stack>
        ) : null}
        {messages.length === 0 ? (
          <Box
            sx={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              minHeight: '100%',
              px: 2,
              textAlign: 'center',
            }}
          >
            <Box
              sx={{
                display: 'grid',
                placeItems: 'center',
                width: 44,
                height: 44,
                mb: 2,
                borderRadius: 3,
                color: 'primary.main',
                bgcolor: 'action.hover',
              }}
            >
              <SmartToy sx={{ fontSize: 24 }} />
            </Box>
            <Typography variant="subtitle1" sx={{ mb: 0.75, fontWeight: 600 }}>
              {emptyTitle}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 340, lineHeight: 1.6 }}>
              {emptyBody}
            </Typography>
          </Box>
        ) : (
          <Stack spacing={CHAT_GAP}>
            {writeConflict ? (
              <Box sx={{ p: 1.25, border: '1px solid', borderColor: 'warning.light', borderRadius: 1 }}>
                <Typography variant="caption" sx={{ display: 'block', mb: 0.75 }}>
                  {t.aiWriteConflict || 'Editor has unsaved changes. Save before executing this request, or return to the editor.'}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                  {writeConflict.message}
                </Typography>
                <Stack direction="row" spacing={1}>
                  <Button size="small" variant="contained" onClick={() => onResolveWriteConflict?.('save')}>
                    {t.aiSaveThenRun || 'Save then execute'}
                  </Button>
                  <Button size="small" onClick={() => onResolveWriteConflict?.('dismiss')}>
                    {t.aiReturnToEditor || 'Return to settings'}
                  </Button>
                </Stack>
              </Box>
            ) : null}
            {inboxItems.length > 0 ? (
              <Box sx={{ p: 1, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
                <Typography variant="caption" sx={{ fontWeight: 700 }}>{t.aiQueueTitle || 'Queued tasks'}</Typography>
                {inboxItems.map((item) => {
                  // Another person's queued message shows their name; only the sender can take it back.
                  const queued = queuedItemView(item, currentUserId);
                  return (
                    <Stack key={item.id} direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }} data-testid="ai-queued-item">
                      <Chip size="small" label={queued.name || (item.target === 'after-run' ? (t.aiQueueAfter || 'After this task') : (t.aiQueueNow || 'Steer current'))} />
                      <Typography variant="caption" sx={{ flex: 1 }} noWrap>{item.content}</Typography>
                      {queued.mine && <Button size="small" onClick={() => onDiscardInbox?.(item.id)}>{t.aiQueueCancel || 'Cancel'}</Button>}
                    </Stack>
                  );
                })}
              </Box>
            ) : null}
            {messages.map((msg, index) => {
              const isUser = msg.role === 'user';
              const isSystem = msg.role === 'system';
              // In a shared conversation another person's message carries their name above it.
              const othersName = isUser && isOthersMessage(msg, currentUserId) ? msg.metadata.author.name : '';
              return (
                <Box
                  key={msg.id}
                  className={enterMessageIdsRef.current.has(msg.id) ? 'sp-enter' : undefined}
                  sx={{
                    display: 'flex',
                    justifyContent: isUser ? 'flex-end' : 'flex-start',
                  }}
                >
                  {isSystem ? (
                    <Box
                      sx={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 1,
                        width: '100%',
                        px: 1.25,
                        py: 1,
                        borderRadius: 2,
                        bgcolor: msg.metadata?.error ? 'rgba(211, 47, 47, 0.08)' : 'action.hover',
                        color: msg.metadata?.error ? 'error.main' : 'text.secondary',
                      }}
                    >
                      <Typography variant="caption" sx={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>
                        {msg.content}
                      </Typography>
                    </Box>
                  ) : (
                    <Box sx={{ maxWidth: isUser ? '88%' : '94%', minWidth: 0 }}>
                      {othersName ? (
                        <Typography variant="caption" color="text.secondary" data-testid="ai-msg-author" sx={{ display: 'block', textAlign: 'right', mb: 0.25, px: 0.5 }}>
                          {othersName}
                        </Typography>
                      ) : null}
                      <Box
                        data-testid={isUser ? 'ai-msg-user' : 'ai-msg-assistant'}
                        sx={{
                          // The same bubbles as every AI chat on the site (chatLook).
                          ...chatBubbleSx(isUser, Boolean(isUser || msg.content)),
                          border: msg.metadata?.error ? '1px solid' : 0,
                          borderColor: 'error.main',
                        }}
                      >
                        {(() => {
                          const tools = collapseRepeatedToolErrors(messageTools(msg));
                          // A run the researcher stopped is over, whatever its last step still says.
                          // The steps are in the message before the "Stopped." line.
                          const stopped = msg.metadata?.actionType === 'cancelled' || messages[index + 1]?.metadata?.actionType === 'cancelled';
                          // "Not now" to a question of the run (which tool it was for): kept by the server, and on the line written here at once.
                          const declined = msg.metadata?.declined || messages[index + 1]?.metadata?.declined || null;
                          const running = !stopped && !declined && (tools.some((tool) => tool.status === 'running') || Boolean(isLoading && index === messages.length - 1));
                          const nothingSaved = !running && stoppedBeforeSaving(tools, { stopped });
                          const failed = tools.some((tool) => tool.status === 'error');
                          const writeDone = writeResultFromTools(tools);
                          const msgRunId = runIdOfMessage(index);
                          // The page writer ran and handed the page back as it was: no tick, and said in plain sight.
                          const pageSame = !running && pageWriteFacts(tools)?.unchanged === true;
                          const processKey = processTranscriptKey(msg);
                          const storedOpen = readProcessExpanded(
                            typeof window !== 'undefined' ? window.sessionStorage : null,
                            processKey,
                          );
                          // The steps stay folded (one line) unless the researcher opens them.
                          const open = processOpen[processKey] ?? storedOpen ?? false;
                          const showDiagnostics = (tool) => shouldShowToolDiagnostics(tool.name, tool.diagnostics);
                          return (
                            <>
                              {!isUser && tools.length > 0 && (
                                <Accordion
                                  disableGutters
                                  expanded={open}
                                  onChange={(_, next) => {
                                    setProcessOpen((current) => ({ ...current, [processKey]: next }));
                                    writeProcessExpanded(
                                      typeof window !== 'undefined' ? window.sessionStorage : null,
                                      processKey,
                                      next,
                                    );
                                  }}
                                  data-testid="ai-msg-steps"
                                  sx={{
                                    mt: 0,
                                    mb: 0.75,
                                    boxShadow: 'none',
                                    bgcolor: 'transparent',
                                    border: 0,
                                    '&:before': { display: 'none' },
                                  }}
                                >
                                  <AccordionSummary
                                    expandIcon={<ExpandMore sx={{ fontSize: 16 }} />}
                                    sx={{ minHeight: 24, px: 0, justifyContent: 'flex-start', '& .MuiAccordionSummary-content': { my: 0, flexGrow: 0, mr: 0.5 } }}
                                  >
                                    <Typography
                                      variant="caption"
                                      data-testid={pageSame ? 'ai-msg-page-unchanged' : undefined}
                                      sx={{ fontWeight: pageSame ? 700 : 500, color: failed && !running ? 'error.main' : (pageSame ? 'warning.dark' : 'text.secondary') }}
                                    >
                                      {(failed && !running) || pageSame || nothingSaved || declined ? '' : (running ? '' : '✓ ')}
                                      {processHeadline(tools, { running, stopped, declined, language })}
                                    </Typography>
                                  </AccordionSummary>
                                  <AccordionDetails sx={{ px: 0, pt: 0.5, display: 'grid', gap: 0.6 }}>
                                    {tools.map((tool, toolIndex) => {
                                      const summary = toolSummary(tool);
                                      const diagnostics = tool.diagnostics;
                                      const current = running && tool.status === 'running';
                                      return (
                                        <Box
                                          key={`${msg.id || index}-tool-${tool.id || tool.name || toolIndex}`}
                                          sx={{
                                            px: 1,
                                            py: 0.6,
                                            borderRadius: 1,
                                            border: '1px solid',
                                            borderColor: tool.status === 'error' ? 'error.light' : 'divider',
                                            bgcolor: current ? 'action.hover' : 'background.paper',
                                            opacity: running && !current && tool.status !== 'error' ? 0.7 : 1,
                                          }}
                                        >
                                          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                                            <Typography variant="caption" sx={{ fontWeight: 600 }}>
                                              {tool.review?.role ? `${reviewRoleEmoji(tool.review.role)} ${reviewRoleLabel(tool.review.role, t)} · ` : ''}
                                              {toolLabel(tool, language) || t.aiSidebarToolUnknown}
                                              {tool.repeatCount > 1 ? ` ×${tool.repeatCount}` : ''}
                                            </Typography>
                                            <Typography
                                              variant="caption"
                                              sx={{
                                                color: tool.status === 'error'
                                                  ? 'error.main'
                                                  : tool.status === 'running'
                                                    ? 'primary.main'
                                                    : 'text.secondary',
                                              }}
                                            >
                                              {toolStatusLabel(tool.status, t)}
                                            </Typography>
                                          </Box>
                                          {summary ? (
                                            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>
                                              {toolSummaryText(summary, language)}
                                            </Typography>
                                          ) : null}
                                          {showDiagnostics(tool) ? (
                                            <Accordion disableGutters sx={{ boxShadow: 'none', '&:before': { display: 'none' } }}>
                                              <AccordionSummary sx={{ minHeight: 28, px: 0 }}>
                                                <Typography variant="caption" color="text.secondary">{/^en/i.test(String(language || '')) ? 'Details' : '诊断详情'}</Typography>
                                              </AccordionSummary>
                                              <AccordionDetails sx={{ px: 0, pt: 0 }}>
                                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontFamily: 'monospace', whiteSpace: 'pre-wrap' }}>
                                                  {formatToolDiagnostics(diagnostics)}
                                                </Typography>
                                                <Tooltip title={t.aiSidebarCopyDiagnostics || 'Copy diagnostics'}>
                                                  <IconButton
                                                    size="small"
                                                    aria-label={t.aiSidebarCopyDiagnostics || 'Copy diagnostics'}
                                                    onClick={() => {
                                                      const text = formatToolDiagnostics(diagnostics);
                                                      if (text) navigator.clipboard?.writeText(text);
                                                    }}
                                                  >
                                                    <ContentCopy sx={{ fontSize: 12 }} />
                                                  </IconButton>
                                                </Tooltip>
                                              </AccordionDetails>
                                            </Accordion>
                                          ) : null}
                                        </Box>
                                      );
                                    })}
                                  </AccordionDetails>
                                </Accordion>
                              )}
                              {!isUser && msg.metadata?.review ? (
                                <ReviewCard
                                  review={msg.metadata.review}
                                  runId={msg.runId || msg.metadata.review.runId}
                                  t={t}
                                  isLoading={isLoading}
                                  applying={reviewApplying}
                                  onApply={onApplyReview}
                                />
                              ) : null}
                              {!isUser && msg.metadata?.questionModeWriteRefused && msg.metadata?.pendingWrite ? (
                                <Button
                                  size="small"
                                  variant="outlined"
                                  sx={{ mb: 1 }}
                                  onClick={() => onSendMessage?.({
                                    message: msg.metadata.pendingWrite,
                                    assistantMode: 'adjust',
                                  })}
                                >
                                  切换到调整并执行本条
                                </Button>
                              ) : null}
                              {!isUser && writeDone && !running && !msg.metadata?.questionModeWriteRefused ? (
                                <Box sx={{ mb: 1, p: 1, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
                                  <Typography variant="caption" sx={{ fontWeight: 700, display: 'block' }}>
                                    {t.aiChangeCardTitle || '修改结果'}
                                  </Typography>
                                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                                    {(() => {
                                      const status = saveStatusFromRun(msg, writeDone);
                                      if (status === 'saved_verified') return t.aiChangeVerified || '已保存并核对';
                                      if (status === 'saved') return t.aiChangeSaved || '已保存';
                                      if (status === 'save_failed') return t.aiChangeSaveFailed || '保存失败';
                                      return t.aiChangeVerifyIncomplete || '核对未完成';
                                    })()}
                                  </Typography>
                                  {diffOpen[msgRunId] ? (
                                    (runDiffs[msgRunId] || []).length
                                      ? (runDiffs[msgRunId] || []).slice(0, 16).map((change, index) => (
                                        <Typography key={`${msgRunId}-diff-${index}`} variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                                          {change.target}.{change.field}
                                          {change.from != null ? ` ${String(change.from).slice(0, 40)} →` : ''}
                                          {change.to != null ? ` ${String(change.to).slice(0, 40)}` : ''}
                                        </Typography>
                                      ))
                                      : (
                                        <Typography variant="caption" color="text.secondary">
                                          {t.aiChangeNoDiff || '没有可展示的字段变化'}
                                        </Typography>
                                      )
                                  ) : null}
                                <Stack direction="row" spacing={1} sx={{ mt: 0.75, flexWrap: 'wrap' }}>
                                  <Button size="small" onClick={() => window.dispatchEvent(new CustomEvent('sp-assistant-open-preview'))}>
                                    {/^en/i.test(String(language || '')) ? 'Open preview' : '打开预览'}
                                  </Button>
                                  <Button
                                    size="small"
                                    onClick={() => {
                                      setDiffOpen((current) => ({ ...current, [msgRunId]: !current[msgRunId] }));
                                    }}
                                  >
                                    {/^en/i.test(String(language || '')) ? 'Show changes' : '查看修改'}
                                  </Button>
                                  {aiUndoAvailable && index === undoCardIndex && (
                                    <Button size="small" color="warning" data-testid="ai-undo-this-change" onClick={() => onRevertAiChange?.(msgRunId)}>
                                      {/^en/i.test(String(language || '')) ? 'Undo this change' : '撤销本次修改'}
                                    </Button>
                                  )}
                                </Stack>
                                </Box>
                              ) : null}
                              {/* An analysis the AI saved is on the Results page: one press goes there. */}
                              {!isUser && !running && (savedAnalysesFromTools(tools).length > 0 || removedAnalysesFromTools(tools).length > 0) ? (
                                <Button size="small" variant="outlined" sx={{ mb: 1 }} data-testid="ai-open-results"
                                  onClick={() => window.dispatchEvent(new CustomEvent('sp-assistant-open-results'))}>
                                  {/^en/i.test(String(language || '')) ? 'Open Results' : '打开结果页'}
                                </Button>
                              ) : null}
                              {/* Recruitment or a short link set up by the AI: the link is copied exactly, with one press. */}
                              {!isUser && !running ? <AssistantCopyLink link={linkToCopyFromTools(tools)} language={language} /> : null}
                              {/* A copy of the study made by the AI: one press opens it. */}
                              {!isUser && !running ? <AssistantOpenStudy study={studyCopyFromTools(tools)} language={language} /> : null}
                              {/* The study's data offered by the AI: one press downloads it (the Results tab's own download). */}
                              {!isUser && !running ? <AssistantDownloadData download={dataDownloadFromTools(tools)} project={currentProject} language={language} /> : null}
                              {isUser ? (
                                msg.content ? (
                                  <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', lineHeight: 1.6, overflowWrap: 'anywhere', color: 'inherit' }}>
                                    {msg.content}
                                  </Typography>
                                ) : null
                              ) : msg.metadata?.modelAccount ? (
                                // The researcher's own model account refused: plain words and the ways out.
                                <ModelAccountNotice
                                  account={msg.metadata.modelAccount}
                                  language={language}
                                  latest={index === messages.length - 1 && !isLoading}
                                  modelOptions={isPlatformMode ? modelOptions : []}
                                  lastRequest={[...messages.slice(0, index)].reverse().find((item) => item.role === 'user')?.content || ''}
                                  disabled={isLoading}
                                  onRouteChange={onRouteChange}
                                  onSendMessage={onSendMessage}
                                />
                              ) : (msg.metadata?.review ? null : (
                                // While the AI writes its answer, the words appear as they come.
                                <ChatMarkdown>{replyWithLive(msg, running)}</ChatMarkdown>
                              ))}
                              {/* Ready-made starts the researcher can press, under the question that offers them. */}
                              {!isUser && index === messages.length - 1 && !isLoading && (msg.metadata?.suggestions || []).length ? (
                                <Stack spacing={0.75} sx={{ mt: 1 }} data-testid="ai-suggestions">
                                  {msg.metadata.suggestions.map((text) => (
                                    <Button
                                      key={text}
                                      size="small"
                                      variant="outlined"
                                      sx={{ justifyContent: 'flex-start', textAlign: 'left', textTransform: 'none', fontWeight: 400 }}
                                      disabled={sendBlocked}
                                      onClick={() => onSendMessage?.({ message: text })}
                                    >
                                      {text}
                                    </Button>
                                  ))}
                                </Stack>
                              ) : null}
                            </>
                          );
                        })()}
                      </Box>
                    </Box>
                  )}
                </Box>
              );
            })}
            {hasNewMessages && (
              <Button
                size="small"
                onClick={() => {
                  stickToBottomRef.current = true;
                  setHasNewMessages(false);
                  chatEndRef?.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                }}
              >
                有新消息
              </Button>
            )}
            {isLoading && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <CircularProgress size={14} thickness={5} />
                <Box>
                  <Typography
                    variant="body2"
                    className="sp-pulse"
                    sx={{ fontWeight: 500, color: 'text.secondary' }}
                  >
                    {localizeLoadingStatus(pendingApproval ? 'Waiting for your approval…' : loadingStatus, t) || t.aiSidebarStatusThinking || loadingStatus}
                  </Typography>
                  {(() => {
                    // What the AI is doing right now: its thinking, or how far the page writer has got.
                    const latest = [...(messages || [])].reverse().find((item) => item?.role !== 'user');
                    const line = liveProgressLine(latest?.metadata?.live, language);
                    return line ? (
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        data-testid="ai-live-progress"
                        sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', fontStyle: 'italic', maxWidth: 560 }}
                      >
                        {line}
                      </Typography>
                    ) : null;
                  })()}
                  {isLoading && elapsedSeconds > 0 && (
                    <Typography variant="caption" color="text.disabled" sx={{ display: 'block' }}>
                      {(t.aiSidebarElapsed || '{seconds}s').replace('{seconds}', String(elapsedSeconds))}
                    </Typography>
                  )}
                </Box>
              </Box>
            )}
            <div ref={chatEndRef} />
          </Stack>
        )}
      </Box>

      <Box
        sx={{
          flexShrink: 0,
          px: 1.5,
          pb: { xs: 'max(12px, env(safe-area-inset-bottom, 0px))', sm: 1.5 },
          pt: 0.5,
        }}
      >
        {routeUnavailable && (
          <Alert severity="warning" sx={{ mb: 1, borderRadius: 2 }}>{t.aiSidebarModelUnavailable}</Alert>
        )}
        {blockReason === 'no-project' && (
          <Alert severity="info" sx={{ mb: 1, borderRadius: 2 }}>{t.aiSidebarSelectProject}</Alert>
        )}
        {pendingApproval && isPublishApproval(pendingApproval) && (
          <Alert
            severity="info"
            data-testid="ai-approve-publish"
            sx={{ mb: 1, borderRadius: 2, '& .MuiAlert-message': { flex: 1, minWidth: 0 } }}
          >
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              {t.aiSidebarPublishAsk || 'Publish this study now?'}
            </Typography>
            <Typography variant="caption" display="block">
              {t.aiSidebarPublishHelp || 'Participants who open the link get this version; later changes reach them only after publishing again.'}
            </Typography>
            {publishWalkNote(pendingApproval, t) && (
              <Typography variant="caption" display="block" color="warning.dark" data-testid="ai-approve-publish-walk">
                {publishWalkNote(pendingApproval, t)}
              </Typography>
            )}
            <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 1 }}>
              <Button size="small" color="inherit" onClick={() => onApprovalDecision?.(false)} sx={{ whiteSpace: 'nowrap', textTransform: 'none' }}>
                {t.aiSidebarPublishDeny || 'Not now'}
              </Button>
              <Button size="small" variant="contained" disableElevation onClick={() => onApprovalDecision?.(true)} sx={{ whiteSpace: 'nowrap', textTransform: 'none' }}>
                {t.aiSidebarPublishApprove || 'Publish'}
              </Button>
            </Stack>
          </Alert>
        )}
        {pendingApproval && isDeleteMediaApproval(pendingApproval) && (() => {
          const preview = approvalPreview(pendingApproval);
          const count = Number(preview.count) || 0;
          const names = Array.isArray(preview.names) ? preview.names : [];
          const fill = (text, values) => Object.entries(values).reduce((out, [key, value]) => out.replace(`{${key}}`, value), text);
          const inPublished = Number(preview.inPublished) || 0;
          const emptied = Array.isArray(preview.surveyFoldersEmptied) ? preview.surveyFoldersEmptied : [];
          const named = Array.isArray(preview.namedInSurvey) ? preview.namedInSurvey : [];
          return (
            <Alert
              severity="warning"
              data-testid="ai-approve-delete-media"
              sx={{ mb: 1, borderRadius: 2, '& .MuiAlert-message': { flex: 1, minWidth: 0 } }}
            >
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {count === 1
                  ? (t.aiSidebarDeleteAskOne || 'Delete this file from the image library?')
                  : fill(t.aiSidebarDeleteAskMany || 'Delete these {count} files from the image library?', { count })}
              </Typography>
              <Box
                data-testid="ai-approve-delete-media-files"
                sx={{ mt: 0.5, mb: 0.5, maxHeight: 132, overflowY: 'auto', fontSize: 12, lineHeight: 1.5, color: 'text.secondary', wordBreak: 'break-all' }}
              >
                {names.map((name) => <div key={name}>{name}</div>)}
                {preview.more ? <div>{fill(t.aiSidebarDeleteMore || '… and {count} more', { count: preview.more })}</div> : null}
              </Box>
              {inPublished > 0 && (
                <Typography variant="caption" display="block">
                  {fill(inPublished === 1
                    ? (t.aiSidebarDeleteHelpPublishedOne || '{count} of them is in the published version: participants still get it until you publish again.')
                    : (t.aiSidebarDeleteHelpPublishedMany || '{count} of them are in the published version: participants still get them until you publish again.'), { count: inPublished })}
                </Typography>
              )}
              {emptied.length > 0 && (
                <Typography variant="caption" display="block" color="warning.dark" data-testid="ai-approve-delete-media-emptied">
                  {fill(t.aiSidebarDeleteEmptied || 'The survey takes its images from the folder {folders}, which will be empty after this.', { folders: emptied.join(', ') })}
                </Typography>
              )}
              {named.length > 0 && (
                <Typography variant="caption" display="block" color="warning.dark">
                  {fill(t.aiSidebarDeleteNamed || 'The survey names {files}: where it shows them there will be no image.', { files: `${named.slice(0, 3).join(', ')}${(preview.namedInSurveyCount || named.length) > 3 ? ' …' : ''}` })}
                </Typography>
              )}
              <Typography variant="caption" display="block">
                {t.aiSidebarDeleteHelp || 'This cannot be undone.'}
              </Typography>
              <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 1 }}>
                <Button size="small" color="inherit" onClick={() => onApprovalDecision?.(false)} data-testid="ai-approve-delete-media-no" sx={{ whiteSpace: 'nowrap', textTransform: 'none' }}>
                  {t.aiSidebarDeleteDeny || 'Keep them'}
                </Button>
                <Button size="small" color="error" variant="contained" disableElevation onClick={() => onApprovalDecision?.(true)} data-testid="ai-approve-delete-media-yes" sx={{ whiteSpace: 'nowrap', textTransform: 'none' }}>
                  {t.aiSidebarDeleteApprove || 'Delete'}
                </Button>
              </Stack>
            </Alert>
          );
        })()}
        {pendingApproval && isRestoreVersionApproval(pendingApproval) && (() => {
          const preview = approvalPreview(pendingApproval);
          const fill = (text, values) => Object.entries(values).reduce((out, [key, value]) => out.replace(`{${key}}`, value), text);
          const at = new Date(preview.publishedAt || '');
          const when = Number.isFinite(at.getTime())
            ? at.toLocaleString(/^en/i.test(String(language || '')) ? 'en-US' : 'zh-CN', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
            : '';
          return (
            <Alert
              severity="warning"
              data-testid="ai-approve-restore-version"
              sx={{ mb: 1, borderRadius: 2, '& .MuiAlert-message': { flex: 1, minWidth: 0 } }}
            >
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {fill(t.aiSidebarRestoreAsk || 'Restore v{version}?', { version: preview.version })}
              </Typography>
              {when && (
                <Typography variant="caption" display="block" color="text.secondary">
                  {fill(t.aiSidebarRestoreWhen || 'Published {when}.', { when })}
                </Typography>
              )}
              <Typography variant="caption" component="ul" sx={{ display: 'block', pl: 2, my: 0.5, '& li': { mb: 0.25 } }}>
                <li>{fill(t.aiSidebarRestoreNew || 'v{version} is published again as a new version (v{newVersion}). New participants get it right away.', { version: preview.version, newVersion: preview.newVersion })}</li>
                <li data-testid="ai-approve-restore-version-draft">
                  {preview.unpublishedChanges
                    ? (t.aiSidebarRestoreDraftChanged || 'Your current draft and the image library\'s list are replaced by it, including the changes you have not published.')
                    : (t.aiSidebarRestoreDraft || 'Your current draft and the image library\'s list are replaced by it.')}
                </li>
                <li>{t.aiSidebarRestoreKept || 'Responses you have received and the other versions stay.'}</li>
              </Typography>
              <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 1 }}>
                <Button size="small" color="inherit" data-testid="ai-approve-restore-version-no" onClick={() => onApprovalDecision?.(false)} sx={{ whiteSpace: 'nowrap', textTransform: 'none' }}>
                  {t.aiSidebarRestoreDeny || 'Not now'}
                </Button>
                <Button size="small" variant="contained" color="warning" disableElevation data-testid="ai-approve-restore-version-yes" onClick={() => onApprovalDecision?.(true)} sx={{ whiteSpace: 'nowrap', textTransform: 'none' }}>
                  {t.aiSidebarRestoreApprove || 'Restore and publish'}
                </Button>
              </Stack>
            </Alert>
          );
        })()}
        {pendingApproval && !isPublishApproval(pendingApproval) && !isDeleteMediaApproval(pendingApproval) && !isRestoreVersionApproval(pendingApproval) && (
          <Alert
            severity="warning"
            sx={{ mb: 1, borderRadius: 2 }}
            action={(
              <ButtonGroup size="small">
                <Button color="inherit" onClick={() => onApprovalDecision?.(false)}>
                  {t.aiSidebarApprovalDeny || 'Deny'}
                </Button>
                <Button color="warning" variant="contained" onClick={() => onApprovalDecision?.(true)}>
                  {t.aiSidebarApprovalApprove || 'Approve'}
                </Button>
              </ButtonGroup>
            )}
          >
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              {t.aiSidebarApprovalPrompt || 'Approval required'}: {pendingApproval.tool_name || pendingApproval.toolName}
            </Typography>
            {pendingApproval.risk && (
              <Typography variant="caption" display="block">
                {(t.aiSidebarApprovalRisk || 'Risk: {risk}').replace('{risk}', pendingApproval.risk)}
              </Typography>
            )}
            {approvalTargetText(pendingApproval, t) && (
              <Typography variant="caption" display="block">
                {approvalTargetText(pendingApproval, t)}
              </Typography>
            )}
            {approvalPreviewText(pendingApproval) && (
              <Typography variant="caption" display="block" sx={{ whiteSpace: 'pre-wrap' }}>
                {approvalPreviewText(pendingApproval)}
              </Typography>
            )}
          </Alert>
        )}
        {aiUndoAvailable && (
          <Stack direction="row" spacing={1} sx={{ mb: 0.75 }}>
            <Button
              size="small"
              variant="text"
              color="warning"
              onClick={() => onRevertAiChange?.()}
              sx={{ borderRadius: 999, textTransform: 'none' }}
            >
              {t.aiSidebarUndo}
            </Button>
          </Stack>
        )}
        <Box sx={{ overflow: 'hidden', ...chatComposerSx }}>
          {reviewActive ? (
            <ReviewComposerOptions
              t={t}
              options={reviewOptions}
              estimate={reviewEstimate}
              onChange={onReviewOptionsChange}
              disabled={isLoading}
            />
          ) : null}
          {composerTop}
          <Box sx={chatComposerRowSx}>
            <TextField
              fullWidth
              multiline
              minRows={1}
              maxRows={8}
              placeholder={composerPlaceholder}
              value={userMessage}
              onChange={(e) => onMessageChange(e.target.value)}
              onKeyDown={handleKeyPress}
              disabled={Boolean(blockReason || !apiKeyValid || routeUnavailable)}
              variant="standard"
              InputProps={{
                disableUnderline: true,
                sx: { ...chatInputSx, alignItems: 'flex-start' },
              }}
            />
            {isLoading && userMessage.trim() && (
              <Button
                size="small"
                variant="outlined"
                onClick={onSteerMessage}
                sx={{ flexShrink: 0, minWidth: 0, borderRadius: 999, textTransform: 'none' }}
              >
                {steerLocked ? (t.aiQueueSend || 'Queue') : steerTarget === 'after-run' ? (t.aiSteerTargetAfter || 'Run after this task') : (t.aiSidebarSteer || 'Steer')}
              </Button>
            )}
            <Tooltip title={isLoading ? (t.aiSidebarStop || 'Stop') : t.aiSidebarSend}>
              <span>
                <IconButton
                  size="small"
                  color={isLoading ? 'error' : 'primary'}
                  onClick={isLoading ? onCancelRun : onSendMessage}
                  disabled={isLoading ? !onCancelRun : (sendBlocked || (!userMessage.trim() && !reviewActive))}
                  aria-label={isLoading ? (t.aiSidebarStop || 'Stop') : t.aiSidebarSend}
                >
                  {isLoading ? <StopCircle fontSize="small" /> : <ArrowUpward fontSize="small" />}
                </IconButton>
              </span>
            </Tooltip>
          </Box>
        </Box>
        {/* Under the message box, in small grey text: which mode, which model. */}
        <Box
          data-testid="ai-composer-options"
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.5,
            minWidth: 0,
            overflow: 'hidden',
            px: 0.5,
            pt: 0.5,
            color: 'text.secondary',
            '&:empty': { display: 'none' },
            '& .MuiSelect-select': { color: 'text.secondary' },
          }}
        >
          {isPlatformMode && (
            <Tooltip
              placement="top-start"
              title={assistantMode === 'spscheme'
                ? (t.aiSidebarModeSpSchemeHint || 'SP-Scheme: the AI writes the whole participant page.')
                : (t.aiSidebarModeClassicHint || 'Classic: the AI builds the survey question by question in the classic editor.')}
            >
              <Select
                variant="standard"
                disableUnderline
                size="small"
                value={assistantMode}
                onChange={(event) => onAssistantModeChange?.(event.target.value)}
                disabled={isLoading}
                inputProps={{ 'aria-label': t.aiSidebarMode }}
                data-testid="ai-mode-select"
                sx={{
                  flexShrink: 0,
                  maxWidth: 104,
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  '& .MuiSelect-select': { py: 0.25, pl: 0.75, pr: 2.5 },
                }}
              >
                <MenuItem value="spscheme">{t.aiSidebarModeSpScheme || 'SP-Scheme'}</MenuItem>
                <MenuItem value="agent">{t.aiSidebarModeClassic || 'Classic'}</MenuItem>
              </Select>
            </Tooltip>
          )}
          {isPlatformMode && modelOptions.length > 0 ? (
            <Select
              variant="standard"
              disableUnderline
              size="small"
              value={modelOptions.some((route) => route.value === selectedRoute) ? selectedRoute : ''}
              onChange={(event) => onRouteChange?.(event.target.value)}
              disabled={isLoading}
              aria-label={t.aiSidebarModel}
              sx={{
                minWidth: 0,
                maxWidth: effortOptions.length > 0 ? 205 : 260,
                fontSize: '0.75rem',
                fontWeight: 500,
                '& .MuiSelect-select': { py: 0.25, pl: 0.75, pr: 2.5 },
              }}
            >
              {modelOptions.map((route) => (
                <MenuItem key={route.value} value={route.value}>{route.label}</MenuItem>
              ))}
            </Select>
          ) : isPlatformMode && !checkingModels ? (
            <Button
              size="small"
              data-testid="ai-configure-model"
              onClick={() => setSettingsOpen(true)}
              sx={{ borderRadius: 999, textTransform: 'none', fontSize: '0.75rem', py: 0 }}
            >
              {t.aiSidebarConfigureModel}
            </Button>
          ) : null}
          {effortOptions.length > 0 && (
            <Select
              variant="standard"
              disableUnderline
              size="small"
              value={effortOptions.includes(selectedEffort) ? selectedEffort : (effortOptions[0] || '')}
              onChange={(event) => onEffortChange?.(event.target.value)}
              disabled={isLoading}
              aria-label={t.aiSidebarReasoning}
              sx={{
                flexShrink: 0,
                maxWidth: 92,
                fontSize: '0.75rem',
                '& .MuiSelect-select': { py: 0.25, pl: 0.5, pr: 2.25 },
              }}
            >
              {effortOptions.map((effort) => (
                <MenuItem key={effort} value={effort}>{effort}</MenuItem>
              ))}
            </Select>
          )}
          {credentialHint && apiKeyValid && !isPlatformMode && (
            <Typography variant="caption" color="text.secondary" noWrap>{credentialHint}</Typography>
          )}
          {isLoading && !steerLocked && (
            <Select
              variant="standard"
              disableUnderline
              size="small"
              value={steerTarget}
              onChange={(event) => onSteerTargetChange?.(event.target.value)}
              sx={{ ml: 'auto', flexShrink: 0, maxWidth: 148, fontSize: '0.75rem', '& .MuiSelect-select': { py: 0.25, pl: 0.5, pr: 2.25 } }}
            >
              <MenuItem value="next-step">{t.aiSteerTargetNow || 'Add to current task'}</MenuItem>
              <MenuItem value="after-run">{t.aiSteerTargetAfter || 'Run after this task'}</MenuItem>
            </Select>
          )}
          {onRunQualityChecks && (
            <Button
              size="small"
              variant="text"
              onClick={onRunQualityChecks}
              sx={{ ml: isLoading ? 0 : 'auto', flexShrink: 0, py: 0, minWidth: 0, borderRadius: 999, textTransform: 'none', fontSize: '0.75rem', color: 'text.secondary' }}
            >
              {t.qualityChecks}
            </Button>
          )}
        </Box>
      </Box>
    </Box>
    );

  const headerActions = (
    <Box sx={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
      {messages.length > 0 && (
        <>
          <Tooltip title={t.aiSidebarDownload}>
            <IconButton size="small" onClick={onDownloadHistory} sx={{ color: 'inherit' }}>
              <Download />
            </IconButton>
          </Tooltip>
          <Tooltip title={t.aiSidebarClear}>
            <IconButton size="small" onClick={handleClearClick} sx={{ color: 'inherit' }}>
              <Clear />
            </IconButton>
          </Tooltip>
        </>
      )}
      {onOpenSilicon && (
        <Tooltip title={t.aiSidebarSilicon}>
          <Button
            size="small"
            sx={{ color: 'inherit', textTransform: 'none' }}
            onClick={onOpenSilicon}
          >
            Silicon
          </Button>
        </Tooltip>
      )}
      <Tooltip title={t.aiSidebarSettings}>
        <IconButton size="small" onClick={() => setSettingsOpen(true)} sx={{ color: 'inherit' }}>
          <Settings />
        </IconButton>
      </Tooltip>
    </Box>
  );

  return (
    <>
      {variant === 'embedded' ? (
        <Card
          sx={{
            mb: 2,
            border: 2,
            borderColor: 'primary.main',
            borderRadius: 2,
            overflow: 'hidden',
          }}
        >
          <Box
            sx={{
              bgcolor: 'primary.main',
              color: 'white',
              p: 1.5,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 1,
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
              <SmartToy sx={{ fontSize: 24, flexShrink: 0 }} />
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 600, lineHeight: 1.2 }}>
                  {t.aiSidebarTitle}
                </Typography>
                <Typography variant="caption" sx={{ opacity: 0.9, display: 'block' }}>
                  {t.aiSidebarSubtitle}
                </Typography>
              </Box>
            </Box>
            {headerActions}
          </Box>
          {chatBody}
        </Card>
      ) : (
        chatBody
      )}

      <Dialog
        open={Boolean(modeSwitch)}
        onClose={() => onModeSwitchChoice?.('cancel')}
        maxWidth="xs"
        fullWidth
        data-testid="ai-mode-switch-dialog"
      >
        <DialogTitle>
          {modeSwitch?.to === 'agent'
            ? (t.aiModeSwitchClassicTitle || 'Switch this study to Classic?')
            : (t.aiModeSwitchSpSchemeTitle || 'Bring back the SP-Scheme page?')}
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ whiteSpace: 'pre-line' }}>
            {modeSwitch?.to === 'agent'
              ? (t.aiModeSwitchClassicBody || 'The current SP-Scheme page is saved as a backup (switch back to SP-Scheme to bring it back). The study becomes a classic survey: the questions the page declared stay as classic questions, and the AI changes them question by question.')
              : (t.aiModeSwitchSpSchemeBody || 'This study has a saved SP-Scheme page from before it became classic. Bring it back (the classic questions are replaced), or keep the classic survey and let the AI write a new page.')}
          </Typography>
          {modeSwitch?.error && <Alert severity="error" sx={{ mt: 1.5 }}>{modeSwitch.error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => onModeSwitchChoice?.('cancel')} disabled={modeSwitch?.busy}>
            {t.sidebarCancel || 'Cancel'}
          </Button>
          {modeSwitch?.to === 'spscheme' && (
            <Button onClick={() => onModeSwitchChoice?.('keep')} disabled={modeSwitch?.busy}>
              {t.aiModeSwitchKeepClassic || 'Keep classic, new page'}
            </Button>
          )}
          <Button variant="contained" onClick={() => onModeSwitchChoice?.('switch')} disabled={modeSwitch?.busy}>
            {modeSwitch?.to === 'agent'
              ? (t.aiModeSwitchClassicConfirm || 'Back up and switch')
              : (t.aiModeSwitchRestore || 'Bring the page back')}
          </Button>
        </DialogActions>
      </Dialog>
      <AssistantSettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        t={t}
        isPlatformMode={isPlatformMode}
        assistantMode={assistantMode}
        onAssistantModeChange={onAssistantModeChange}
        reviewSettings={reviewSettings}
        onReviewSettingsChange={onReviewSettingsChange}
        onCredentialsChange={onCredentialsChange}
        codexConnected={codexConnected}
        codexStatusLoading={codexStatusLoading}
        onOpenIntegrations={() => navigate('/admin/integrations')}
        apiKeyValid={apiKeyValid}
        openaiApiKey={openaiApiKey}
        onApiKeyChange={onApiKeyChange}
        onValidateApiKey={onValidateApiKey}
        contextEnabled={contextEnabled}
        onContextToggle={onContextToggle}
        researchContext={researchContext}
        setResearchContext={setResearchContext}
        predefinedScenarios={predefinedScenarios}
        newScenario={newScenario}
        setNewScenario={setNewScenario}
        onAddCustomScenario={addCustomScenario}
        multiAgentReviewEnabled={multiAgentReviewEnabled}
        onMultiAgentReviewToggle={onMultiAgentReviewToggle}
        reviewMode={reviewMode}
        onReviewModeChange={onReviewModeChange}
        maxReviewRounds={maxReviewRounds}
        onMaxReviewRoundsChange={onMaxReviewRoundsChange}
        currentProject={currentProject}
        prompts={prompts}
        promptsModified={promptsModified}
        onPromptChange={handlePromptChange}
        onSavePrompts={handleSavePrompts}
        onResetPrompts={handleResetPrompts}
        onDownloadHistory={onDownloadHistory}
        onClearHistory={handleClearClick}
      />

      {/* Legacy settings markup is retained temporarily for local-data compatibility. */}
      <Dialog
        open={false}
        onClose={() => setSettingsOpen(false)}
        maxWidth="lg"
        fullWidth
      >
        <DialogTitle>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <Typography variant="h6">AI Assistant Settings & Data</Typography>
            <IconButton size="small" onClick={() => setSettingsOpen(false)}>
              <Close />
            </IconButton>
          </Box>
          
          <Tabs 
            value={activeTab} 
            onChange={(e, newValue) => setActiveTab(newValue)}
            variant="scrollable"
            scrollButtons="auto"
            sx={{ mt: 2, borderBottom: 1, borderColor: 'divider' }}
          >
            <Tab icon={<Settings fontSize="small" />} label="Settings" iconPosition="start" />
            <Tab icon={<TipsAndUpdates fontSize="small" />} label="Research" iconPosition="start" />
            <Tab icon={<SmartToy fontSize="small" />} label="Advanced: Agents" iconPosition="start" />
            <Tab icon={<Code fontSize="small" />} label="Advanced: Prompts" iconPosition="start" />
            <Tab icon={<Chat fontSize="small" />} label="Advanced: Conversation" iconPosition="start" />
            <Tab icon={<WorkHistory fontSize="small" />} label="Advanced: Memory" iconPosition="start" />
            <Tab icon={<Memory fontSize="small" />} label="Advanced: Learning" iconPosition="start" />
          </Tabs>
        </DialogTitle>
        
        <DialogContent dividers sx={{ minHeight: 400, maxHeight: '70vh', overflow: 'auto' }}>
          {/* Tab 0: Settings */}
          {activeTab === 0 && (
            <Box>
              {/* API Key Configuration */}
              <Typography variant="subtitle1" sx={{ mb: 2, fontWeight: 600 }}>
                🔑 API Key
              </Typography>
          {isPlatformMode ? (
            <Box sx={{ mb: 3 }}>
              <ModelsSettings onConfiguredChange={onCredentialsChange} />
              <Divider sx={{ my: 2 }} />
              <Typography variant="subtitle1" sx={{ mb: 1, fontWeight: 600 }}>
                {t.aiSidebarCodexTitle}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                {t.aiSidebarCodexBody}
              </Typography>
              <Stack direction="row" spacing={1} alignItems="center">
                {codexStatusLoading ? (
                  <CircularProgress size={16} />
                ) : (
                  <Chip
                    size="small"
                    icon={codexConnected ? <CheckCircle /> : undefined}
                    label={codexConnected ? t.aiSidebarConnected : t.aiSidebarDisconnected}
                    color={codexConnected ? 'success' : 'default'}
                    variant={codexConnected ? 'filled' : 'outlined'}
                  />
                )}
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<AutoAwesome fontSize="small" />}
                  onClick={() => navigate('/admin/integrations')}
                >
                  {t.aiSidebarOpenIntegrations}
                </Button>
              </Stack>
            </Box>
          ) : (
          <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Use an{' '}
            <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer">OpenAI</a>
            {' '}or{' '}
            <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer">OpenRouter</a>
            {' '}API key. OpenRouter keys start with <code>sk-or-</code>.
          </Typography>
          <Box sx={{ display: 'flex', gap: 1, mb: 3 }}>
            <TextField
              fullWidth
              type="password"
              label="API Key"
              value={openaiApiKey}
              onChange={(e) => onApiKeyChange(e.target.value)}
              placeholder="sk-or-... or sk-..."
              InputProps={{
                endAdornment: apiKeyValid && (
                  <InputAdornment position="end">
                    <CheckCircle color="success" />
                  </InputAdornment>
                )
              }}
            />
            <Button
              variant="contained"
              onClick={onValidateApiKey}
              disabled={!openaiApiKey}
              sx={{ minWidth: 100 }}
            >
              Validate
            </Button>
          </Box>
          </>
          )}

          <Divider sx={{ my: 2 }} />

          {/* Contextual Engineering */}
          <Typography variant="subtitle1" sx={{ mb: 2, fontWeight: 600 }}>
            🧠 Contextual Engineering
          </Typography>
          <FormControlLabel
            control={
              <Switch
                checked={contextEnabled}
                onChange={(e) => onContextToggle(e.target.checked)}
                color="primary"
              />
            }
            label={
              <Box>
                <Typography variant="body2">
                  Enable multi-turn conversations and memory
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  AI will remember your preferences and conversation history
                </Typography>
              </Box>
            }
          />

          {contextEnabled && (
            <Box sx={{ mt: 2, p: 2, bgcolor: '#f5f5f5', borderRadius: 1 }}>
              <Typography variant="caption" sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                <History fontSize="small" />
                <strong>What's included:</strong>
              </Typography>
              <List dense>
                <ListItem>
                  <ListItemText 
                    primary="Conversation History"
                    secondary="Remembers previous messages in this session"
                    primaryTypographyProps={{ variant: 'body2' }}
                    secondaryTypographyProps={{ variant: 'caption' }}
                  />
                </ListItem>
                <ListItem>
                  <ListItemText 
                    primary="Working Memory"
                    secondary="Learns your preferences (rating scales, image counts, etc.)"
                    primaryTypographyProps={{ variant: 'body2' }}
                    secondaryTypographyProps={{ variant: 'caption' }}
                  />
                </ListItem>
                <ListItem>
                  <ListItemText 
                    primary="Session Learning"
                    secondary="Tracks expertise level and provides personalized recommendations"
                    primaryTypographyProps={{ variant: 'body2' }}
                    secondaryTypographyProps={{ variant: 'caption' }}
                  />
                </ListItem>
              </List>
            </Box>
          )}

          <Divider sx={{ my: 2 }} />

          {/* Multi-Agent Review */}
          <Typography variant="subtitle1" sx={{ mb: 2, fontWeight: 600 }}>
            🤖 Multi-Agent Review
          </Typography>
          <FormControlLabel
            control={
              <Switch
                checked={multiAgentReviewEnabled}
                onChange={(e) => onMultiAgentReviewToggle && onMultiAgentReviewToggle(e.target.checked)}
                color="primary"
              />
            }
            label={
              <Box>
                <Typography variant="body2">
                  Auto-trigger expert review after generate/adjust
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  5 expert agents will review and help improve your survey
                </Typography>
              </Box>
            }
          />

          {multiAgentReviewEnabled && (
            <Box sx={{ mt: 2, p: 2, bgcolor: '#f5f5f5', borderRadius: 1 }}>
              <Typography variant="caption" sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
                <SmartToy fontSize="small" />
                <strong>Review Mode:</strong>
              </Typography>
              
              <Box sx={{ display: 'flex', gap: 1, mb: 2 }}>
                <Button
                  variant={reviewMode === '1v1' ? 'contained' : 'outlined'}
                  size="small"
                  onClick={() => onReviewModeChange && onReviewModeChange('1v1')}
                  sx={{ flex: 1 }}
                >
                  1v1 Reviews
                </Button>
                <Button
                  variant={reviewMode === 'group' ? 'contained' : 'outlined'}
                  size="small"
                  onClick={() => onReviewModeChange && onReviewModeChange('group')}
                  sx={{ flex: 1 }}
                >
                  Group Discussion
                </Button>
              </Box>

              <Box sx={{ mb: 2 }}>
                <TextField
                  label="Maximum Review Rounds"
                  type="number"
                  size="small"
                  fullWidth
                  value={maxReviewRounds}
                  onChange={(e) => {
                    const value = parseInt(e.target.value, 10);
                    if (value >= 1 && value <= 10) {
                      onMaxReviewRoundsChange && onMaxReviewRoundsChange(value);
                    }
                  }}
                  inputProps={{ min: 1, max: 10, step: 1 }}
                  helperText="Number of review rounds before auto-termination (1-10)"
                />
              </Box>

              <Typography variant="caption" sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                <strong>Expert Agents:</strong>
              </Typography>
              <List dense>
                <ListItem>
                  <ListItemText 
                    primary="🔬 Urban Scientist"
                    secondary="Research design, methodology, scientific rigor"
                    primaryTypographyProps={{ variant: 'body2' }}
                    secondaryTypographyProps={{ variant: 'caption' }}
                  />
                </ListItem>
                <ListItem>
                  <ListItemText 
                    primary="🏙️ Urban Designer"
                    secondary="Streetscape quality, design elements, placemaking"
                    primaryTypographyProps={{ variant: 'body2' }}
                    secondaryTypographyProps={{ variant: 'caption' }}
                  />
                </ListItem>
                <ListItem>
                  <ListItemText 
                    primary="🧠 Perception Psychologist"
                    secondary="Question wording, cognitive load, response bias"
                    primaryTypographyProps={{ variant: 'body2' }}
                    secondaryTypographyProps={{ variant: 'caption' }}
                  />
                </ListItem>
                <ListItem>
                  <ListItemText 
                    primary="👤 Test Participant"
                    secondary="User experience, survey usability, engagement"
                    primaryTypographyProps={{ variant: 'body2' }}
                    secondaryTypographyProps={{ variant: 'caption' }}
                  />
                </ListItem>
                <ListItem>
                  <ListItemText 
                    primary="📊 Data Analyst"
                    secondary="Data quality, statistical analysis, measurement"
                    primaryTypographyProps={{ variant: 'body2' }}
                    secondaryTypographyProps={{ variant: 'caption' }}
                  />
                </ListItem>
              </List>

              <Divider sx={{ my: 1 }} />

              <Typography variant="caption" color="text.secondary">
                {reviewMode === '1v1' 
                  ? '1v1 Mode: Each agent reviews independently and provides individual feedback'
                  : 'Group Mode: Agents discuss together and build on each other\'s insights'}
              </Typography>
            </Box>
          )}
            </Box>
          )}
          
          {/* Tab 1: Research Context */}
          {activeTab === 1 && (
            <Box>
              <Typography variant="h6" sx={{ mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
                <TipsAndUpdates />
                Research Context
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                Define your research topic and requirements to keep AI generation aligned with your goals.
              </Typography>
              
              {/* Research Topic */}
              <TextField
                fullWidth
                label="Research Topic"
                placeholder="e.g., Thermal comfort in urban streetscapes"
                value={researchContext.topic}
                onChange={(e) => setResearchContext({ ...researchContext, topic: e.target.value })}
                sx={{ mb: 3 }}
                helperText="A brief description of your main research topic"
              />
              
              {/* Research Requirements */}
              <TextField
                fullWidth
                multiline
                rows={4}
                label="Research Requirements for Survey Design"
                placeholder="e.g., Survey should focus on people's thermal perception of street environments, including subjective thermal comfort ratings, preference assessments, and demographic information."
                value={researchContext.requirements}
                onChange={(e) => setResearchContext({ ...researchContext, requirements: e.target.value })}
                sx={{ mb: 3 }}
                helperText="Detailed requirements and objectives for your survey design"
              />
              
              {/* Survey Scenario */}
              <Typography variant="subtitle1" sx={{ mb: 1, fontWeight: 600 }}>
                Survey Scenario Type
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                Select the type of visual content your survey will focus on
              </Typography>
              
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mb: 2 }}>
                {[...predefinedScenarios, ...researchContext.customScenarios].map((scenario) => (
                  <Chip
                    key={scenario}
                    label={scenario}
                    onClick={() => setResearchContext({ ...researchContext, scenario })}
                    color={researchContext.scenario === scenario ? 'primary' : 'default'}
                    variant={researchContext.scenario === scenario ? 'filled' : 'outlined'}
                    onDelete={
                      researchContext.customScenarios.includes(scenario)
                        ? () => setResearchContext({
                            ...researchContext,
                            customScenarios: researchContext.customScenarios.filter(s => s !== scenario),
                            scenario: researchContext.scenario === scenario ? 'street view' : researchContext.scenario
                          })
                        : undefined
                    }
                  />
                ))}
              </Box>
              
              {/* Add Custom Scenario */}
              <Box sx={{ display: 'flex', gap: 1 }}>
                <TextField
                  size="small"
                  placeholder="Add custom scenario..."
                  value={newScenario}
                  onChange={(e) => setNewScenario(e.target.value)}
                  onKeyPress={(e) => {
                    if (e.key === 'Enter' && newScenario.trim()) {
                      if (![...predefinedScenarios, ...researchContext.customScenarios].includes(newScenario.trim().toLowerCase())) {
                        setResearchContext({
                          ...researchContext,
                          customScenarios: [...researchContext.customScenarios, newScenario.trim().toLowerCase()]
                        });
                        setNewScenario('');
                      }
                    }
                  }}
                  sx={{ flexGrow: 1 }}
                />
                <Button
                  variant="outlined"
                  onClick={() => {
                    if (newScenario.trim() && ![...predefinedScenarios, ...researchContext.customScenarios].includes(newScenario.trim().toLowerCase())) {
                      setResearchContext({
                        ...researchContext,
                        customScenarios: [...researchContext.customScenarios, newScenario.trim().toLowerCase()]
                      });
                      setNewScenario('');
                    }
                  }}
                  disabled={!newScenario.trim()}
                >
                  Add
                </Button>
              </Box>
              
              <Alert severity="info" sx={{ mt: 3 }}>
                <Typography variant="body2">
                  💡 This information will be included in all AI operations (generate, adjust, revision, and review) to ensure consistency with your research goals.
                </Typography>
              </Alert>
            </Box>
          )}
          
          {/* Tab 2: Agents */}
          {activeTab === 2 && (
            <Box>
              <Typography variant="h6" sx={{ mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
                <SmartToy />
                Multi-Agent Review Agents
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                Customize the AI expert agents that review your surveys. Add, edit, or remove agents to fit your specific needs.
              </Typography>
              <AgentsEditor currentProject={currentProject} />
            </Box>
          )}
          
          {/* Tab 3: Prompts */}
          {activeTab === 3 && (
            <Box>
              <Box sx={{ mb: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2 }}>
                <Alert severity="info" sx={{ flex: 1 }}>
                  <strong>System Prompts</strong> - Edit these prompts to customize AI behavior. Changes are saved locally.
                </Alert>
                <ButtonGroup variant="contained" size="small">
                  <Button 
                    startIcon={<Save />} 
                    onClick={handleSavePrompts}
                    disabled={!promptsModified}
                    color="primary"
                  >
                    Save
                  </Button>
                  <Button 
                    startIcon={<RestartAlt />} 
                    onClick={handleResetPrompts}
                    color="secondary"
                  >
                    Reset
                  </Button>
                </ButtonGroup>
              </Box>
              
              <Accordion defaultExpanded>
                <AccordionSummary expandIcon={<ExpandMore />}>
                  <Typography variant="subtitle2">Generate Survey Prompt</Typography>
                </AccordionSummary>
                <AccordionDetails>
                  <TextField
                    fullWidth
                    multiline
                    rows={20}
                    value={prompts.generate}
                    onChange={(e) => handlePromptChange('generate', e.target.value)}
                    variant="outlined"
                    sx={{ fontFamily: 'monospace', fontSize: '0.75rem' }}
                  />
                  <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
                    📍 Used in: POST /api/openai/chat (intent: generate) | Model: GPT-4o
                  </Typography>
                </AccordionDetails>
              </Accordion>
              
              <Accordion>
                <AccordionSummary expandIcon={<ExpandMore />}>
                  <Typography variant="subtitle2">Adjust Survey Prompt</Typography>
                </AccordionSummary>
                <AccordionDetails>
                  <TextField
                    fullWidth
                    multiline
                    rows={18}
                    value={prompts.adjust}
                    onChange={(e) => handlePromptChange('adjust', e.target.value)}
                    variant="outlined"
                    sx={{ fontFamily: 'monospace', fontSize: '0.75rem' }}
                  />
                  <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
                    📍 Used in: POST /api/openai/chat (intent: adjust) | Model: GPT-4o | Includes current survey config
                  </Typography>
                </AccordionDetails>
              </Accordion>
              
              <Accordion>
                <AccordionSummary expandIcon={<ExpandMore />}>
                  <Typography variant="subtitle2">Intent Detection Prompt</Typography>
                </AccordionSummary>
                <AccordionDetails>
                  <TextField
                    fullWidth
                    multiline
                    rows={8}
                    value={prompts.intentDetection}
                    onChange={(e) => handlePromptChange('intentDetection', e.target.value)}
                    variant="outlined"
                    sx={{ fontFamily: 'monospace', fontSize: '0.75rem' }}
                  />
                  <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
                    📍 Used in: POST /api/openai/chat (before intent processing) | Model: GPT-4o-mini
                  </Typography>
                </AccordionDetails>
              </Accordion>
              
              <Accordion>
                <AccordionSummary expandIcon={<ExpandMore />}>
                  <Typography variant="subtitle2">Question Answering Prompt</Typography>
                </AccordionSummary>
                <AccordionDetails>
                  <TextField
                    fullWidth
                    multiline
                    rows={25}
                    value={prompts.question}
                    onChange={(e) => handlePromptChange('question', e.target.value)}
                    variant="outlined"
                    sx={{ fontFamily: 'monospace', fontSize: '0.75rem' }}
                  />
                  <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
                    📍 Used in: POST /api/openai/chat (intent: question) | Model: GPT-4o
                  </Typography>
                </AccordionDetails>
              </Accordion>
            </Box>
          )}
          
          {/* Tab 4: Conversation History */}
          {activeTab === 4 && (
            <Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
                <Typography variant="subtitle1" fontWeight={600}>
                  💬 Conversation History
                </Typography>
                <Box>
                  <IconButton size="small" onClick={() => {
                    if (conversationHistoryRef?.current) {
                      const data = conversationHistoryRef.current.getAllMessages();
                      setConversationData(data);
                    }
                  }} title="Refresh">
                    <Refresh />
                  </IconButton>
                  <IconButton size="small" onClick={onDownloadHistory} title="Download">
                    <Download />
                  </IconButton>
                  <IconButton size="small" onClick={onClearHistory} title="Clear">
                    <Clear />
                  </IconButton>
                </Box>
              </Box>
              
              {conversationData && conversationData.length > 0 ? (
                <Box>
                  <Alert severity="info" sx={{ mb: 2 }}>
                    <strong>{conversationData.length} messages</strong> in current session
                    {currentProject && ` (Project: ${currentProject.name})`}
                  </Alert>
                  
                  <Paper variant="outlined" sx={{ maxHeight: 400, overflow: 'auto', p: 2, bgcolor: '#f5f5f5' }}>
                    {conversationData.map((msg, idx) => (
                      <Box key={idx} sx={{ mb: 2, pb: 2, borderBottom: idx < conversationData.length - 1 ? 1 : 0, borderColor: 'divider' }}>
                        <Typography variant="caption" color="text.secondary">
                          {msg.role === 'user' ? '👤 User' : '🤖 Assistant'} • {new Date(msg.timestamp).toLocaleString()}
                        </Typography>
                        <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: 'pre-wrap', fontFamily: msg.role === 'system' ? 'monospace' : 'inherit' }}>
                          {msg.content}
                        </Typography>
                        {msg.metadata && (
                          <Chip 
                            label={msg.metadata.actionType || msg.metadata.type || 'message'} 
                            size="small" 
                            sx={{ mt: 1 }}
                          />
                        )}
                      </Box>
                    ))}
                  </Paper>
                </Box>
              ) : (
                <Alert severity="warning">
                  No conversation history available. Start chatting to see messages here.
                </Alert>
              )}
            </Box>
          )}
          
          {/* Tab 5: Working Memory */}
          {activeTab === 5 && (
            <Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
                <Typography variant="subtitle1" fontWeight={600}>
                  🧠 Working Memory
                </Typography>
                <Box>
                  <IconButton size="small" onClick={() => {
                    if (workingMemoryRef?.current) {
                      const data = workingMemoryRef.current.export ? workingMemoryRef.current.export() : null;
                      setWorkingMemoryData(data);
                    }
                  }} title="Refresh">
                    <Refresh />
                  </IconButton>
                  <IconButton size="small" onClick={() => {
                    if (workingMemoryRef?.current && workingMemoryRef.current.clear) {
                      setConfirmDialog({
                        title: 'Clear working memory',
                        message: 'Clear working memory for this project?',
                        confirmLabel: 'Clear',
                        confirmColor: 'error',
                        onConfirm: () => {
                          setConfirmDialog(null);
                          workingMemoryRef.current.clear();
                          setWorkingMemoryData(null);
                        },
                      });
                    }
                  }} title="Clear">
                    <Clear />
                  </IconButton>
                </Box>
              </Box>
              
              {workingMemoryData ? (
                <Box>
                  <Alert severity="info" sx={{ mb: 2 }}>
                    <strong>Project-specific memory</strong> - Resets when session ends
                    {currentProject && ` (Project: ${currentProject.name})`}
                  </Alert>
                  
                  <Paper variant="outlined" sx={{ p: 2, bgcolor: '#f5f5f5', mb: 2 }}>
                    <pre style={{ margin: 0, fontSize: '0.85rem', overflow: 'auto', maxHeight: 400 }}>
                      {JSON.stringify(workingMemoryData, null, 2)}
                    </pre>
                  </Paper>
                  
                  {workingMemoryData.surveyGoal && (
                    <Alert severity="success">
                      <strong>Survey Goal:</strong> {workingMemoryData.surveyGoal}
                    </Alert>
                  )}
                </Box>
              ) : (
                <Alert severity="warning">
                  No working memory data available. Generate or adjust a survey to populate this.
                </Alert>
              )}
            </Box>
          )}
          
          {/* Tab 6: Session Learning */}
          {activeTab === 6 && (
            <Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
                <Typography variant="subtitle1" fontWeight={600}>
                  🎓 Session Learning
                </Typography>
                <Box>
                  <IconButton size="small" onClick={() => {
                    if (sessionLearningRef?.current) {
                      const data = sessionLearningRef.current.export ? sessionLearningRef.current.export() : null;
                      setSessionLearningData(data);
                    }
                  }} title="Refresh">
                    <Refresh />
                  </IconButton>
                  <IconButton size="small" onClick={() => {
                    if (sessionLearningRef?.current) {
                      const data = sessionLearningRef.current.export ? sessionLearningRef.current.export() : null;
                      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `session-learning-${new Date().toISOString()}.json`;
                      a.click();
                    }
                  }} title="Download">
                    <Download />
                  </IconButton>
                </Box>
              </Box>
              
              {sessionLearningData ? (
                <Box>
                  <Alert severity="info" sx={{ mb: 2 }}>
                    <strong>Cross-session learning</strong> - Persists across browser sessions (localStorage)
                  </Alert>
                  
                  {sessionLearningData.userExpertise !== undefined && (
                    <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
                      <Typography variant="subtitle2" gutterBottom>User Profile</Typography>
                      <Typography variant="body2">
                        <strong>Expertise Level:</strong> {sessionLearningData.userExpertise}
                      </Typography>
                      <Typography variant="body2">
                        <strong>Completed Surveys:</strong> {sessionLearningData.stats?.totalProjects || 0}
                      </Typography>
                      <Typography variant="body2">
                        <strong>Avg Iterations:</strong> {sessionLearningData.stats?.avgIterations?.toFixed(1) || 'N/A'}
                      </Typography>
                    </Paper>
                  )}
                  
                  {sessionLearningData.preferences && Object.keys(sessionLearningData.preferences).length > 0 && (
                    <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
                      <Typography variant="subtitle2" gutterBottom>Learned Preferences</Typography>
                      <List dense>
                        {Object.entries(sessionLearningData.preferences).map(([key, value]) => (
                          <ListItem key={key}>
                            <ListItemText 
                              primary={key}
                              secondary={typeof value === 'object' ? JSON.stringify(value) : String(value)}
                            />
                          </ListItem>
                        ))}
                      </List>
                    </Paper>
                  )}
                  
                  <Paper variant="outlined" sx={{ p: 2, bgcolor: '#f5f5f5' }}>
                    <Typography variant="subtitle2" gutterBottom>Full Data</Typography>
                    <pre style={{ margin: 0, fontSize: '0.85rem', overflow: 'auto', maxHeight: 300 }}>
                      {JSON.stringify(sessionLearningData, null, 2)}
                    </pre>
                  </Paper>
                </Box>
              ) : (
                <Alert severity="warning">
                  No session learning data available. Use the system to populate this.
                </Alert>
              )}
            </Box>
          )}
        </DialogContent>
        
        <DialogActions>
          <Button onClick={() => setSettingsOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>
      <Snackbar
        open={promptSnackbar.open}
        autoHideDuration={4000}
        onClose={() => setPromptSnackbar((s) => ({ ...s, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert severity={promptSnackbar.severity} onClose={() => setPromptSnackbar((s) => ({ ...s, open: false }))}>
          {promptSnackbar.message}
        </Alert>
      </Snackbar>
      <ConfirmDialog
        open={Boolean(confirmDialog)}
        title={confirmDialog?.title}
        message={confirmDialog?.message}
        confirmLabel={confirmDialog?.confirmLabel}
        confirmColor={confirmDialog?.confirmColor || 'error'}
        onConfirm={() => confirmDialog?.onConfirm?.()}
        onCancel={() => setConfirmDialog(null)}
      />
    </>
  );
}

