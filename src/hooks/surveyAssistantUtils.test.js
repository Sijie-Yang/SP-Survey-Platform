import {
  AI_SIDEBAR_WIDTH,
  PROJECT_SIDEBAR_WIDTH,
  buildAssistantModelOptions,
  clearPendingRun,
  credentialConfigured,
  exclusiveSidebarOpen,
  formatToolDiagnostics,
  shouldShowToolDiagnostics,
  hasAppliedSurveyChange,
  restoredVersionsFromTools, deletedMediaFromTools,
  libraryFromTools,
  linkToCopyFromTools,
  recruitmentFromTools,
  removedAnalysesFromTools,
  savedAnalysesFromTools,
  savedResultsAnalysis,
  isStaleAssistantRequest,
  latestRunStatus,
  loadingStatusFromEvents,
  undoBlockedByNewerEdits,
  assistantStageLabel,
  collapseRepeatedToolErrors,
  shouldReplaceAssistantTranscript,
  parseRoute,
  readPendingRun,
  readSessionId,
  readStoredRoute,
  readUndoSnapshot,
  resolveAssistantRoute,
  routeKey,
  sendBlockReason,
  workspaceChromeWidths,
  writePendingRun,
  writeSessionId,
  clearSessionId,
  writeStoredRoute,
  writeUndoSnapshot,
  processHeadline,
  studyActionsFromTools,
  studyChangedByRun,
  pageWriteFacts,
  pointedHeadline,
  readProcessExpanded,
  writeProcessExpanded,
  writeResultFromTools,
  saveStatusFromRun,
  summarizeDraftDiff,
} from './surveyAssistantUtils';

const directory = [
  {
    id: 'openai',
    displayName: 'OpenAI',
    configured: true,
    models: [
      { id: 'gpt-4o', label: 'GPT-4o', reasoningEfforts: false },
    ],
  },
  {
    id: 'deepseek',
    displayName: 'DeepSeek',
    configured: true,
    models: [
      {
        id: 'reasoner',
        name: 'Reasoner',
        reasoningEfforts: { low: {}, high: {} },
        defaultEffort: 'high',
      },
    ],
  },
  {
    id: 'native',
    displayName: 'Native',
    configured: true,
    authUnsupported: true,
    models: [{ id: 'secret' }],
  },
];

