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
  listAiInbox: jest.fn(async () => ({ success: true, inbox: [] })),
  discardAiInbox: jest.fn(async () => ({ success: true })),
  archiveAiSession: (...args) => mockArchiveAiSession(...args),
  cancelAiRun: jest.fn(),
  listAiRunApprovals: jest.fn(),
  steerAiSession: jest.fn(),
  answerAiRunApproval: jest.fn(),
  switchSpSchemeEditor: (...args) => mockSwitchSpSchemeEditor(...args),
}));
const mockSwitchSpSchemeEditor = jest.fn();
const mockArchiveAiSession = jest.fn(async () => ({ success: true }));
const mockLoadSurveyConfigForProject = jest.fn(async () => null);
jest.mock('../lib/projectManager', () => ({
  loadSurveyConfigForProject: (...args) => mockLoadSurveyConfigForProject(...args),
}));

const directory = [
  {
    id: 'openai',
    displayName: 'OpenAI',
    configured: true,
    models: [{ id: 'gpt-4o', label: 'GPT-4o' }],
  },
  {
    id: 'deepseek',
    displayName: 'DeepSeek',
    configured: true,
    models: [{ id: 'reasoner', label: 'Reasoner', reasoningEfforts: { low: {}, high: {} }, defaultEffort: 'high' }],
  },
];

function project(id) {
  return { id, name: id, category: 'general' };
}

