import { activeReviewStep } from '../lib/reviewMode';
import { isChineseLanguage, uiPair } from '../lib/uiLanguages';
export const AI_SESSION_PREFIX = 'ai_session_';
export const AI_UNDO_PREFIX = 'ai_undo_';
export const AI_ROUTE_PREFIX = 'ai_route_';
export const AI_PENDING_RUN_PREFIX = 'ai_pending_run_';
export const AI_SIDEBAR_OPEN_KEY = 'sp-ai-sidebar-open';
export const AI_SIDEBAR_WIDTH = 420;
export const PROJECT_SIDEBAR_WIDTH = 400;
export const AI_SIDEBAR_ID = 'admin-ai-sidebar';
export function isPlatformMode() {
  return Boolean(process.env.REACT_APP_SUPABASE_URL);
}
export function routeKey(provider, model) {
  if (!provider || !model) return '';
  return `${provider}::${model}`;
}
export function parseRoute(value) {
  const [provider, model] = String(value || '').split('::');
  return {
    provider: provider || '',
    model: model || ''
  };
}
function firstEffort(model) {
  if (!model?.reasoningEfforts) return '';
  if (typeof model.reasoningEfforts !== 'object') return '';
  return Object.keys(model.reasoningEfforts)[0] || '';
}
function validEffort(model, ...candidates) {
  const allowed = model?.reasoningEfforts && typeof model.reasoningEfforts === 'object' ? Object.keys(model.reasoningEfforts) : [];
  if (!allowed.length) return '';
  return candidates.find(effort => effort && allowed.includes(effort)) || firstEffort(model);
}
export function sharedModelSuffix(language = 'en') {
  return uiPair(language, ' (Free)', ' (免费)');
}
export function buildAssistantModelOptions(directory = [], {
  language = 'en'
} = {}) {
  const options = [];
  const suffix = sharedModelSuffix(language);
  (directory || []).forEach(provider => {
    if (!provider.configured || provider.authUnsupported) return;
    (provider.models || []).forEach(model => {
      if (!model.id) return;
      options.push({
        value: routeKey(provider.id, model.id),
        provider: provider.id,
        model: model.id,
        label: `${provider.displayName || provider.id} / ${model.label || model.name || model.id}${model.shared && !provider.userConfigured ? suffix : ''}`,
        shared: Boolean(model.shared || provider.shared && !provider.userConfigured),
        reasoningEfforts: model.reasoningEfforts || false,
        defaultEffort: model.defaultEffort || ''
      });
    });
  });
  return options;
}
export function resolveAssistantRoute({
  directory,
  status,
  storedRoute = '',
  storedEffort = '',
  language = 'en'
} = {}) {
  const options = buildAssistantModelOptions(directory || status?.directory || [], {
    language
  });
  if (storedRoute && options.some(item => item.value === storedRoute)) {
    const hit = options.find(item => item.value === storedRoute);
    return {
      route: storedRoute,
      effort: validEffort(hit, storedEffort, hit?.defaultEffort),
      options
    };
  }
  const route = status?.defaultRoute;
  if (route?.provider && route?.model) {
    const value = routeKey(route.provider, route.model);
    if (options.some(item => item.value === value)) {
      const hit = options.find(item => item.value === value);
      return {
        route: value,
        effort: validEffort(hit, storedEffort, route.reasoningEffort, hit?.defaultEffort),
        options
      };
    }
  }
  const first = options[0];
  return {
    route: first?.value || '',
    effort: first?.defaultEffort || firstEffort(first) || '',
    options
  };
}
export function readStoredRoute(storage, projectId) {
  if (!projectId || !storage) return {
    route: '',
    effort: ''
  };
  try {
    const raw = storage.getItem(`${AI_ROUTE_PREFIX}${projectId}`);
    if (!raw) return {
      route: '',
      effort: ''
    };
    const parsed = JSON.parse(raw);
    return {
      route: parsed.route || '',
      effort: parsed.effort || ''
    };
  } catch {
    return {
      route: '',
      effort: ''
    };
  }
}
export function writeStoredRoute(storage, projectId, route, effort) {
  if (!projectId || !storage) return;
  storage.setItem(`${AI_ROUTE_PREFIX}${projectId}`, JSON.stringify({
    route: route || '',
    effort: effort || ''
  }));
}
export function readSessionId(storage, projectId) {
  if (!projectId || !storage) return '';
  return storage.getItem(`${AI_SESSION_PREFIX}${projectId}`) || '';
}
export function writeSessionId(storage, projectId, sessionId) {
  if (!projectId || !storage || !sessionId) return;
  storage.setItem(`${AI_SESSION_PREFIX}${projectId}`, sessionId);
}
// Forget the stored conversation of a study (the user cleared it): without this
// a refresh reads the old id and brings the cleared messages back.
export function clearSessionId(storage, projectId) {
  if (!projectId || !storage) return;
  storage.removeItem(`${AI_SESSION_PREFIX}${projectId}`);
}
export function readPendingRun(storage, projectId) {
  if (!projectId || !storage) return null;
  try {
    const raw = storage.getItem(`${AI_PENDING_RUN_PREFIX}${projectId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
export function writePendingRun(storage, projectId, value = {}) {
  if (!projectId || !storage) return;
  storage.setItem(`${AI_PENDING_RUN_PREFIX}${projectId}`, JSON.stringify({
    status: value.status || 'running',
    startedAt: value.startedAt || Date.now(),
    sessionId: value.sessionId || '',
    ...(value.runId ? {
      runId: value.runId
    } : {})
  }));
}
export function clearPendingRun(storage, projectId) {
  if (!projectId || !storage) return;
  storage.removeItem(`${AI_PENDING_RUN_PREFIX}${projectId}`);
}
export function latestRunStatus(events = []) {
  return [...events].reverse().find(event => event?.type === 'run.status')?.payload?.status || '';
}
export function shouldReplaceAssistantTranscript(current = [], incoming = []) {
  if (!Array.isArray(incoming) || incoming.length === 0) return false;
  if (!Array.isArray(current) || current.length === 0) return true;
  if (incoming.length >= current.length) return true;
  const currentUsers = current.filter(message => message.role === 'user').map(message => message.content);
  const incomingUsers = incoming.filter(message => message.role === 'user').map(message => message.content);
  return currentUsers.every(text => incomingUsers.includes(text));
}
const DRAFT_WRITE_TOOLS = new Set(['survey_apply_operations', 'survey_submit_generated_draft']);
export function isDraftWriteTool(name) {
  return DRAFT_WRITE_TOOLS.has(name);
}
// "Generate analysis" and the analysis panel, run by the Assistant (worker-lib/agent/resultsAnalysisTools.mjs).
const RESULTS_ANALYSIS_TOOLS = new Set(['survey_generate_question_analysis', 'survey_add_analysis_panel', 'survey_remove_analysis']);
/** The analyses the Assistant saved to the Results page in these steps (their tool results), oldest first. */
export function savedAnalysesFromTools(tools = []) {
  return tools.filter(tool => RESULTS_ANALYSIS_TOOLS.has(tool?.name) && tool.status === 'done' && tool.result && typeof tool.result === 'object' && tool.result.analysisSaved === true).map(tool => tool.result);
}
/** The saved analyses and panels the Assistant removed from the Results page in these steps, oldest first. */
export function removedAnalysesFromTools(tools = []) {
  return tools.filter(tool => RESULTS_ANALYSIS_TOOLS.has(tool?.name) && tool.status === 'done' && tool.result && typeof tool.result === 'object' && tool.result.analysisRemoved === true).map(tool => tool.result);
}
/** Did this run change what the Results page keeps: an analysis saved, or one removed? (from the run's events) */
export function savedResultsAnalysis(events = [], runId = '') {
  return events.some(event => event?.type === 'tool.result' && RESULTS_ANALYSIS_TOOLS.has(event?.payload?.name) && event?.payload?.ok !== false
    && (event?.payload?.result?.analysisSaved === true || event?.payload?.result?.analysisRemoved === true)
    && (!runId || !(event.run_id || event.runId) || (event.run_id || event.runId) === runId));
}
// Publish and the Settings window, pressed by the Assistant (worker-lib/agent/studyActions.mjs).
const isDone = tool => tool?.status === 'done' && tool.result && typeof tool.result === 'object';
/** What these steps did with the study's own buttons: the last publish (done or refused) and the settings changed. */
export function studyActionsFromTools(tools = []) {
  const publishes = tools.filter(tool => tool?.name === 'survey_publish' && isDone(tool) && typeof tool.result.published === 'boolean');
  const settings = tools.filter(tool => tool?.name === 'survey_update_settings' && isDone(tool) && tool.result.saved === true);
  return {
    publish: publishes.length ? publishes[publishes.length - 1].result : null,
    settings: settings.map(tool => tool.result),
  };
}
/**
 * What these steps did in the "Recruitment and short link" window (worker-lib/agent/recruitmentActions.mjs):
 * the recruitment settings saved, and what happened to the short link (set, removed, or refused).
 */
export function recruitmentFromTools(tools = []) {
  const recruitment = tools.filter(tool => tool?.name === 'survey_set_recruitment' && isDone(tool) && tool.result.saved === true).map(tool => tool.result);
  const links = tools.filter(tool => tool?.name === 'survey_set_short_link' && isDone(tool) && tool.result.listed !== true).map(tool => tool.result);
  return { recruitment, links };
}
/** What the AI did in the image library in these steps (a folder added or removed, files moved); listing is left out. */
export function libraryFromTools(tools = []) {
  return tools.filter(tool => tool?.name === 'survey_organize_media' && isDone(tool) && tool.result.listed !== true).map(tool => tool.result);
}
/** What survey_delete_media did in these steps (its results, in order). */
export function deletedMediaFromTools(tools = []) {
  return tools.filter(tool => tool?.name === 'survey_delete_media' && isDone(tool)).map(tool => tool.result);
}
/** What survey_restore_version did in these steps (a restore, or why not); listing the versions is left out. */
export function restoredVersionsFromTools(tools = []) {
  return tools.filter(tool => tool?.name === 'survey_restore_version' && isDone(tool) && (tool.result.restored === true || tool.result.notRestored)).map(tool => tool.result);
}
/** What survey_copy_study did in these steps (a copy made, or why not), in order. */
export function copiedStudiesFromTools(tools = []) {
  return tools.filter(tool => tool?.name === 'survey_copy_study' && isDone(tool) && (tool.result.studyCopied === true || tool.result.notCopied)).map(tool => tool.result);
}
/** The copy these steps made last, for the "Open the copy" button under the reply: { id, name }, or null. */
export function studyCopyFromTools(tools = []) {
  const made = copiedStudiesFromTools(tools).filter(result => result.studyCopied === true && result.copy?.id);
  return made.length ? { id: String(made[made.length - 1].copy.id), name: String(made[made.length - 1].copy.name || '') } : null;
}
/** What survey_download_data said in these steps (a download offered, or nothing to download), in order. */
export function dataDownloadsFromTools(tools = []) {
  return tools.filter(tool => tool?.name === 'survey_download_data' && isDone(tool) && (tool.result.dataDownload === true || tool.result.nothingToDownload)).map(tool => tool.result);
}
/** The download these steps offered, for the "Download data" button with the reply: { responses } (null when not counted), or null. */
export function dataDownloadFromTools(tools = []) {
  const offered = dataDownloadsFromTools(tools).filter(result => result.dataDownload === true);
  if (!offered.length) return null;
  const n = offered[offered.length - 1].responses;
  return { responses: Number.isFinite(n) ? n : null };
}
/** Did this run make a copy of the study? The list of studies then has one more. (from the run's events) */
export function studyCopiedByRun(events = [], runId = '') {
  return events.some(event => {
    if (event?.type !== 'tool.result' || event?.payload?.ok === false || event?.payload?.name !== 'survey_copy_study') return false;
    if (runId && (event.run_id || event.runId) && (event.run_id || event.runId) !== runId) return false;
    return event?.payload?.result?.studyCopied === true;
  });
}
/**
 * The link these steps ended with, for the copy button under the reply: the link to paste on the
 * recruitment platform when one is set, else a short link that was just set. null when there is none.
 */
export function linkToCopyFromTools(tools = []) {
  let link = null;
  tools.forEach(tool => {
    if (!isDone(tool)) return;
    const result = tool.result;
    if (tool.name === 'survey_set_recruitment') {
      // Switched off: there is no platform link any more.
      if (result.saved === true && !result.recruitment) link = null;
      else if (typeof result.platformLink === 'string' && result.platformLink) link = { url: result.platformLink, kind: 'platform', platform: result.recruitment?.platform || '' };
    } else if (tool.name === 'survey_set_short_link' && result.shortLinkSaved === true) {
      if (typeof result.platformLink === 'string' && result.platformLink) link = { url: result.platformLink, kind: 'platform', platform: result.recruitmentPlatform || link?.platform || '' };
      else if (result.shortLink) link = { url: result.shortLink, kind: 'short', platform: '' };
      else link = null;
    }
  });
  return link;
}
/** Did this run publish the study or change one of its settings? (from the run's events) */
export function studyChangedByRun(events = [], runId = '') {
  return events.some(event => {
    if (event?.type !== 'tool.result' || event?.payload?.ok === false) return false;
    if (runId && (event.run_id || event.runId) && (event.run_id || event.runId) !== runId) return false;
    const result = event?.payload?.result;
    if (!result || typeof result !== 'object') return false;
    if (event.payload.name === 'survey_publish') return result.published === true;
    if (event.payload.name === 'survey_update_settings') return result.saved === true && result.settingUnchanged !== true;
    // The short link is part of the study (its participant link), not of the survey draft.
    if (event.payload.name === 'survey_set_short_link') return result.shortLinkSaved === true;
    // Files moved or a folder added: the Image library tab shows it without a reload.
    if (event.payload.name === 'survey_organize_media') return result.librarySaved === true;
    // Files deleted: the Image library tab shows it without a reload.
    if (event.payload.name === 'survey_delete_media') return result.librarySaved === true;
    // An earlier version restored: the study's version, its draft and its image list all changed.
    if (event.payload.name === 'survey_restore_version') return result.restored === true;
    return false;
  });
}
export function hasAppliedSurveyChange(events = []) {
  return events.some(event => event?.type === 'tool.result' && event?.payload?.ok !== false
    // (A restored version replaces the saved survey too.)
    && (isDraftWriteTool(event?.payload?.name) || event?.payload?.name === 'survey_restore_version' && event?.payload?.result?.restored === true));
}
const OPERATIONS_OPTIONAL_TOOLS = new Set(['survey_capabilities', 'survey_get_draft', 'survey_validate', 'survey_preview_urls', 'survey_submit_generated_draft']);
export function shouldShowToolDiagnostics(name, diagnostics = {}) {
  if (!diagnostics || typeof diagnostics !== 'object') return false;
  if (diagnostics.code || diagnostics.parseError || diagnostics.rawArgsComplete === false) return true;
  if (OPERATIONS_OPTIONAL_TOOLS.has(name)) return false;
  return Boolean(diagnostics.receivedShape && diagnostics.receivedShape.operationsType && diagnostics.receivedShape.operationsType !== 'missing');
}
export function formatToolDiagnostics(diagnostics = {}) {
  if (!diagnostics || typeof diagnostics !== 'object') return '';
  // The platform's check found problems in what the tool made: those are the details worth reading.
  // The shape of the call (operationsType=missing …) says nothing about them and only misleads.
  if (Array.isArray(diagnostics.problems) && diagnostics.problems.length) {
    return diagnostics.problems.map(problem => `- ${problem}`).join('\n');
  }
  const shape = diagnostics.receivedShape && typeof diagnostics.receivedShape === 'object' ? diagnostics.receivedShape : null;
  return [diagnostics.code && `code=${diagnostics.code}`, diagnostics.path && `path=${diagnostics.path}`, diagnostics.stopReason && `stopReason=${diagnostics.stopReason}`, diagnostics.rawArgsComplete !== undefined && diagnostics.rawArgsComplete !== null ? `rawArgsComplete=${diagnostics.rawArgsComplete}` : '', diagnostics.argumentOrigin && `argumentOrigin=${diagnostics.argumentOrigin}`, diagnostics.byteLength != null && `byteLength=${diagnostics.byteLength}`, diagnostics.parseError && `parseError=${diagnostics.parseError}`, shape?.rootType && `rootType=${shape.rootType}`, Array.isArray(shape?.keys) && `keys=${shape.keys.join(',')}`, shape?.operationsType && `operationsType=${shape.operationsType}`, shape?.operationsLength != null && `operationsLength=${shape.operationsLength}`, Array.isArray(shape?.ops) && `ops=${shape.ops.join(',')}`, shape?.surveyConfigType && `surveyConfigType=${shape.surveyConfigType}`, shape?.hasTopLevelSurveyConfig != null && `hasTopLevelSurveyConfig=${shape.hasTopLevelSurveyConfig}`, shape?.pageCount != null && `pageCount=${shape.pageCount}`, shape?.wrappedIn && `wrappedIn=${shape.wrappedIn}`].filter(Boolean).join('\n');
}
export function loadingStatusFromEvents(events = [], {
  runId,
  readOnly = false
} = {}) {
  const scoped = runId ? events.filter(event => !event.run_id && !event.runId || event.run_id === runId || event.runId === runId) : events;
  if (readOnly && scoped.some(event => event?.type === 'run.stage' && event.payload?.stage === 'repair_config')) {
    return 'Current mode is read-only…';
  }
  const recent = [...scoped].reverse();
  const status = latestRunStatus(scoped);
  // Waiting only while the latest question has no answer yet: after a "yes" the run carries on.
  const lastApproval = recent.find(event => event?.type === 'approval.ask' || event?.type === 'approval.answer');
  if (status === 'awaiting_approval' || lastApproval?.type === 'approval.ask') {
    return 'Waiting for your approval…';
  }
  const activeCall = recent.find(event => event?.type === 'tool.call' && !scoped.some(candidate => candidate?.type === 'tool.result' && candidate?.payload?.id && candidate.payload.id === event.payload?.id));
  if (activeCall?.payload?.verification) return 'Verifying saved draft…';
  const reviewStep = activeReviewStep(scoped);
  if (reviewStep) {
    return reviewStep.role === 'revision' ? `Review round ${reviewStep.round}: revising…` : `Review round ${reviewStep.round}: ${reviewStep.role}…`;
  }
  const stageEvent = recent.find(event => event?.type === 'run.stage');
  if (stageEvent?.payload?.stage === 'repair_config') {
    return assistantStageLabel('repair_config', stageEvent.payload);
  }
  if (activeCall?.payload?.name) return `Using ${activeCall.payload.name}…`;
  if (recent.some(event => event?.type === 'llm.retry')) return 'Retrying model request…';
  if (recent.some(event => event?.type === 'context.compact')) return 'Compacting context and continuing…';
  const step = recent.find(event => event?.type === 'step.start')?.payload?.step;
  // Within a step and no tool running: the model is thinking, or already writing its answer.
  if (Number.isFinite(step)) {
    const live = recent.find(event => event?.type === 'assistant.progress' && event.payload?.step === step);
    return live?.payload?.phase === 'replying' ? 'Writing the reply…' : 'Thinking…';
  }
  if (status === 'queued') return 'Queued…';
  if (status === 'running') return readOnly ? 'Looking up the current settings…' : 'Working on your request…';
  return 'Thinking…';
}
export function readUndoSnapshot(storage, projectId) {
  if (!projectId || !storage) return null;
  try {
    const raw = storage.getItem(`${AI_UNDO_PREFIX}${projectId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
export function writeUndoSnapshot(storage, projectId, config) {
  if (!projectId || !storage || !config) return;
  storage.setItem(`${AI_UNDO_PREFIX}${projectId}`, JSON.stringify(config));
}
export function clearUndoSnapshot(storage, projectId) {
  if (!projectId || !storage) return;
  storage.removeItem(`${AI_UNDO_PREFIX}${projectId}`);
}
export function undoBlockedByNewerEdits(undo, currentConfig) {
  if (!undo?.afterSignature) return false;
  return JSON.stringify(currentConfig) !== undo.afterSignature;
}
/** The page HTML inside an undo snapshot's "after" survey ('' when there is none or it cannot be read). */
export function pageOfSignature(signature) {
  if (!signature) return '';
  try {
    const html = JSON.parse(signature)?.spSite?.html;
    return typeof html === 'string' ? html : '';
  } catch {
    return '';
  }
}
export function isStaleAssistantRequest(request, current) {
  return !request?.projectId || !current?.projectId || request.projectId !== current.projectId || request.generation !== current.generation;
}
export function credentialConfigured(status) {
  return Boolean(status?.openai?.configured || status?.assistantConfigured || (status?.configuredProviders || []).length || (status?.subsidizedRoutes || []).length || (status?.providers || []).some(row => row.key_hint));
}
export function sendBlockReason({
  hasProject,
  apiKeyValid,
  platformMode,
  routeUnavailable,
  openaiApiKey
}) {
  if (!hasProject) return 'no-project';
  if (platformMode && !apiKeyValid) return 'no-key';
  if (!platformMode && !apiKeyValid && !openaiApiKey) return 'no-key';
  if (routeUnavailable) return 'no-model';
  return '';
}
export function readSidebarOpen(storage) {
  if (!storage) return false;
  return storage.getItem(AI_SIDEBAR_OPEN_KEY) === 'true';
}
export function writeSidebarOpen(storage, open) {
  if (!storage) return;
  storage.setItem(AI_SIDEBAR_OPEN_KEY, open ? 'true' : 'false');
}
export function workspaceChromeWidths({
  projectOpen,
  aiOpen,
  isDesktop
}) {
  return {
    left: projectOpen ? PROJECT_SIDEBAR_WIDTH : 0,
    right: isDesktop && aiOpen ? AI_SIDEBAR_WIDTH : 0
  };
}
export function exclusiveSidebarOpen({
  isDesktop,
  otherIsOpen
}) {
  return {
    otherOpen: isDesktop ? otherIsOpen : false
  };
}
export function collapseRepeatedToolErrors(tools = []) {
  const collapsed = [];
  for (const tool of tools) {
    const previous = collapsed[collapsed.length - 1];
    const sameError = tool?.status === 'error' && previous?.status === 'error' && previous.name === tool.name && (previous.code || '') === (tool.code || '');
    if (sameError) {
      previous.repeatCount = Number(previous.repeatCount || 1) + 1;
      previous.result = tool.result;
      previous.diagnostics = tool.diagnostics || previous.diagnostics;
      continue;
    }
    collapsed.push({
      ...tool,
      repeatCount: 1
    });
  }
  return collapsed;
}
const PROCESS_OPEN_PREFIX = 'ai_process_open_';
export function processTranscriptKey(message = {}) {
  return message.runId || message.metadata?.runId || message.id || '';
}
export function readProcessExpanded(storage, key) {
  if (!storage || !key) return null;
  const value = storage.getItem(`${PROCESS_OPEN_PREFIX}${key}`);
  if (value === '1') return true;
  if (value === '0') return false;
  return null;
}
export function writeProcessExpanded(storage, key, open) {
  if (!storage || !key) return;
  storage.setItem(`${PROCESS_OPEN_PREFIX}${key}`, open ? '1' : '0');
}
/**
 * What the page writer's last run did to the study page (SP-Scheme mode), read from its
 * tool result: the platform states these facts itself, whatever the AI's reply says.
 * @returns {{ unchanged: boolean, changed: string, libraryFiles: number|null }|null}
 */
export function pageWriteFacts(tools = []) {
  const write = [...tools].reverse().find(tool => tool?.name === 'sp_scheme_write_page' && tool.result && typeof tool.result === 'object');
  if (!write) return null;
  const files = write.result.libraryFiles == null ? NaN : Number(write.result.libraryFiles);
  return {
    unchanged: write.result.unchanged === true,
    changed: String(write.result.changed || ''),
    libraryFiles: Number.isFinite(files) ? files : null,
    // Things the researcher pointed at: whether the code the platform had found for each is different now.
    pointed: Array.isArray(write.result.pointed) ? write.result.pointed : []
  };
}
/**
 * What became of the things the researcher pointed at, in a few words for the steps line; '' when
 * nothing was pointed at or the platform had found no code for them (then nothing can be said).
 * The platform compares the code itself, whatever the AI's reply says.
 */
export function pointedHeadline(pointed = [], language = 'zh') {
  const zh = !/^en/i.test(String(language || ''));
  const known = (Array.isArray(pointed) ? pointed : []).filter(item => item && item.located === true);
  if (!known.length) return '';
  const same = known.filter(item => item.changed !== true);
  if (!same.length) {
    if (pointed.length === 1) return zh ? '你指的地方已改' : 'the place you pointed at was changed';
    return zh ? `你指的 ${known.length} 处已改` : `the ${known.length} places you pointed at were changed`;
  }
  if (pointed.length === 1) return zh ? '你指的那处代码没有变' : 'the code of the place you pointed at is as before';
  const marks = same.map(item => String.fromCharCode(0x2460 + Math.max(0, Math.min(19, Number(item.n) - 1)))).join(' ');
  return zh ? `你指的 ${marks} 代码没有变` : `the code of ${marks} you pointed at is as before`;
}
/**
 * A run stopped while its last write was still going: nothing was saved. The write's own result says so
 * (`stopped`); right after the press the chat has stopped reading and the write is still marked as running,
 * so `stopped` (the run is known to be stopped) counts for that one.
 */
export function stoppedBeforeSaving(tools = [], { stopped = false } = {}) {
  const writes = tools.filter(tool => tool?.name === 'sp_scheme_write_page' || isDraftWriteTool(tool?.name));
  const last = writes[writes.length - 1];
  if (!last) return false;
  if (last.result && typeof last.result === 'object' && last.result.stopped === true) return true;
  return Boolean(stopped) && last.status === 'running';
}
export function processHeadline(tools = [], {
  running = false,
  stopped = false,
  declined = null,
  language = 'zh'
} = {}) {
  const zh = !/^en/i.test(String(language || ''));
  const L = (en, cn) => zh ? cn : en;
  const collapsed = collapseRepeatedToolErrors(tools);
  // Asked "publish now?" and the researcher answered "not now": said as that, not as a stop.
  if (declined === 'survey_publish' && !running && !studyActionsFromTools(collapsed).publish?.published) {
    const changed = collapsed.some(tool => (tool?.name === 'sp_scheme_write_page' || isDraftWriteTool(tool?.name)) && tool.status === 'done');
    return changed
      ? L('Change saved, not published', '修改已保存，没有发布')
      : L('Not published · nothing was changed', '没有发布 · 问卷保持原样');
  }
  // Shown the files and asked "delete them?", and the researcher answered "no".
  if (declined === 'survey_delete_media' && !running && !deletedMediaFromTools(collapsed).some(result => result.filesDeleted > 0)) {
    return L('Nothing deleted · the image library is as it was', '没有删除 · 图片库保持原样');
  }
  // Shown the version and asked "restore it?", and the researcher answered "not now".
  if (declined === 'survey_restore_version' && !running && !restoredVersionsFromTools(collapsed).some(result => result.restored === true)) {
    return L('Nothing restored · the study is as it was', '没有恢复 · 问卷保持原样');
  }
  // Stopped by the researcher while the page was still being written: the writer saves nothing then.
  if ((stopped || !running) && stoppedBeforeSaving(collapsed, { stopped })) return L('Stopped, the page was not changed', '已停止，页面没有改动');
  if (running) {
    // While it runs: only what is true right now (no page count from an earlier read).
    const writes = (tool) => tool?.name === 'sp_scheme_write_page' || isDraftWriteTool(tool?.name);
    if (collapsed.some(tool => writes(tool) && tool.status === 'running')) return L('Writing the survey', '正在写问卷');
    if (collapsed.some(tool => writes(tool) && tool.status === 'done')) return L('Saved, checking it', '已保存，正在核对');
    return L('Working', '正在处理');
  }
  // The study's data offered as a download (or nothing to download yet). Nothing is changed by it.
  const dataDownloads = dataDownloadsFromTools(collapsed);
  if (dataDownloads.length && !collapsed.some(tool => tool?.status === 'done' && !/^(?:survey_download_data|survey_results_summary|survey_get_draft|survey_capabilities|survey_preview_urls)$/.test(tool?.name || ''))) {
    const last = dataDownloads[dataDownloads.length - 1];
    if (last.dataDownload === true) {
      return (Number.isFinite(last.responses)
        ? L(`The data is ready to download: ${last.responses} response(s)`, `数据可以下载了：${last.responses} 份回答`)
        : L('The data is ready to download', '数据可以下载了'))
        + L(' · nothing was changed', ' · 没有改动任何东西');
    }
    return L('Nothing to download yet: no responses', '还没有可下载的数据：还没有回答') + L(' · nothing was changed', ' · 没有改动任何东西');
  }
  // A copy of the study made by the AI, or why none was made. (A page change in the same steps has its own line.)
  const studyCopies = copiedStudiesFromTools(collapsed);
  if (studyCopies.length && !collapsed.some(tool => (tool?.name === 'sp_scheme_write_page' || isDraftWriteTool(tool?.name)) && tool.status === 'done')) {
    const made = [...studyCopies].reverse().find(result => result.studyCopied === true);
    if (made) {
      return L(`Copied as a new study: ${made.copy?.name || ''}`, `已复制为新研究「${made.copy?.name || ''}」`)
        + (made.withoutImages ? L(' (without the images)', '（不带图片）') : '')
        + L(' · this study is unchanged', ' · 这个研究没有改动');
    }
    const last = studyCopies[studyCopies.length - 1];
    const why = {
      not_owner: L('only the owner of a study can copy it', '只有研究的所有者可以复制'),
      too_many_images: L(`${last.images} image files are more than one copy can carry`, `图片有 ${last.images} 个，一次带不了这么多`),
      images_failed: L('the image files could not all be copied', '图片没能全部复制'),
    }[last.notCopied] || L('it could not be made', '没有做成');
    return L(`No copy made: ${why}`, `没有复制：${why}`) + L(' · this study is unchanged', ' · 这个研究没有改动');
  }
  // An earlier published version put back by the AI (after the researcher confirmed), or why it was not.
  const restores = restoredVersionsFromTools(collapsed);
  if (restores.length) {
    const last = restores[restores.length - 1];
    const done = [...restores].reverse().find(result => result.restored === true);
    if (done) {
      return L(`Restored v${done.restoredVersion}, now published as version ${done.publishedVersion}`, `已恢复 v${done.restoredVersion}，现在是第 ${done.publishedVersion} 版`)
        + L(' · participants who open the link get this version', ' · 参与者打开链接看到的就是这一版');
    }
    const why = {
      never_published: L('nothing was published yet', '还没有发布过'),
      no_such_version: L(`there is no version ${last.askedVersion}`, `没有第 ${last.askedVersion} 版`),
      too_old: L(`version ${last.askedVersion} is too old to restore`, `第 ${last.askedVersion} 版太旧，不能恢复`),
      already_live: L(`version ${last.askedVersion} is what participants get now`, `参与者现在用的就是第 ${last.askedVersion} 版`),
      not_confirmed: L('not confirmed', '还没有确认'),
      study_changed: L('the study was changed after you confirmed', '确认之后研究又改过'),
    }[last.notRestored];
    if (!collapsed.some(tool => (tool?.name === 'sp_scheme_write_page' || isDraftWriteTool(tool?.name)) && tool.status === 'done')) {
      return L('Nothing restored', '没有恢复') + (why ? L(`: ${why}`, `：${why}`) : '') + L(' · the study is as it was', ' · 问卷保持原样');
    }
  }
  const latest = [...collapsed].reverse().find(tool => tool?.result && typeof tool.result === 'object');
  const pageCount = Number(latest?.result?.pageCount);
  const verified = latest?.result?.verified === true || latest?.verification === true;
  const saved = isDraftWriteTool(latest?.name) && latest?.status === 'done';
  // Only the completion code was set (survey_set_completion_code changes that one setting, never the page):
  // nothing was "made", whatever page count the read-back carries.
  const wrotePage = collapsed.some(tool => (tool?.name === 'sp_scheme_write_page' || isDraftWriteTool(tool?.name)) && tool.status === 'done');
  const codeSteps = collapsed.filter(tool => tool?.name === 'survey_set_completion_code' && tool.status === 'done' && tool.result && typeof tool.result === 'object');
  if (codeSteps.length && !wrotePage) {
    const last = codeSteps[codeSteps.length - 1].result;
    if (codeSteps.every(tool => tool.result.settingUnchanged === true)) return L('Completion code was already as asked', '完成码本来就是这样，没有改动');
    const what = last.completionCodeOn === false
      ? L('Completion code turned off', '已关闭完成码')
      : last.completionCode
        ? L(`Completion code set to ${last.completionCode}`, `完成码已设为 ${last.completionCode}`)
        : last.previousCompletionCode
          ? L('Fixed completion code removed, a random code per participant', '已取消固定完成码，每人一个随机码')
          : L('Completion code on, a random code per participant', '已开启完成码，每人一个随机码');
    return what + (verified ? L(', saved and checked', '，保存已核对') : L(', saved', '，已保存')) + L(' · page not changed', ' · 页面没有改动');
  }
  // The study's own buttons pressed by the AI: Publish, and the Settings window. Neither changes the page.
  const study = studyActionsFromTools(collapsed);
  const settingsChanged = study.settings.filter(result => result.settingUnchanged !== true);
  if (study.publish) {
    if (study.publish.published) {
      const recruitSaved = recruitmentFromTools(collapsed).recruitment.some(result => result.recruitmentSaved === true);
      const before = wrotePage ? L('Page changed and ', '页面已改动，') : (settingsChanged.length || recruitSaved) ? L('Settings saved and ', '设置已保存，') : '';
      return before + L(`${before ? 'published' : 'Published'} as version ${study.publish.publishedVersion}`, `已发布（第 ${study.publish.publishedVersion} 版）`)
        + L(' · participants now get this version', ' · 参与者打开链接看到的就是这一版');
    }
    const why = {
      images: L('no images uploaded yet', '还没有上传图片'),
      folder_missing: L('an image folder the page reads is missing', '页面要用的图片文件夹还没有'),
      empty: L('there is no survey yet', '还没有问卷'),
      change_not_saved: L('the change before it was not saved', '前面的修改没有保存成功'),
    }[study.publish.reason];
    if (!wrotePage) return L('Not published', '没有发布') + (why ? L(`: ${why}`, `：${why}`) : '');
  }
  if (study.settings.length && !wrotePage && !codeSteps.length) {
    if (!settingsChanged.length) return L('Settings were already as asked', '设置本来就是这样，没有改动');
    return L('Settings saved', '设置已保存') + L(' · page not changed', ' · 页面没有改动');
  }
  // The "Recruitment and short link" window filled in by the AI. Neither changes the page.
  const recruit = recruitmentFromTools(collapsed);
  if ((recruit.recruitment.length || recruit.links.length) && !wrotePage && !codeSteps.length && !study.settings.length) {
    const parts = [];
    const lastRecruit = recruit.recruitment[recruit.recruitment.length - 1];
    if (lastRecruit) {
      const platform = lastRecruit.recruitment?.platform;
      const name = { prolific: 'Prolific', connect: 'CloudResearch Connect', other: L('another panel', '其他平台') }[platform] || '';
      const missing = Array.isArray(lastRecruit.missing) ? lastRecruit.missing[0] : '';
      const missingWord = {
        completionCode: L('the completion code is still missing', '还缺完成码'),
        returnUrl: L('the return link is still missing', '还缺完成后跳转链接'),
        idParam: L('the participant ID parameter is still missing', '还缺参与者 ID 的参数名'),
      }[missing];
      if (recruit.recruitment.every(result => result.settingUnchanged === true)) parts.push(L('Recruitment was already set this way', '招募设置本来就是这样，没有改动'));
      else if (!platform) parts.push(L('Recruitment platform switched off', '已关闭招募平台'));
      else parts.push(L(`Recruitment set to ${name}`, `招募平台已设为 ${name}`) + (missingWord ? L(`, ${missingWord}`, `，${missingWord}`) : ''));
    }
    const lastLink = recruit.links[recruit.links.length - 1];
    if (lastLink) {
      if (lastLink.shortLinkSaved === true) parts.push(lastLink.slug ? (lastLink.previousShortLink ? L(`Short link changed to /s/${lastLink.slug}`, `短链接已改为 /s/${lastLink.slug}`) : L(`Short link set: /s/${lastLink.slug}`, `短链接已设置：/s/${lastLink.slug}`)) : L('Short link removed', '短链接已删除'));
      else if (lastLink.settingUnchanged === true) parts.push(lastLink.slug ? L(`The short link already was /s/${lastLink.slug}`, `短链接本来就是 /s/${lastLink.slug}`) : L('There was no short link', '本来就没有短链接'));
      else if (lastLink.taken === true) parts.push(L('Short link not set: that name is taken', '短链接没有设置：这个名字已被占用'));
      else if (lastLink.exists === true) parts.push(L(`Short link not changed: it is /s/${lastLink.slug}`, `短链接没有改动：现在是 /s/${lastLink.slug}`));
      else parts.push(L('Short link not set', '短链接没有设置'));
    }
    const changed = recruit.recruitment.some(result => result.recruitmentSaved === true) || recruit.links.some(result => result.shortLinkSaved === true);
    return parts.join(L(' · ', ' · ')) + (changed ? L(' · page not changed', ' · 页面没有改动') : '');
  }
  // Files deleted from the image library by the AI, after the researcher confirmed the list.
  const deletions = deletedMediaFromTools(collapsed);
  if (deletions.length && !wrotePage && !codeSteps.length && !study.settings.length) {
    const done = deletions.filter(result => result.filesDeleted > 0);
    const count = done.reduce((sum, result) => sum + result.filesDeleted, 0);
    if (count) {
      const emptied = [...new Set(done.flatMap(result => (Array.isArray(result.surveyFoldersNowEmpty) ? result.surveyFoldersNowEmpty : [])))];
      const stillShown = done.reduce((sum, result) => sum + (result.inPublished || 0), 0);
      // eslint-disable-next-line no-nested-ternary
      const tail = emptied.length
        ? L(` · folder ${emptied.join(', ')}, which the survey reads, is empty now`, ` · 问卷要用的文件夹 ${emptied.join('、')} 现在是空的`)
        : stillShown
          ? L(' · the published version still shows them until you publish again', ' · 已发布的版本仍会显示，直到再次发布')
          : L(' · page not changed', ' · 页面没有改动');
      return L(`${count} file${count === 1 ? '' : 's'} deleted from the image library`, `已从图片库删除 ${count} 个文件`) + tail;
    }
    const last = deletions[deletions.length - 1];
    if (last.libraryChanged === true) return L('Nothing deleted: the image library changed after you confirmed', '没有删除：确认之后图片库变了');
    if (last.noMatch === true) return L('Nothing deleted: no file matches', '没有删除：没有符合的文件');
    if (last.notFound === true && last.folder) return L('Nothing deleted: there is no such folder', '没有删除：没有这个文件夹');
    if (last.nothingDeleted === true && Array.isArray(last.notFound) && last.notFound.length) {
      const names = last.notFound.slice(0, 3);
      const more = (Number(last.notFoundCount) || last.notFound.length) > names.length;
      return L(`Nothing deleted: not in the image library: ${names.join(', ')}${more ? ' …' : ''}`, `没有删除：图片库里没有 ${names.join('、')}${more ? ' 等文件' : ''}`);
    }
    if (last.nothingDeleted === true) return L('Nothing deleted: a file name does not match', '没有删除：有文件名对不上');
  }
  // The image library tidied by the AI: folders and where files are listed. The page is not changed.
  const tidied = libraryFromTools(collapsed);
  if (tidied.length && !wrotePage && !codeSteps.length && !study.settings.length) {
    const moves = tidied.filter(result => result.moved > 0);
    const movedCount = moves.reduce((sum, result) => sum + result.moved, 0);
    const added = tidied.filter(result => result.folderAdded).map(result => result.folderAdded);
    const removedFolders = tidied.filter(result => result.folderRemoved).map(result => result.folderRemoved);
    const parts = [];
    if (moves.length === 1) {
      const to = moves[0].toFolder;
      parts.push(to && to !== '/'
        ? L(`${movedCount} file${movedCount === 1 ? '' : 's'} moved to folder ${to}`, `已把 ${movedCount} 个文件移到文件夹 ${to}`)
        : L(`${movedCount} file${movedCount === 1 ? '' : 's'} moved out of folders`, `已把 ${movedCount} 个文件移出文件夹`));
    } else if (moves.length > 1) {
      parts.push(L(`${movedCount} files moved`, `已移动 ${movedCount} 个文件`));
    }
    if (added.length) parts.push(L(`Folder ${added.join(', ')} added`, `已新建文件夹 ${added.join('、')}`));
    if (removedFolders.length) parts.push(L(`Empty folder ${removedFolders.join(', ')} removed`, `已删除空文件夹 ${removedFolders.join('、')}`));
    if (parts.length) {
      const emptied = [...new Set(moves.flatMap(result => (Array.isArray(result.surveyFoldersNowEmpty) ? result.surveyFoldersNowEmpty : [])))];
      const warn = emptied.length
        ? L(` · folder ${emptied.join(', ')}, which the survey reads, is empty now`, ` · 问卷要用的文件夹 ${emptied.join('、')} 现在是空的`)
        : L(' · page not changed', ' · 页面没有改动');
      return parts.join(L(' · ', ' · ')) + warn;
    }
    const last = tidied[tidied.length - 1];
    if (last.notEmpty === true) return L('Folder not removed: it still holds files', '没有删除文件夹：里面还有文件');
    if (last.noMatch === true) return L('No file moved: none matches', '没有移动文件：没有符合的文件');
    if (last.nothingMoved === true && Array.isArray(last.notFound) && last.notFound.length) {
      const names = last.notFound.slice(0, 3);
      const more = (Number(last.notFoundCount) || last.notFound.length) > names.length;
      return L(`No file moved: not in the image library: ${names.join(', ')}${more ? ' …' : ''}`, `没有移动文件：图片库里没有 ${names.join('、')}${more ? ' 等文件' : ''}`);
    }
    if (last.nothingMoved === true) return L('No file moved: a file name does not match', '没有移动文件：有文件名对不上');
    if (last.notFound === true) return L('Nothing changed: there is no such folder', '没有改动：没有这个文件夹');
    if (last.settingUnchanged === true) return L('The image library already was this way', '图片库本来就是这样，没有改动');
  }
  // Only an analysis was saved to the Results page: the survey itself is as it was.
  const analyses = savedAnalysesFromTools(collapsed);
  if (analyses.length && !wrotePage && !codeSteps.length) {
    const panels = analyses.filter(result => result.panelId).length;
    const what = panels === analyses.length
      ? L(panels === 1 ? 'Analysis panel saved to Results' : `${panels} analysis panels saved to Results`, panels === 1 ? '分析面板已保存到结果页' : `${panels} 个分析面板已保存到结果页`)
      : L(analyses.length === 1 ? 'Analysis saved to Results' : `${analyses.length} analyses saved to Results`, analyses.length === 1 ? '分析已保存到结果页' : `${analyses.length} 项分析已保存到结果页`);
    return what + L(' · survey not changed', ' · 问卷没有改动');
  }
  // Only a saved analysis or panel was removed from the Results page.
  const removed = removedAnalysesFromTools(collapsed);
  if (removed.length && !wrotePage && !codeSteps.length) {
    const panels = removed.filter(result => result.panelId).length;
    const what = panels === removed.length
      ? L(panels === 1 ? 'Analysis panel removed from Results' : `${panels} analysis panels removed from Results`, panels === 1 ? '分析面板已从结果页删除' : `${panels} 个分析面板已从结果页删除`)
      : L(removed.length === 1 ? 'Analysis removed from Results' : `${removed.length} analyses removed from Results`, removed.length === 1 ? '分析已从结果页删除' : `${removed.length} 项分析已从结果页删除`);
    return what + L(' · survey and responses not changed', ' · 问卷和答卷没有改动');
  }
  // SP-Scheme page writer: whether the page changed and what the media library holds are facts the platform knows.
  const page = running ? null : pageWriteFacts(collapsed);
  if (page?.unchanged) return L('The AI did not change the page this time', 'AI 这次没有改动页面');
  const library = page?.libraryFiles == null ? '' : page.libraryFiles > 0
    ? L(` · media library: ${page.libraryFiles} file${page.libraryFiles === 1 ? '' : 's'}`, ` · 图片库现有 ${page.libraryFiles} 个文件`)
    : L(' · media library: no files yet', ' · 图片库还没有文件');
  // Pointed at in the preview: what became of those places says more here than the size of the media library.
  const pointedWords = pointedHeadline(page?.pointed, language);
  if (page?.changed === 'page_changed' && verified) return L('Page changed, saved and checked', '页面已改动，保存已核对') + (pointedWords ? ` · ${pointedWords}` : library);
  if (Number.isFinite(pageCount) && pageCount > 0) {
    // Classic mode: a change to a question or two is not "made N pages". The save lists what it applied;
    // only a whole new survey (replaceConfig) or a generated draft counts as made.
    const applied = collapsed.filter(tool => isDraftWriteTool(tool?.name) && tool.status === 'done' && Array.isArray(tool?.result?.applied) && tool.result.applied.length);
    const edited = applied.length > 0 && applied.every(tool => tool.result.applied.every(op => op?.op && op.op !== 'replaceConfig'))
      && !collapsed.some(tool => tool?.name === 'survey_submit_generated_draft' && tool.status === 'done');
    if (edited && verified) return L('Survey changed, saved and checked', '问卷已修改，保存已核对') + library;
    if (edited && saved) return L('Survey changed, saved', '问卷已修改，已保存');
    const pages = L(`${pageCount} page${pageCount === 1 ? '' : 's'}`, `${pageCount} 页`);
    if (verified) return L(`Made ${pages}, saved and checked`, `已生成 ${pageCount} 页问卷，保存已核对`) + library;
    if (saved) return L(`Made ${pages}, saved`, `已生成 ${pageCount} 页问卷，已保存`);
    return L(`Made ${pages}`, `已生成 ${pageCount} 页`);
  }
  if (verified) return L('Saved and checked', '保存已核对') + library;
  if (saved) return L('Saved', '已保存');
  // A step that failed and then worked on a later try (a read with a wrong name, read again) is not a failure of the run.
  const failed = collapsed.some((tool, index) => tool.status === 'error'
    && !collapsed.slice(index + 1).some(later => later.name === tool.name && later.status === 'done'));
  return failed ? L('Not finished', '生成未完成') : L('Steps', '执行过程');
}
export function writeResultFromTools(tools = []) {
  return [...tools].reverse().find(tool => isDraftWriteTool(tool?.name) && tool.status === 'done' && tool.result) || null;
}
function namedQuestions(config = {}) {
  const out = {};
  for (const page of config.pages || []) {
    for (const element of page.elements || []) {
      if (element?.name) out[element.name] = element;
    }
  }
  return out;
}
export function saveStatusFromRun(message = {}, writeResult = null) {
  const meta = message.metadata || {};
  const result = writeResult?.result && typeof writeResult.result === 'object' ? writeResult.result : {};
  const persisted = meta.persisted === true || result.persisted === true;
  const verified = meta.verified === true || result.verified === true;
  const saveFailed = meta.saveFailed === true || result.persisted === false || writeResult?.status === 'error';
  const verifyFailed = meta.verifyFailed === true || persisted && result.verified === false;
  if (saveFailed && !persisted) return 'save_failed';
  if (persisted && verified) return 'saved_verified';
  if (persisted && verifyFailed) return 'verify_incomplete';
  if (persisted) return 'saved';
  if (writeResult) return 'verify_incomplete';
  return 'verify_incomplete';
}
export function summarizeDraftDiff(before = {}, after = {}) {
  const changes = [];
  if ((before.title || '') !== (after.title || '')) {
    changes.push({
      target: 'survey',
      field: 'title',
      from: before.title || '',
      to: after.title || ''
    });
  }
  const beforeTheme = JSON.stringify(before.theme || {});
  const afterTheme = JSON.stringify(after.theme || {});
  if (beforeTheme !== afterTheme) {
    changes.push({
      target: 'survey',
      field: 'theme',
      from: before.theme || null,
      to: after.theme || null
    });
  }
  const beforeQs = namedQuestions(before);
  const afterQs = namedQuestions(after);
  const names = new Set([...Object.keys(beforeQs), ...Object.keys(afterQs)]);
  for (const name of names) {
    const prev = beforeQs[name];
    const next = afterQs[name];
    if (!prev && next) {
      changes.push({
        target: name,
        field: 'added',
        to: next.type || next.title || name
      });
      continue;
    }
    if (prev && !next) {
      changes.push({
        target: name,
        field: 'removed'
      });
      continue;
    }
    for (const field of ['title', 'type', 'isRequired', 'choices']) {
      const a = field === 'choices' ? JSON.stringify(prev[field] || []) : prev[field];
      const b = field === 'choices' ? JSON.stringify(next[field] || []) : next[field];
      if (a !== b) changes.push({
        target: name,
        field,
        from: a,
        to: b
      });
    }
  }
  return changes;
}
export function assistantStageLabel(stage, {
  repairAttempt = 0,
  repairLimit = 2
} = {}) {
  if (stage === 'read_requirements') return 'Reading requirements';
  if (stage === 'build_survey') return 'Building survey';
  if (stage === 'repair_config') {
    return `Repairing configuration (${Math.min(repairAttempt, repairLimit)}/${repairLimit})`;
  }
  if (stage === 'save') return 'Saving';
  if (stage === 'verify') return 'Verifying';
  return '';
}