describe('surveyAssistantUtils', () => {
  test('builds configured model options and skips native-auth providers', () => {
    expect(buildAssistantModelOptions(directory)).toEqual([
      {
        value: 'openai::gpt-4o',
        provider: 'openai',
        model: 'gpt-4o',
        label: 'OpenAI / GPT-4o',
        shared: false,
        reasoningEfforts: false,
        defaultEffort: '',
      },
      {
        value: 'deepseek::reasoner',
        provider: 'deepseek',
        model: 'reasoner',
        label: 'DeepSeek / Reasoner',
        shared: false,
        reasoningEfforts: { low: {}, high: {} },
        defaultEffort: 'high',
      },
    ]);
  });

  test('resolves stored route when still valid, otherwise defaultRoute', () => {
    expect(resolveAssistantRoute({
      directory,
      storedRoute: 'deepseek::reasoner',
      storedEffort: 'low',
    })).toMatchObject({ route: 'deepseek::reasoner', effort: 'low' });

    expect(resolveAssistantRoute({
      directory,
      storedRoute: 'deepseek::reasoner',
      storedEffort: 'medium',
    })).toMatchObject({ route: 'deepseek::reasoner', effort: 'high' });

    expect(resolveAssistantRoute({
      directory,
      storedRoute: 'gone::model',
      status: { defaultRoute: { provider: 'openai', model: 'gpt-4o', reasoningEffort: '' } },
    })).toMatchObject({ route: 'openai::gpt-4o' });
  });

  test('persists session, route, and undo snapshots per project', () => {
    const storage = new Map();
    const api = {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    };
    writeSessionId(api, 'p1', 'sess-1');
    writeStoredRoute(api, 'p1', 'openai::gpt-4o', 'low');
    writeUndoSnapshot(api, 'p1', { title: 'Before' });

    expect(readSessionId(api, 'p1')).toBe('sess-1');
    expect(readStoredRoute(api, 'p1')).toEqual({ route: 'openai::gpt-4o', effort: 'low' });
    expect(readUndoSnapshot(api, 'p1')).toEqual({ title: 'Before' });
    expect(readSessionId(api, 'p2')).toBe('');
    expect(readUndoSnapshot(api, 'p2')).toBeNull();

    // Writing an empty id keeps the old one; clearing is its own call.
    writeSessionId(api, 'p1', '');
    expect(readSessionId(api, 'p1')).toBe('sess-1');
    clearSessionId(api, 'p1');
    expect(readSessionId(api, 'p1')).toBe('');
  });

  test('persists pending runs per project and reads the latest run status', () => {
    const storage = new Map();
    const api = {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    };
    writePendingRun(api, 'p1', { status: 'running', startedAt: 123, sessionId: 'sess-1' });
    expect(readPendingRun(api, 'p1')).toEqual({
      status: 'running',
      startedAt: 123,
      sessionId: 'sess-1',
    });
    expect(latestRunStatus([
      { type: 'run.status', payload: { status: 'running' } },
      { type: 'assistant.message', payload: { content: 'Done' } },
      { type: 'run.status', payload: { status: 'completed' } },
    ])).toBe('completed');
    expect(hasAppliedSurveyChange([
      { type: 'tool.result', payload: { name: 'survey_get_draft', ok: true } },
      { type: 'tool.result', payload: { name: 'survey_apply_operations', ok: true } },
    ])).toBe(true);
    expect(hasAppliedSurveyChange([
      { type: 'tool.result', payload: { name: 'survey_submit_generated_draft', ok: true } },
    ])).toBe(true);
    expect(shouldShowToolDiagnostics('survey_capabilities', {
      receivedShape: { operationsType: 'missing', rootType: 'object' },
    })).toBe(false);
    expect(shouldShowToolDiagnostics('survey_submit_generated_draft', {
      receivedShape: { operationsType: 'missing' },
    })).toBe(false);
    expect(shouldShowToolDiagnostics('survey_validate', {
      rawArgsComplete: false,
      receivedShape: { rootType: 'unparsed' },
    })).toBe(true);
    expect(formatToolDiagnostics({
      code: 'INVALID_TOOL_ARGUMENTS',
      path: 'arguments',
      stopReason: 'toolUse',
      rawArgsComplete: false,
      argumentOrigin: 'raw_stream',
      byteLength: 8,
      receivedShape: { rootType: 'unparsed', operationsType: 'missing', keys: [] },
    })).toContain('rawArgsComplete=false');
    clearPendingRun(api, 'p1');
    expect(readPendingRun(api, 'p1')).toBeNull();
  });

  test('derives visible run progress from lifecycle events', () => {
    expect(loadingStatusFromEvents([
      { type: 'run.status', payload: { status: 'running' } },
      { type: 'step.start', payload: { step: 1 } },
      { type: 'tool.call', payload: { id: 'call-1', name: 'survey_validate' } },
    ])).toBe('Using survey_validate…');
    expect(loadingStatusFromEvents([
      { type: 'run.status', payload: { status: 'awaiting_approval' } },
    ])).toBe('Waiting for your approval…');
    // The question is open only until it is answered: after a "yes" the run is seen working again.
    expect(loadingStatusFromEvents([
      { type: 'tool.call', payload: { id: 'p1', name: 'survey_publish' } },
      { type: 'approval.ask', payload: { toolCallId: 'p1' } },
    ])).toBe('Waiting for your approval…');
    expect(loadingStatusFromEvents([
      { type: 'tool.call', payload: { id: 'p1', name: 'survey_publish' } },
      { type: 'approval.ask', payload: { toolCallId: 'p1' } },
      { type: 'approval.answer', payload: { toolCallId: 'p1', approved: true } },
      { type: 'run.status', payload: { status: 'running' } },
    ])).not.toBe('Waiting for your approval…');
    expect(loadingStatusFromEvents([
      { type: 'tool.call', payload: { id: 'verify', name: 'survey_get_draft', verification: true } },
    ])).toBe('Verifying saved draft…');
    expect(loadingStatusFromEvents([
      { type: 'run.status', payload: { status: 'running' }, runId: 'old' },
      { type: 'tool.call', payload: { id: 'call-old', name: 'survey_apply_operations' }, runId: 'old' },
      { type: 'run.status', payload: { status: 'running' }, runId: 'new' },
    ], { runId: 'new', readOnly: true })).toBe('Looking up the current settings…');
    expect(undoBlockedByNewerEdits(
      { afterSignature: JSON.stringify({ title: 'ai' }) },
      { title: 'manual' },
    )).toBe(true);
    expect(undoBlockedByNewerEdits(
      { afterSignature: JSON.stringify({ title: 'ai' }) },
      { title: 'ai' },
    )).toBe(false);
  });

  test('does not replace a longer local transcript with a partial snapshot', () => {
    const current = [
      { role: 'user', content: '第一问' },
      { role: 'assistant', content: '已保存' },
      { role: 'user', content: '重新生成' },
    ];
    expect(shouldReplaceAssistantTranscript(current, [
      { role: 'assistant', content: '', tools: [{ name: 'survey_apply_operations', status: 'running' }] },
    ])).toBe(false);
    expect(shouldReplaceAssistantTranscript(current, [
      { role: 'user', content: '第一问' },
      { role: 'assistant', content: '已保存' },
      { role: 'user', content: '重新生成' },
      { role: 'assistant', content: '', tools: [{ name: 'survey_apply_operations', status: 'running' }] },
    ])).toBe(true);
  });

  test('isolates stale assistant requests', () => {
    expect(isStaleAssistantRequest(
      { projectId: 'a', generation: 1 },
      { projectId: 'a', generation: 1 },
    )).toBe(false);
    expect(isStaleAssistantRequest(
      { projectId: 'a', generation: 1 },
      { projectId: 'b', generation: 1 },
    )).toBe(true);
    expect(isStaleAssistantRequest(
      { projectId: 'a', generation: 1 },
      { projectId: 'a', generation: 2 },
    )).toBe(true);
  });

  test('blocks send without a project, key, or model', () => {
    expect(sendBlockReason({ hasProject: false, apiKeyValid: true, platformMode: true })).toBe('no-project');
    expect(sendBlockReason({ hasProject: true, apiKeyValid: false, platformMode: true })).toBe('no-key');
    expect(sendBlockReason({
      hasProject: true,
      apiKeyValid: true,
      platformMode: true,
      routeUnavailable: 'missing',
    })).toBe('no-model');
    expect(sendBlockReason({
      hasProject: true,
      apiKeyValid: true,
      platformMode: true,
      routeUnavailable: '',
    })).toBe('');
  });

  test('treats directory/providers as configured credentials', () => {
    expect(credentialConfigured({ configuredProviders: ['openai'] })).toBe(true);
    expect(credentialConfigured({ providers: [{ key_hint: 'sk-…abcd' }] })).toBe(true);
    expect(credentialConfigured({ subsidizedRoutes: [{ provider: 'qwen-dashscope', model: 'qwen-plus' }] })).toBe(true);
    expect(credentialConfigured({ assistantConfigured: true })).toBe(true);
    expect(credentialConfigured({})).toBe(false);
  });

  test('labels shared Assistant models as free without exposing a key', () => {
    const options = buildAssistantModelOptions([
      {
        id: 'qwen-dashscope',
        displayName: 'Qwen DashScope',
        configured: true,
        shared: true,
        userConfigured: false,
        models: [{ id: 'deepseek-v3.2', label: 'DeepSeek V3.2', shared: true }],
      },
    ]);
    expect(options[0].shared).toBe(true);
    expect(options[0].label).toContain('Free');
    expect(options[0].label).not.toContain('免费');
    expect(buildAssistantModelOptions([
      {
        id: 'qwen-dashscope',
        displayName: 'Qwen DashScope',
        configured: true,
        shared: true,
        userConfigured: false,
        models: [{ id: 'deepseek-v3.2', label: 'DeepSeek V3.2', shared: true }],
      },
    ], { language: 'zh' })[0].label).toContain('免费');
  });

  test('desktop workspace reserves both sidebars; mobile AI overlays', () => {
    expect(workspaceChromeWidths({ projectOpen: true, aiOpen: true, isDesktop: true })).toEqual({
      left: PROJECT_SIDEBAR_WIDTH,
      right: AI_SIDEBAR_WIDTH,
    });
    expect(workspaceChromeWidths({ projectOpen: true, aiOpen: true, isDesktop: false })).toEqual({
      left: PROJECT_SIDEBAR_WIDTH,
      right: 0,
    });
    expect(exclusiveSidebarOpen({ isDesktop: false, otherIsOpen: true })).toEqual({ otherOpen: false });
    expect(exclusiveSidebarOpen({ isDesktop: true, otherIsOpen: true })).toEqual({ otherOpen: true });
  });

  test('merges repeated tool errors and labels generate stages', () => {
    expect(collapseRepeatedToolErrors([
      { name: 'survey_apply_operations', status: 'error', code: 'GENERATE_CONTRACT', result: 'a' },
      { name: 'survey_apply_operations', status: 'error', code: 'GENERATE_CONTRACT', result: 'b' },
      { name: 'survey_get_draft', status: 'done' },
    ])).toEqual([
      {
        name: 'survey_apply_operations',
        status: 'error',
        code: 'GENERATE_CONTRACT',
        result: 'b',
        repeatCount: 2,
        diagnostics: undefined,
      },
      { name: 'survey_get_draft', status: 'done', repeatCount: 1 },
    ]);
    expect(assistantStageLabel('repair_config', { repairAttempt: 1, repairLimit: 2 }))
      .toBe('Repairing configuration (1/2)');
  });

  test('parses provider/model route keys', () => {
    expect(routeKey('openai', 'gpt-4o')).toBe('openai::gpt-4o');
    expect(parseRoute('openai::gpt-4o')).toEqual({ provider: 'openai', model: 'gpt-4o' });
    expect(parseRoute('')).toEqual({ provider: '', model: '' });
  });

  test('a run stopped while the page was being written says that nothing changed', () => {
    const draft = { name: 'survey_get_draft', status: 'done', result: { pageCount: 12 } };
    // The chat stops reading the moment Stop is pressed: the write is still marked as running.
    expect(processHeadline([draft, { name: 'sp_scheme_write_page', status: 'running' }], { stopped: true })).toBe('已停止，页面没有改动');
    // Read again from the server: the write's own result says it was stopped, whatever the chat knows.
    expect(processHeadline([draft, { name: 'sp_scheme_write_page', status: 'done', result: { saved: false, stopped: true } }], { language: 'en' }))
      .toBe('Stopped, the page was not changed');
    // A write that is simply still going is not a stopped one.
    expect(processHeadline([draft, { name: 'sp_scheme_write_page', status: 'running' }], { running: true })).toBe('正在写问卷');
    // Stopped after the page was saved: the headline says what was saved.
    expect(processHeadline([
      { name: 'sp_scheme_write_page', status: 'done', result: { saved: true, changed: 'page_changed', libraryFiles: 3 } },
      { name: 'survey_get_draft', status: 'done', verification: true, result: { pageCount: 4, verified: true } },
    ], { stopped: true })).toBe('页面已改动，保存已核对 · 图片库现有 3 个文件');
    // Stopped before any write began: not claimed either way.
    expect(processHeadline([draft], { stopped: true })).not.toMatch(/没有改动/);
  });

  test('a read that failed and then worked is not shown as a run that did not finish', () => {
    const failedRead = { name: 'survey_get_draft', status: 'error', code: 'NOT_FOUND', result: { error: 'Page not found: undefined' } };
    const goodRead = { name: 'survey_get_draft', status: 'done', result: { summary: 'Draft catalog loaded' } };
    expect(processHeadline([failedRead, goodRead, goodRead])).toBe('执行过程');
    expect(processHeadline([failedRead, goodRead], { language: 'en' })).toBe('Steps');
    // Never worked, or another tool failed after it: still not finished.
    expect(processHeadline([failedRead])).toBe('生成未完成');
    expect(processHeadline([goodRead, failedRead])).toBe('生成未完成');
    expect(processHeadline([goodRead, { name: 'sp_scheme_write_page', status: 'error', result: { error: 'x' } }])).toBe('生成未完成');
  });

  test('headlines process from real tool pageCount and remembers expand state', () => {
    expect(processHeadline([
      { name: 'survey_submit_generated_draft', status: 'done', result: { pageCount: 6, verified: true } },
    ])).toBe('已生成 6 页问卷，保存已核对');
    // Classic mode: a change to one question is not "made 3 pages" (seen on production, 2026-12-18).
    const verifiedRead = { name: 'survey_get_draft', status: 'done', verification: true, result: { pageCount: 3, verified: true } };
    const edit = { name: 'survey_apply_operations', status: 'done', result: { summary: 'Applied 1 operation(s) and saved', applied: [{ op: 'updateQuestion', name: 'age' }], pageCount: 3 } };
    const whole = { name: 'survey_apply_operations', status: 'done', result: { applied: [{ op: 'replaceConfig' }], pageCount: 3 } };
    expect(processHeadline([edit, verifiedRead])).toBe('问卷已修改，保存已核对');
    expect(processHeadline([edit, verifiedRead], { language: 'en' })).toBe('Survey changed, saved and checked');
    expect(processHeadline([edit])).toBe('问卷已修改，已保存');
    expect(processHeadline([whole, verifiedRead])).toBe('已生成 3 页问卷，保存已核对');
    expect(processHeadline([whole, edit, verifiedRead])).toBe('已生成 3 页问卷，保存已核对');
    // SP-Scheme page writer: the platform says whether the page changed and what the library holds.
    const check = { name: 'survey_get_draft', status: 'done', verification: true, result: { pageCount: 4, verified: true } };
    expect(processHeadline([
      { name: 'sp_scheme_write_page', status: 'done', result: { saved: true, unchanged: true, changed: 'page_unchanged', libraryFiles: 22 } },
      check,
    ])).toBe('AI 这次没有改动页面');
    expect(processHeadline([
      { name: 'sp_scheme_write_page', status: 'done', result: { saved: true, changed: 'page_changed', libraryFiles: 22 } },
      check,
    ])).toBe('页面已改动，保存已核对 · 图片库现有 22 个文件');
    expect(processHeadline([
      { name: 'sp_scheme_write_page', status: 'done', result: { saved: true, changed: 'page_created', libraryFiles: 0 } },
      check,
    ], { language: 'en' })).toBe('Made 4 pages, saved and checked · media library: no files yet');
    expect(pageWriteFacts([{ name: 'survey_get_draft', status: 'done', result: {} }])).toBeNull();
    // Pointed at in the preview: the platform says what became of those places, from the code itself.
    const pointedRun = (pointed) => [
      { name: 'sp_scheme_write_page', status: 'done', result: { saved: true, changed: 'page_changed', libraryFiles: 22, pointed } },
      check,
    ];
    expect(processHeadline(pointedRun([{ n: 1, located: true, changed: true }]))).toBe('页面已改动，保存已核对 · 你指的地方已改');
    expect(processHeadline(pointedRun([{ n: 1, located: true, changed: false }]))).toBe('页面已改动，保存已核对 · 你指的那处代码没有变');
    expect(processHeadline(pointedRun([{ n: 1, located: true, changed: true }, { n: 2, located: true, changed: false }]), { language: 'en' }))
      .toBe('Page changed, saved and checked · the code of ② you pointed at is as before');
    expect(processHeadline(pointedRun([{ n: 1, located: true, changed: true }, { n: 2, located: true, changed: true }]))).toBe('页面已改动，保存已核对 · 你指的 2 处已改');
    // No code was found for the thing: nothing is claimed, the line is the usual one.
    expect(processHeadline(pointedRun([{ n: 1, located: false, changed: null }]))).toBe('页面已改动，保存已核对 · 图片库现有 22 个文件');
    expect(pointedHeadline([], 'zh')).toBe('');
    expect(processHeadline([
      { name: 'survey_validate', status: 'done', result: { pageCount: 3 } },
    ], { running: true })).toBe('正在处理');
    expect(processHeadline([
      { name: 'survey_get_draft', status: 'running' },
    ], { running: true })).toBe('正在处理');
    expect(processHeadline([
      { name: 'sp_scheme_write_page', status: 'running' },
    ], { running: true })).toBe('正在写问卷');
    expect(processHeadline([
      { name: 'sp_scheme_write_page', status: 'done', result: { saved: true } },
    ], { running: true })).toBe('已保存，正在核对');
    expect(writeResultFromTools([
      { name: 'survey_get_draft', status: 'done', result: { title: 'old' } },
      { name: 'survey_submit_generated_draft', status: 'done', result: { pageCount: 2 } },
    ])?.result).toEqual({ pageCount: 2 });
    const storage = {
      data: {},
      getItem(key) { return this.data[key] || null; },
      setItem(key, value) { this.data[key] = value; },
    };
    writeProcessExpanded(storage, 'run-1', true);
    expect(readProcessExpanded(storage, 'run-1')).toBe(true);
    writeProcessExpanded(storage, 'run-1', false);
    expect(readProcessExpanded(storage, 'run-1')).toBe(false);
    expect(saveStatusFromRun({ metadata: { persisted: true, verified: true } })).toBe('saved_verified');
    expect(saveStatusFromRun({ metadata: { persisted: true } })).toBe('saved');
    expect(saveStatusFromRun({ metadata: { saveFailed: true } }, { status: 'error' })).toBe('save_failed');
    expect(saveStatusFromRun({ metadata: { persisted: true, verifyFailed: true } })).toBe('verify_incomplete');
    expect(summarizeDraftDiff(
      { title: 'A', pages: [{ elements: [{ name: 'q1', title: 'Old', type: 'rating' }] }] },
      { title: 'B', pages: [{ elements: [{ name: 'q1', title: 'New', type: 'rating', isRequired: true }] }] },
    )).toEqual(expect.arrayContaining([
      expect.objectContaining({ target: 'survey', field: 'title', to: 'B' }),
      expect.objectContaining({ target: 'q1', field: 'title', to: 'New' }),
      expect.objectContaining({ target: 'q1', field: 'isRequired', to: true }),
    ]));
  });
  it('a run that only saved an analysis to Results says so, and that the survey is as it was', () => {
    const analysis = { name: 'survey_generate_question_analysis', status: 'done', result: { saved: true, analysisSaved: true, questionName: 'street_task' } };
    const panel = { name: 'survey_add_analysis_panel', status: 'done', result: { saved: true, analysisSaved: true, panelId: 'panel_1' } };
    expect(processHeadline([analysis])).toBe('分析已保存到结果页 · 问卷没有改动');
    expect(processHeadline([analysis], { language: 'en' })).toBe('Analysis saved to Results · survey not changed');
    expect(processHeadline([panel])).toBe('分析面板已保存到结果页 · 问卷没有改动');
    expect(processHeadline([panel, { ...panel, result: { ...panel.result, panelId: 'panel_2' } }], { language: 'en' })).toBe('2 analysis panels saved to Results · survey not changed');
    expect(processHeadline([analysis, panel])).toBe('2 项分析已保存到结果页 · 问卷没有改动');
    // Nothing saved (it existed already, no answers yet): no such line.
    const existed = { name: 'survey_generate_question_analysis', status: 'done', result: { saved: false, alreadyExists: true } };
    expect(processHeadline([existed])).toBe('执行过程');
    expect(savedAnalysesFromTools([existed, analysis, panel]).length).toBe(2);
    // A page written in the same run keeps its own headline.
    const page = { name: 'sp_scheme_write_page', status: 'done', result: { saved: true, changed: 'page_changed' } };
    const readBack = { name: 'survey_get_draft', status: 'done', verification: true, result: { pageCount: 1, verified: true } };
    expect(processHeadline([analysis, page, readBack])).toMatch(/^页面已改动/);
  });
  it('knows from a run\'s events that an analysis was saved', () => {
    const saved = { type: 'tool.result', run_id: 'r1', payload: { name: 'survey_add_analysis_panel', ok: true, result: { saved: true, analysisSaved: true } } };
    expect(savedResultsAnalysis([saved], 'r1')).toBe(true);
    expect(savedResultsAnalysis([saved], 'r2')).toBe(false);
    expect(savedResultsAnalysis([{ ...saved, payload: { ...saved.payload, result: { saved: false, alreadyExists: true } } }], 'r1')).toBe(false);
    expect(savedResultsAnalysis([{ type: 'tool.result', run_id: 'r1', payload: { name: 'survey_results_summary', ok: true, result: { analysisSaved: true } } }], 'r1')).toBe(false);
  });
  it('a run that only removed a saved analysis or panel says so, and Results is read again', () => {
    const analysis = { name: 'survey_remove_analysis', status: 'done', result: { removed: true, analysisRemoved: true, questionName: 'street_task' } };
    const panel = { name: 'survey_remove_analysis', status: 'done', result: { removed: true, analysisRemoved: true, panelId: 'panel_1', questionNames: ['comfort', 'gender'] } };
    expect(processHeadline([analysis])).toBe('分析已从结果页删除 · 问卷和答卷没有改动');
    expect(processHeadline([analysis], { language: 'en' })).toBe('Analysis removed from Results · survey and responses not changed');
    expect(processHeadline([panel])).toBe('分析面板已从结果页删除 · 问卷和答卷没有改动');
    expect(processHeadline([analysis, panel], { language: 'en' })).toBe('2 analyses removed from Results · survey and responses not changed');
    // Only listed, or not found: nothing was removed, no such line.
    const listed = { name: 'survey_remove_analysis', status: 'done', result: { removed: false, listed: true, analyses: ['street_task'], panels: [] } };
    expect(processHeadline([listed])).toBe('执行过程');
    expect(removedAnalysesFromTools([listed, analysis, panel]).length).toBe(2);
    expect(savedAnalysesFromTools([listed, analysis, panel]).length).toBe(0);
    const event = (result) => ({ type: 'tool.result', run_id: 'r1', payload: { name: 'survey_remove_analysis', ok: true, result } });
    expect(savedResultsAnalysis([event(analysis.result)], 'r1')).toBe(true);
    expect(savedResultsAnalysis([event(listed.result)], 'r1')).toBe(false);
  });
  it('a run that only set the completion code is not called "made N pages"', () => {
    // The steps as the chat gets them on production (2026-12-18): the setting, then the platform's read-back.
    const readBack = { name: 'survey_get_draft', status: 'done', verification: true, result: { pageCount: 1, verified: true } };
    const set = { name: 'survey_set_completion_code', status: 'done', result: { saved: true, completionCode: 'HX2026', pageChanged: false } };
    expect(processHeadline([set, readBack])).toBe('完成码已设为 HX2026，保存已核对 · 页面没有改动');
    expect(processHeadline([set, readBack], { language: 'en' })).toBe('Completion code set to HX2026, saved and checked · page not changed');
    expect(processHeadline([set])).toBe('完成码已设为 HX2026，已保存 · 页面没有改动');
    expect(processHeadline([{ ...set, result: { saved: true, completionCode: null, previousCompletionCode: 'HX2026', completionCodeOn: true, pageChanged: false } }, readBack]))
      .toBe('已取消固定完成码，每人一个随机码，保存已核对 · 页面没有改动');
    expect(processHeadline([{ ...set, result: { saved: true, completionCode: null, completionCodeOn: true, pageChanged: false } }, readBack]))
      .toBe('已开启完成码，每人一个随机码，保存已核对 · 页面没有改动');
    expect(processHeadline([{ ...set, result: { saved: true, completionCode: null, completionCodeOn: false, pageChanged: false } }, readBack]))
      .toBe('已关闭完成码，保存已核对 · 页面没有改动');
    expect(processHeadline([{ ...set, result: { saved: true, settingUnchanged: true, completionCode: 'HX2026' } }, readBack]))
      .toBe('完成码本来就是这样，没有改动');
    // A page written in the same run keeps its own headline.
    const page = { name: 'sp_scheme_write_page', status: 'done', result: { saved: true, changed: 'page_changed' } };
    expect(processHeadline([set, page, readBack])).toMatch(/^页面已改动/);
    // A code that was refused set nothing.
    expect(processHeadline([{ name: 'survey_set_completion_code', status: 'error', result: { error: 'bad' } }])).not.toMatch(/完成码已设为/);
  });
});

