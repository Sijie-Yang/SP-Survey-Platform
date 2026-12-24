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

const api = () => ({ current: { add: jest.fn(async () => ({ success: true })), resolve: jest.fn(), handToAi: jest.fn(), handAllToAi: jest.fn() } });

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
    expect(a.current.add).toHaveBeenCalledWith('Make it bigger', [picked], { kind: 'thing', where: null });
  });
  test('comments stand under their screen, numbered when they point at something; pressing one opens its screen', () => {
    const where = { screenId: 'rate', title: 'Rate', round: 4, rounds: 20 };
    const comments = [
      { id: 'c1', text: 'Too small', kind: 'thing', targets: [{ kind: 'image', text: '', file: 'a.jpg' }], where },
      { id: 'c2', text: 'Too many steps', kind: 'screen', targets: [], where: { ...where, round: 0 } },
      { id: 'c3', text: 'Round buttons', kind: 'general', targets: [] },
    ];
    const onGoTo = jest.fn();
    renderIt({ comments, api: api(), screens: [{ id: 'intro', title: 'Intro', rounds: 1 }, { id: 'rate', title: 'Rate', rounds: 20 }], onGoTo });
    fireEvent.click(screen.getByTestId('studio-comments-button'));
    const groups = screen.getAllByTestId('studio-comments-group');
    expect(groups.map((g) => g.textContent.replace(/Someone.*/, ''))).toEqual(['Screen 2: Rate', 'The whole study']);
    expect(screen.getAllByTestId('studio-comment-number').map((n) => n.textContent)).toEqual(['1']);
    const rows = screen.getAllByTestId('studio-comment');
    expect(rows[0].textContent).toMatch(/Too many steps/); // round 1 before round 5
    expect(rows[1].textContent).toMatch(/round 5/);
    fireEvent.click(screen.getAllByTestId('studio-comment-body')[1]);
    expect(onGoTo).toHaveBeenCalledWith(where);
  });

  test('one button hands every comment to the AI; not while the AI is at work; the last round shows what became of each', () => {
    const a = api();
    const comments = [{ id: 'c1', text: 'x', targets: [{ kind: 'button', text: 'Next' }] }, { id: 'c2', text: 'y', kind: 'general', targets: [] }];
    const { rerender } = renderIt({ comments, api: a, busy: true });
    fireEvent.click(screen.getByTestId('studio-comments-button'));
    expect(screen.getByTestId('studio-comments-all').disabled).toBe(true);
    expect(screen.getByTestId('studio-comments-all-note').textContent).toMatch(/at work/);
    rerender(<RegionProvider><StudioComments comments={comments} api={a} /></RegionProvider>);
    expect(screen.getByTestId('studio-comments-all').textContent).toMatch(/Hand all 2 to the AI/);
    fireEvent.click(screen.getByTestId('studio-comments-all'));
    expect(a.current.handAllToAi).toHaveBeenCalledWith(comments);
    const lastRound = { items: [{ id: 'c1', text: 'x', result: 'changed', done: true }, { id: 'c9', text: 'z', result: 'unchanged', done: false }], left: 0 };
    rerender(<RegionProvider><StudioComments comments={[comments[1]]} api={a} lastRound={lastRound} /></RegionProvider>);
    expect(screen.getAllByTestId('studio-comments-round-item').map((row) => row.textContent)).toEqual(['changedx', 'not changed, still openz']);
  });

  test('a comment on the whole screen or the whole study starts from the panel', async () => {
    const a = api();
    const where = { screenId: 'rate', title: 'Rate', round: 2, rounds: 20 };
    renderIt({ comments: [], api: a, where, screens: [{ id: 'rate', title: 'Rate', rounds: 20 }] });
    fireEvent.click(screen.getByTestId('studio-comments-button'));
    fireEvent.click(screen.getByTestId('studio-comment-screen'));
    expect(screen.getByTestId('studio-comment-where').textContent).toMatch(/The whole screen: Screen 1: Rate · round 3/);
    fireEvent.change(screen.getByTestId('studio-comment-text'), { target: { value: 'Too crowded' } });
    fireEvent.click(screen.getByTestId('studio-comment-save'));
    await waitFor(() => expect(a.current.add).toHaveBeenCalledWith('Too crowded', [], { kind: 'screen', where }));
    await waitFor(() => expect(screen.queryByTestId('studio-comment-text')).toBeNull());
    fireEvent.click(screen.getByTestId('studio-comment-general'));
    fireEvent.change(screen.getByTestId('studio-comment-text'), { target: { value: 'All in Chinese' } });
    fireEvent.click(screen.getByTestId('studio-comment-save'));
    await waitFor(() => expect(a.current.add).toHaveBeenCalledWith('All in Chinese', [], { kind: 'general', where: null }));
  });

  test('retyping text: the platform changes it itself; when it cannot, the request is kept as a comment for the AI', async () => {
    const a = api();
    const onPickedDone = jest.fn();
    const picked = { kind: 'text', text: 'Thank you for coming', quote: true, where: { screenId: 'end', title: 'End', round: 0, rounds: 1 } };
    const onRetype = jest.fn().mockResolvedValueOnce({ changed: true }).mockResolvedValueOnce({ changed: false, reason: 'many' });
    const { rerender } = renderIt({ comments: [], api: a, picked, onPickedDone, onRetype });
    fireEvent.click(screen.getByTestId('studio-comment-mode-retype'));
    expect(screen.getByTestId('studio-comment-text').value).toBe('Thank you for coming');
    expect(screen.getByTestId('studio-comment-save').disabled).toBe(true); // the same words
    fireEvent.change(screen.getByTestId('studio-comment-text'), { target: { value: 'Thanks a lot' } });
    fireEvent.click(screen.getByTestId('studio-comment-save'));
    await waitFor(() => expect(onPickedDone).toHaveBeenCalledTimes(1));
    expect(onRetype).toHaveBeenCalledWith('Thank you for coming', 'Thanks a lot');
    expect(a.current.add).not.toHaveBeenCalled();
    expect(await screen.findByText(/The preview shows the new words/)).toBeTruthy();
    // The second time the words stand in two places: nothing is changed, the request becomes a comment.
    const again = { ...picked };
    rerender(<RegionProvider><StudioComments comments={[]} api={a} picked={again} onPickedDone={onPickedDone} onRetype={onRetype} /></RegionProvider>);
    fireEvent.click(screen.getByTestId('studio-comment-mode-retype'));
    fireEvent.change(screen.getByTestId('studio-comment-text'), { target: { value: 'Thanks again' } });
    fireEvent.click(screen.getByTestId('studio-comment-save'));
    await waitFor(() => expect(a.current.add).toHaveBeenCalledWith('Change "Thank you for coming" to "Thanks again"', [again], { kind: 'words', where: picked.where }));
    expect(await screen.findByText(/more than one place.*Kept as a comment for the AI/)).toBeTruthy();
  });
});