describe('useSurveyAssistant', () => {
  beforeEach(() => {
    conversationHistory.__resetHistory();
    mockSendChatMessage.mockReset();
    mockTriggerMultiAgentReviewStream.mockReset();
    mockSaveAiSettings.mockReset();
    mockListAiSessions.mockReset();
    mockGetAiSession.mockReset();
    mockArchiveAiSession.mockClear();
    sessionStorage.clear();
    localStorage.clear();
    process.env.REACT_APP_SUPABASE_URL = 'https://example.supabase.co';
  });

  afterEach(() => {
    delete process.env.REACT_APP_SUPABASE_URL;
    jest.useRealTimers();
  });

  test('restores session, route, and undo snapshot when switching projects', async () => {
    sessionStorage.setItem('ai_session_p1', 'sess-p1');
    sessionStorage.setItem('ai_route_p1', JSON.stringify({ route: 'deepseek::reasoner', effort: 'low' }));
    sessionStorage.setItem('ai_undo_p1', JSON.stringify({ title: 'Before P1' }));
    sessionStorage.setItem('ai_session_p2', 'sess-p2');
    sessionStorage.setItem('ai_route_p2', JSON.stringify({ route: 'openai::gpt-4o', effort: '' }));

    const onChange = jest.fn();
    const { result, rerender } = renderHook(
      ({ currentProject }) => useSurveyAssistant({
        currentProject,
        surveyConfig: { title: 'Live' },
        onSurveyConfigChange: onChange,
      }),
      { initialProps: { currentProject: project('p2') } },
    );

    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai', 'deepseek'],
        directory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });

    expect(result.current.selectedRoute).toBe('openai::gpt-4o');
    expect(result.current.aiUndoAvailable).toBe(false);

    rerender({ currentProject: project('p1') });

    await waitFor(() => {
      expect(result.current.selectedRoute).toBe('deepseek::reasoner');
    });
    expect(result.current.selectedEffort).toBe('low');
    expect(result.current.aiUndoAvailable).toBe(true);

    act(() => {
      result.current.handleRevertAiChange();
    });
    expect(onChange).toHaveBeenCalledWith({ title: 'Before P1' });
    expect(result.current.aiUndoAvailable).toBe(false);
    expect(sessionStorage.getItem('ai_undo_p1')).toBeNull();
  });

  test('ignores a late response after the user switches projects', async () => {
    jest.useFakeTimers();
    let resolveSend;
    mockSendChatMessage.mockReturnValue(new Promise((resolve) => { resolveSend = resolve; }));
    const onChange = jest.fn();
    const { result, rerender } = renderHook(
      ({ currentProject, surveyConfig }) => useSurveyAssistant({
        currentProject,
        surveyConfig,
        onSurveyConfigChange: onChange,
      }),
      { initialProps: { currentProject: project('p1'), surveyConfig: { title: 'A' } } },
    );

    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai'],
        directory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });

    act(() => {
      result.current.setUserMessage('rewrite this survey');
    });

    let pending;
    act(() => {
      pending = result.current.handleSendMessage();
    });
    expect(mockSendChatMessage).toHaveBeenCalled();

    rerender({ currentProject: project('p2'), surveyConfig: { title: 'B' } });

    await act(async () => {
      resolveSend({
        success: true,
        message: 'done',
        intent: 'adjust',
        sessionId: 'late-session',
        surveyConfig: { title: 'Hijacked' },
      });
      jest.advanceTimersByTime(600);
      await pending;
    });

    expect(onChange).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('ai_session_p2')).toBeFalsy();
    expect(result.current.messages.some((msg) => msg.content === 'done')).toBe(false);
    jest.useRealTimers();
  });

  test('restores a running indicator and messages after refresh', async () => {
    jest.useFakeTimers();
    sessionStorage.setItem('ai_pending_run_p1', JSON.stringify({
      status: 'running',
      startedAt: Date.now(),
      sessionId: 'sess-p1',
    }));
    mockGetAiSession
      .mockResolvedValueOnce({
        events: [{ type: 'run.status', payload: { status: 'running' } }],
        messages: [{ role: 'assistant', content: 'Working…' }],
      })
      .mockResolvedValueOnce({
        events: [{ type: 'run.status', payload: { status: 'completed' } }],
        messages: [{ role: 'assistant', content: 'Done.' }],
      });

    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Live' },
      onSurveyConfigChange: jest.fn(),
    }));

    await act(async () => {});
    expect(result.current.isLoading).toBe(true);
    expect(result.current.loadingStatus).toMatch(/Continuing/);

    await act(async () => {
      jest.advanceTimersByTime(1600);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.messages).toEqual([{ role: 'assistant', content: 'Done.' }]);
    expect(sessionStorage.getItem('ai_pending_run_p1')).toBeNull();
    jest.useRealTimers();
  });

  test('restores the latest hosted conversation after a completed-page refresh', async () => {
    sessionStorage.setItem('ai_session_p1', 'sess-p1');
    mockGetAiSession.mockResolvedValue({
      events: [{ type: 'run.status', payload: { status: 'completed' } }],
      messages: [
        { id: 'event-1', role: 'user', content: 'Design a survey' },
        { id: 'event-2', role: 'assistant', content: 'Survey saved.' },
      ],
    });

    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Live' },
      onSurveyConfigChange: jest.fn(),
    }));

    await waitFor(() => {
      expect(result.current.messages).toEqual([
        { id: 'event-1', role: 'user', content: 'Design a survey' },
        { id: 'event-2', role: 'assistant', content: 'Survey saved.' },
      ]);
    });
    expect(mockGetAiSession).toHaveBeenCalledWith('sess-p1');
  });

  test('a cleared conversation stays cleared after a refresh', async () => {
    sessionStorage.setItem('ai_session_p1', 'sess-p1');
    sessionStorage.setItem('ai_pending_run_p1', JSON.stringify({ status: 'completed', sessionId: 'sess-p1', runId: 'run-1' }));
    mockGetAiSession.mockResolvedValue({
      session: { id: 'sess-p1', status: 'active' },
      events: [{ type: 'run.status', payload: { status: 'completed' } }],
      messages: [
        { id: 'event-1', role: 'user', content: 'Design a survey' },
        { id: 'event-2', role: 'assistant', content: 'Survey saved.' },
      ],
    });
    const props = { currentProject: project('p1'), surveyConfig: { title: 'Live' }, onSurveyConfigChange: jest.fn() };
    const first = renderHook(() => useSurveyAssistant(props));
    await waitFor(() => expect(first.result.current.messages).toHaveLength(2));

    act(() => first.result.current.handleClearHistory());
    expect(first.result.current.messages).toEqual([]);
    expect(mockArchiveAiSession).toHaveBeenCalledWith('sess-p1');
    // Nothing is left for a refresh to restore from.
    expect(sessionStorage.getItem('ai_session_p1')).toBeNull();
    expect(sessionStorage.getItem('ai_pending_run_p1')).toBeNull();
    first.unmount();

    // The refresh: no stored id, and the server lists no active conversation.
    mockGetAiSession.mockClear();
    mockListAiSessions.mockResolvedValue({ sessions: [] });
    const second = renderHook(() => useSurveyAssistant(props));
    await waitFor(() => expect(mockListAiSessions).toHaveBeenCalledWith('p1'));
    expect(mockGetAiSession).not.toHaveBeenCalled();
    expect(second.result.current.messages).toEqual([]);
  });

  test('a conversation cleared elsewhere is not restored from a stored id', async () => {
    sessionStorage.setItem('ai_session_p1', 'sess-p1');
    mockGetAiSession.mockResolvedValue({
      session: { id: 'sess-p1', status: 'archived' },
      events: [{ type: 'run.status', payload: { status: 'completed' } }],
      messages: [{ id: 'event-1', role: 'user', content: 'Design a survey' }],
    });
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Live' },
      onSurveyConfigChange: jest.fn(),
    }));
    await waitFor(() => expect(mockGetAiSession).toHaveBeenCalledWith('sess-p1'));
    await waitFor(() => expect(sessionStorage.getItem('ai_session_p1')).toBeNull());
    expect(result.current.messages).toEqual([]);
  });

  test('one conversation per study: opening it in the other editor keeps the chosen mode', async () => {
    sessionStorage.setItem('ai_session_p1', 'sess-p1');
    mockGetAiSession.mockResolvedValue({
      assistantMode: 'agent',
      events: [{ type: 'run.status', payload: { status: 'completed' } }],
      messages: [
        { id: 'event-1', role: 'user', content: 'Make a page' },
        { id: 'event-2', role: 'assistant', content: 'Page saved.' },
      ],
    });
    // Studio opens the study in SP-Scheme mode and remembers it.
    const studio = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: {},
      defaultMode: 'spscheme',
      onSurveyConfigChange: jest.fn(),
    }));
    await waitFor(() => expect(studio.result.current.messages).toHaveLength(2));
    expect(studio.result.current.assistantMode).toBe('spscheme');
    expect(localStorage.getItem('assistantMode_p1')).toBe('spscheme');
    studio.unmount();
    // The classic editor (no default, no page) shows the same conversation in the same mode.
    const classic = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Live' },
      onSurveyConfigChange: jest.fn(),
    }));
    await waitFor(() => expect(classic.result.current.messages).toHaveLength(2));
    expect(classic.result.current.assistantMode).toBe('spscheme');
  });

  test('leaving SP-Scheme on a study with a page asks first, then backs up the page and switches', async () => {
    mockSwitchSpSchemeEditor.mockReset();
    mockSwitchSpSchemeEditor.mockResolvedValue({ success: true, changed: true, draftUpdatedAt: 'd2' });
    const classicConfig = { title: 'Live', pages: [{ name: 'p1', elements: [] }], spSchemeBackupAt: 'now' };
    mockLoadSurveyConfigForProject.mockResolvedValueOnce(classicConfig);
    const onChange = jest.fn();
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Live', spSite: { html: '<html></html>' } },
      defaultMode: 'spscheme',
      onSurveyConfigChange: onChange,
    }));
    expect(result.current.assistantMode).toBe('spscheme');
    act(() => result.current.requestAssistantModeChange('agent'));
    expect(result.current.modeSwitch).toEqual({ to: 'agent' });
    expect(result.current.assistantMode).toBe('spscheme');
    act(() => { result.current.handleModeSwitchChoice('cancel'); });
    expect(result.current.modeSwitch).toBeNull();
    expect(mockSwitchSpSchemeEditor).not.toHaveBeenCalled();

    act(() => result.current.requestAssistantModeChange('agent'));
    await act(async () => { await result.current.handleModeSwitchChoice('switch'); });
    expect(mockSwitchSpSchemeEditor).toHaveBeenCalledWith('p1', 'classic');
    expect(onChange).toHaveBeenCalledWith(classicConfig, expect.objectContaining({ persisted: true, draftUpdatedAt: 'd2' }));
    expect(result.current.assistantMode).toBe('agent');
    expect(result.current.modeSwitch).toBeNull();
  });

  test('after "switch to Classic" the mode stays Classic while the old page is still on screen, and follows the study later', async () => {
    // Studio reads the study again after the switch: for a moment the Assistant still holds the page that was left.
    mockSwitchSpSchemeEditor.mockReset();
    mockSwitchSpSchemeEditor.mockResolvedValue({ success: true, changed: true, draftUpdatedAt: 'd2' });
    const page = { title: 'Live', spSite: { id: 'site-1', html: '<html></html>' } };
    const classicConfig = { title: 'Live', pages: [{ name: 'p1', elements: [] }], spSchemeBackupAt: 'now' };
    mockLoadSurveyConfigForProject.mockResolvedValueOnce(classicConfig);
    const { result, rerender } = renderHook(({ surveyConfig }) => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig,
      defaultMode: 'spscheme',
      onSurveyConfigChange: jest.fn(),
    }), { initialProps: { surveyConfig: page } });
    act(() => result.current.requestAssistantModeChange('agent'));
    await act(async () => { await result.current.handleModeSwitchChoice('switch'); });
    // The host has not passed the classic survey yet.
    rerender({ surveyConfig: { ...page } });
    expect(result.current.assistantMode).toBe('agent');
    // Now it has.
    rerender({ surveyConfig: classicConfig });
    expect(result.current.assistantMode).toBe('agent');
    // Later an earlier version (the page) is restored: the study is an AI page again.
    rerender({ surveyConfig: { ...page } });
    expect(result.current.assistantMode).toBe('spscheme');
  });

  test('a study without a page switches mode at once', () => {
    mockSwitchSpSchemeEditor.mockReset();
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Live' },
      defaultMode: 'spscheme',
      onSurveyConfigChange: jest.fn(),
    }));
    act(() => result.current.requestAssistantModeChange('agent'));
    expect(result.current.modeSwitch).toBeNull();
    expect(result.current.assistantMode).toBe('agent');
    expect(mockSwitchSpSchemeEditor).not.toHaveBeenCalled();
  });

  test('streams hosted snapshots into the conversation while a run is in progress', async () => {
    let extras;
    mockSendChatMessage.mockImplementation((...args) => {
      extras = args[8];
      return new Promise(() => {});
    });
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Live' },
      onSurveyConfigChange: jest.fn(),
    }));
    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai'],
        directory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });
    act(() => result.current.setUserMessage('Generate a safety survey'));
    await act(async () => {
      result.current.handleSendMessage();
    });
    await act(async () => {
      extras.onSnapshot({
        events: [
          { type: 'run.status', payload: { status: 'running' } },
          { type: 'tool.call', payload: { id: '1', name: 'survey_apply_operations' } },
        ],
        messages: [
          { id: 'u1', role: 'user', content: 'Generate a safety survey' },
          {
            id: 'a1',
            role: 'assistant',
            content: '',
            tools: [{ id: '1', name: 'survey_apply_operations', status: 'running' }],
          },
        ],
        run: { id: 'run-1', status: 'running' },
      });
    });
    expect(result.current.isLoading).toBe(true);
    expect(result.current.loadingStatus).toBe('Using survey_apply_operations…');
    expect(result.current.messages[1].tools[0]).toEqual({
      id: '1',
      name: 'survey_apply_operations',
      status: 'running',
    });
  });

  test('keeps conversation display persistence when context enrichment is disabled', async () => {
    localStorage.setItem('contextEnabled_p1', 'false');
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Live' },
      onSurveyConfigChange: jest.fn(),
    }));
    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai'],
        directory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });
    act(() => result.current.setUserMessage('remember this message'));
    mockSendChatMessage.mockResolvedValue({
      success: true,
      message: 'Remembered.',
      intent: 'question',
      sessionId: 'sess-p1',
    });
    let completion;
    await act(async () => {
      completion = await result.current.handleSendMessage();
    });
    expect(completion).toMatchObject({ success: true, message: 'Remembered.' });
    expect(result.current.messages.map((message) => message.content)).toEqual([
      'remember this message',
      'Remembered.',
    ]);
  });

  test.each(['cancelled', 'failed'])('returns the %s result without treating it as a completed report', async (status) => {
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Live' },
      onSurveyConfigChange: jest.fn(),
    }));
    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai'], directory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });
    const output = { success: false, status, error: 'Analysis did not finish.' };
    mockSendChatMessage.mockResolvedValue(output);
    let completion;
    await act(async () => {
      completion = await result.current.handleSendMessage({ message: 'Analyze current results', assistantMode: 'question' });
    });
    expect(completion).toEqual(output);
    expect(result.current.isLoading).toBe(false);
  });

  test('persists the project mode and sends it to the hosted assistant', async () => {
    localStorage.setItem('assistantMode_p1', 'generate');
    mockSendChatMessage.mockResolvedValue({
      success: true,
      message: 'Answer only.',
      intent: 'question',
      assistantMode: 'question',
      sessionId: 'sess-p1',
    });
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Live' },
      onSurveyConfigChange: jest.fn(),
    }));

    // Older stored modes open as Classic; only SP-Scheme and Classic remain.
    expect(result.current.assistantMode).toBe('agent');
    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai'],
        directory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });
    act(() => {
      result.current.handleAssistantModeChange('spscheme');
      result.current.setUserMessage('Explain the current survey');
    });
    await waitFor(() => {
      expect(localStorage.getItem('assistantMode_p1')).toBe('spscheme');
    });
    await act(async () => {
      await result.current.handleSendMessage();
    });

    expect(mockSendChatMessage.mock.calls[0][8]).toEqual(expect.objectContaining({
      projectId: 'p1',
      assistantMode: 'spscheme',
    }));
  });

  test('Classic was picked, then the study became an AI page again (a version was restored): the Assistant works in SP-Scheme mode', async () => {
    // Seen on production (2026-12-18): the stored mode stayed Classic, and the next request failed with a raw tool error.
    localStorage.setItem('assistantMode_p1', 'agent');
    mockSendChatMessage.mockResolvedValue({
      success: true,
      message: 'Done.',
      intent: 'draft_edit',
      assistantMode: 'spscheme',
      sessionId: 'sess-p1',
    });
    const classic = { title: 'Live', pages: [{ name: 'p', elements: [{ type: 'rating', name: 'q1' }] }] };
    const page = { ...classic, spSite: { id: 'site-1', html: '<html><body>page</body></html>' } };
    const { result, rerender } = renderHook(({ surveyConfig }) => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig,
      onSurveyConfigChange: jest.fn(),
    }), { initialProps: { surveyConfig: classic } });
    expect(result.current.assistantMode).toBe('agent');
    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai'],
        directory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });

    // The restored version is an AI page: the mode follows the study at once, with nothing sent,
    // and the chat says so right then. (On production a line added with the next message was never
    // seen: the run's own transcript replaced it at once.)
    const saidAbout = () => conversationHistory.getConversationHistory('p1').getAllMessages().filter((item) => /AI page|AI 页面/.test(item.content));
    rerender({ surveyConfig: page });
    expect(result.current.assistantMode).toBe('spscheme');
    expect(mockSendChatMessage).not.toHaveBeenCalled();
    await waitFor(() => expect(saidAbout()).toHaveLength(1));
    expect(saidAbout()[0].metadata?.actionType).toBe('system');
    expect(result.current.messages.some((item) => /AI page|AI 页面/.test(item.content))).toBe(true);
    await waitFor(() => {
      expect(localStorage.getItem('assistantMode_p1')).toBe('spscheme');
    });

    act(() => {
      result.current.setUserMessage('把题目里的“散步”改成“走路”');
    });
    await act(async () => {
      await result.current.handleSendMessage();
    });
    expect(mockSendChatMessage.mock.calls[0][8]).toEqual(expect.objectContaining({
      projectId: 'p1',
      assistantMode: 'spscheme',
    }));
    // Said once: neither the message nor a later change of the survey adds a second line.
    rerender({ surveyConfig: { ...page, title: 'Live 2' } });
    expect(saidAbout().length).toBeLessThanOrEqual(1);
  });

  test('the remembered mode is the researcher\'s pick: Classic stays remembered through the moment the old page is still on screen', async () => {
    mockSwitchSpSchemeEditor.mockReset();
    mockSwitchSpSchemeEditor.mockResolvedValue({ success: true, changed: true, draftUpdatedAt: 'd2' });
    const page = { title: 'Live', spSite: { id: 'site-1', html: '<html></html>' } };
    const classicConfig = { title: 'Live', pages: [{ name: 'p1', elements: [] }], spSchemeBackupAt: 'now' };
    mockLoadSurveyConfigForProject.mockResolvedValueOnce(classicConfig);
    const { result, rerender } = renderHook(({ surveyConfig }) => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig,
      defaultMode: 'spscheme',
      onSurveyConfigChange: jest.fn(),
    }), { initialProps: { surveyConfig: page } });
    act(() => result.current.requestAssistantModeChange('agent'));
    await act(async () => { await result.current.handleModeSwitchChoice('switch'); });
    rerender({ surveyConfig: { ...page } });
    await waitFor(() => expect(localStorage.getItem('assistantMode_p1')).toBe('agent'));
    expect(result.current.assistantMode).toBe('agent');
    expect(conversationHistory.getConversationHistory('p1').getAllMessages().some((item) => /AI page now|现在是 AI 页面/.test(item.content))).toBe(false);
    rerender({ surveyConfig: classicConfig });
    expect(localStorage.getItem('assistantMode_p1')).toBe('agent');
    expect(result.current.assistantMode).toBe('agent');
  });

  test('a study opened right after another one does not take over that one\'s Classic pick', async () => {
    // The classic editor keeps the Assistant while the study changes: for a moment the pick of the study before is still held.
    localStorage.setItem('assistantMode_p1', 'agent');
    localStorage.setItem('assistantMode_p2', 'spscheme');
    const classic = { title: 'One', pages: [] };
    const page = { title: 'Two', spSite: { id: 'site-2', html: '<html></html>' } };
    const { result, rerender } = renderHook(({ id, surveyConfig }) => useSurveyAssistant({
      currentProject: project(id),
      surveyConfig,
      onSurveyConfigChange: jest.fn(),
    }), { initialProps: { id: 'p1', surveyConfig: classic } });
    expect(result.current.assistantMode).toBe('agent');
    rerender({ id: 'p2', surveyConfig: page });
    await waitFor(() => expect(result.current.assistantMode).toBe('spscheme'));
    expect(localStorage.getItem('assistantMode_p1')).toBe('agent');
    expect(localStorage.getItem('assistantMode_p2')).toBe('spscheme');
    expect(conversationHistory.getConversationHistory('p2').getAllMessages().some((item) => /AI page now|现在是 AI 页面/.test(item.content))).toBe(false);
  });

  test('a classic survey stays in Classic mode, and an AI page opened in SP-Scheme mode gets no extra line', async () => {
    localStorage.setItem('assistantMode_p1', 'agent');
    mockSendChatMessage.mockResolvedValue({ success: true, message: 'Done.', intent: 'question', assistantMode: 'agent', sessionId: 'sess-p1' });
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Live', pages: [] },
      onSurveyConfigChange: jest.fn(),
    }));
    await act(async () => {
      result.current.applyCredentialStatus({ configuredProviders: ['openai'], directory, defaultRoute: { provider: 'openai', model: 'gpt-4o' } });
    });
    expect(result.current.assistantMode).toBe('agent');
    act(() => {
      result.current.setUserMessage('How many questions are there?');
    });
    await act(async () => {
      await result.current.handleSendMessage();
    });
    expect(mockSendChatMessage.mock.calls[0][8]).toEqual(expect.objectContaining({ assistantMode: 'agent' }));
    expect(conversationHistory.getConversationHistory('p1').getAllMessages().some((item) => /AI page|AI 页面/.test(item.content))).toBe(false);
  });

  test('a run the own model account refused is said in plain words; the free model can be used for one send', async () => {
    const freeDirectory = [
      ...directory,
      { id: 'qwen-dashscope', displayName: 'DashScope', configured: true, shared: true, userConfigured: false, models: [{ id: 'deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash', shared: true }] },
    ];
    // What the server reports for the park study of 2026-12-18 (own OpenRouter key, credits gone).
    mockSendChatMessage.mockResolvedValueOnce({
      success: false,
      code: 'MODEL_CREDITS',
      error: '402: {"message":"This request\'s maximum cost exceeds your available credits."}',
      modelAccount: { kind: 'credits', code: 'MODEL_CREDITS', provider: 'openai', model: 'gpt-4o', shared: false },
      sessionId: 'sess-p1',
    });
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Live' },
      onSurveyConfigChange: jest.fn(),
    }));
    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai'],
        directory: freeDirectory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });
    await act(async () => {
      await result.current.handleSendMessage({ message: 'make a park survey' });
    });
    const last = result.current.messages[result.current.messages.length - 1];
    expect(last.metadata.modelAccount).toEqual(expect.objectContaining({ kind: 'credits', provider: 'openai' }));
    expect(last.content).toContain('OpenAI');
    expect(last.content).not.toContain('402');
    // A failure the old way (only the raw text) is read the same way.
    mockSendChatMessage.mockResolvedValueOnce({ success: false, error: '401: Incorrect API key provided' });
    await act(async () => {
      await result.current.handleSendMessage({ message: 'again' });
    });
    const keyMsg = result.current.messages[result.current.messages.length - 1];
    expect(keyMsg.metadata.modelAccount).toEqual(expect.objectContaining({ kind: 'key', provider: 'openai', model: 'gpt-4o', shared: false }));
    // The button's send goes with the free model, whatever is selected.
    mockSendChatMessage.mockResolvedValueOnce({ success: true, message: 'ok', sessionId: 'sess-p1' });
    await act(async () => {
      await result.current.handleSendMessage({ message: 'make a park survey', route: 'qwen-dashscope::deepseek-v4.1-flash', effort: '' });
    });
    expect(mockSendChatMessage.mock.calls[2][8]).toEqual(expect.objectContaining({ provider: 'qwen-dashscope', model: 'deepseek-v4.1-flash' }));
  });

  test('updates survey config after a successful send', async () => {
    mockSendChatMessage.mockResolvedValue({
      success: true,
      message: 'Updated',
      intent: 'adjust',
      sessionId: 'sess-new',
      surveyConfig: { title: 'After AI' },
      draftUpdatedAt: '2026-09-15T06:00:00.000Z',
    });
    const onChange = jest.fn();
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Before AI' },
      onSurveyConfigChange: onChange,
    }));

    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai'],
        directory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });
    act(() => result.current.setUserMessage('make it shorter'));
    await act(async () => {
      await result.current.handleSendMessage();
    });

    expect(onChange).toHaveBeenCalledWith(
      { title: 'After AI' },
      {
        persisted: true,
        draftUpdatedAt: '2026-09-15T06:00:00.000Z',
        source: 'assistant',
      },
    );
    expect(sessionStorage.getItem('ai_session_p1')).toBe('sess-new');
    expect(result.current.aiUndoAvailable).toBe(true);
    expect(JSON.parse(sessionStorage.getItem('ai_undo_p1'))).toEqual(expect.objectContaining({
      before: { title: 'Before AI' },
      afterSignature: JSON.stringify({ title: 'After AI' }),
    }));
    expect(mockSendChatMessage).toHaveBeenCalledWith(
      'make it shorter',
      { title: 'Before AI' },
      expect.any(Array),
      '',
      false,
      '1v1',
      null,
      {},
      expect.objectContaining({
        projectId: 'p1',
        provider: 'openai',
        model: 'gpt-4o',
      }),
    );
  });

  test('a Classic run that reports no survey: the saved survey is read and shown', async () => {
    // As a finished run comes back from the server (production, 2026-12-18): saved, but no survey in
    // the result. Studio then kept showing "No survey yet" until a reload.
    mockSendChatMessage.mockResolvedValue({
      success: true,
      runtime: true,
      message: '做好了',
      intent: 'adjust',
      sessionId: 'sess-classic',
      runId: 'run-classic',
      surveyConfig: null,
      draftMutated: true,
      persisted: true,
      draftUpdatedAt: '2026-12-18T03:08:00.000Z',
    });
    const saved = { title: '街景安全感调查', pages: [{ name: 'p1', elements: [{ type: 'imagerating', name: 'safety', trialCount: 10 }] }] };
    mockLoadSurveyConfigForProject.mockResolvedValue(saved);
    const onChange = jest.fn();
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: '', pages: [] },
      onSurveyConfigChange: onChange,
    }));
    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai'],
        directory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });
    act(() => result.current.setUserMessage('街景安全感调查，10 张图每张 1–7 分'));
    await act(async () => {
      await result.current.handleSendMessage();
    });
    expect(mockLoadSurveyConfigForProject).toHaveBeenCalledWith('p1');
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ title: '街景安全感调查' }),
      expect.objectContaining({ persisted: true, source: 'assistant' }),
    );
    mockLoadSurveyConfigForProject.mockReset();
    mockLoadSurveyConfigForProject.mockResolvedValue(null);
  });

  test('a run that saved a change and was then stopped (or told "not now"): the saved survey is shown', async () => {
    // Production, 2026-12-18: "change the wording, then it can go out" → the AI saved the change and
    // asked "publish now?" → "Not now". The change was saved, but Studio showed the old wording until a reload.
    mockSendChatMessage.mockResolvedValue({
      success: false,
      code: 'CANCELLED',
      error: 'Agent run cancelled.',
      sessionId: 'sess-declined',
      runId: 'run-declined',
      draftMutated: true,
      persisted: true,
      draftUpdatedAt: '2026-12-18T11:24:26.185Z',
    });
    const saved = { title: '夜间散步', pages: [{ name: 'p1', elements: [{ type: 'rating', name: 'walk', title: '您晚上愿意独自散步吗？' }] }] };
    mockLoadSurveyConfigForProject.mockResolvedValue(saved);
    const onChange = jest.fn();
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: '夜间散步', pages: [{ name: 'p1', elements: [{ type: 'rating', name: 'walk', title: '您晚上愿意一个人散步吗？' }] }] },
      onSurveyConfigChange: onChange,
    }));
    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai'],
        directory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });
    act(() => result.current.setUserMessage('把“一个人”改成“独自”，改完就可以给大家看了吧'));
    await act(async () => {
      await result.current.handleSendMessage();
    });
    expect(mockLoadSurveyConfigForProject).toHaveBeenCalledWith('p1');
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ pages: [expect.objectContaining({ elements: [expect.objectContaining({ title: '您晚上愿意独自散步吗？' })] })] }),
      expect.objectContaining({ persisted: true, draftUpdatedAt: '2026-12-18T11:24:26.185Z', source: 'assistant' }),
    );
    expect(result.current.aiUndoAvailable).toBe(true);
    mockLoadSurveyConfigForProject.mockReset();
    mockLoadSurveyConfigForProject.mockResolvedValue(null);
  });

  test('two changes one after the other: undo takes back only the last one, and the host saves it', async () => {
    // Production, 2026-12-18 (Studio): change A, then change B asked in words this page reads as a
    // question ("再把…改成…，也先不发布"). "Undo this change" on B put the survey back to before A:
    // A was lost too. The note also said "in the editor only" although Studio saves the restored survey.
    const survey = (title) => ({ title: '夜间散步', pages: [{ name: 'p1', elements: [{ type: 'rating', name: 'walk', title }] }] });
    const original = survey('您晚上愿意一个人散步吗？');
    const afterA = survey('您晚上愿意独自散步吗？');
    const afterB = survey('您晚上愿意独自走走吗？');
    const run = (runId, config, at) => ({
      success: true, runtime: true, message: '改好了', intent: 'adjust', sessionId: 'sess-two', runId,
      surveyConfig: config, draftMutated: true, persisted: true, draftUpdatedAt: at,
    });
    mockSendChatMessage
      .mockResolvedValueOnce(run('run-a', afterA, '2026-12-18T11:58:00.000Z'))
      .mockResolvedValueOnce(run('run-b', afterB, '2026-12-18T11:58:30.000Z'));
    // A host like Studio: it shows what it reads from the study, and has no editor of its own.
    const onChange = jest.fn();
    const onSaveRestored = jest.fn(async () => ({ ok: true }));
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: original,
      onSurveyConfigChange: onChange,
      onSaveRestored,
    }));
    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai'],
        directory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });
    act(() => result.current.setUserMessage('把题目里的“一个人”改成“独自”'));
    await act(async () => { await result.current.handleSendMessage(); });
    // Sent before the host has read the study again: the saved survey of change A is where B starts.
    act(() => result.current.setUserMessage('再把“散步”改成“走走”，也先不发布'));
    await act(async () => { await result.current.handleSendMessage(); });
    expect(result.current.aiUndoAvailable).toBe(true);
    // The undo belongs to the latest change: only that card offers the button.
    expect(result.current.aiUndoRunId).toBe('run-b');

    await act(async () => { await result.current.handleRevertAiChange('run-b'); });
    expect(onSaveRestored).toHaveBeenCalledTimes(1);
    expect(onSaveRestored).toHaveBeenCalledWith(afterA, { replacesPage: '' });
    expect(result.current.aiUndoAvailable).toBe(false);
    expect(result.current.aiUndoRunId).toBe(null);
    const notes = result.current.messages.map((item) => item.content);
    expect(notes[notes.length - 1]).toMatch(/Restored and saved|已保存恢复/);
  });

  test('an undo the host could not save says so and stays available', async () => {
    const before = { title: 'T', pages: [{ name: 'p1', elements: [{ type: 'text', name: 'q1', title: 'Old' }] }] };
    const after = { title: 'T', pages: [{ name: 'p1', elements: [{ type: 'text', name: 'q1', title: 'New' }] }] };
    mockSendChatMessage.mockResolvedValue({
      success: true, runtime: true, message: 'done', intent: 'adjust', sessionId: 's-undo', runId: 'run-u',
      surveyConfig: after, draftMutated: true, persisted: true, draftUpdatedAt: '2026-12-18T12:00:00.000Z',
    });
    const onSaveRestored = jest.fn(async () => ({ ok: false, message: '⚠️ The draft changed elsewhere.' }));
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: before,
      onSurveyConfigChange: jest.fn(),
      onSaveRestored,
    }));
    await act(async () => {
      result.current.applyCredentialStatus({ configuredProviders: ['openai'], directory, defaultRoute: { provider: 'openai', model: 'gpt-4o' } });
    });
    act(() => result.current.setUserMessage('Change the title of q1 to New'));
    await act(async () => { await result.current.handleSendMessage(); });
    await act(async () => { await result.current.handleRevertAiChange('run-u'); });
    expect(onSaveRestored).toHaveBeenCalledWith(before, { replacesPage: '' });
    expect(result.current.aiUndoAvailable).toBe(true);
    const notes = result.current.messages.map((item) => item.content);
    expect(notes[notes.length - 1]).toBe('⚠️ The draft changed elsewhere.');
  });

  test('a run that was stopped before it saved anything leaves the editor alone', async () => {
    mockSendChatMessage.mockResolvedValue({ success: false, code: 'CANCELLED', error: 'Agent run cancelled.', sessionId: 's', runId: 'r' });
    mockLoadSurveyConfigForProject.mockClear();
    const onChange = jest.fn();
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'T', pages: [] },
      onSurveyConfigChange: onChange,
    }));
    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai'],
        directory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });
    act(() => result.current.setUserMessage('可以给大家看了'));
    await act(async () => {
      await result.current.handleSendMessage();
    });
    expect(mockLoadSurveyConfigForProject).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  test('applies a review revision with an undo snapshot and reverts it through the save path', async () => {
    const before = { title: 'Before review', pages: [{ name: 'p1', elements: [{ name: 'q1', type: 'text' }] }] };
    const after = { title: 'Before review', pages: [{ name: 'p1', elements: [{ name: 'q1', type: 'text', description: 'Round 1' }] }] };
    mockApplyAgentReview.mockResolvedValue({
      success: true,
      rounds: [1],
      surveyConfig: after,
      draftUpdatedAt: '2026-09-29T07:00:00.000Z',
      messages: [],
    });
    mockLoadSurveyConfigForProject.mockResolvedValue(before);
    const onPrepareWrite = jest.fn(async () => ({ ok: true, draftUpdatedAt: '2026-09-29T07:05:00.000Z' }));
    let config = before;
    const onChange = jest.fn((next) => { config = next; });
    const { result, rerender } = renderHook(() => useSurveyAssistant({
      currentProject: { ...project('p1'), draftUpdatedAt: '2026-09-29T06:00:00.000Z' },
      surveyConfig: config,
      onSurveyConfigChange: onChange,
      onPrepareWrite,
    }));

    await act(async () => {
      await result.current.handleApplyReview('run-review', [1]);
    });
    rerender();
    expect(mockApplyAgentReview).toHaveBeenCalledWith('run-review', [1]);
    expect(onChange).toHaveBeenLastCalledWith(after, {
      persisted: true,
      draftUpdatedAt: '2026-09-29T07:00:00.000Z',
      source: 'assistant',
    });
    expect(result.current.aiUndoAvailable).toBe(true);

    await act(async () => {
      await result.current.handleRevertAiChange();
    });
    expect(onPrepareWrite).toHaveBeenCalledWith({
      surveyConfig: before,
      expectedDraftUpdatedAt: '2026-09-29T07:00:00.000Z',
    });
    expect(onChange).toHaveBeenLastCalledWith(before, expect.objectContaining({ persisted: true }));
    expect(result.current.aiUndoAvailable).toBe(false);
  });

  test('reports a review apply conflict without touching the editor', async () => {
    mockApplyAgentReview.mockResolvedValue({ success: false, status: 409, code: 'DRAFT_WRITE_CONFLICT', error: 'Draft changed' });
    const onChange = jest.fn();
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Current' },
      onSurveyConfigChange: onChange,
    }));
    await act(async () => {
      await result.current.handleApplyReview('run-review', [1]);
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(result.current.aiUndoAvailable).toBe(false);
    expect(result.current.messages.at(-1).content).toMatch(/draft changed after this review/i);
  });

  test('keeps the current session route when saving the default model fails', async () => {
    mockSaveAiSettings.mockRejectedValue(new Error('conflict'));
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Live' },
      onSurveyConfigChange: jest.fn(),
    }));

    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai', 'deepseek'],
        directory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });

    await act(async () => {
      result.current.handleAssistantRouteChange('deepseek::reasoner');
    });

    expect(result.current.selectedRoute).toBe('deepseek::reasoner');
    expect(result.current.selectedEffort).toBe('high');
    expect(JSON.parse(sessionStorage.getItem('ai_route_p1'))).toEqual({
      route: 'deepseek::reasoner',
      effort: 'high',
    });
  });

  test('does not expose the legacy multi-agent path to the hosted runtime', async () => {
    mockSendChatMessage.mockResolvedValue({
      success: true,
      message: 'Updated',
      intent: 'adjust',
      sessionId: 'sess-new',
      surveyConfig: { title: 'After AI' },
    });
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Before AI' },
      onSurveyConfigChange: jest.fn(),
    }));

    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai'],
        directory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });
    act(() => {
      result.current.setMultiAgentReviewEnabled(true);
      result.current.setUserMessage('review this survey');
    });
    await act(async () => {
      await result.current.handleSendMessage();
    });

    expect(mockSendChatMessage.mock.calls[0][4]).toBe(false);
    expect(mockTriggerMultiAgentReviewStream).not.toHaveBeenCalled();
  });

  test('sends editor focus and refuses to send when the dirty draft cannot be saved', async () => {
    const onPrepareWrite = jest.fn(async () => ({ ok: false, message: 'Save failed' }));
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: { ...project('p1'), draftUpdatedAt: '2026-09-16T00:00:00.000Z' },
      surveyConfig: { title: 'Live' },
      onSurveyConfigChange: jest.fn(),
      editorSelection: { pageName: 'page1', questionName: 'q1', panel: 'builder' },
      hasUnsavedChanges: true,
      onPrepareWrite,
    }));
    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai'],
        directory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });
    act(() => result.current.setUserMessage('edit this question'));
    await act(async () => {
      await result.current.handleSendMessage();
    });
    expect(onPrepareWrite).not.toHaveBeenCalled();
    expect(mockSendChatMessage).not.toHaveBeenCalled();
    expect(result.current.writeConflict).toEqual({
      message: 'edit this question',
      assistantMode: 'agent',
    });

    await act(async () => {
      await result.current.handleResolveWriteConflict('save');
    });
    expect(onPrepareWrite).toHaveBeenCalled();
    expect(mockSendChatMessage).not.toHaveBeenCalled();
    expect(result.current.messages.some((msg) => String(msg.content).includes('Save failed'))).toBe(true);

    onPrepareWrite.mockResolvedValue({ ok: true });
    mockSendChatMessage.mockResolvedValue({
      success: true,
      message: 'Edited.',
      intent: 'adjust',
    });
    await act(async () => {
      await result.current.handleResolveWriteConflict('save');
    });
    expect(mockSendChatMessage.mock.calls[0][8]).toEqual(expect.objectContaining({
      editorContext: expect.objectContaining({
        pageName: 'page1',
        questionName: 'q1',
        panel: 'builder',
        projectId: 'p1',
        draftUpdatedAt: '2026-09-16T00:00:00.000Z',
      }),
    }));
  });

  test('holds the request when a page working copy is dirty', async () => {
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Live', pages: [{ name: 'p', title: 'Page' }] },
      onSurveyConfigChange: jest.fn(),
      editorSelection: { pageName: 'p', pageDirty: true, pageWorkingCopy: { name: 'p', title: 'Edited page' } },
    }));
    await act(async () => {
      result.current.applyCredentialStatus({
        configuredProviders: ['openai'],
        directory,
        defaultRoute: { provider: 'openai', model: 'gpt-4o' },
      });
    });
    act(() => result.current.setUserMessage('把这道题设为必答'));
    await act(async () => {
      await result.current.handleSendMessage();
    });
    expect(mockSendChatMessage).not.toHaveBeenCalled();
    expect(result.current.writeConflict).toEqual({
      message: '把这道题设为必答',
      assistantMode: 'agent',
    });
  });

  test('refuses AI undo after later human edits', async () => {
    sessionStorage.setItem('ai_undo_p1', JSON.stringify({
      before: { title: 'Before AI' },
      afterSignature: JSON.stringify({ title: 'After AI' }),
    }));
    const onChange = jest.fn();
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Human edit' },
      onSurveyConfigChange: onChange,
    }));
    await waitFor(() => {
      expect(result.current.aiUndoAvailable).toBe(true);
    });
    act(() => {
      result.current.handleRevertAiChange();
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(result.current.messages.some((msg) => String(msg.content).includes('newer edits'))).toBe(true);
  });

  test('treats a queued pending run as in progress', async () => {
    sessionStorage.setItem('ai_pending_run_p1', JSON.stringify({
      status: 'queued',
      startedAt: Date.now(),
      sessionId: 'sess-p1',
    }));
    mockGetAiSession.mockResolvedValue({
      events: [{ type: 'run.status', payload: { status: 'queued' } }],
      run: { id: 'run-1', status: 'queued' },
      messages: [],
    });
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: project('p1'),
      surveyConfig: { title: 'Live' },
      onSurveyConfigChange: jest.fn(),
    }));
    await act(async () => {});
    expect(result.current.isLoading).toBe(true);
    expect(result.current.loadingStatus).toMatch(/Queued/);
  });

  test('does not send when no project is selected', async () => {
    const { result } = renderHook(() => useSurveyAssistant({
      currentProject: null,
      surveyConfig: { title: 'None' },
      onSurveyConfigChange: jest.fn(),
    }));
    act(() => result.current.setUserMessage('hello'));
    await act(async () => {
      await result.current.handleSendMessage();
    });
    expect(mockSendChatMessage).not.toHaveBeenCalled();
    expect(result.current.blockReason).toBe('no-project');
  });
});