describe('the AI presses Publish or changes a setting', () => {
  const publish = (result) => ({ name: 'survey_publish', status: 'done', result });
  const settings = (result) => ({ name: 'survey_update_settings', status: 'done', result: { saved: true, pageChanged: false, ...result } });
  const draft = { name: 'survey_get_draft', status: 'done', result: { pageCount: 3 } };

  it('the steps line says it is published, and which version', () => {
    const tools = [draft, publish({ published: true, publishedVersion: 3, summary: 'Published as version 3' })];
    expect(processHeadline(tools)).toBe('已发布（第 3 版） · 参与者打开链接看到的就是这一版');
    expect(processHeadline(tools, { language: 'en' })).toBe('Published as version 3 · participants now get this version');
  });

  it('a change and then publishing is one line', () => {
    const write = { name: 'sp_scheme_write_page', status: 'done', result: { saved: true, changed: 'page_changed' } };
    expect(processHeadline([write, publish({ published: true, publishedVersion: 2 })])).toBe('页面已改动，已发布（第 2 版） · 参与者打开链接看到的就是这一版');
    expect(processHeadline([write, publish({ published: true, publishedVersion: 2 })], { language: 'en' })).toBe('Page changed and published as version 2 · participants now get this version');
  });

  it('not published: says so and why, never "made 3 pages"', () => {
    expect(processHeadline([draft, publish({ published: false, reason: 'images' })])).toBe('没有发布：还没有上传图片');
    expect(processHeadline([draft, publish({ published: false, reason: 'folder_missing' })], { language: 'en' })).toBe('Not published: an image folder the page reads is missing');
    expect(processHeadline([draft, publish({ published: false, reason: 'something_new' })])).toBe('没有发布');
  });

  it('"not now" on the publish question: said as that, not as a stop', () => {
    const asked = { name: 'survey_publish', status: 'unknown' };
    expect(processHeadline([draft, asked], { stopped: true, declined: 'survey_publish' })).toBe('没有发布 · 问卷保持原样');
    expect(processHeadline([draft, asked], { declined: 'survey_publish', language: 'en' })).toBe('Not published · nothing was changed');
    const write = { name: 'sp_scheme_write_page', status: 'done', result: { saved: true, changed: 'page_changed' } };
    expect(processHeadline([write, asked], { stopped: true, declined: 'survey_publish' })).toBe('修改已保存，没有发布');
    // Another tool's question turned down keeps the plain lines.
    expect(processHeadline([draft], { stopped: true, declined: 'survey_delete_project' })).not.toMatch(/发布/);
  });

  it('a setting saved: the page was not changed', () => {
    expect(processHeadline([draft, settings({ changed: { name: 'X' }, summary: 'Name set to "X"' })])).toBe('设置已保存 · 页面没有改动');
    expect(processHeadline([settings({ changed: { responseLimit: 200 } }), { name: 'survey_get_draft', verification: true, status: 'done', result: { verified: true, pageCount: 1 } }], { language: 'en' }))
      .toBe('Settings saved · page not changed');
    expect(processHeadline([settings({ settingUnchanged: true })])).toBe('设置本来就是这样，没有改动');
  });

  it('reads what was done from the steps and from a run\'s events', () => {
    const tools = [settings({ changed: { name: 'X' } }), publish({ published: false, reason: 'images' }), publish({ published: true, publishedVersion: 4 })];
    expect(studyActionsFromTools(tools).publish.publishedVersion).toBe(4);
    expect(studyActionsFromTools(tools).settings).toHaveLength(1);
    expect(studyActionsFromTools([draft])).toEqual({ publish: null, settings: [] });
    const event = (name, result, run = 'r1', ok = true) => ({ type: 'tool.result', run_id: run, payload: { name, ok, result } });
    expect(studyChangedByRun([event('survey_publish', { published: true })], 'r1')).toBe(true);
    expect(studyChangedByRun([event('survey_publish', { published: false, reason: 'images' })], 'r1')).toBe(false);
    expect(studyChangedByRun([event('survey_update_settings', { saved: true, changed: { name: 'X' } })], 'r1')).toBe(true);
    expect(studyChangedByRun([event('survey_update_settings', { saved: true, settingUnchanged: true })], 'r1')).toBe(false);
    expect(studyChangedByRun([event('survey_publish', { published: true }, 'other')], 'r1')).toBe(false);
    expect(studyChangedByRun([event('survey_get_draft', { published: true })], 'r1')).toBe(false);
  });
});

