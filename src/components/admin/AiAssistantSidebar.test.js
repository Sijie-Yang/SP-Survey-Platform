import React, { useState } from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { RegionProvider } from '../../contexts/RegionContext';
import AiAssistantSidebar from './AiAssistantSidebar';
import {
  AI_SIDEBAR_ID,
  AI_SIDEBAR_WIDTH,
  PROJECT_SIDEBAR_WIDTH,
  exclusiveSidebarOpen,
  workspaceChromeWidths,
} from '../../hooks/surveyAssistantUtils';

jest.mock('react-router-dom', () => ({
  useNavigate: () => jest.fn(),
}), { virtual: true });

jest.mock('../../lib/agentApi', () => ({
  listMcpConnections: () => Promise.resolve({ connections: [] }),
}));

jest.mock('./ModelsSettings', () => function ModelsSettingsMock() {
  return <div>Models settings</div>;
});

function assistantFixture(overrides = {}) {
  return {
    messages: [],
    userMessage: '',
    isLoading: false,
    loadingStatus: '',
    apiKeyValid: true,
    openaiApiKey: '',
    credentialHint: 'openai',
    isPlatformMode: false,
    contextEnabled: true,
    multiAgentReviewEnabled: false,
    reviewMode: '1v1',
    maxReviewRounds: 3,
    recommendations: [],
    currentProject: { id: 'p1', name: 'Park Study' },
    conversationHistoryRef: { current: null },
    workingMemoryRef: { current: null },
    sessionLearningRef: { current: null },
    setUserMessage: jest.fn(),
    handleSendMessage: jest.fn(),
    setOpenaiApiKey: jest.fn(),
    handleValidateApiKey: jest.fn(),
    setContextEnabled: jest.fn(),
    setMultiAgentReviewEnabled: jest.fn(),
    setReviewMode: jest.fn(),
    setMaxReviewRounds: jest.fn(),
    handleClearHistory: jest.fn(),
    handleDownloadHistory: jest.fn(),
    setCustomPrompts: jest.fn(),
    applyCredentialStatus: jest.fn(),
    chatEndRef: { current: null },
    aiUndoAvailable: false,
    handleRevertAiChange: jest.fn(),
    modelOptions: [{ value: 'openai::gpt-4o', label: 'OpenAI / GPT-4o' }],
    selectedRoute: 'openai::gpt-4o',
    selectedEffort: '',
    assistantMode: 'agent',
    effortOptions: [],
    handleAssistantRouteChange: jest.fn(),
    handleAssistantEffortChange: jest.fn(),
    setAssistantMode: jest.fn(),
    handleAssistantModeChange: jest.fn(),
    routeUnavailable: '',
    blockReason: '',
    ...overrides,
  };
}

function renderSidebar(props = {}) {
  const assistant = props.assistant || assistantFixture();
  return render(
    <RegionProvider>
      <ThemeProvider theme={createTheme()}>
        <AiAssistantSidebar
          open
          onClose={jest.fn()}
          assistant={assistant}
          onOpenSilicon={jest.fn()}
          variant={props.variant || 'persistent'}
        />
      </ThemeProvider>
    </RegionProvider>,
  );
}

