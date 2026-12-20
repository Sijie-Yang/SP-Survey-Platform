import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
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

describe('comments in the Studio assistant', () => {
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

  test('open comments show who, what and where; "Ask AI" sends it pointing at the same thing and closes it', async () => {
    mockAssistant.comments = [{ id: 'c1', text: 'Title too long', author: { id: 'lin', name: 'Lin' }, targets: [{ kind: 'heading', text: 'Street safety' }] }];
    renderIt();
    const row = screen.getByTestId('studio-comment');
    expect(row.textContent).toMatch(/Lin/);
    expect(row.textContent).toMatch(/Title too long/);
    expect(row.textContent).toMatch(/Street safety/);
    fireEvent.click(screen.getByTestId('studio-comment-ai'));
    expect(mockAssistant.handleResolveComment).toHaveBeenCalledWith('c1', 'ai');
    await screen.findByTestId('studio-comments');
    const sent = mockAssistant.handleSendMessage.mock.calls[0][0];
    expect(sent.message).toMatch(/^Title too long/);
    expect(sent.message).toMatch(/Street safety/);
    expect(sent.keepTyped).toBe(true);
  });

  test('"Resolve" closes it without the AI', () => {
    mockAssistant.comments = [{ id: 'c1', text: 'Fine now', targets: [] }];
    renderIt();
    fireEvent.click(screen.getByTestId('studio-comment-resolve'));
    expect(mockAssistant.handleResolveComment).toHaveBeenCalledWith('c1', 'resolved');
    expect(mockAssistant.handleSendMessage).not.toHaveBeenCalled();
  });

  test('with something pointed at and words typed, the words can be left as a comment', async () => {
    mockAssistant.userMessage = 'Make this bigger';
    const onPointedChange = jest.fn();
    const pointed = [{ kind: 'button', text: 'Next' }];
    renderIt({ pointed, onPointedChange });
    fireEvent.click(screen.getByTestId('studio-leave-comment'));
    await screen.findByTestId('studio-pointed');
    expect(mockAssistant.handleAddComment).toHaveBeenCalledWith('Make this bigger', pointed);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockAssistant.setUserMessage).toHaveBeenCalledWith('');
    expect(onPointedChange).toHaveBeenCalledWith([]);
  });

  test('nothing typed: no comment can be left', () => {
    renderIt({ pointed: [{ kind: 'button', text: 'Next' }] });
    expect(screen.getByTestId('studio-leave-comment').disabled).toBe(true);
  });
});