describe('the AI fills in the "Recruitment and short link" window', () => {
  const recruit = (result) => ({ name: 'survey_set_recruitment', status: 'done', result: { saved: true, pageChanged: false, ...result } });
  const link = (result) => ({ name: 'survey_set_short_link', status: 'done', result: { pageChanged: false, ...result } });
  const draft = { name: 'survey_get_draft', status: 'done', result: { pageCount: 3 } };

  it('the steps line names the platform and never says a survey was made', () => {
    const done = recruit({ recruitmentSaved: true, recruitment: { platform: 'prolific', completionCode: 'C1A2B3C4' }, missing: [] });
    expect(processHeadline([draft, done])).toBe('招募平台已设为 Prolific · 页面没有改动');
    expect(processHeadline([draft, done], { language: 'en' })).toBe('Recruitment set to Prolific · page not changed');
    // The read-back after a save carries a page count; nothing was "made".
    const readBack = { name: 'survey_get_draft', verification: true, status: 'done', result: { verified: true, pageCount: 3 } };
    expect(processHeadline([done, readBack])).toBe('招募平台已设为 Prolific · 页面没有改动');
  });

  it('says what is still missing', () => {
    expect(processHeadline([recruit({ recruitmentSaved: true, recruitment: { platform: 'prolific', completionCode: '' }, missing: ['completionCode'] })]))
      .toBe('招募平台已设为 Prolific，还缺完成码 · 页面没有改动');
    expect(processHeadline([recruit({ recruitmentSaved: true, recruitment: { platform: 'connect' }, missing: ['returnUrl'] })], { language: 'en' }))
      .toBe('Recruitment set to CloudResearch Connect, the return link is still missing · page not changed');
    expect(processHeadline([recruit({ recruitmentSaved: true, recruitment: { platform: 'other', idParam: '' }, missing: ['idParam'] })]))
      .toBe('招募平台已设为 其他平台，还缺参与者 ID 的参数名 · 页面没有改动');
  });

  it('switched off, and nothing to change', () => {
    expect(processHeadline([recruit({ recruitmentSaved: true, recruitment: null })])).toBe('已关闭招募平台 · 页面没有改动');
    expect(processHeadline([recruit({ settingUnchanged: true, recruitment: { platform: 'prolific', completionCode: 'C1' } })])).toBe('招募设置本来就是这样，没有改动');
    // Only looked at what is set: the plain lines stay.
    expect(processHeadline([{ name: 'survey_set_recruitment', status: 'done', result: { saved: false, listed: true } }])).not.toMatch(/招募/);
  });

  it('the short link: set, removed, kept, taken', () => {
    expect(processHeadline([link({ saved: true, shortLinkSaved: true, slug: 'street-safety' })])).toBe('短链接已设置：/s/street-safety · 页面没有改动');
    expect(processHeadline([link({ saved: true, shortLinkSaved: true, slug: 'street-safety' })], { language: 'en' })).toBe('Short link set: /s/street-safety · page not changed');
    // A change of an existing short link reads as a change.
    expect(processHeadline([link({ saved: true, shortLinkSaved: true, slug: 'evening-walk', previousShortLink: 'https://sp-survey.org/s/night-walk' })])).toBe('短链接已改为 /s/evening-walk · 页面没有改动');
    expect(processHeadline([link({ saved: true, shortLinkSaved: true, slug: 'evening-walk', previousShortLink: 'https://sp-survey.org/s/night-walk' })], { language: 'en' })).toBe('Short link changed to /s/evening-walk · page not changed');
    expect(processHeadline([link({ saved: true, shortLinkSaved: true, slug: null })])).toBe('短链接已删除 · 页面没有改动');
    expect(processHeadline([link({ saved: false, exists: true, slug: 'old-name' })])).toBe('短链接没有改动：现在是 /s/old-name');
    expect(processHeadline([link({ saved: false, taken: true, slug: null })])).toBe('短链接没有设置：这个名字已被占用');
    expect(processHeadline([link({ saved: true, settingUnchanged: true, slug: 'same' })])).toBe('短链接本来就是 /s/same');
    // A first name was taken, the second went through: the line is about how it ended.
    expect(processHeadline([link({ saved: false, taken: true }), link({ saved: true, shortLinkSaved: true, slug: 'streets-2026' })])).toBe('短链接已设置：/s/streets-2026 · 页面没有改动');
  });

  it('both in one message are one line; with a publish it reads as settings then published', () => {
    const done = recruit({ recruitmentSaved: true, recruitment: { platform: 'prolific', completionCode: 'C1' }, missing: [] });
    expect(processHeadline([done, link({ saved: true, shortLinkSaved: true, slug: 'streets' })])).toBe('招募平台已设为 Prolific · 短链接已设置：/s/streets · 页面没有改动');
    expect(processHeadline([done, { name: 'survey_publish', status: 'done', result: { published: true, publishedVersion: 2 } }]))
      .toBe('设置已保存，已发布（第 2 版） · 参与者打开链接看到的就是这一版');
  });

  it('a page change in the same message keeps the page\'s own line', () => {
    const write = { name: 'sp_scheme_write_page', status: 'done', result: { saved: true, changed: 'page_changed' } };
    const done = recruit({ recruitmentSaved: true, recruitment: { platform: 'prolific', completionCode: 'C1' }, missing: [] });
    expect(processHeadline([write, done])).not.toMatch(/^招募平台/);
  });

  it('reads what was done from the steps; a new short link makes the study be read again', () => {
    const tools = [recruit({ recruitmentSaved: true, recruitment: { platform: 'prolific' } }), link({ saved: false, listed: true }), link({ saved: true, shortLinkSaved: true, slug: 'x1' })];
    expect(recruitmentFromTools(tools).recruitment).toHaveLength(1);
    expect(recruitmentFromTools(tools).links).toHaveLength(1);
    expect(recruitmentFromTools([draft])).toEqual({ recruitment: [], links: [] });
    const event = (name, result, run = 'r1') => ({ type: 'tool.result', run_id: run, payload: { name, ok: true, result } });
    expect(studyChangedByRun([event('survey_set_short_link', { saved: true, shortLinkSaved: true, slug: 'x1' })], 'r1')).toBe(true);
    expect(studyChangedByRun([event('survey_set_short_link', { saved: false, exists: true })], 'r1')).toBe(false);
    expect(studyChangedByRun([event('survey_set_recruitment', { saved: true, recruitmentSaved: true })], 'r1')).toBe(false);
  });
});

