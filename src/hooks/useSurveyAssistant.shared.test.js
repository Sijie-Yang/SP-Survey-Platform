import { act, renderHook, waitFor } from '@testing-library/react';
import useSurveyAssistant from './useSurveyAssistant';
import * as conversationHistory from '../lib/conversationHistory';

jest.mock('../lib/conversationHistory', () => {
  const historyStore = new Map();
  return {
    getConversationHistory: (projectId) => {
      if (!historyStore.has(projectId)) historyStore.set(projectId, []);
      const history = historyStore.get(projectId);
      return {
        addMessage: (role, content, metadata = {}) => {
          history.push({
            id: `${role}-${history.length}`,
            role,
            content,
            timestamp: new Date().toISOString(),
            metadata,
          });
        },
        getAllMessages: () => [...history],
        replaceMessages: (messages) => {
          history.splice(0, history.length, ...messages);
          return [...history];
        },
        getFormattedForOpenAI: () => history.map((msg) => ({ role: msg.role, content: msg.content })),
        clear: () => { history.length = 0; },
        export: () => [...history],
      };
    },
    __resetHistory: () => historyStore.clear(),
  };
});

jest.mock('../lib/workingMemory', () => ({
  getWorkingMemory: () => ({
    getContextForAI: () => 'working',
    setSurveyGoal: jest.fn(),
    addIteration: jest.fn(),
    addDesignDecision: jest.fn(),
    export: () => ({}),
    clear: jest.fn(),
  }),
}));

jest.mock('../lib/sessionLearning', () => ({
  getSessionLearning: () => ({
    getRecommendations: () => [],
    getContextForAI: () => 'session',
    recordProjectInteraction: jest.fn(),
    export: () => ({}),
  }),
}));

const mockSendChatMessage = jest.fn();
const mockTriggerMultiAgentReviewStream = jest.fn();
jest.mock('../lib/chatApi', () => ({
  sendChatMessage: (...args) => mockSendChatMessage(...args),
  validateChatApiKey: jest.fn(),
  triggerMultiAgentReviewStream: (...args) => mockTriggerMultiAgentReviewStream(...args),
}));

jest.mock('../lib/designProtocol', () => ({
  postProcessAiConfig: (config) => config,
}));

const mockSaveAiSettings = jest.fn();
const mockListAiSessions = jest.fn();
const mockGetAiSession = jest.fn();
const mockApplyAgentReview = jest.fn();
const mockEstimateAgentReview = jest.fn(async () => ({ success: false }));
jest.mock('../lib/agentApi', () => ({
  applyAgentReview: (...args) => mockApplyAgentReview(...args),
  estimateAgentReview: (...args) => mockEstimateAgentReview(...args),
  saveAiSettings: (...args) => mockSaveAiSettings(...args),
  getCredentialStatus: jest.fn(),
  listAiSessions: (...args) => mockListAiSessions(...args),
  getAiSession: (...args) => mockGetAiSession(...args),
  listAiInbox: (...args) => mockListAiInbox(...args),
  discardAiInbox: jest.fn(async () => ({ success: true })),
  archiveAiSession: (...args) => mockArchiveAiSession(...args),
  cancelAiRun: (...args) => mockCancelAiRun(...args),
  listAiRunApprovals: jest.fn(async () => ({ success: true, approvals: [] })),
  steerAiSession: (...args) => mockSteerAiSession(...args),
  addStudyComment: (...args) => mockAddStudyComment(...args),
  resolveStudyComment: (...args) => mockResolveStudyComment(...args),
  answerAiRunApproval: jest.fn(),
  switchSpSchemeEditor: (...args) => mockSwitchSpSchemeEditor(...args),
}));
const mockSwitchSpSchemeEditor = jest.fn();
const mockCancelAiRun = jest.fn(async () => ({ success: true }));
const mockSteerAiSession = jest.fn(async () => ({ success: true }));
const mockListAiInbox = jest.fn(async () => ({ success: true, inbox: [] }));
const mockAddStudyComment = jest.fn();
const mockResolveStudyComment = jest.fn(async () => ({ success: true }));
jest.mock('../contexts/AuthContext', () => ({
  useOptionalAuth: () => ({ user: { id: 'me' } }),
}));
const mockArchiveAiSession = jest.fn(async () => ({ success: true }));
const mockLoadSurveyConfigForProject = jest.fn(async () => null);
jest.mock('../lib/projectManager', () => ({
  loadSurveyConfigForProject: (...args) => mockLoadSurveyConfigForProject(...args),
}));


