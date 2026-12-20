import React from 'react';
import { render, screen } from '@testing-library/react';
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
    expect(mockAssistant.handleAddComment).toHaveBeenCalledWith('Bigger', [{ kind: 'button', text: 'Next' }]);
    commentsApi.current.resolve('c1');
    expect(mockAssistant.handleResolveComment).toHaveBeenCalledWith('c1', 'resolved');
    await commentsApi.current.handToAi(mockAssistant.comments[0]);
    expect(mockAssistant.handleResolveComment).toHaveBeenCalledWith('c1', 'ai');
    const sent = mockAssistant.handleSendMessage.mock.calls[0][0];
    expect(sent.message).toMatch(/^Title too long/);
    expect(sent.message).toMatch(/Street safety/);
    expect(sent.keepTyped).toBe(true);
  });
});