describe('the link under a reply that set up recruitment or a short link', () => {
  const recruit = (result) => ({ name: 'survey_set_recruitment', status: 'done', result });
  const link = (result) => ({ name: 'survey_set_short_link', status: 'done', result });
  const prolific = 'https://sp-survey.org/survey?project=p1&PROLIFIC_PID={{%PROLIFIC_PID%}}&STUDY_ID={{%STUDY_ID%}}&SESSION_ID={{%SESSION_ID%}}';

  it('is the link for the platform, exactly as the platform built it', () => {
    expect(linkToCopyFromTools([recruit({ saved: true, recruitmentSaved: true, recruitment: { platform: 'prolific' }, platformLink: prolific })]))
      .toEqual({ url: prolific, kind: 'platform', platform: 'prolific' });
    // Only asked what is set: the link is still there to copy.
    expect(linkToCopyFromTools([recruit({ saved: false, listed: true, recruitment: { platform: 'connect' }, platformLink: 'https://sp-survey.org/s/x' })]))
      .toEqual({ url: 'https://sp-survey.org/s/x', kind: 'platform', platform: 'connect' });
  });

  it('follows a short link set afterwards, and is the short link when no platform is set', () => {
    const tools = [
      recruit({ saved: true, recruitmentSaved: true, recruitment: { platform: 'prolific' }, platformLink: prolific }),
      link({ saved: true, shortLinkSaved: true, slug: 'streets', shortLink: 'https://sp-survey.org/s/streets', platformLink: 'https://sp-survey.org/s/streets?PROLIFIC_PID={{%PROLIFIC_PID%}}' }),
    ];
    expect(linkToCopyFromTools(tools)).toEqual({ url: 'https://sp-survey.org/s/streets?PROLIFIC_PID={{%PROLIFIC_PID%}}', kind: 'platform', platform: 'prolific' });
    expect(linkToCopyFromTools([link({ saved: true, shortLinkSaved: true, slug: 'streets', shortLink: 'https://sp-survey.org/s/streets' })]))
      .toEqual({ url: 'https://sp-survey.org/s/streets', kind: 'short', platform: '' });
  });

  it('a short link changed in a later message still names the platform on the button', () => {
    // Only the short-link call is in this message's steps: the result says which platform is set.
    expect(linkToCopyFromTools([link({ saved: true, shortLinkSaved: true, slug: 'streets', shortLink: 'https://sp-survey.org/s/streets', platformLink: 'https://sp-survey.org/s/streets?PROLIFIC_PID={{%PROLIFIC_PID%}}', recruitmentPlatform: 'prolific' })]))
      .toEqual({ url: 'https://sp-survey.org/s/streets?PROLIFIC_PID={{%PROLIFIC_PID%}}', kind: 'platform', platform: 'prolific' });
  });

  it('there is none when nothing was set, the platform was switched off, or the short link was not saved', () => {
    expect(linkToCopyFromTools([])).toBe(null);
    expect(linkToCopyFromTools([{ name: 'survey_get_draft', status: 'done', result: { platformLink: 'x' } }])).toBe(null);
    expect(linkToCopyFromTools([recruit({ saved: true, recruitmentSaved: true, recruitment: null })])).toBe(null);
    expect(linkToCopyFromTools([link({ saved: false, taken: true })])).toBe(null);
    expect(linkToCopyFromTools([link({ saved: true, shortLinkSaved: true, slug: null, shortLink: null })])).toBe(null);
    expect(linkToCopyFromTools([{ name: 'survey_set_recruitment', status: 'error', result: { platformLink: prolific } }])).toBe(null);
  });
});


