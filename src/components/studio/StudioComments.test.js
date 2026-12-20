import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import StudioComments from './StudioComments';
import { RegionProvider } from '../../contexts/RegionContext';

function renderIt(props = {}) {
  return render(
    <RegionProvider>
      <StudioComments {...props} />
    </RegionProvider>,
  );
}

const api = () => ({ current: { add: jest.fn(async () => ({ success: true })), resolve: jest.fn(), handToAi: jest.fn() } });

describe('Studio comments panel', () => {
  test('the header button shows the number; the panel lists who, what and where', () => {
    const comments = [{ id: 'c1', text: 'Title too long', author: { name: 'Lin' }, targets: [{ kind: 'heading', text: 'Street safety' }] }];
    renderIt({ comments, api: api() });
    expect(screen.getByTestId('studio-comments-button').textContent).toMatch(/1/);
    fireEvent.click(screen.getByTestId('studio-comments-button'));
    const row = screen.getByTestId('studio-comment');
    expect(row.textContent).toMatch(/Lin/);
    expect(row.textContent).toMatch(/Title too long/);
    expect(row.textContent).toMatch(/Street safety/);
  });

  test('"Ask AI to fix" hands it to the AI and tells the study screen; "Resolve" only closes it', () => {
    const a = api();
    const onAskedAi = jest.fn();
    const comments = [{ id: 'c1', text: 'x', targets: [] }];
    renderIt({ comments, api: a, onAskedAi });
    fireEvent.click(screen.getByTestId('studio-comments-button'));
    fireEvent.click(screen.getByTestId('studio-comment-resolve'));
    expect(a.current.resolve).toHaveBeenCalledWith('c1');
    expect(a.current.handToAi).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('studio-comment-ai'));
    expect(a.current.handToAi).toHaveBeenCalledWith(comments[0]);
    expect(onAskedAi).toHaveBeenCalled();
  });

  test('no comments: the panel says how to leave one', () => {
    renderIt({ comments: [], api: api() });
    fireEvent.click(screen.getByTestId('studio-comments-button'));
    expect(screen.getByTestId('studio-comments-empty')).toBeTruthy();
  });

  test('a place picked on the page opens a box; the words are posted pointing at it', async () => {
    const a = api();
    const onPickedDone = jest.fn();
    const picked = { kind: 'button', text: 'Next' };
    renderIt({ comments: [], api: a, picked, onPickedDone });
    expect(screen.getByTestId('studio-comment-where').textContent).toMatch(/Next/);
    const save = screen.getByTestId('studio-comment-save');
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByTestId('studio-comment-text'), { target: { value: 'Make it bigger' } });
    fireEvent.click(save);
    await waitFor(() => expect(onPickedDone).toHaveBeenCalled());
    expect(a.current.add).toHaveBeenCalledWith('Make it bigger', [picked]);
  });
});
