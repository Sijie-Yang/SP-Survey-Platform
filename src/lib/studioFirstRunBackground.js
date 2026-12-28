import { getCredentialStatus, startAgentChat } from './agentApi';
import { withoutSiteHtml } from './spSite';
import { credentialConfigured, parseRoute, resolveAssistantRoute, writePendingRun, writeSessionId } from '../hooks/surveyAssistantUtils';

/**
 * The researcher left the new-study screen before the AI was asked for the first
 * version (images still uploading, or the model not checked yet). The request is
 * not lost: it goes to the Assistant from here, with the model the study page would
 * pick, and the run goes on on the server. The study page then shows the same
 * conversation (it finds the study's session on the server; in this tab it also
 * follows the run). When no model is available, or the request cannot be sent,
 * `fallback` keeps the message for the study's chat box instead.
 * Seen on production 2026-12-28: a researcher opened the classic editor while 26
 * photos were uploading; the photos were saved, the AI was never asked.
 */
export async function startFirstVersionInBackground({
  project,
  request,
  mode = 'spscheme',
  config = null,
  language = 'en',
  fallback = () => {},
  storage = typeof window !== 'undefined' ? window.sessionStorage : null,
  api = { getCredentialStatus, startAgentChat },
} = {}) {
  const projectId = project?.id;
  const message = String(request || '').trim();
  if (!projectId || !message) return { started: false, reason: 'nothing-to-send' };
  const keep = (reason) => {
    fallback(projectId, message, mode);
    return { started: false, reason };
  };
  try {
    const status = await api.getCredentialStatus();
    if (!status || status.success === false || !credentialConfigured(status)) return keep('no-model');
    const { route, effort } = resolveAssistantRoute({ directory: status.directory, status, language });
    const { provider, model } = parseRoute(route);
    if (!provider || !model) return keep('no-model');
    const surveyConfig = config || project.survey_config_draft || project.survey_config || project._surveyConfig || {};
    const startedAt = Date.now();
    const started = await api.startAgentChat({
      message,
      currentConfig: withoutSiteHtml(surveyConfig),
      conversationHistory: [],
      researchContext: {},
      customPrompts: null,
      enableMultiAgentReview: false,
      reviewMode: '1v1',
      projectId,
      sessionId: null,
      provider,
      model,
      reasoningEffort: effort || null,
      assistantMode: mode,
      editorContext: {
        hasUnsavedChanges: false,
        draftUpdatedAt: project.draftUpdatedAt || project.draft_updated_at || null,
        projectId,
      },
      language,
    });
    if (!started?.success || !started?.sessionId) return keep('not-sent');
    writeSessionId(storage, projectId, started.sessionId);
    if (started.runId) {
      writePendingRun(storage, projectId, { status: 'running', startedAt, sessionId: started.sessionId, runId: started.runId });
    }
    return { started: true, sessionId: started.sessionId, runId: started.runId || null };
  } catch {
    return keep('not-sent');
  }
}