describe('AiAssistantSidebar', () => {
  beforeAll(() => {
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = function scrollIntoView() {};
    }
  });

  test('renders a persistent right drawer with a fixed composer', () => {
    renderSidebar({ variant: 'persistent' });
    const drawer = document.getElementById(AI_SIDEBAR_ID);
    expect(drawer).toBeTruthy();
    expect(screen.getByRole('textbox')).toBeInTheDocument();
    expect(screen.getByLabelText('Assistant settings')).toBeInTheDocument();
    expect(screen.getAllByText('Park Study').length).toBeGreaterThan(0);
  });

  test('uses a temporary overlay variant on mobile', () => {
    renderSidebar({ variant: 'temporary' });
    const drawer = document.getElementById(AI_SIDEBAR_ID);
    expect(drawer).toBeTruthy();
    expect(screen.getByRole('textbox')).toBeInTheDocument();
  });

  test('selects an explicit hosted assistant mode', async () => {
    const setAssistantMode = jest.fn();
    renderSidebar({
      assistant: assistantFixture({
        isPlatformMode: true,
        assistantMode: 'agent',
        handleAssistantModeChange: setAssistantMode,
      }),
    });

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Assistant mode' }));
    // Two modes only: SP-Scheme and Classic.
    expect(await screen.findAllByRole('option')).toHaveLength(2);
    fireEvent.click(screen.getByRole('option', { name: 'SP-Scheme' }));
    expect(setAssistantMode).toHaveBeenCalledWith('spscheme');
  });

  test('says nothing about setting up a model while the models are still being read', () => {
    const noModelYet = { isPlatformMode: true, apiKeyValid: false, modelOptions: [], selectedRoute: '' };
    const { unmount } = renderSidebar({ assistant: assistantFixture({ ...noModelYet, credentialsChecked: false }) });
    expect(screen.queryByTestId('ai-configure-model')).not.toBeInTheDocument();
    expect(screen.queryByText(/connect an API key/)).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Tell the AI what to make or change/)).toBeInTheDocument();
    unmount();

    // Read, and this account really has none: now the panel says what to do.
    renderSidebar({ assistant: assistantFixture({ ...noModelYet, credentialsChecked: true }) });
    expect(screen.getByTestId('ai-configure-model')).toBeInTheDocument();
    expect(screen.getByText(/connect an API key/)).toBeInTheDocument();
  });

  test('disables sending when no project is selected', () => {
    renderSidebar({
      assistant: assistantFixture({
        currentProject: null,
        blockReason: 'no-project',
        apiKeyValid: true,
      }),
    });
    expect(screen.getByText('Select a project first to send messages.')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toBeDisabled();
  });

  test('shows approval target and parameter summary', () => {
    renderSidebar({
      assistant: assistantFixture({
        pendingApproval: {
          tool_name: 'survey_delete_project',
          risk: 'delete',
          arguments_preview: { projectId: 'proj_1', confirm: true, versionLabel: 'v3' },
        },
      }),
    });
    expect(screen.getByText(/survey_delete_project/)).toBeInTheDocument();
    expect(screen.getByText(/Risk: delete/)).toBeInTheDocument();
    expect(screen.getByText(/Project: proj_1/)).toBeInTheDocument();
    expect(screen.getByText(/versionLabel=v3/)).toBeInTheDocument();
  });

  test('a request to publish is asked in plain words, with Publish and Not now', () => {
    const onDecision = jest.fn();
    renderSidebar({
      assistant: assistantFixture({
        handleApprovalDecision: onDecision,
        pendingApproval: { id: 'a1', tool_name: 'survey_publish', risk: 'publish', arguments_preview: {} },
      }),
    });
    const box = screen.getByTestId('ai-approve-publish');
    expect(box).toHaveTextContent('Publish this study now?');
    expect(box).toHaveTextContent('later changes reach them only after publishing again');
    expect(box).not.toHaveTextContent('survey_publish');
    expect(box).not.toHaveTextContent('Risk');
    expect(screen.queryByTestId('ai-approve-publish-walk')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(onDecision).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onDecision).toHaveBeenCalledWith(false);
  });

  test('a request to delete images lists the files in plain words, with Delete and Keep them', () => {
    const onDecision = jest.fn();
    renderSidebar({
      assistant: assistantFixture({
        handleApprovalDecision: onDecision,
        pendingApproval: {
          id: 'a2',
          tool_name: 'survey_delete_media',
          risk: 'delete',
          arguments_preview: {
            kind: 'delete_media',
            count: 32,
            names: ['night/n01.jpg', 'night/n02.jpg'],
            more: 30,
            inPublished: 2,
            surveyFoldersEmptied: ['night'],
            fingerprint: '32-abc',
          },
        },
      }),
    });
    const box = screen.getByTestId('ai-approve-delete-media');
    expect(box).toHaveTextContent('Delete these 32 files from the image library?');
    expect(screen.getByTestId('ai-approve-delete-media-files')).toHaveTextContent('night/n01.jpg');
    expect(screen.getByTestId('ai-approve-delete-media-files')).toHaveTextContent('… and 30 more');
    expect(box).toHaveTextContent('2 of them are in the published version');
    expect(screen.getByTestId('ai-approve-delete-media-emptied')).toHaveTextContent('folder night, which will be empty');
    expect(box).toHaveTextContent('This cannot be undone.');
    expect(box).not.toHaveTextContent('survey_delete_media');
    expect(box).not.toHaveTextContent('Risk');
    expect(box).not.toHaveTextContent('32-abc');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onDecision).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Keep them' }));
    expect(onDecision).toHaveBeenCalledWith(false);
  });

  test('one file to delete is asked about as one', () => {
    renderSidebar({
      assistant: assistantFixture({
        pendingApproval: { id: 'a3', toolName: 'survey_delete_media', risk: 'delete', argumentsPreview: { kind: 'delete_media', count: 1, names: ['a.jpg'], fingerprint: '1-x' } },
      }),
    });
    const box = screen.getByTestId('ai-approve-delete-media');
    expect(box).toHaveTextContent('Delete this file from the image library?');
    expect(box).toHaveTextContent('a.jpg');
    expect(box).not.toHaveTextContent('published version');
  });

  test('a request to restore a version says which version and what happens, with Restore and Not now', () => {
    const onDecision = jest.fn();
    const first = renderSidebar({
      assistant: assistantFixture({
        handleApprovalDecision: onDecision,
        // The shape the server sends: tool_name + arguments_preview.
        pendingApproval: { id: 'r1', tool_name: 'survey_restore_version', risk: 'publish', arguments_preview: { kind: 'restore_version', version: 2, publishedAt: '2026-12-18T10:20:00.000Z', liveVersion: 3, newVersion: 4, unpublishedChanges: true, fingerprint: 'v2|live3|x' } },
      }),
    });
    const box = screen.getByTestId('ai-approve-restore-version');
    expect(box).toHaveTextContent('Restore v2?');
    expect(box).toHaveTextContent('Published Dec 18, 2026');
    expect(box).toHaveTextContent('v2 is published again as a new version (v4). New participants get it right away.');
    expect(screen.getByTestId('ai-approve-restore-version-draft')).toHaveTextContent('including the changes you have not published');
    expect(box).toHaveTextContent('Responses you have received and the other versions stay.');
    // Not the publish box, and no raw tool name.
    expect(screen.queryByTestId('ai-approve-publish')).toBeNull();
    expect(box).not.toHaveTextContent('survey_restore_version');
    fireEvent.click(screen.getByTestId('ai-approve-restore-version-no'));
    expect(onDecision).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByTestId('ai-approve-restore-version-yes'));
    expect(onDecision).toHaveBeenLastCalledWith(true);
    first.unmount();
    renderSidebar({
      assistant: assistantFixture({
        pendingApproval: { id: 'r2', toolName: 'survey_restore_version', risk: 'publish', argumentsPreview: { kind: 'restore_version', version: 1, liveVersion: 2, newVersion: 3, unpublishedChanges: false, fingerprint: 'f' } },
      }),
    });
    expect(screen.getByTestId('ai-approve-restore-version-draft')).not.toHaveTextContent('not published');
    expect(screen.getByTestId('ai-approve-restore-version')).not.toHaveTextContent('Published ');
  });

  test('the publish question says so when the walk-through has not passed', () => {
    renderSidebar({
      assistant: assistantFixture({
        pendingApproval: { id: 'a1', tool_name: 'survey_publish', risk: 'publish', arguments_preview: { walk: 'stuck' } },
      }),
    });
    expect(screen.getByTestId('ai-approve-publish-walk')).toHaveTextContent('The automatic walk-through did not pass');
  });

  test('"not now" on the publish question: the steps say it was not published, with no tick and no "working"', () => {
    renderSidebar({
      assistant: assistantFixture({
        messages: [
          { id: 'u1', role: 'user', content: 'go live' },
          // As the server keeps it: the publish call never ran, and the run's last word names it.
          { id: 'a1', role: 'assistant', content: '', tools: [{ id: 'p1', name: 'survey_publish', status: 'unknown' }], metadata: { declined: 'survey_publish' } },
        ],
      }),
    });
    const steps = screen.getByTestId('ai-msg-steps');
    expect(steps).toHaveTextContent('Not published · nothing was changed');
    expect(steps).not.toHaveTextContent('✓');
    expect(steps).not.toHaveTextContent('Working');
  });

  test('"Undo this change" is offered on the card of the change it takes back, not on older cards', () => {
    const onRevert = jest.fn();
    const changed = (id, runId) => ({
      id,
      role: 'assistant',
      content: 'Done.',
      runId,
      tools: [{ id: `${id}-t`, name: 'survey_apply_operations', status: 'done', result: { saved: true, summary: 'applied 1 operation(s)' } }],
    });
    const messages = [
      { id: 'u1', role: 'user', content: 'Change the title' },
      changed('a1', 'run-1'),
      { id: 'u2', role: 'user', content: 'Now the description' },
      changed('a2', 'run-2'),
    ];
    const { unmount } = renderSidebar({
      assistant: assistantFixture({ messages, aiUndoAvailable: true, aiUndoRunId: 'run-2', handleRevertAiChange: onRevert }),
    });
    expect(screen.getAllByRole('button', { name: 'Show changes' })).toHaveLength(2);
    const buttons = screen.getAllByTestId('ai-undo-this-change');
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(onRevert).toHaveBeenCalledWith('run-2');
    unmount();
    // The run is not known (an undo kept from before a reload): the latest card offers it.
    const second = renderSidebar({ assistant: assistantFixture({ messages, aiUndoAvailable: true, handleRevertAiChange: onRevert }) });
    fireEvent.click(screen.getByTestId('ai-undo-this-change'));
    expect(onRevert).toHaveBeenLastCalledWith('run-2');
    second.unmount();
    // Nothing to undo: no card offers it.
    renderSidebar({ assistant: assistantFixture({ messages, aiUndoAvailable: false, aiUndoRunId: null }) });
    expect(screen.queryByTestId('ai-undo-this-change')).toBeNull();
  });

  test('"Undo this change" is there for a conversation read back from the server, whose replies carry no run id', () => {
    // The shape seen on production on 2026-12-18: the request holds the run id in its metadata, the
    // reply holds none. After #198 the button was on no card at all.
    const onRevert = jest.fn();
    const reply = (id) => ({
      id,
      role: 'assistant',
      content: 'Done.',
      metadata: { recovered: true },
      tools: [{ id: `${id}-t`, name: 'survey_apply_operations', status: 'done', result: { saved: true, summary: 'applied 1 operation(s)' } }],
    });
    const messages = [
      { id: 'u1', role: 'user', content: 'Change the title', metadata: { runId: 'run-1', recovered: true } },
      reply('a1'),
      { id: 'u2', role: 'user', content: 'Now the description', metadata: { runId: 'run-2', recovered: true } },
      reply('a2'),
    ];
    const first = renderSidebar({
      assistant: assistantFixture({ messages, aiUndoAvailable: true, aiUndoRunId: 'run-2', handleRevertAiChange: onRevert }),
    });
    expect(screen.getAllByRole('button', { name: 'Show changes' })).toHaveLength(2);
    expect(screen.getAllByTestId('ai-undo-this-change')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('ai-undo-this-change'));
    expect(onRevert).toHaveBeenCalledWith('run-2');
    first.unmount();
    // No run id anywhere (an older conversation): the latest card with a change offers it.
    const bare = messages.map((item) => ({ ...item, metadata: { recovered: true } }));
    const second = renderSidebar({
      assistant: assistantFixture({ messages: bare, aiUndoAvailable: true, aiUndoRunId: 'run-2', handleRevertAiChange: onRevert }),
    });
    expect(screen.getAllByTestId('ai-undo-this-change')).toHaveLength(1);
    second.unmount();
    // The undo belongs to a run that has no card here: no card offers it.
    renderSidebar({
      assistant: assistantFixture({ messages, aiUndoAvailable: true, aiUndoRunId: 'run-9', handleRevertAiChange: onRevert }),
    });
    expect(screen.queryByTestId('ai-undo-this-change')).toBeNull();
  });

  test('shows live tool steps instead of only a spinner', () => {
    renderSidebar({
      assistant: assistantFixture({
        isLoading: true,
        loadingStatus: 'Using survey_apply_operations…',
        messages: [
          { id: 'u1', role: 'user', content: 'Generate a street-safety survey' },
          {
            id: 'a1',
            role: 'assistant',
            content: '',
            tools: [
              { id: '1', name: 'survey_get_draft', status: 'done', result: 'Draft loaded' },
              { id: '2', name: 'survey_apply_operations', status: 'running' },
            ],
          },
        ],
      }),
    });
    expect(screen.getByText('Read the survey')).toBeInTheDocument();
    expect(screen.getByText('Change the survey')).toBeInTheDocument();
    expect(screen.getByText('running')).toBeInTheDocument();
    expect(screen.getByText('Changing the survey…')).toBeInTheDocument();
  });

  test('keeps composer at the bottom of the sidebar', () => {
    renderSidebar();
    const input = screen.getByRole('textbox');
    const composer = input.closest('div');
    expect(composer).toBeTruthy();
    const sidebar = document.getElementById(AI_SIDEBAR_ID);
    expect(sidebar.contains(input)).toBe(true);
  });

  test('uses three simple settings sections and points multi-agent review to Review mode', async () => {
    renderSidebar({ assistant: assistantFixture({ isPlatformMode: true }) });
    fireEvent.click(screen.getByLabelText('Assistant settings'));

    expect(await screen.findByRole('tab', { name: 'Models' })).toBeInTheDocument();
    expect(await screen.findByText('Models settings')).toBeInTheDocument();
    expect(await screen.findByText('Not connected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Context' }));
    expect(screen.getByText(/continuity is handled automatically/i)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Advanced' }));

    expect(screen.getByText('Multi-agent review')).toBeInTheDocument();
    expect(screen.getByText(/Set your defaults here/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Advanced: Agents')).not.toBeInTheDocument());
  });
});