describe('assistant modes', () => {
  it('opens SP-Scheme studies in SP-Scheme mode and classic surveys in Classic mode', () => {
    const { defaultAssistantMode } = jest.requireActual('./useSurveyAssistant');
    expect(defaultAssistantMode({ spSite: { html: '<html></html>' } })).toBe('spscheme');
    expect(defaultAssistantMode({ pages: [] })).toBe('agent');
    expect(defaultAssistantMode({ pages: [] }, 'spscheme')).toBe('spscheme');
    expect(defaultAssistantMode({ spSite: { html: 'x' } }, 'review')).toBe('spscheme');
  });

  it('Classic cannot work on a study that is one AI page: the mode in use is SP-Scheme there', () => {
    const { modeForStudy } = jest.requireActual('./useSurveyAssistant');
    expect(modeForStudy('agent', { spSite: { html: '<html></html>' } })).toBe('spscheme');
    expect(modeForStudy('agent', { pages: [] })).toBe('agent');
    expect(modeForStudy('spscheme', { pages: [] })).toBe('spscheme');
    expect(modeForStudy('review', { spSite: { html: 'x' } })).toBe('review');
    // Without the platform (own key in the browser) nothing is changed.
    expect(modeForStudy('agent', { spSite: { html: 'x' } }, false)).toBe('agent');
  });
});
