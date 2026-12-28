/**
 * Browser client for Platform Agent API (credentials, chat, connections).
 */

import { supabase } from './supabase';
import { recordUserStep } from './userSteps';

// Keep browser requests same-origin in local development. CRA's setupProxy
// forwards /api to Express on :3001, avoiding Safari-specific CORS/preflight
// failures. Production also defaults to the deployed Worker origin.
const API_BASE = process.env.NODE_ENV === 'production'
  ? (process.env.REACT_APP_SERVER_URL || process.env.REACT_APP_API_URL || '')
  : '';

async function getAccessToken() {
  if (!supabase) return null;
  const result = await supabase.auth.getSession();
  return result?.data?.session?.access_token || null;
}

async function agentFetch(path, options = {}) {
  const token = await getAccessToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, {
    cache: 'no-store',
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      success: false,
      error: data.error || res.statusText,
      code: data.code,
      status: res.status,
      ...data,
    };
  }
  return data;
}

const DEFAULT_PUBLIC_APP_URL = 'https://sp-survey.org';

function stripTrailingSlash(url) {
  return String(url || '').replace(/\/$/, '');
}

export function getAgentApiBase() {
  // Prefer same-origin so CRA setupProxy can forward to Express in local dev.
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return API_BASE || '';
}

/** Public site origin used in Codex / MCP setup (not localhost). */
export function getPublicAppOrigin() {
  const fromEnv = process.env.REACT_APP_APP_URL || process.env.REACT_APP_PUBLIC_APP_URL;
  if (fromEnv) return stripTrailingSlash(fromEnv);

  if (typeof window !== 'undefined' && window.location?.hostname) {
    const { hostname, origin } = window.location;
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return DEFAULT_PUBLIC_APP_URL;
    }
    return stripTrailingSlash(origin);
  }

  return DEFAULT_PUBLIC_APP_URL;
}

/** Codex-facing MCP URL (e.g. https://sp-survey.org/mcp). */
export function getMcpEndpoint() {
  return `${getPublicAppOrigin()}/mcp`;
}

/** Same-origin MCP for local Worker/Express testing. */
export function getSameOriginMcpEndpoint() {
  return `${stripTrailingSlash(getAgentApiBase())}/mcp`;
}

export async function getCredentialStatus() {
  return agentFetch('/api/agent/credentials/status');
}