function LayoutHarness() {
  const [isDesktop] = useState(false);
  const [projectOpen, setProjectOpen] = useState(true);
  const [aiOpen, setAiOpen] = useState(false);
  const widths = workspaceChromeWidths({ projectOpen, aiOpen, isDesktop });

  return (
    <div>
      <button
        type="button"
        aria-expanded={aiOpen}
        aria-controls={AI_SIDEBAR_ID}
        onClick={() => {
          const next = !aiOpen;
          setAiOpen(next);
          if (next) setProjectOpen(exclusiveSidebarOpen({ isDesktop, otherIsOpen: projectOpen }).otherOpen);
        }}
      >
        Toggle AI
      </button>
      <button
        type="button"
        onClick={() => {
          const next = !projectOpen;
          setProjectOpen(next);
          if (next) setAiOpen(exclusiveSidebarOpen({ isDesktop, otherIsOpen: aiOpen }).otherOpen);
        }}
      >
        Toggle Projects
      </button>
      <div data-testid="left-width">{widths.left}</div>
      <div data-testid="right-width">{widths.right}</div>
      <div data-testid="project-open">{String(projectOpen)}</div>
      <div data-testid="ai-open">{String(aiOpen)}</div>
    </div>
  );
}

describe('admin dual-sidebar layout', () => {
  test('mobile AI toggle closes Projects and does not reserve right margin', () => {
    render(<LayoutHarness />);
    fireEvent.click(screen.getByText('Toggle AI'));
    expect(screen.getByTestId('ai-open')).toHaveTextContent('true');
    expect(screen.getByTestId('project-open')).toHaveTextContent('false');
    expect(screen.getByTestId('right-width')).toHaveTextContent('0');
    expect(screen.getByTestId('left-width')).toHaveTextContent('0');

    fireEvent.click(screen.getByText('Toggle Projects'));
    expect(screen.getByTestId('project-open')).toHaveTextContent('true');
    expect(screen.getByTestId('ai-open')).toHaveTextContent('false');
    expect(screen.getByTestId('left-width')).toHaveTextContent(String(PROJECT_SIDEBAR_WIDTH));
  });

  test('desktop can keep both sidebars and reserve both widths', () => {
    const widths = workspaceChromeWidths({ projectOpen: true, aiOpen: true, isDesktop: true });
    expect(widths.left).toBe(PROJECT_SIDEBAR_WIDTH);
    expect(widths.right).toBe(AI_SIDEBAR_WIDTH);
  });
});
