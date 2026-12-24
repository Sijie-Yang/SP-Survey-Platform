import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import StudioAssistant from './StudioAssistant';
import { RegionProvider } from '../../contexts/RegionContext';

const mockAssistant = {};
jest.mock('../../hooks/useSurveyAssistant', () => ({
  __esModule: true,
  default: () => mockAssistant,
  chatPropsFromAssistant: () => ({}),
}));
// The chat itself is not under test: it shows what it is given above the message box.
jest.mock('../admin/ChatAssistant', () => ({
  __esModule: true,
  default: ({ composerTop }) => <div data-testid="chat">{composerTop}</div>,
}));

function renderIt(props = {}) {
  return render(
    <RegionProvider>
      <StudioAssistant project={{ id: 'p1', name: 'Study' }} config={{}} bare {...props} />
    </RegionProvider>,
  );
}

describe('comments kept by the Studio assistant (shown elsewhere)', () => {
  beforeEach(() => {
    Object.assign(mockAssistant, {
      userMessage: '',
      comments: [],
      setUserMessage: jest.fn(),
      handleSendMessage: jest.fn(async () => ({ success: true })),
      handleAddComment: jest.fn(async () => ({ success: true })),
      handleResolveComment: jest.fn(async () => ({ success: true })),
    });
  });

  test('comments are not shown in the chat, and no "leave a comment" next to the pointed labels', () => {
    mockAssistant.comments = [{ id: 'c1', text: 'Title too long', targets: [] }];
    renderIt({ pointed: [{ kind: 'button', text: 'Next' }] });
    expect(screen.queryByTestId('studio-comment')).toBeNull();
    expect(screen.queryByTestId('studio-leave-comment')).toBeNull();
    expect(screen.getByTestId('studio-pointed')).toBeTruthy();
  });

  test('hands the comments and what to do with them to the study screen', async () => {
    mockAssistant.comments = [{ id: 'c1', text: 'Title too long', author: { name: 'Lin' }, targets: [{ kind: 'heading', text: 'Street safety' }] }];
    const onCommentsChange = jest.fn();
    const commentsApi = { current: null };
    renderIt({ onCommentsChange, commentsApi });
    expect(onCommentsChange).toHaveBeenCalledWith(mockAssistant.comments);
    await commentsApi.current.add('Bigger', [{ kind: 'button', text: 'Next' }]);
    expect(mockAssistant.handleAddComment).toHaveBeenCalledWith('Bigger', [{ kind: 'button', text: 'Next' }], undefined);
    commentsApi.current.resolve('c1');
    expect(mockAssistant.handleResolveComment).toHaveBeenCalledWith('c1', 'resolved');
    await commentsApi.current.handToAi(mockAssistant.comments[0]);
    expect(mockAssistant.handleResolveComment).toHaveBeenCalledWith('c1', 'ai');
    const sent = mockAssistant.handleSendMessage.mock.calls[0][0];
    expect(sent.message).toMatch(/^Title too long/);
    expect(sent.message).toMatch(/Street safety/);
    expect(sent.keepTyped).toBe(true);
  });
  test('hands all comments over in one message, and closes only those the platform saw changed in the page\'s code', async () => {
    const start = { kind: 'button', text: 'Start' };
    const title = { kind: 'heading', text: 'Street safety' };
    mockAssistant.comments = [
      { id: 'c1', text: 'Say Begin', targets: [start] },
      { id: 'c2', text: 'Shorter', targets: [title] },
      { id: 'c3', text: 'All in Chinese', kind: 'general', targets: [] },
    ];
    mockAssistant.messages = [];
    mockAssistant.isLoading = false;
    const commentsApi = { current: null };
    const onNotesState = jest.fn();
    const view = renderIt({ commentsApi, onNotesState });
    await act(async () => { await commentsApi.current.handAllToAi(mockAssistant.comments); });
    expect(mockAssistant.handleSendMessage).toHaveBeenCalledTimes(1);
    const sent = mockAssistant.handleSendMessage.mock.calls[0][0];
    expect(sent.message.split('\n').slice(1, 4)).toEqual([expect.stringMatching(/^① .*Say Begin$/), expect.stringMatching(/^② .*Shorter$/), expect.stringMatching(/^· .*All in Chinese$/)]);
    expect(sent.keepTyped).toBe(true);
    // Nothing is closed before the run has ended.
    expect(mockAssistant.handleResolveComment).not.toHaveBeenCalled();
    const again = () => view.rerender(<RegionProvider><StudioAssistant project={{ id: 'p1', name: 'Study' }} config={{}} bare commentsApi={commentsApi} onNotesState={onNotesState} /></RegionProvider>);
    mockAssistant.isLoading = true;
    mockAssistant.messages = [{ role: 'user', content: sent.message }];
    again();
    mockAssistant.isLoading = false;
    mockAssistant.messages = [...mockAssistant.messages, { role: 'assistant', content: 'Done', tools: [{ name: 'sp_scheme_write_page', result: { changed: 'page_changed', pointed: [{ n: 1, located: true, changed: true }, { n: 2, located: true, changed: false }] } }] }];
    again();
    await waitFor(() => expect(mockAssistant.handleResolveComment).toHaveBeenCalledTimes(2));
    expect(mockAssistant.handleResolveComment.mock.calls).toEqual([['c1', 'ai'], ['c3', 'ai']]);
    const last = onNotesState.mock.calls[onNotesState.mock.calls.length - 1][0];
    expect(last.busy).toBe(false);
    expect(last.lastRound.items.map((item) => [item.id, item.result])).toEqual([['c1', 'changed'], ['c2', 'unchanged'], ['c3', 'handed']]);
  });
});