describe('the AI deletes files from the image library', () => {
  const gone = (result) => ({ name: 'survey_delete_media', status: 'done', result: { pageChanged: false, ...result } });

  it('says how many, and what follows from it', () => {
    expect(processHeadline([gone({ saved: true, librarySaved: true, filesDeleted: 12 })])).toBe('已从图片库删除 12 个文件 · 页面没有改动');
    expect(processHeadline([gone({ saved: true, librarySaved: true, filesDeleted: 1 })], { language: 'en' })).toBe('1 file deleted from the image library · page not changed');
    expect(processHeadline([gone({ saved: true, librarySaved: true, filesDeleted: 3, inPublished: 2, needsPublish: true })])).toBe('已从图片库删除 3 个文件 · 已发布的版本仍会显示，直到再次发布');
    expect(processHeadline([gone({ saved: true, librarySaved: true, filesDeleted: 18, surveyFoldersNowEmpty: ['streets'], inPublished: 2 })])).toBe('已从图片库删除 18 个文件 · 问卷要用的文件夹 streets 现在是空的');
  });

  it('nothing deleted is said as that', () => {
    expect(processHeadline([gone({ saved: false, nothingDeleted: true, nameMismatch: true, notFound: ['zz.jpg'] })])).toBe('没有删除：图片库里没有 zz.jpg');
    expect(processHeadline([gone({ saved: false, nothingDeleted: true, nameMismatch: true, ambiguous: [{ name: 'a.jpg' }] })])).toBe('没有删除：有文件名对不上');
    expect(processHeadline([gone({ saved: false, nothingDeleted: true, noMatch: true })], { language: 'en' })).toBe('Nothing deleted: no file matches');
    expect(processHeadline([gone({ saved: false, nothingDeleted: true, libraryChanged: true })])).toBe('没有删除：确认之后图片库变了');
    expect(processHeadline([gone({ saved: false, nothingDeleted: true, notFound: true, folder: 'nope' })])).toBe('没有删除：没有这个文件夹');
  });

  it('"keep them" on the question: said as that, not as a stop', () => {
    const asked = { name: 'survey_delete_media', status: 'unknown' };
    expect(processHeadline([asked], { stopped: true, declined: 'survey_delete_media' })).toBe('没有删除 · 图片库保持原样');
    expect(processHeadline([asked], { declined: 'survey_delete_media', language: 'en' })).toBe('Nothing deleted · the image library is as it was');
  });

  it('Studio shows the library without a reload after a deletion, and only then', () => {
    const event = (name, result) => ({ type: 'tool.result', run_id: 'r1', payload: { name, ok: true, result } });
    expect(studyChangedByRun([event('survey_delete_media', { saved: true, librarySaved: true, filesDeleted: 2 })], 'r1')).toBe(true);
    expect(studyChangedByRun([event('survey_delete_media', { saved: false, nothingDeleted: true })], 'r1')).toBe(false);
    expect(deletedMediaFromTools([gone({ filesDeleted: 2 }), { name: 'survey_organize_media', status: 'done', result: {} }])).toHaveLength(1);
  });
});

