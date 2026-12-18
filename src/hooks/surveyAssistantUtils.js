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
/** Did this run publish the study or change one of its settings? (from the run's events) */
export function studyChangedByRun(events = [], runId = '') {
  return events.some(event => {
    if (event?.type !== 'tool.result' || event?.payload?.ok === false) return false;
    if (runId && (event.run_id || event.runId) && (event.run_id || event.runId) !== runId) return false;
    const result = event?.payload?.result;
    if (!result || typeof result !== 'object') return false;
    if (event.payload.name === 'survey_publish') return result.published === true;
    if (event.payload.name === 'survey_update_settings') return result.saved === true && result.settingUnchanged !== true;
    return false;
  });
}
export function hasAppliedSurveyChange(events = []) {
  return events.some(event => event?.type === 'tool.result' && isDraftWriteTool(event?.payload?.name) && event?.payload?.ok !== false);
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
  // Stopped by the researcher while the page was still being written: the writer saves nothing then.
  if ((stopped || !running) && stoppedBeforeSaving(collapsed, { stopped })) return L('Stopped, the page was not changed', '已停止，页面没有改动');
  if (running) {
    // While it runs: only what is true right now (no page count from an earlier read).
    const writes = (tool) => tool?.name === 'sp_scheme_write_page' || isDraftWriteTool(tool?.name);
    if (collapsed.some(tool => writes(tool) && tool.status === 'running')) return L('Writing the survey', '正在写问卷');
    if (collapsed.some(tool => writes(tool) && tool.status === 'done')) return L('Saved, checking it', '已保存，正在核对');
    return L('Working', '正在处理');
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
    const what = last.completionCode
      ? L(`Completion code set to ${last.completionCode}`, `完成码已设为 ${last.completionCode}`)
      : L('Fixed completion code removed', '已取消固定完成码');
    return what + (verified ? L(', saved and checked', '，保存已核对') : L(', saved', '，已保存')) + L(' · page not changed', ' · 页面没有改动');
  }
  // The study's own buttons pressed by the AI: Publish, and the Settings window. Neither changes the page.
  const study = studyActionsFromTools(collapsed);
  const settingsChanged = study.settings.filter(result => result.settingUnchanged !== true);
  if (study.publish) {
    if (study.publish.published) {
      const before = wrotePage ? L('Page changed and ', '页面已改动，') : settingsChanged.length ? L('Settings saved and ', '设置已保存，') : '';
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