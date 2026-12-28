import { startFirstVersionInBackground } from './studioFirstRunBackground';
import { readPendingRun, readSessionId } from '../hooks/surveyAssistantUtils';

function memoryStorage() {
  const data = {};
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: (k) => { delete data[k]; } };
}
const project = { id: 'proj_1', draft_updated_at: '2026-12-28T08:10:49Z', survey_config_draft: { title: 'x', spSite: { html: '<p>big</p>' } } };
const status = {
  success: true,
  assistantConfigured: true,
  directory: [{ id: 'shared', configured: true, models: [{ id: 'free-flash', shared: true, reasoningEfforts: { high: 'High', low: 'Low' }, defaultEffort: 'high' }] }],
  defaultRoute: { provider: 'shared', model: 'free-flash' },
};

test('sends the first request to the Assistant with the route the study page would pick', async () => {
  const storage = memoryStorage();
  const startAgentChat = jest.fn(async () => ({ success: true, sessionId: 's1', runId: 'r1' }));
  const fallback = jest.fn();
  const result = await startFirstVersionInBackground({
    project, request: ' compare photos ', language: 'zh', storage, fallback,
    api: { getCredentialStatus: async () => status, startAgentChat },
  });
  expect(result).toEqual({ started: true, sessionId: 's1', runId: 'r1' });
  expect(fallback).not.toHaveBeenCalled();
  const sent = startAgentChat.mock.calls[0][0];
  expect(sent).toMatchObject({ message: 'compare photos', projectId: 'proj_1', sessionId: null, provider: 'shared', model: 'free-flash', reasoningEffort: 'high', assistantMode: 'spscheme', language: 'zh' });
  expect(sent.editorContext).toEqual({ hasUnsavedChanges: false, draftUpdatedAt: '2026-12-28T08:10:49Z', projectId: 'proj_1' });
  expect(JSON.stringify(sent.currentConfig)).not.toContain('<p>big</p>');
  expect(readSessionId(storage, 'proj_1')).toBe('s1');
  expect(readPendingRun(storage, 'proj_1')).toMatchObject({ status: 'running', sessionId: 's1', runId: 'r1' });
});

test('no model: the request is kept for the study chat box, nothing is sent', async () => {
  const startAgentChat = jest.fn();
  const fallback = jest.fn();
  const result = await startFirstVersionInBackground({
    project, request: 'hi', storage: memoryStorage(), fallback,
    api: { getCredentialStatus: async () => ({ success: true, directory: [] }), startAgentChat },
  });
  expect(result).toEqual({ started: false, reason: 'no-model' });
  expect(startAgentChat).not.toHaveBeenCalled();
  expect(fallback).toHaveBeenCalledWith('proj_1', 'hi', 'spscheme');
});

test('a refused or failed send keeps the request too', async () => {
  for (const startAgentChat of [async () => ({ success: false, error: 'busy' }), async () => { throw new Error('offline'); }]) {
    const fallback = jest.fn();
    const result = await startFirstVersionInBackground({
      project, request: 'hi', mode: 'agent', storage: memoryStorage(), fallback,
      api: { getCredentialStatus: async () => status, startAgentChat },
    });
    expect(result).toEqual({ started: false, reason: 'not-sent' });
    expect(fallback).toHaveBeenCalledWith('proj_1', 'hi', 'agent');
  }
});

test('nothing to send without a study or a request', async () => {
  const fallback = jest.fn();
  expect(await startFirstVersionInBackground({ project: null, request: 'x', fallback })).toEqual({ started: false, reason: 'nothing-to-send' });
  expect(await startFirstVersionInBackground({ project, request: '  ', fallback })).toEqual({ started: false, reason: 'nothing-to-send' });
  expect(fallback).not.toHaveBeenCalled();
});