describe('the AI restores an earlier published version', () => {
  const step = (result) => ({ name: 'survey_restore_version', status: 'done', result });
  const check = { name: 'survey_get_draft', status: 'done', verification: true, result: { verified: true, pageCount: 1 } };

  it('says which version came back and what number it has now, not "survey made"', () => {
    const done = step({ restored: true, restoredVersion: 2, publishedVersion: 4, previousVersion: 3 });
    expect(processHeadline([done, check])).toBe('已恢复 v2，现在是第 4 版 · 参与者打开链接看到的就是这一版');
    expect(processHeadline([done, check], { language: 'en' })).toBe('Restored v2, now published as version 4 · participants who open the link get this version');
  });

  it('not restored is said with the reason', () => {
    expect(processHeadline([step({ restored: false, notRestored: 'no_such_version', askedVersion: 9, listed: true })])).toBe('没有恢复：没有第 9 版 · 问卷保持原样');
    expect(processHeadline([step({ restored: false, notRestored: 'too_old', askedVersion: 1, listed: true })])).toBe('没有恢复：第 1 版太旧，不能恢复 · 问卷保持原样');
    expect(processHeadline([step({ restored: false, notRestored: 'already_live', askedVersion: 3, listed: true })], { language: 'en' })).toBe('Nothing restored: version 3 is what participants get now · the study is as it was');
    expect(processHeadline([step({ restored: false, notRestored: 'study_changed', askedVersion: 2 })])).toBe('没有恢复：确认之后研究又改过 · 问卷保持原样');
    expect(processHeadline([step({ restored: false, notRestored: 'never_published', listed: true })])).toBe('没有恢复：还没有发布过 · 问卷保持原样');
  });

  it('only listing the versions is not reported as a restore', () => {
    const listed = step({ listed: true, restored: false, liveVersion: 3, versions: [] });
    expect(restoredVersionsFromTools([listed])).toHaveLength(0);
    expect(processHeadline([listed])).not.toMatch(/恢复/);
  });

  it('"not now" on the question: said as that, not as a stop', () => {
    const asked = { name: 'survey_restore_version', status: 'unknown' };
    expect(processHeadline([asked], { stopped: true, declined: 'survey_restore_version' })).toBe('没有恢复 · 问卷保持原样');
    expect(processHeadline([asked], { declined: 'survey_restore_version', language: 'en' })).toBe('Nothing restored · the study is as it was');
  });

  it('Studio reads the study again after a restore, and only then', () => {
    const event = (result) => ({ type: 'tool.result', run_id: 'r1', payload: { name: 'survey_restore_version', ok: true, result } });
    expect(studyChangedByRun([event({ restored: true, restoredVersion: 2, publishedVersion: 4 })], 'r1')).toBe(true);
    expect(studyChangedByRun([event({ listed: true, restored: false })], 'r1')).toBe(false);
    expect(studyChangedByRun([event({ restored: false, notRestored: 'too_old' })], 'r1')).toBe(false);
  });
});