export async function translateSurveyText(body) {
  return agentFetch('/api/agent/translate', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** Ask the Assistant model to write the analysis code for one Results question. */
export async function writeQuestionAnalysis(body) {
  return agentFetch('/api/agent/results/ai-analysis', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** The walk-through's helper for one screen it cannot work itself: the steps a participant would take. */
export async function askWalkStep(body) {
  return agentFetch('/api/agent/walk-step', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** Fetch a published survey page on the server (no CORS), with its same-site scripts inlined. */
export async function fetchSurveyPage(url) {
  return agentFetch('/api/agent/sp-scheme/fetch-page', {
    method: 'POST',
    body: JSON.stringify({ url }),
  });
}

export async function storeOpenAiCredential(apiKey) {
  return agentFetch('/api/agent/credentials/openai', {
    method: 'POST',
    body: JSON.stringify({ apiKey }),
  });
}

export async function validateOpenAiCredential(apiKey, extras = {}) {
  return agentFetch('/api/agent/credentials/openai', {
    method: 'POST',
    body: JSON.stringify({
      apiKey,
      validateOnly: true,
      provider: extras.provider,
      baseUrl: extras.baseUrl,
    }),
  });
}

export async function deleteOpenAiCredential() {
  return agentFetch('/api/agent/credentials/openai', { method: 'DELETE' });
}

export async function listMcpConnections() {
  return agentFetch('/api/agent/connections');
}

export async function revokeMcpConnection(tokenHash) {
  return agentFetch(`/api/agent/connections/${encodeURIComponent(tokenHash)}`, {
    method: 'DELETE',
  });
}

export async function sendAgentChat({
  message,
  currentConfig,
  conversationHistory,
  researchContext,
  customPrompts,
  enableMultiAgentReview = false,
  reviewMode = '1v1',
  projectId,
  sessionId,
  provider,
  model,
  reasoningEffort,
  permission,
  assistantMode = 'agent',
  onStarted,
  onSnapshot,
  editorContext = null,
  review = null,
  language = null,
}) {
  const started = await startAgentChat({
    message,
    currentConfig,
    conversationHistory,
    researchContext,
    customPrompts,
    enableMultiAgentReview,
    reviewMode,
    projectId,
    sessionId,
    provider,
    model,
    reasoningEffort,
    permission,
    assistantMode,
    editorContext,
    review,
    language,
  });
  if (!started?.success || !started?.queued || !started?.sessionId || !started?.runId) {
    return started;
  }
  onStarted?.(started);
  return waitForAgentRun(started.sessionId, started.runId, { started, onSnapshot });
}

/**
 * Hands one message to the Assistant and returns as soon as the server has the run
 * ({ success, queued, sessionId, runId }): the run goes on without this page.
 */
export async function startAgentChat({ review = null, language = null, ...fields }) {
  const started = await agentFetch('/api/agent/chat', {
    method: 'POST',
    body: JSON.stringify({
      ...fields,
      ...(review ? { review } : {}),
      ...(language ? { language } : {}),
    }),
  });
  if (started?.success && started?.queued && started?.sessionId && started?.runId) recordUserStep('ai_message');
  return started;
}

export async function listAiSessions(projectId, mode = 'designer') {
  const q = new URLSearchParams({ projectId: projectId || '', mode });
  return agentFetch(`/api/agent/sessions?${q}`);
}

export async function getAiSession(sessionId, after = 0, { light = false } = {}) {
  const params = new URLSearchParams();
  if (after > 0) params.set('after', String(after));
  // light: runs + queued messages, and the transcript only when something was added since `after`.
  if (light) params.set('light', '1');
  const query = params.toString() ? `?${params}` : '';
  return agentFetch(`/api/agent/sessions/${encodeURIComponent(sessionId)}${query}`);
}

export async function archiveAiSession(sessionId) {
  return agentFetch(`/api/agent/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  });
}

export async function getAiRun(runId) {
  return agentFetch(`/api/agent/runs/${encodeURIComponent(runId)}`);
}

export async function estimateAgentReview({ projectId, provider, model, review }) {
  return agentFetch('/api/agent/review/estimate', {
    method: 'POST',
    body: JSON.stringify({ projectId, provider, model, review }),
  });
}

export async function applyAgentReview(runId, rounds = []) {
  return agentFetch(`/api/agent/runs/${encodeURIComponent(runId)}/review/apply`, {
    method: 'POST',
    body: JSON.stringify({ rounds }),
  });
}

export async function cancelAiRun(runId) {
  return agentFetch(`/api/agent/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' });
}

export async function steerAiSession(sessionId, content, target = 'next-step', extra = {}) {
  return agentFetch(`/api/agent/sessions/${encodeURIComponent(sessionId)}/steer`, {
    method: 'POST',
    body: JSON.stringify({
      content,
      kind: 'steer',
      target,
      assistantMode: extra.assistantMode || null,
      projectId: extra.projectId || null,
      parentRunId: extra.parentRunId || null,
      editorContext: extra.editorContext || null,
      // The model the sender chose: a message queued behind another person's run runs on it.
      provider: extra.provider || null,
      model: extra.model || null,
      reasoningEffort: extra.reasoningEffort || null,
      language: extra.language || null,
    }),
  });
}

/**
 * Invite someone to a study by email (owner only). The server adds them and emails them; someone
 * without an account gets an invite to make one. `emailed: false` when no email went out.
 */
export async function inviteStudyCollaborator(projectId, email, language = null) {
  return agentFetch(`/api/agent/projects/${encodeURIComponent(projectId)}/invite`, {
    method: 'POST',
    body: JSON.stringify({ email, ...(language ? { language } : {}) }),
  });
}

/** Leave a comment on a study, pointing at things on its page (shared with everyone on the study). */
export async function addStudyComment(projectId, text, targets = [], { kind = 'thing', where = null } = {}) {
  return agentFetch(`/api/agent/projects/${encodeURIComponent(projectId)}/comments`, {
    method: 'POST',
    body: JSON.stringify({ text, targets, kind, ...(where ? { where } : {}) }),
  });
}

/**
 * Retype a piece of the page's text in place, without the AI: the platform replaces `original`
 * with `replacement` when it stands in the page's code exactly once. { success, changed, reason }.
 */
export async function retypePageText(projectId, original, replacement) {
  return agentFetch(`/api/agent/projects/${encodeURIComponent(projectId)}/page-text`, {
    method: 'POST',
    body: JSON.stringify({ original, replacement }),
  });
}

/** Close a comment: `how` is 'ai' (handed to the AI) or 'resolved'. */
export async function resolveStudyComment(projectId, commentId, how = 'resolved') {
  return agentFetch(`/api/agent/projects/${encodeURIComponent(projectId)}/comments/${encodeURIComponent(commentId)}/resolve`, {
    method: 'POST',
    body: JSON.stringify({ how }),
  });
}

export async function listAiRunApprovals(runId) {
  return agentFetch(`/api/agent/runs/${encodeURIComponent(runId)}/approvals`);
}

export async function answerAiRunApproval(approvalId, approved) {
  return agentFetch(`/api/agent/approvals/${encodeURIComponent(approvalId)}`, {
    method: 'POST',
    body: JSON.stringify({ approved: Boolean(approved) }),
  });
}

function runStatusFromEvents(events = [], runId) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (runId && event.run_id && event.run_id !== runId) continue;
    if (event.type === 'run.status' && event.payload?.status) return event.payload.status;
  }
  return '';
}

function isDraftWriteTool(name) {
  return name === 'survey_apply_operations' || name === 'survey_submit_generated_draft';
}

function runChangedDraft(events = [], runId) {
  return events.some((event) => (
    (!runId || !event.run_id || event.run_id === runId)
    && event.type === 'tool.result'
    && isDraftWriteTool(event.payload?.name)
    && event.payload?.ok !== false
  ));
}

function endOfRunEvent(events = [], runId) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    const of = event.run_id || event.runId;
    if (runId && of && of !== runId) continue;
    if (event.type === 'run.status' && ['failed', 'cancelled'].includes(event.payload?.status)) return event;
  }
  return null;
}

/**
 * What a run that was stopped, or turned down at its question, had already saved.
 * The AI can change the survey and then ask "publish now?": after "not now" the change is still
 * saved, so the editor must be given the saved survey, or it shows the old one until a reload.
 */
export function savedByEndedRun(events = [], runId) {
  const end = endOfRunEvent(events, runId);
  const stamp = end?.payload?.draftUpdatedAt || null;
  if (end?.payload?.draftMutated === true || (end?.payload?.persisted === true && stamp)) {
    return { draftMutated: true, persisted: true, draftUpdatedAt: stamp };
  }
  return {};
}

export async function listAiInbox(sessionId) {
  return agentFetch(`/api/agent/sessions/${encodeURIComponent(sessionId)}/inbox`);
}

export async function discardAiInbox(itemId) {
  return agentFetch(`/api/agent/inbox/${encodeURIComponent(itemId)}`, { method: 'DELETE' });
}

export async function waitForAgentRun(sessionId, runId, {
  started = {},
  intervalMs = 750,
  timeoutMs = 20 * 60 * 1000,
  onSnapshot,
} = {}) {
  const deadline = Date.now() + timeoutMs;
  let after = 0;
  let events = [];
  let currentRunId = runId;
  let lastCompleted = null;
  while (Date.now() < deadline) {
    const snapshot = await getAiSession(sessionId, after);
    if (!snapshot?.success) return snapshot;
    if (Array.isArray(snapshot.events) && snapshot.events.length) {
      events = events.concat(snapshot.events);
      after = Number(snapshot.nextCursor || snapshot.events.at(-1)?.seq || after);
    }
    onSnapshot?.({ ...snapshot, events, currentRunId });
    const run = snapshot.run?.id === currentRunId
      ? snapshot.run
      : snapshot.runs?.find?.((item) => item.id === currentRunId);
    const status = run?.status || runStatusFromEvents(events, currentRunId);
    if (status === 'completed') {
      const result = run?.result || {};
      const draftMutated = result.draftMutated ?? runChangedDraft(events, currentRunId);
      lastCompleted = {
        success: true,
        runtime: started.runtime,
        sessionId,
        runId: currentRunId,
        provider: started.provider,
        model: started.model,
        reasoningEffort: started.reasoningEffort,
        assistantMode: result.assistantMode || started.assistantMode,
        intent: result.intent
          || (draftMutated ? 'adjust' : (started.assistantMode === 'agent' ? 'agent' : 'question')),
        message: result.message
          || [...(snapshot.messages || [])].reverse().find((item) => item.role === 'assistant')?.content
          || 'Done.',
        draftUpdatedAt: result.draftUpdatedAt || null,
        surveyConfig: result.surveyConfig || null,
        draftMutated: Boolean(draftMutated),
        persisted: result.persisted === true,
        verified: result.verified === true,
        verificationReason: result.verificationReason || null,
        events: events.length ? events : (snapshot.events || []),
        messages: snapshot.messages || [],
      };
      const next = (snapshot.runs || []).find((item) => {
        if (item.id === currentRunId) return false;
        if (!['queued', 'running', 'awaiting_approval'].includes(item.status)) return false;
        const parent = item.parent_run_id
          || item.parentRunId
          || item.request_payload?.parentRunId
          || item.request_payload?.parent_run_id;
        return parent === currentRunId;
      });
      if (next?.id) {
        currentRunId = next.id;
        continue;
      }
      return lastCompleted;
    }
    if (status === 'failed' || status === 'cancelled') {
      // The run's last word is written just after the run is marked as ended (a stop, or "not now"
      // on a question): read once more if it has not arrived, because it says what was saved.
      if (!endOfRunEvent(events, currentRunId)) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        const late = await getAiSession(sessionId, after).catch(() => null);
        if (late?.success && Array.isArray(late.events) && late.events.length) {
          events = events.concat(late.events);
          onSnapshot?.({ ...late, events, currentRunId });
        }
      }
      const saved = savedByEndedRun(events, currentRunId);
      const errorEvent = [...events].reverse().find((event) => (
        (event.run_id || event.runId) === currentRunId && event.type === 'error'
      )) || [...events].reverse().find((event) => (
        !event.run_id && !event.runId && event.type === 'error'
      ));
      return {
        success: false,
        sessionId,
        runId: currentRunId,
        parentRunId: run?.parent_run_id || run?.request_payload?.parentRunId || null,
        status,
        code: errorEvent?.payload?.code || (status === 'cancelled' ? 'CANCELLED' : 'AGENT_RUN_FAILED'),
        error: errorEvent?.payload?.message || run?.error_summary || `Agent run ${status}.`,
        ...(errorEvent?.payload?.modelAccount ? { modelAccount: errorEvent.payload.modelAccount } : {}),
        // A change the run saved before it ended stays saved (see savedByEndedRun).
        ...saved,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  await cancelAiRun(currentRunId).catch(() => null);
  return {
    success: false,
    sessionId,
    runId: currentRunId,
    code: 'AGENT_RUN_TIMEOUT',
    error: 'The Agent timed out and was stopped so it would not keep writing the draft.',
  };
}

export async function storeProviderCredential({
  apiKey,
  provider,
  baseUrl,
  displayName,
  protocol,
  models,
  defaultInput,
  compat,
  retryPolicy,
  custom,
}) {
  return agentFetch('/api/agent/credentials/providers', {
    method: 'POST',
    body: JSON.stringify({
      apiKey,
      provider,
      baseUrl,
      displayName,
      protocol,
      models,
      defaultInput,
      compat,
      retryPolicy,
      custom,
    }),
  });
}

export async function saveProviderProfile(profile) {
  return agentFetch('/api/agent/credentials/profiles', {
    method: 'PUT',
    body: JSON.stringify(profile),
  });
}

export async function deleteProviderCredential(provider) {
  return agentFetch(`/api/agent/credentials/providers/${encodeURIComponent(provider)}`, {
    method: 'DELETE',
  });
}

export async function saveAiSettings(settings) {
  return agentFetch('/api/agent/credentials/settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  });
}

export async function listProviderCatalog() {
  return agentFetch('/api/agent/credentials/providers');
}

export async function listProviderModels(provider) {
  return agentFetch(`/api/agent/credentials/models?provider=${encodeURIComponent(provider)}`);
}

export async function fetchProviderModels({ provider, baseUrl, apiKey, protocol } = {}) {
  return agentFetch('/api/agent/credentials/models', {
    method: 'POST',
    body: JSON.stringify({ provider, baseUrl, apiKey, protocol }),
  });
}

export async function listSiliconPersonas(projectId) {
  return agentFetch(`/api/agent/silicon/personas?projectId=${encodeURIComponent(projectId)}`);
}

export async function saveSiliconPersona(body) {
  return agentFetch('/api/agent/silicon/personas', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function deleteSiliconPersona(id) {
  return agentFetch(`/api/agent/silicon/personas/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function listSiliconRuns(projectId) {
  return agentFetch(`/api/agent/silicon/runs?projectId=${encodeURIComponent(projectId)}`);
}

export async function createSiliconRun(body) {
  return agentFetch('/api/agent/silicon/runs', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function processSiliconRun(runId) {
  return agentFetch(`/api/agent/silicon/runs/${encodeURIComponent(runId)}/process`, { method: 'POST' });
}

export async function cancelSiliconRun(runId) {
  return agentFetch(`/api/agent/silicon/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' });
}

export async function resumeSiliconRun(runId) {
  return agentFetch(`/api/agent/silicon/runs/${encodeURIComponent(runId)}/resume`, { method: 'POST' });
}

export async function retryFailedSiliconRun(runId) {
  return agentFetch(`/api/agent/silicon/runs/${encodeURIComponent(runId)}/retry-failed`, { method: 'POST' });
}

export async function listSiliconTasks() {
  return agentFetch('/api/agent/silicon/tasks');
}

export async function getSiliconProgress(runId, after = 0) {
  const cursor = after ? `?after=${encodeURIComponent(after)}` : '';
  return agentFetch(`/api/agent/silicon/runs/${encodeURIComponent(runId)}/progress${cursor}`);
}

export async function getSiliconRun(runId) {
  return agentFetch(`/api/agent/silicon/runs/${encodeURIComponent(runId)}`);
}

export async function listSiliconResponses(runId) {
  return agentFetch(`/api/agent/silicon/runs/${encodeURIComponent(runId)}/responses`);
}

export async function getSiliconCompare(runId) {
  return agentFetch(`/api/agent/silicon/runs/${encodeURIComponent(runId)}/compare`);
}

export async function exportSiliconRun(runId) {
  return agentFetch(`/api/agent/silicon/runs/${encodeURIComponent(runId)}/export`);
}

export async function approveMcpOAuth({
  client_id,
  redirect_uri,
  code_challenge,
  code_challenge_method = 'S256',
  scopes,
  resource,
  state,
}) {
  return agentFetch('/oauth/approve', {
    method: 'POST',
    body: JSON.stringify({
      client_id,
      redirect_uri,
      code_challenge,
      code_challenge_method,
      scopes,
      resource,
      state,
    }),
  });
}

export async function publishProjectViaApi(projectId, summary) {
  return agentFetch(`/api/agent/projects/${encodeURIComponent(projectId)}/publish`, {
    method: 'POST',
    body: JSON.stringify({ summary }),
  });
}

/**
 * Switch a study between its SP-Scheme page and the classic editor
 * (direction 'classic' keeps the page as a backup; 'spscheme' brings it back).
 */
/** Copy a template's media into an owned project on the server; call again while `remaining` > 0. */
export async function importTemplateMediaViaApi(projectId, templateId) {
  return agentFetch(`/api/agent/projects/${encodeURIComponent(projectId)}/media/import-template`, {
    method: 'POST',
    body: JSON.stringify({ templateId, confirm: true }),
  });
}

export async function switchSpSchemeEditor(projectId, direction) {
  return agentFetch('/api/agent/sp-scheme/switch', {
    method: 'POST',
    body: JSON.stringify({ projectId, direction }),
  });
}

/**
 * A visitor who is trying without an account pressed Save / sign up: counted
 * once per browser and day, as a number only. Never waits, never throws.
 */
export function noteGuestSaveClick() {
  try {
    const key = 'spGuestSaveClick';
    const day = new Date().toISOString().slice(0, 10);
    if (window.localStorage.getItem(key) === day) return;
    window.localStorage.setItem(key, day);
    fetch(`${API_BASE}/api/agent/sp-scheme/guest-event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'save_click' }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Not counted.
  }
}

/**
 * Homepage try without an account: the built-in AI writes a first SP-Scheme
 * page, or changes `currentHtml` (nothing is saved; a few tries per visitor and day).
 * @returns {Promise<{ success: boolean, html?: string, reply?: string, triesLeft?: number, check?: object, error?: string, code?: string, status?: number }>}
 */
export async function guestGenerateSpScheme(request, currentHtml = '') {
  try {
    return await agentFetch('/api/agent/sp-scheme/guest-generate', {
      method: 'POST',
      body: JSON.stringify(currentHtml ? { request, currentHtml } : { request }),
    });
  } catch (err) {
    return { success: false, error: err?.message || String(err), code: 'NETWORK' };
  }
}