function project(id) {
  return { id, name: id, category: 'general' };
}

const fresh = () => new Date().toISOString();

const directory = [{ id: 'openai', displayName: 'OpenAI', configured: true, models: [{ id: 'gpt-4o', label: 'GPT-4o' }] }];

/** Let the watcher's timers and awaited reads run. */
async function tickFor(ms) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
    for (let i = 0; i < 40; i += 1) await Promise.resolve();
  });
}

describe('a study\'s AI conversation shared with the people on it', () => {
  beforeEach(() => {
    conversationHistory.__resetHistory();
    mockSendChatMessage.mockReset();
    mockListAiSessions.mockReset();
    mockGetAiSession.mockReset();
    mockCancelAiRun.mockClear();
    mockSteerAiSession.mockClear();
    mockListAiInbox.mockClear();
    sessionStorage.clear();
    localStorage.clear();
    process.env.REACT_APP_SUPABASE_URL = 'https://example.supabase.co';
  });

  afterEach(() => {
    delete process.env.REACT_APP_SUPABASE_URL;
    jest.useRealTimers();
  });

  test('nobody else on the study: nothing is watched (no extra reads)', async () => {
    jest.useFakeTimers();
    renderHook(() => useSurveyAssistant({ currentProject: project('p1'), surveyConfig: {}, onSurveyConfigChange: jest.fn() }));
    await tickFor(20000);
    expect(mockGetAiSession.mock.calls.filter((call) => call[2]?.light)).toHaveLength(0);
  });

  test('another person\'s run shows as going on with their name; Stop stops it; its end reloads the study', async () => {
    jest.useFakeTimers();
    sessionStorage.setItem('ai_session_p1', 'sess-1');
    const theirMessage = { id: 'm1', role: 'user', content: 'Shorter title', runId: 'r1', metadata: { author: { id: 'lin', name: 'Lin' } } };
    const lightAnswers = [
      { success: true, session: { id: 'sess-1', status: 'active' }, runs: [{ id: 'r1', user_id: 'lin', status: 'running', created_at: fresh() }], inbox: [], messages: [theirMessage], nextCursor: 3 },
      { success: true, session: { id: 'sess-1', status: 'active' }, runs: [{ id: 'r1', user_id: 'lin', status: 'running', created_at: fresh() }], inbox: [{ id: 'q1', user_id: 'me', content: 'Then publish', target: 'after-run', author: { id: 'me', name: 'Peter' } }], nextCursor: 3 },
      { success: true, session: { id: 'sess-1', status: 'active' }, runs: [{ id: 'r1', user_id: 'lin', status: 'completed', created_at: fresh() }], inbox: [], messages: [theirMessage, { id: 'm2', role: 'assistant', content: 'Done.' }], nextCursor: 5 },
    ];
    // The page's own restore reads the whole conversation once; the watcher reads it light.
    mockGetAiSession.mockImplementation(async (id, after, options) => (options?.light
      ? (lightAnswers.length > 1 ? lightAnswers.shift() : lightAnswers[0])
      : { success: true, session: { id: 'sess-1', status: 'active' }, messages: [theirMessage], events: [] }));
    const changed = jest.fn();
    window.addEventListener('sp-study-changed', changed);
    const { result } = renderHook(() => useSurveyAssistant({ currentProject: project('p1'), surveyConfig: {}, onSurveyConfigChange: jest.fn(), othersPresent: true }));
    await tickFor(10);
    expect(mockGetAiSession).toHaveBeenCalledWith('sess-1', 0, { light: true });
    expect(result.current.isLoading).toBe(true);
    expect(result.current.loadingStatus).toBe("AI is working on Lin's message…");
    expect(result.current.steerLocked).toBe(true);
    expect(result.current.messages[0].metadata.author.name).toBe('Lin');

    // A message typed now only waits its turn, on this person's own model.
    await act(async () => { result.current.setUserMessage('Then publish'); });
    await act(async () => { await result.current.handleSteerMessage(); });
    expect(mockSteerAiSession).toHaveBeenCalledWith('sess-1', 'Then publish', 'after-run', expect.objectContaining({ projectId: 'p1' }));

    await tickFor(2600);
    expect(result.current.inboxItems).toHaveLength(1);
    expect(mockGetAiSession).toHaveBeenLastCalledWith('sess-1', 3, { light: true });

    await tickFor(2600);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.steerLocked).toBe(false);
    expect(result.current.messages.map((m) => m.content)).toEqual(['Shorter title', 'Done.']);
    expect(changed).toHaveBeenCalled();
    window.removeEventListener('sp-study-changed', changed);
  });

  test('anyone on the study can stop the run going on', async () => {
    jest.useFakeTimers();
    sessionStorage.setItem('ai_session_p1', 'sess-1');
    mockGetAiSession.mockResolvedValue({ success: true, session: { id: 'sess-1', status: 'active' }, runs: [{ id: 'r9', user_id: 'lin', status: 'running', created_at: fresh() }], inbox: [], nextCursor: 1 });
    const { result } = renderHook(() => useSurveyAssistant({ currentProject: project('p1'), surveyConfig: {}, onSurveyConfigChange: jest.fn(), othersPresent: true }));
    await tickFor(10);
    expect(result.current.isLoading).toBe(true);
    await act(async () => { await result.current.handleCancelRun(); });
    expect(mockCancelAiRun).toHaveBeenCalledWith('r9');
    expect(result.current.isLoading).toBe(false);
  });

  test('a message sent while someone else\'s run goes on waits in the queue, not in the chat', async () => {
    mockSendChatMessage.mockResolvedValue({ success: true, queued: true, queuedBehind: true, status: 'queued', sessionId: 'sess-1', inboxId: 'q1' });
    mockListAiInbox.mockResolvedValue({ success: true, inbox: [{ id: 'q1', user_id: 'me', content: 'Make it shorter', target: 'after-run' }] });
    mockGetAiSession.mockResolvedValue({ success: true, session: { id: 'sess-1', status: 'active' }, runs: [{ id: 'r1', user_id: 'lin', status: 'running', created_at: fresh() }], inbox: [{ id: 'q1', user_id: 'me', content: 'Make it shorter', target: 'after-run' }], nextCursor: 0 });
    const { result } = renderHook(() => useSurveyAssistant({ currentProject: project('p1'), surveyConfig: {}, onSurveyConfigChange: jest.fn() }));
    await act(async () => {
      result.current.applyCredentialStatus({ configuredProviders: ['openai'], directory, defaultRoute: { provider: 'openai', model: 'gpt-4o' } });
    });
    act(() => { result.current.setUserMessage('Make it shorter'); });
    let outcome;
    await act(async () => { outcome = await result.current.handleSendMessage(); });
    expect(outcome.queuedBehind).toBe(true);
    expect(result.current.messages.some((m) => m.content === 'Make it shorter')).toBe(false);
    expect(result.current.inboxItems.map((item) => item.id)).toEqual(['q1']);
    expect(sessionStorage.getItem('ai_pending_run_p1')).toBeNull();
    // Its own queued message keeps the chat watching until it has run, even with nobody else here.
    await waitFor(() => expect(mockGetAiSession).toHaveBeenCalledWith('sess-1', 0, { light: true }));
    // ...and shows the run it waits behind as going on.
    await waitFor(() => expect(result.current.isLoading).toBe(true));
    expect(result.current.steerLocked).toBe(true);
  });

  test('comments: the study\'s open comments are read with the conversation; adding and resolving update the list', async () => {
    sessionStorage.setItem('ai_session_p1', 'sess-1');
    mockGetAiSession.mockResolvedValue({ success: true, session: { id: 'sess-1', status: 'active' }, messages: [], events: [], comments: [{ id: 'c1', text: 'Title too long', author: { id: 'lin', name: 'Lin' } }] });
    mockResolveStudyComment.mockResolvedValue({ success: true });
    mockAddStudyComment.mockResolvedValue({ success: true, sessionId: 'sess-1', comment: { id: 'c2', text: 'Bigger buttons', targets: [{ kind: 'button', text: 'Next' }], author: { id: 'me', name: 'Peter' } } });
    const { result } = renderHook(() => useSurveyAssistant({ currentProject: project('p1'), surveyConfig: {}, onSurveyConfigChange: jest.fn() }));
    await waitFor(() => expect(result.current.comments.map((c) => c.id)).toEqual(['c1']));
    await act(async () => { await result.current.handleAddComment('Bigger buttons', [{ kind: 'button', text: 'Next' }]); });
    expect(mockAddStudyComment).toHaveBeenCalledWith('p1', 'Bigger buttons', [{ kind: 'button', text: 'Next' }], {});
    expect(result.current.comments.map((c) => c.id)).toEqual(['c1', 'c2']);
    await act(async () => { await result.current.handleResolveComment('c1', 'resolved'); });
    expect(mockResolveStudyComment).toHaveBeenCalledWith('p1', 'c1', 'resolved');
    expect(result.current.comments.map((c) => c.id)).toEqual(['c2']);
  });
});