describe('the AI tidies the image library', () => {
  const tidy = (result) => ({ name: 'survey_organize_media', status: 'done', result: { pageChanged: false, ...result } });

  it('one move, several moves, out of folders', () => {
    expect(processHeadline([tidy({ saved: true, librarySaved: true, moved: 12, toFolder: 'night' })])).toBe('已把 12 个文件移到文件夹 night · 页面没有改动');
    expect(processHeadline([tidy({ saved: true, librarySaved: true, moved: 1, toFolder: 'night' })], { language: 'en' })).toBe('1 file moved to folder night · page not changed');
    expect(processHeadline([tidy({ saved: true, librarySaved: true, moved: 3, toFolder: '/' })])).toBe('已把 3 个文件移出文件夹 · 页面没有改动');
    expect(processHeadline([tidy({ saved: true, librarySaved: true, moved: 5, toFolder: 'day' }), tidy({ saved: true, librarySaved: true, moved: 7, toFolder: 'night' })])).toBe('已移动 12 个文件 · 页面没有改动');
  });

  it('a folder added or removed, also next to a move', () => {
    expect(processHeadline([tidy({ saved: true, librarySaved: true, folderAdded: 'night' })])).toBe('已新建文件夹 night · 页面没有改动');
    expect(processHeadline([tidy({ saved: true, librarySaved: true, folderRemoved: 'old' })], { language: 'en' })).toBe('Empty folder old removed · page not changed');
    expect(processHeadline([tidy({ saved: true, librarySaved: true, folderAdded: 'night' }), tidy({ saved: true, librarySaved: true, moved: 4, toFolder: 'night' })])).toBe('已把 4 个文件移到文件夹 night · 已新建文件夹 night · 页面没有改动');
  });

  it('says when a folder the survey reads is left empty', () => {
    expect(processHeadline([tidy({ saved: true, librarySaved: true, moved: 8, toFolder: 'archive', surveyFoldersNowEmpty: ['streets'] })])).toBe('已把 8 个文件移到文件夹 archive · 问卷要用的文件夹 streets 现在是空的');
  });

  it('nothing done: why', () => {
    expect(processHeadline([tidy({ saved: false, nothingMoved: true, notFound: ['x.jpg'] })])).toBe('没有移动文件：图片库里没有 x.jpg');
    expect(processHeadline([tidy({ saved: false, nothingMoved: true, ambiguous: [{ name: 'a.jpg' }] })])).toBe('没有移动文件：有文件名对不上');
    expect(processHeadline([tidy({ saved: false, nothingMoved: true, noMatch: true })])).toBe('没有移动文件：没有符合的文件');
    expect(processHeadline([tidy({ saved: false, notEmpty: true, filesInside: 3 })])).toBe('没有删除文件夹：里面还有文件');
    expect(processHeadline([tidy({ saved: true, settingUnchanged: true })])).toBe('图片库本来就是这样，没有改动');
    // Only listed: the plain lines stay.
    expect(processHeadline([{ name: 'survey_organize_media', status: 'done', result: { saved: false, listed: true } }])).not.toMatch(/文件夹|图片库/);
    expect(libraryFromTools([{ name: 'survey_organize_media', status: 'done', result: { listed: true } }])).toEqual([]);
  });

  it('Studio reads the study again after a change of the library, so the Image library tab shows it', () => {
    const event = (name, result, run = 'r1') => ({ type: 'tool.result', run_id: run, payload: { name, ok: true, result } });
    expect(studyChangedByRun([event('survey_organize_media', { saved: true, librarySaved: true, moved: 2 })], 'r1')).toBe(true);
    expect(studyChangedByRun([event('survey_organize_media', { saved: false, nothingMoved: true })], 'r1')).toBe(false);
    expect(studyChangedByRun([event('survey_organize_media', { saved: false, listed: true })], 'r1')).toBe(false);
  });
});

describe('a copy of the study made by the AI', () => {
  // eslint-disable-next-line global-require
  const { copiedStudiesFromTools, studyCopyFromTools, studyCopiedByRun, processHeadline: headline } = require('./surveyAssistantUtils');
  const made = { name: 'survey_copy_study', status: 'done', result: { success: true, studyCopied: true, copy: { id: 'proj_new', name: '夜间散步（副本）' }, filesCopied: 3 } };
  const refused = { name: 'survey_copy_study', status: 'done', result: { success: true, studyCopied: false, notCopied: 'too_many_images', images: 812, limit: 500 } };

  it('the button opens the copy made last; a refusal gives no button', () => {
    expect(studyCopyFromTools([made])).toEqual({ id: 'proj_new', name: '夜间散步（副本）' });
    expect(studyCopyFromTools([refused])).toBeNull();
    expect(studyCopyFromTools([])).toBeNull();
    expect(copiedStudiesFromTools([made, refused])).toHaveLength(2);
  });

  it('the steps line says what was made, and that this study is unchanged', () => {
    expect(headline([made], { language: 'zh' })).toBe('已复制为新研究「夜间散步（副本）」 · 这个研究没有改动');
    expect(headline([made], { language: 'en' })).toBe('Copied as a new study: 夜间散步（副本） · this study is unchanged');
    expect(headline([{ ...made, result: { ...made.result, withoutImages: true } }], { language: 'zh' })).toBe('已复制为新研究「夜间散步（副本）」（不带图片） · 这个研究没有改动');
    expect(headline([refused], { language: 'zh' })).toBe('没有复制：图片有 812 个，一次带不了这么多 · 这个研究没有改动');
  });

  it('the list of studies is read again only after a copy was made in this run', () => {
    const event = (result, extra = {}) => ({ type: 'tool.result', run_id: 'r1', payload: { name: 'survey_copy_study', ok: true, result }, ...extra });
    expect(studyCopiedByRun([event(made.result)], 'r1')).toBe(true);
    expect(studyCopiedByRun([event(refused.result)], 'r1')).toBe(false);
    expect(studyCopiedByRun([event(made.result)], 'r2')).toBe(false);
    expect(studyCopiedByRun([{ type: 'tool.result', run_id: 'r1', payload: { name: 'survey_publish', ok: true, result: { studyCopied: true } } }], 'r1')).toBe(false);
  });
});

describe('the data download offered by the AI', () => {
  // eslint-disable-next-line global-require
  const { dataDownloadsFromTools, dataDownloadFromTools, processHeadline: headline } = require('./surveyAssistantUtils');
  const offered = { name: 'survey_download_data', status: 'done', result: { success: true, dataDownload: true, responses: 12, files: ['responses_wide.csv', 'responses_raw.json'] } };
  const uncounted = { name: 'survey_download_data', status: 'done', result: { success: true, dataDownload: true } };
  const nothing = { name: 'survey_download_data', status: 'done', result: { success: true, dataDownload: false, nothingToDownload: 'no_responses', responses: 0 } };

  it('the button is there only when a download was offered', () => {
    expect(dataDownloadFromTools([offered])).toEqual({ responses: 12 });
    expect(dataDownloadFromTools([uncounted])).toEqual({ responses: null });
    expect(dataDownloadFromTools([nothing])).toBeNull();
    expect(dataDownloadFromTools([])).toBeNull();
    expect(dataDownloadFromTools([{ ...offered, status: 'error' }])).toBeNull();
    expect(dataDownloadsFromTools([offered, nothing])).toHaveLength(2);
  });

  it('the steps line says how many responses, and that nothing was changed', () => {
    expect(headline([offered], { language: 'zh' })).toBe('数据可以下载了：12 份回答 · 没有改动任何东西');
    expect(headline([offered], { language: 'en' })).toBe('The data is ready to download: 12 response(s) · nothing was changed');
    expect(headline([uncounted], { language: 'zh' })).toBe('数据可以下载了 · 没有改动任何东西');
    expect(headline([nothing], { language: 'zh' })).toBe('还没有可下载的数据：还没有回答 · 没有改动任何东西');
    // Reading the results first does not change the line.
    expect(headline([{ name: 'survey_results_summary', status: 'done', result: { success: true } }, offered], { language: 'zh' })).toBe('数据可以下载了：12 份回答 · 没有改动任何东西');
  });
});

test('a page the check refused shows what the check found, not the shape of the call', () => {
  const text = formatToolDiagnostics({
    code: 'SP_SCHEME_PAGE_PROBLEMS',
    receivedShape: { operationsType: 'missing', rootType: 'object' },
    problems: ['The page is cut off.'],
  });
  expect(text).toBe('- The page is cut off.');
  expect(text).not.toMatch(/operationsType/);
});

test('the page inside an undo snapshot is read from its "after" survey', () => {
  const { pageOfSignature } = require('./surveyAssistantUtils');
  expect(pageOfSignature(JSON.stringify({ pages: [], spSite: { html: '<p>a</p>' } }))).toBe('<p>a</p>');
  expect(pageOfSignature(JSON.stringify({ pages: [] }))).toBe('');
  expect(pageOfSignature('not json')).toBe('');
  expect(pageOfSignature(undefined)).toBe('');
});
