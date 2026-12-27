import React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RegionProvider } from '../../contexts/RegionContext';
import StudioWalkCheck, { backwardsNote, forgetWalks, wentBackwards, mismatchAdvice, walkFactsFor, walkFixRequest, walkRequestKind, walkVerdict } from './StudioWalkCheck';
import { isWalkCheckMessage } from '../../../worker-lib/admin/projectInspect.mjs';

const L = (en) => en;
const page = '<!doctype html><html><body><script type="application/json" id="sp-scheme">{}</script></body></html>';
const config = (importedAt = '2026-11-01T00:00:00Z') => ({ pages: [], spSite: { html: page, id: 'site-1', importedAt, writtenBy: 'assistant' } });
const project = { id: 'p1', userId: 'u1', preloadedImages: [] };
const loop = {
  ran: true, finished: false, steps: 18, problems: [],
  stuck: { kind: 'loop', screen: 'Street walk', button: 'Next', answered: ['consent', 'walk_impression'], error: '' },
};

// What the page itself proved wrong (a script error): a dead end. A loop only says the walk found no way on.
const dead = {
  ran: true, finished: false, steps: 18, problems: [],
  stuck: { kind: 'broken', screen: 'Street walk', button: 'Next', answered: ['consent', 'walk_impression'], error: 'rounds is not defined' },
};

function show(props) {
  return render(<RegionProvider><StudioWalkCheck project={project} config={config()} {...props} /></RegionProvider>);
}
async function afterWalk() {
  await act(async () => { jest.advanceTimersByTime(1300); });
}

beforeEach(() => {
  jest.useFakeTimers();
  forgetWalks();
  window.sessionStorage.clear();
});
afterEach(() => { jest.useRealTimers(); });

test('a page that reaches the end says so, with the number of steps', async () => {
  const walk = jest.fn(async () => ({ ran: true, finished: true, steps: 12, stuck: null, problems: [] }));
  show({ walk, onAskAi: jest.fn() });
  expect(screen.getByTestId('studio-walk-running')).toBeInTheDocument();
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-ok')).toHaveTextContent('Walk-through passed: the platform pressed through 12 steps and reached the end.');
  expect(walk).toHaveBeenCalledTimes(1);
  expect(walk.mock.calls[0][2]).toBe('u1/p1/');
});

test('a dead end names the screen and the button, and one click asks the AI to fix it', async () => {
  const onAskAi = jest.fn();
  show({ walk: async () => dead, onAskAi });
  await afterWalk();
  const alert = await screen.findByTestId('studio-walk-stuck');
  expect(alert).toHaveTextContent('This page cannot be finished');
  expect(alert).toHaveTextContent('The page stops with a script error (rounds is not defined)');
  // An old page: nothing is sent by itself.
  expect(onAskAi).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('studio-walk-fix'));
  expect(onAskAi).toHaveBeenCalledTimes(1);
  expect(onAskAi.mock.calls[0][0]).toMatch(/The page stops with a script error \(rounds is not defined\)/);
  expect(onAskAi.mock.calls[0][0]).toMatch(/Recorded so far: consent, walk_impression\./);
  expect(onAskAi.mock.calls[0][0]).toMatch(/Change nothing else\.$/);
});

test('a dead end in a page the AI wrote a moment ago is sent back to the AI by itself, at most twice', async () => {
  const onAskAi = jest.fn();
  const fresh = (id) => ({ pages: [], spSite: { html: page, id, importedAt: new Date().toISOString(), writtenBy: 'assistant' } });
  const open = (id) => render(<RegionProvider><StudioWalkCheck project={project} config={fresh(id)} walk={async () => dead} onAskAi={onAskAi} /></RegionProvider>);
  const { unmount } = open('site-1');
  await afterWalk();
  await waitFor(() => expect(onAskAi).toHaveBeenCalledTimes(1));
  expect(screen.getByTestId('studio-walk-auto')).toHaveTextContent('The AI has been asked to fix it');
  expect(screen.queryByTestId('studio-walk-fix')).not.toBeInTheDocument();
  unmount();
  // The AI's second version is a dead end too: one more request.
  const { unmount: unmountSecond } = open('site-2');
  await afterWalk();
  await waitFor(() => expect(onAskAi).toHaveBeenCalledTimes(2));
  // The page changed and stops at the same place: said plainly, next to the second request.
  expect(screen.getByTestId('studio-walk-still')).toHaveTextContent('still in the same place: it is not fixed yet');
  expect(screen.getByTestId('studio-walk-auto')).toHaveTextContent('It has been asked once more');
  unmountSecond();
  // The third: now it is the researcher's turn, with the button.
  open('site-3');
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-stuck')).toBeInTheDocument();
  expect(screen.getByTestId('studio-walk-still')).toBeInTheDocument();
  expect(screen.getByTestId('studio-walk-fix')).toHaveTextContent('Ask the AI once more');
  expect(onAskAi).toHaveBeenCalledTimes(2);
});

test('a dead end in a page the researcher uploaded is never sent to the AI by itself, only by the button', async () => {
  const onAskAi = jest.fn();
  const uploaded = { pages: [], spSite: { html: page, id: 'own-1', importedAt: new Date().toISOString() } };
  render(<RegionProvider><StudioWalkCheck project={{ ...project, id: 'proj_uploaded' }} config={uploaded} walk={async () => dead} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-fix')).toBeInTheDocument();
  expect(screen.queryByTestId('studio-walk-auto')).not.toBeInTheDocument();
  expect(onAskAi).not.toHaveBeenCalled();
});

test('a screen the walk cannot work is a soft note, never an error and never sent by itself', async () => {
  const onAskAi = jest.fn();
  const halt = { ran: true, finished: false, steps: 6, problems: [], stuck: { kind: 'halt', screen: 'Draw your route', button: '', answered: [], error: '' } };
  render(<RegionProvider><StudioWalkCheck project={project} config={config(new Date().toISOString())} walk={async () => halt} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-halt')).toHaveTextContent('did not get past the screen "Draw your route". It may simply not manage this screen');
  expect(screen.queryByTestId('studio-walk-stuck')).not.toBeInTheDocument();
  expect(onAskAi).not.toHaveBeenCalled();
});

// 2026-12-24: three pages that work were reported as dead ends in one day, and each time the AI was sent to
// repair them. A stop only says the walk found no way on; a screen the helper cannot work looks the same.
test('a page that stays or goes round at a screen is a quiet line too: no error, nothing sent by itself, the AI on a click to check', async () => {
  const zh = (en, cn) => cn;
  const stays = { ran: true, finished: false, steps: 15, problems: [], contents: { total: 8, titles: [], broken: [] }, stuck: { kind: 'stays', screen: 'Step 5', screenTitle: 'Step 5 · Confirm the place', position: 6, total: 8, button: 'Next', answered: ['consent'], message: 'Too far from the street (2422 m).', aiTried: true, error: '' } };
  for (const [id, found, says] of [['p-stays', stays, 'did not get past "Step 5 · Confirm the place" (screen 6 of 8 in the contents): the page shows "Too far from the street (2422 m)."'], ['p-loop', loop, 'did not get past the screen "Street walk"']]) {
    const onAskAi = jest.fn();
    const view = render(<RegionProvider><StudioWalkCheck project={{ ...project, id }} config={config(new Date().toISOString())} walk={async () => found} onAskAi={onAskAi} /></RegionProvider>);
    // eslint-disable-next-line no-await-in-loop
    await afterWalk();
    // eslint-disable-next-line no-await-in-loop
    expect(await screen.findByTestId('studio-walk-unsure')).toHaveTextContent(says);
    expect(screen.queryByTestId('studio-walk-stuck')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // The AI wrote this page a moment ago, and still nothing is sent by itself.
    expect(onAskAi).not.toHaveBeenCalled();
    expect(walkVerdict({ ...project, id }, config())).toBe('unsure');
    fireEvent.click(screen.getByTestId('studio-walk-fix'));
    expect(onAskAi).toHaveBeenCalledWith(walkFixRequest(found, L));
    view.unmount();
  }
  for (const text of [walkFixRequest(stays, L), walkFixRequest(stays, zh), walkFixRequest(loop, L), walkFixRequest(loop, zh)]) {
    expect(text).toMatch(/not proof that the page is wrong|不能说明页面有问题/);
    expect(text).toMatch(/tell me so and change nothing|请告诉我，不要改动/);
    // What a participant must do stays: the model once answered such a request by making every button always clickable.
    expect(text).toMatch(/never make the forward button always clickable|不能把前进按钮改成永远可点/);
    expect(text).not.toMatch(/Please fix it|请修好/);
    expect(isWalkCheckMessage(text)).toBe(true);
  }
  expect(walkFixRequest(stays, L)).toMatch(/got stuck at the screen "Step 5 · Confirm the place" \(screen 6 of 8 in the contents\) after pressing "Next": nothing it pressed there moved the page on\. The page shows: "Too far from the street \(2422 m\)\.". An AI model tried the screen as well\./);
  expect(walkFixRequest(loop, L)).toMatch(/the page recorded an answer and came back to the same screen, again and again/);
});

test('a plain halt asks the AI to check the screen, and says the walk may simply not manage it', async () => {
  const onAskAi = jest.fn();
  const halt = { ran: true, finished: false, steps: 3, problems: [], stuck: { kind: 'halt', screen: 'Please rate this nighttime street scene', button: '', answered: ['language', 'consent'], error: '' } };
  const zh = (en, cn) => cn;
  for (const text of [walkFixRequest(halt, L), walkFixRequest(halt, zh)]) {
    // Never the hard claim that made the AI rewrite a page that worked (production, 2026-12-17).
    expect(text).not.toMatch(/Please fix it|every screen must lead|请修好/);
    expect(text).toMatch(/not proof that the page is wrong|不能说明页面有问题/);
    expect(text).toMatch(/tell me so and change nothing|请告诉我，不要改动/);
    expect(text).toMatch(/Please rate this nighttime street scene/);
    expect(text).toMatch(/language, consent|language、consent/);
    // The admin log knows it as a message of the walk-through.
    expect(isWalkCheckMessage(text)).toBe(true);
  }
  expect(walkRequestKind(halt)).toBe('check');
  render(<RegionProvider><StudioWalkCheck project={project} config={config()} walk={async () => halt} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  fireEvent.click(await screen.findByTestId('studio-walk-fix'));
  expect(onAskAi).toHaveBeenCalledWith(walkFixRequest(halt, L));
  // What goes to the AI with every message: stopped there, and not a certain dead end.
  expect(walkFactsFor(project, config())).toMatchObject({ verdict: 'stuck', kind: 'halt', certain: false, stoppedAt: 'Please rate this nighttime street scene' });
  expect(walkFactsFor(project, config()).asked).toBeUndefined();
  // With the walk's own request (either language) the server is told it is a request to check: the AI may
  // answer "this screen is fine" and change nothing. Any other message is an ordinary one.
  expect(walkFactsFor(project, config(), walkFixRequest(halt, L)).asked).toBe('check');
  expect(walkFactsFor(project, config(), ` ${walkFixRequest(halt, zh)}\n`).asked).toBe('check');
  expect(walkFactsFor(project, config(), 'the rating screen is stuck, fix it').asked).toBeUndefined();
});

test('what the walk asks of the AI: check when it cannot be sure, fix when it is', () => {
  const stuckAt = (stuck) => ({ ran: true, finished: false, steps: 5, problems: [], stuck: { screen: 'S', button: '', answered: [], error: '', ...stuck } });
  expect(walkRequestKind(stuckAt({ kind: 'halt', same: true }))).toBe('check');
  expect(walkRequestKind(stuckAt({ kind: 'long' }))).toBe('check');
  expect(walkRequestKind({ ran: true, finished: true, steps: 9, neverRecorded: ['q2'] })).toBe('check');
  expect(walkRequestKind({ ran: true, finished: true, steps: 9, imagesGiven: 4, imagesSeen: 0 })).toBe('check');
  for (const kind of ['mismatch', 'broken', 'early_end', 'repeats', 'overwrites', 'unshown', 'blank', 'deadbox', 'few_files', 'unrecorded', 'screen_broken', 'goes_back']) expect(walkRequestKind(stuckAt({ kind }))).toBe('fix');
  // The walk found no way past a screen: that proves nothing about the page (a screen the helper cannot work looks the same).
  for (const kind of ['halt', 'stays', 'loop', 'refused']) expect(walkRequestKind(stuckAt({ kind }))).toBe('check');
  // An answer under a name no question declares is certain, whatever the walk called the stop.
  expect(walkRequestKind(stuckAt({ kind: 'halt', error: 'Unknown question "group"' }))).toBe('fix');
  // Every "check" message ends by allowing no change; no "fix" message does.
  const zh = (en, cn) => cn;
  for (const result of [stuckAt({ kind: 'halt' }), stuckAt({ kind: 'stays' }), stuckAt({ kind: 'loop' }), stuckAt({ kind: 'refused', error: 'rank: Rank all 12 items' }), stuckAt({ kind: 'halt', same: true }), stuckAt({ kind: 'long' }), { ran: true, finished: true, steps: 9, neverRecorded: ['q2'] }, { ran: true, finished: true, steps: 9, imagesGiven: 4, imagesSeen: 0 }]) {
    expect(walkFixRequest(result, L)).toMatch(/change nothing\./);
    expect(walkFixRequest(result, zh)).toMatch(/不要改动/);
  }
  expect(walkFixRequest(stuckAt({ kind: 'broken', error: 'x is not defined' }), L)).not.toMatch(/and change nothing\./);
});

test('a certain dead end sent to the AI is never marked as a request to check', async () => {
  show({ walk: async () => dead });
  await afterWalk();
  await screen.findByTestId('studio-walk-stuck');
  expect(walkFactsFor(project, config(), walkFixRequest(dead, L)).asked).toBeUndefined();
});

test('a certain dead end is told to the AI as certain', async () => {
  show({ walk: async () => dead });
  await afterWalk();
  await screen.findByTestId('studio-walk-stuck');
  expect(walkFactsFor(project, config())).toMatchObject({ verdict: 'stuck', kind: 'broken', certain: true });
});

test('a refused answer is shown with the reason', async () => {
  const refused = { ran: true, finished: false, steps: 9, problems: [], stuck: { kind: 'refused', screen: 'Rank the trees', button: 'Continue', answered: [], error: 'rank: Rank all 12 items' } };
  show({ walk: async () => refused });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-refused')).toHaveTextContent('rank: Rank all 12 items');
});

test('a walk that ran out of time while still going forward says nothing is wrong and can walk again', async () => {
  const onAskAi = jest.fn();
  const slow = { ran: true, finished: false, steps: 212, problems: [], stuck: { kind: 'slow', screen: 'Round 40', button: 'Next', answered: ['consent'], error: '' } };
  const pass = { ran: true, finished: true, steps: 260, problems: [], stuck: null };
  const walk = jest.fn().mockResolvedValueOnce(slow).mockResolvedValueOnce(pass);
  show({ walk, onAskAi, config: config(new Date().toISOString()) });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-slow')).toHaveTextContent('Walk-through not finished in time: 212 steps, still going forward, nothing wrong seen.');
  expect(screen.queryByTestId('studio-walk-fix')).toBeNull();
  expect(onAskAi).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('studio-walk-again'));
  await afterWalk();
  expect(walk).toHaveBeenCalledTimes(2);
  expect(await screen.findByTestId('studio-walk-ok')).toBeTruthy();
});

test('a walk still pressing at its limit says so and offers to let the AI check, but asks nothing by itself', async () => {
  const onAskAi = jest.fn();
  const long = { ran: true, finished: false, steps: 150, problems: [], stuck: { kind: 'long', screen: 'Consent', button: 'Start', answered: ['consent'], error: '' } };
  show({ walk: async () => long, onAskAi, config: config(new Date().toISOString()) });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-long')).toHaveTextContent('pressed 150 times and had not reached the end (it was at "Consent")');
  expect(onAskAi).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('studio-walk-fix'));
  expect(onAskAi.mock.calls[0][0]).toContain('pressed through the page 150 times and had not reached the end; it was at the screen "Consent"');
  expect(onAskAi.mock.calls[0][0]).toContain('If the study is simply that long, tell me so and change nothing.');
});

test('scales recorded under another question\'s picture: named, and the AI is told to keep the picture on one question', async () => {
  const onAskAi = jest.fn();
  const found = { ran: true, finished: false, steps: 20, problems: [], stuck: { kind: 'unshown', questions: ['comfort', 'character'], screen: '', button: '', answered: [], error: '' } };
  show({ walk: async () => found, onAskAi, config: config(new Date().toISOString()) });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-unshown')).toHaveTextContent('comfort, character is recorded under another question\'s picture');
  expect(onAskAi).toHaveBeenCalledTimes(1);
  expect(onAskAi.mock.calls[0][0]).toContain('keep imageCount on only one question of that screen');
  expect(onAskAi.mock.calls[0][0]).toContain('"type": "rating"');
});

test('a picture shown with no file address: the screen is named, and the AI is told to read the field it stored', async () => {
  const onAskAi = jest.fn();
  const said = 'A picture is on screen with no file address (src="", alt "stop 1") on the screen "Where would you rest?"';
  const found = { ran: true, finished: false, steps: 20, problems: [], stuck: { kind: 'blank', pictures: [said], screen: '', button: '', answered: [], error: said } };
  show({ walk: async () => found, onAskAi, config: config(new Date().toISOString()) });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-blank')).toHaveTextContent('on "Where would you rest?" a picture has no file behind it');
  expect(onAskAi).toHaveBeenCalledTimes(1);
  expect(onAskAi.mock.calls[0][0]).toContain('read the same field it stored');
  expect(onAskAi.mock.calls[0][0]).toContain(said);
});

test('a question answered again on screen after screen: named, and the AI is told to record one entry per screen', async () => {
  const onAskAi = jest.fn();
  const found = { ran: true, finished: false, steps: 20, problems: [], stuck: { kind: 'overwrites', questions: ['route_nervous', 'route_turnback'], screen: '', button: '', answered: [], error: '' } };
  show({ walk: async () => found, onAskAi, config: config(new Date().toISOString()) });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-overwrites')).toHaveTextContent('route_nervous, route_turnback is answered on several screens and holds one answer');
  // Written by the AI a moment ago: asked by itself, once.
  expect(onAskAi).toHaveBeenCalledTimes(1);
  expect(onAskAi.mock.calls[0][0]).toContain('pass { key: <the file or step this screen is about>, shown: [<the file on screen>] }');
});

test('a button that sends participants back to a task they finished: both screens named, and the AI is told to go forward', async () => {
  const onAskAi = jest.fn();
  const found = { ran: true, finished: false, steps: 90, problems: [], stuck: { kind: 'goes_back', from: 'Break 1', to: 'Main task', questions: ['comfort', 'beauty'], screen: '', button: '', answered: [], error: '' } };
  show({ walk: async () => found, onAskAi, config: config(new Date().toISOString()) });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-goes-back')).toHaveTextContent('The button on "Break 1" sends participants back to "Main task"');
  expect(onAskAi).toHaveBeenCalledTimes(1);
  expect(onAskAi.mock.calls[0][0]).toContain('goes back to "Main task"');
  expect(onAskAi.mock.calls[0][0]).toContain('(comfort, beauty)');
});

test('more rounds than declared: the question, both numbers and what happens are named, and the AI is asked to change the page', async () => {
  const rounds = { name: 'pair_preference', declared: 5, played: 20, fromOne: false };
  const error = 'pair_preference repeats 5 times and the page passed { trial: 5 }: pass { trial: 0…4 } (the first round is 0)';
  const stops = { ran: true, finished: false, steps: 9, problems: [], stuck: { kind: 'mismatch', screen: 'Which do you prefer?', button: '', answered: ['consent'], error, rounds } };
  const sent = walkFixRequest(stops, L);
  expect(sent).toContain('"pair_preference" is declared with 5 rounds, and the page played on to round 20. The platform takes 5 rounds only, so participants are stuck at round 6.');
  expect(sent).toContain('Change the page, not the declaration: "pair_preference" must play exactly 5 rounds.');
  expect(sent).toContain('SPSite.getQuestion("pair_preference").trialCount');
  expect(sent).not.toContain('Put them right in the sp-scheme block');
  expect(sent).not.toContain('does not say which round');
  // The page went on all the same: nothing stops, the answers of the extra rounds are lost.
  const silent = { ...stops, stuck: { ...stops.stuck, silent: true, screen: '' } };
  expect(walkFixRequest(silent, L)).toContain('the answers from round 6 on are not saved');
  expect(walkRequestKind(silent)).toBe('fix');
  // Rounds counted from 1.
  const fromOne = { ...stops, stuck: { ...stops.stuck, rounds: { ...rounds, played: 6, fromOne: true } } };
  expect(walkFixRequest(fromOne, L)).toContain('the page counts them 1 to 5 where the platform counts 0 to 4');
  expect(walkFixRequest(fromOne, L)).toContain('the first round passes { trial: 0 } and the last { trial: 4 }');
  const submit = { ...fromOne, stuck: { ...fromOne.stuck, kind: 'early_end', missing: ['pair_preference'], error: 'SPSite.complete() was refused: required questions are unanswered: pair_preference' } };
  expect(walkFixRequest(submit, L)).toContain('the first is never filled, so participants cannot submit');
  // Other questions found on the same walk keep their own advice (the declaration).
  const more = { ...stops, stuck: { ...stops.stuck, others: [{ name: 'comfort', error: 'comfort: Expected a number from 1 to 5' }] } };
  expect(walkFixRequest(more, L)).toContain('1. comfort: Expected a number from 1 to 5. To do: the page records a number outside the declared range');
  // On the banner.
  const walk = jest.fn(async () => silent);
  show({ walk, onAskAi: jest.fn() });
  await afterWalk();
  expect(screen.getByTestId('studio-walk-stuck')).toHaveTextContent('Some answers are not saved');
  expect(screen.getByTestId('studio-walk-rounds')).toHaveTextContent('declared with 5 rounds, and the page played on to round 20');
  expect(screen.getByTestId('studio-walk-stuck')).not.toHaveTextContent('lowest and highest');
});

test('several questions that refuse what the page records are listed together, each with what to change', () => {
  const found = {
    ran: true, finished: false, steps: 6, problems: [],
    stuck: {
      kind: 'mismatch', screen: 'How much better?', button: 'Next', answered: ['consent'],
      error: 'improvement_score trial 0: Expected an object { dimensionId: number }',
      others: [{ name: 'seen', error: 'seen trial 0: Expected true or false' }, { name: 'comfort', error: 'comfort: Expected a number from 1 to 5' }],
    },
  };
  const sent = walkFixRequest(found, L);
  expect(sent).toContain('3 questions disagree with what the page records');
  expect(sent).toContain('1. improvement_score: Expected an object { dimensionId: number }. To do: the question is declared as several ratings on one screen');
  expect(sent).toContain('2. seen: Expected true or false. To do: the question is declared as yes/no and the page records a text value');
  expect(sent).toContain('3. comfort: Expected a number from 1 to 5. To do: the page records a number outside the declared range');
  expect(sent).toContain("Leave the page's own controls (sliders, buttons, options) as they are.");
  // One question only: no count, the same advice.
  const one = walkFixRequest({ ...found, stuck: { ...found.stuck, others: [] } }, L);
  expect(one).not.toContain('questions disagree');
  expect(one).toContain('1. improvement_score:');
});

test('a walk that could not run shows nothing', async () => {
  const { container } = show({ walk: async () => { throw new Error('no frame'); } });
  await afterWalk();
  await waitFor(() => expect(screen.queryByTestId('studio-walk-running')).not.toBeInTheDocument());
  expect(container).toBeEmptyDOMElement();
});

test('the same page is walked once; a changed library is walked again', async () => {
  const walk = jest.fn(async () => ({ ran: true, finished: true, steps: 5, stuck: null, problems: [] }));
  const { unmount } = show({ walk });
  await afterWalk();
  await screen.findByTestId('studio-walk-ok');
  unmount();
  const { unmount: unmountSecond } = show({ walk });
  expect(screen.getByTestId('studio-walk-ok')).toBeInTheDocument();
  unmountSecond();
  expect(walk).toHaveBeenCalledTimes(1);
  render(<RegionProvider><StudioWalkCheck project={{ ...project, preloadedImages: [{ url: 'https://media.example/u1/p1/a.jpg', name: 'a.jpg' }] }} config={config()} walk={walk} /></RegionProvider>);
  await afterWalk();
  await waitFor(() => expect(walk).toHaveBeenCalledTimes(2));
});

test('a study without a page shows nothing and walks nothing', () => {
  const walk = jest.fn();
  const { container } = render(<RegionProvider><StudioWalkCheck project={project} config={{ pages: [] }} walk={walk} /></RegionProvider>);
  expect(container).toBeEmptyDOMElement();
  expect(walk).not.toHaveBeenCalled();
});

test('the request to the AI says where the page stops and what the platform refused', () => {
  const text = walkFixRequest({ problems: ['ReferenceError: showScreen is not defined'], stuck: { kind: 'refused', screen: 'Pick one', button: 'Next', answered: ['consent'], error: 'choice: Expected one of a, b' } }, L);
  expect(text).toMatch(/what the page recorded there was refused \(choice: Expected one of a, b\)/);
  expect(text).toMatch(/Script errors on the page: ReferenceError: showScreen is not defined\./);
  expect(text).toMatch(/If the screen works, tell me so and change nothing\./);
});

test('a walk that reached the end without ever seeing one of the study\'s images says so', async () => {
  const onAskAi = jest.fn();
  show({ walk: async () => ({ ran: true, finished: true, steps: 9, stuck: null, problems: [], imagesGiven: 12, imagesSeen: 0 }), onAskAi });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-noimage')).toHaveTextContent("reached the end in 9 steps, but none of the study's images was ever on screen");
  expect(screen.queryByTestId('studio-walk-ok')).not.toBeInTheDocument();
  expect(onAskAi).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('studio-walk-fix'));
  expect(onAskAi.mock.calls[0][0]).toMatch(/none of the images it handed to the page was ever on screen/);
});

test('a screen gone past that threw a script error, with a question never recorded: a warning naming the screen and the error, nothing sent by itself', async () => {
  const onAskAi = jest.fn();
  const found = {
    ran: true, finished: true, steps: 11, stuck: null, problems: [], imagesGiven: 12, imagesSeen: 12,
    skippedScreens: [{ id: 'pick', title: 'Pick three parks', position: 2, error: "TypeError: Cannot read properties of undefined (reading 'imageUrl')" }],
    neverRecorded: ['park_rank'], scriptErrors: ["TypeError: Cannot read properties of undefined (reading 'imageUrl')"],
  };
  show({ walk: async () => found, onAskAi });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-threw')).toHaveTextContent('could not get past the screen "Pick three parks" (screen 2): the page threw a script error there, and park_rank was never recorded');
  expect(screen.getByTestId('studio-walk-threw-error')).toHaveTextContent("reading 'imageUrl'");
  expect(screen.queryByTestId('studio-walk-ok')).not.toBeInTheDocument();
  expect(walkVerdict(project, config())).toBe('unmet');
  expect(onAskAi).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('studio-walk-fix'));
  expect(onAskAi.mock.calls[0][0]).toMatch(/park_rank/);
});

test('a screen gone past without a script error stays a pass with its plain line', async () => {
  show({ walk: async () => ({ ran: true, finished: true, steps: 11, stuck: null, problems: [], skippedScreens: [{ id: 'map', title: 'Mark the map', position: 2 }], neverRecorded: ['map_mark'], scriptErrors: [] }) });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-ok')).toBeInTheDocument();
  expect(screen.queryByTestId('studio-walk-threw')).not.toBeInTheDocument();
});

test('a page without images, or one whose images were seen, simply passes', async () => {
  show({ walk: async () => ({ ran: true, finished: true, steps: 4, stuck: null, problems: [], imagesGiven: 0, imagesSeen: 0 }) });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-ok')).toBeInTheDocument();
});

test('too few files in the library: a warning with the counts, and the AI can be asked to fit the page', async () => {
  const onAskAi = jest.fn();
  const few = { ran: true, finished: false, steps: 2, problems: [], stuck: { kind: 'few_files', was: 'halt', screen: 'Survey not ready yet', button: '', answered: [], error: '', folders: [{ folder: 'trees', count: 10 }, { folder: 'notrees', count: 10 }] } };
  render(<RegionProvider><StudioWalkCheck project={project} config={config(new Date().toISOString())} walk={async () => few} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  const alert = await screen.findByTestId('studio-walk-fewfiles');
  expect(alert).toHaveTextContent('The page needs more files than the library has');
  expect(alert).toHaveTextContent('trees 10, notrees 10');
  expect(alert).toHaveTextContent('stops at "Survey not ready yet"');
  // The researcher chooses between uploading and changing the page: nothing is sent by itself.
  expect(onAskAi).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('studio-walk-fix'));
  expect(onAskAi.mock.calls[0][0]).toMatch(/runs on the files the library has now/);
});

test('a path that ends the survey with required questions unanswered is an error, sent to the AI for a fresh page', async () => {
  const onAskAi = jest.fn();
  const early = { ran: true, finished: false, steps: 14, problems: [], stuck: { kind: 'early_end', screen: 'Thank you', button: '', answered: ['consent', 'live_here'], missing: ['ratings', 'age'], error: 'SPSite.complete() was refused' } };
  render(<RegionProvider><StudioWalkCheck project={project} config={config(new Date().toISOString())} walk={async () => early} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  const alert = await screen.findByTestId('studio-walk-stuck');
  expect(alert).toHaveTextContent('Some participants cannot submit');
  expect(alert).toHaveTextContent('required questions are unanswered (ratings, age)');
  expect(onAskAi).toHaveBeenCalledTimes(1);
  expect(onAskAi.mock.calls[0][0]).toMatch(/SPSite\.complete\(\{ screenedOut: true \}\)/);
  expect(onAskAi.mock.calls[0][0]).toMatch(/ratings, age/);
});

test('a submit refused every time for a question the page never records is an error with its name, not "still going"', async () => {
  const onAskAi = jest.fn();
  // As on production (2026-12-20): a language the participant kept as it was was never recorded; the walk
  // reached the submit again and again and used to report only "pressed 150 times".
  const refused = { ran: true, finished: false, steps: 14, problems: [], stuck: { kind: 'unrecorded', screen: 'Step 6 · Return', button: 'Submit', answered: ['consent', 'return_time'], missing: ['language'], error: 'SPSite.complete() was refused: required questions are unanswered: language' } };
  render(<RegionProvider><StudioWalkCheck project={project} config={config(new Date().toISOString())} walk={async () => refused} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  const alert = await screen.findByTestId('studio-walk-stuck');
  expect(alert).toHaveTextContent('Participants cannot submit');
  expect(alert).toHaveTextContent('never recorded these required questions (language)');
  expect(screen.queryByTestId('studio-walk-long')).toBeNull();
  expect(onAskAi).toHaveBeenCalledTimes(1);
  const asked = onAskAi.mock.calls[0][0];
  expect(asked).toMatch(/never recorded on the way: language/);
  expect(asked).toMatch(/also when the participant keeps what is already selected/);
  expect(asked).not.toMatch(/screenedOut/);
});

test('screens of the contents that do not open are listed with their error', async () => {
  const onAskAi = jest.fn();
  const broken = { ran: true, finished: false, steps: 9, problems: [], contents: { total: 3, titles: [], broken: [{ id: 'b', title: 'Ratings', error: 'no showing()' }] }, stuck: { kind: 'screen_broken', screen: 'Ratings', broken: [{ id: 'b', title: 'Ratings', error: 'no showing()' }], button: '', answered: [], error: 'no showing()' } };
  render(<RegionProvider><StudioWalkCheck project={project} config={config(new Date().toISOString())} walk={async () => broken} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  const alert = await screen.findByTestId('studio-walk-stuck');
  expect(alert).toHaveTextContent('Some screens do not open');
  expect(alert).toHaveTextContent('"Ratings" (no showing())');
  expect(onAskAi.mock.calls[0][0]).toMatch(/SPSite\.showing\(id\) with that same id/);
});

test('a pass says what was checked; a page without contents is offered them', async () => {
  const onAskAi = jest.fn();
  const passed = { ran: true, finished: true, steps: 20, problems: [], contents: { total: 7, titles: [], broken: [] }, aiHelped: ['Draw the route'] };
  const { unmount } = render(<RegionProvider><StudioWalkCheck project={project} config={config(new Date().toISOString())} walk={async () => passed} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-ok')).toHaveTextContent('all 7 screens of the contents open');
  // The details sit behind the (i) at the end of the one line.
  fireEvent.mouseOver(screen.getByTestId('studio-walk-details'));
  expect(await screen.findByTestId('studio-walk-ai-helped')).toHaveTextContent('Draw the route');
  unmount();
  const old = { ran: true, finished: true, steps: 20, problems: [], noContents: true };
  render(<RegionProvider><StudioWalkCheck project={{ ...project, id: 'p-no-contents' }} config={config('2026-01-01T00:00:00Z')} walk={async () => old} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  fireEvent.click(await screen.findByTestId('studio-walk-add-contents'));
  expect(onAskAi.mock.calls.at(-1)[0]).toMatch(/SPSite\.screens\(\[\{ id, title \}, …\], show\)/);
});

test('a required question the page recorded empty: the AI is asked to show its options, not to drop "required"', async () => {
  const onAskAi = jest.fn();
  // As on production (2026-12-17): "elements" was recorded with nothing ticked on every round; its options were never on screen.
  const empty = { ran: true, finished: false, steps: 30, problems: [], stuck: { kind: 'early_end', screen: 'About you', button: '', answered: ['consent', 'liking', 'elements', 'age'], missing: ['elements'], error: 'SPSite.complete() was refused' } };
  render(<RegionProvider><StudioWalkCheck project={project} config={config(new Date().toISOString())} walk={async () => empty} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  await screen.findByTestId('studio-walk-stuck');
  const asked = onAskAi.mock.calls[0][0];
  expect(asked).toMatch(/elements holds only an empty answer/);
  expect(asked).toMatch(/show its options and keep the participant on that screen until it is answered/);
  expect(asked).toMatch(/Take isRequired away only when leaving it empty is meant to be allowed/);
  expect(asked).not.toMatch(/screenedOut/);
});

test('answers the platform refused on the way: the AI is told which and why, and not to drop "required"', async () => {
  const onAskAi = jest.fn();
  // As on production (2026-12-18): seven sliders on a screen, each recorded as it was moved, six of them refused.
  const refused = { ran: true, finished: false, steps: 27, problems: [], stuck: { kind: 'early_end', screen: 'Ratings', button: 'Submit', answered: ['consent', 'rate_stay', 'age'], missing: ['rate_safety', 'rate_comfort'], refused: [{ name: 'rate_safety', message: 'Please move the slider to give your rating.' }, { name: 'rate_comfort', message: 'Please move the slider to give your rating.' }], error: 'SPSite.complete() was refused' } };
  render(<RegionProvider><StudioWalkCheck project={project} config={config(new Date().toISOString())} walk={async () => refused} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  const shown = await screen.findByTestId('studio-walk-stuck');
  expect(shown.textContent).toMatch(/the platform refused those answers \("Please move the slider to give your rating\."\)/);
  expect(shown.textContent).not.toMatch(/With some choices the page ends the survey/);
  const asked = onAskAi.mock.calls[0][0];
  expect(asked).toMatch(/recorded rate_safety, rate_comfort on the way, but the platform refused those answers \("Please move the slider to give your rating\."\)/);
  expect(asked).toMatch(/when SPSite\.answer resolves with ok false, show its error and keep the participant on that screen/);
  expect(asked).toMatch(/Do not take isRequired away/);
  expect(asked).not.toMatch(/declare it without isRequired|screenedOut/);
});

test('a path that only finished after being sent back to skipped questions is named as such', async () => {
  const onAskAi = jest.fn();
  const back = { ran: true, finished: false, steps: 17, problems: [], stuck: { kind: 'early_end', recovered: true, screen: 'About you', button: '', answered: ['consent'], missing: ['choice_task', 'budget'], error: 'SPSite.complete() was refused' } };
  render(<RegionProvider><StudioWalkCheck project={project} config={config(new Date().toISOString())} walk={async () => back} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-stuck')).toHaveTextContent('skips required questions (choice_task, budget)');
  expect(onAskAi.mock.calls[0][0]).toMatch(/declared without isRequired/);
});

test('a path that stops on a last screen without submitting is named as such', async () => {
  const onAskAi = jest.fn();
  const silent = { ran: true, finished: false, steps: 49, problems: [], stuck: { kind: 'early_end', silent: true, screen: 'Thank you', button: '', answered: ['consent', 'age'], missing: [], error: '' } };
  render(<RegionProvider><StudioWalkCheck project={project} config={config(new Date().toISOString())} walk={async () => silent} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  const alert = await screen.findByTestId('studio-walk-stuck');
  expect(alert).toHaveTextContent('answers are not saved');
  expect(alert).toHaveTextContent('never submits');
  expect(onAskAi.mock.calls[0][0]).toMatch(/never calls SPSite\.complete\(\)/);
  expect(onAskAi.mock.calls[0][0]).toMatch(/SPSite\.complete\(\{ screenedOut: true \}\)/);
});

test('a page that stores all earlier rounds again with every round is an error, sent to the AI', async () => {
  const onAskAi = jest.fn();
  const repeats = { ran: true, finished: false, steps: 52, problems: [], stuck: { kind: 'repeats', questions: ['main_trials'], screen: '', button: '', answered: [], error: '' } };
  render(<RegionProvider><StudioWalkCheck project={project} config={config(new Date().toISOString())} walk={async () => repeats} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  const alert = await screen.findByTestId('studio-walk-repeats');
  expect(alert).toHaveTextContent('Every round is stored again');
  expect(alert).toHaveTextContent('main_trials');
  expect(onAskAi).toHaveBeenCalledTimes(1);
  expect(onAskAi.mock.calls[0][0]).toMatch(/Send only the current round with each call/);
});

test('screened out on both passes: asks the researcher to click through', async () => {
  const screened = { ran: true, finished: false, steps: 3, problems: [], stuck: { kind: 'screened', screen: '', button: '', answered: [], error: '' } };
  show({ walk: async () => screened, onAskAi: jest.fn() });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-screened')).toHaveTextContent('screened out by the page both times');
});

test('a page that records an undeclared question says so by name, to the researcher and to the AI', async () => {
  const undeclared = {
    ran: true, finished: false, steps: 3, problems: [],
    stuck: { kind: 'mismatch', screen: 'Your group', button: 'Continue', answered: ['consent', 'age'], error: 'Unknown question "intro_shown"' },
  };
  const ask = jest.fn();
  show({ walk: jest.fn(async () => undeclared), onAskAi: ask });
  await afterWalk();
  const alert = await screen.findByTestId('studio-walk-stuck');
  expect(alert).toHaveTextContent('records an answer named "intro_shown", but no question with that name is declared');
  expect(alert).not.toHaveTextContent(/lowest and highest|dragging/);
  fireEvent.click(screen.getByTestId('studio-walk-fix'));
  const sent = ask.mock.calls[0][0];
  expect(sent).toMatch(/SPSite\.answer\("intro_shown", …\), but the sp-scheme block declares no question named "intro_shown"/);
  expect(sent).toMatch(/declare a question with exactly this name/);
  expect(sent).toMatch(/remove the SPSite\.answer call/);
  expect(sent).not.toMatch(/slider|rateMin/);
  expect(walkFixRequest(undeclared, L)).toBe(sent);
});

test('walkVerdict: running while the walk is under way, then what it found', async () => {
  expect(walkVerdict(project, config())).toBe('none');
  expect(walkVerdict(project, { pages: [] })).toBe('none');
  const view = show({ walk: jest.fn(async () => dead), onAskAi: jest.fn() });
  expect(walkVerdict(project, config())).toBe('running');
  await afterWalk();
  await screen.findByTestId('studio-walk-stuck');
  expect(walkVerdict(project, config())).toBe('stuck');
  view.unmount();
  expect(walkVerdict(project, config())).toBe('stuck');

  // A screen the walk could not get past: its own word, so publishing asks to click through, not "participants may get stuck".
  forgetWalks();
  show({ walk: jest.fn(async () => loop), onAskAi: jest.fn() });
  await afterWalk();
  await screen.findByTestId('studio-walk-unsure');
  expect(walkVerdict(project, config())).toBe('unsure');
  expect(walkFactsFor(project, config())).toMatchObject({ verdict: 'stuck', kind: 'loop', certain: false });

  forgetWalks();
  show({ walk: jest.fn(async () => ({ ran: true, finished: true, steps: 9, stuck: null, problems: [] })), onAskAi: jest.fn() });
  await afterWalk();
  await screen.findByTestId('studio-walk-ok');
  expect(walkVerdict(project, config())).toBe('ok');
});

test('walkVerdict: a walk that left before finishing, or that could not be judged, says nothing', async () => {
  const view = show({ walk: jest.fn(async () => loop), onAskAi: jest.fn() });
  expect(walkVerdict(project, config())).toBe('running');
  view.unmount();
  expect(walkVerdict(project, config())).toBe('none');

  forgetWalks();
  show({ walk: jest.fn(async () => ({ ran: true, finished: false, steps: 150, problems: [], stuck: { kind: 'long', screen: '', button: '', answered: [], error: '' } })), onAskAi: jest.fn() });
  await afterWalk();
  // Still pressing at the limit: its own word, so publishing can ask in milder terms.
  await waitFor(() => expect(walkVerdict(project, config())).toBe('long'));

  forgetWalks();
  show({ walk: jest.fn(async () => ({ ran: true, finished: false, steps: 4, problems: [], stuck: { kind: 'screened', screen: '', button: '', answered: [], error: '' } })), onAskAi: jest.fn() });
  await afterWalk();
  await waitFor(() => expect(walkVerdict(project, config())).toBe('none'));
});

test('after a fix that moved the dead end elsewhere, nothing says "not fixed yet"', async () => {
  const onAskAi = jest.fn();
  const at = (id) => ({ pages: [], spSite: { html: page, id, importedAt: '2026-11-01T00:00:00Z' } });
  const first = render(<RegionProvider><StudioWalkCheck project={project} config={at('site-1')} walk={async () => dead} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  fireEvent.click(await screen.findByTestId('studio-walk-fix'));
  expect(screen.queryByTestId('studio-walk-still')).not.toBeInTheDocument();
  first.unmount();
  const later = { ...dead, stuck: { ...dead.stuck, screen: 'About you' } };
  render(<RegionProvider><StudioWalkCheck project={project} config={at('site-2')} walk={async () => later} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-stuck')).toBeInTheDocument();
  expect(screen.queryByTestId('studio-walk-still')).not.toBeInTheDocument();
  expect(screen.getByTestId('studio-walk-fix')).toHaveTextContent('Let AI fix it');
});

// ---- Stress test, round 4 ----------------------------------------------------

test('a walk that reached the end without ever recording some declared questions names them, and the AI can be asked', async () => {
  const onAskAi = jest.fn();
  const walk = jest.fn(async () => ({ ran: true, finished: true, steps: 4, stuck: null, problems: [], neverRecorded: ['location_evaluations', 'time_spent'], scriptErrors: ['TypeError: pair is undefined'] }));
  show({ walk, onAskAi });
  await afterWalk();
  const note = await screen.findByTestId('studio-walk-unmet');
  expect(note).toHaveTextContent('reached the end in 4 steps, but these questions were never recorded on the way: location_evaluations, time_spent. The page also threw a script error');
  expect(screen.getByTestId('studio-walk-unmet-errors')).toHaveTextContent('TypeError: pair is undefined');
  expect(screen.queryByTestId('studio-walk-ok')).toBeNull();
  // Never sent by itself: some questions are only shown after certain choices.
  expect(onAskAi).not.toHaveBeenCalled();
  expect(walkVerdict(project, config())).toBe('unmet');
  fireEvent.click(screen.getByTestId('studio-walk-fix'));
  expect(onAskAi.mock.calls[0][0]).toContain('were never recorded on any of the walks: location_evaluations, time_spent');
  expect(onAskAi.mock.calls[0][0]).toContain('TypeError: pair is undefined');
});

test('questions no walk recorded, with no other sign of trouble: the walk passes and names them in a quiet line', async () => {
  const onAskAi = jest.fn();
  const walk = jest.fn(async () => ({ ran: true, finished: true, steps: 42, stuck: null, problems: [], imagesGiven: 40, imagesSeen: 40, neverRecorded: ['coherence', 'complexity', 'mystery'], scriptErrors: [] }));
  show({ walk, onAskAi, config: config(new Date().toISOString()) });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-ok')).toBeInTheDocument();
  // The details sit behind the (i) at the end of the one line.
  fireEvent.mouseOver(screen.getByTestId('studio-walk-details'));
  expect(await screen.findByTestId('studio-walk-unmet-soft')).toHaveTextContent('Not met on the way: coherence, complexity, mystery.');
  expect(screen.queryByTestId('studio-walk-unmet')).toBeNull();
  expect(onAskAi).not.toHaveBeenCalled();
  // One of several conditions is the usual reason: publishing does not ask.
  expect(walkVerdict(project, config(new Date().toISOString()))).toBe('ok');
});

test('questions no walk recorded and no image ever on screen: named as a skipped part', async () => {
  const onAskAi = jest.fn();
  const walk = jest.fn(async () => ({ ran: true, finished: true, steps: 4, stuck: null, problems: [], imagesGiven: 16, imagesSeen: 0, neverRecorded: ['location_evaluations'], scriptErrors: [] }));
  show({ walk, onAskAi });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-unmet')).toHaveTextContent('None of the study\'s images was on screen either');
  expect(screen.queryByTestId('studio-walk-noimage')).toBeNull();
  expect(walkVerdict(project, config())).toBe('unmet');
  fireEvent.click(screen.getByTestId('studio-walk-fix'));
  expect(onAskAi.mock.calls[0][0]).toContain('location_evaluations');
  expect(onAskAi.mock.calls[0][0]).toContain('None of the study\'s images was on screen on the way either.');
});

test('a finished walk that recorded every question simply passes', async () => {
  const walk = jest.fn(async () => ({ ran: true, finished: true, steps: 12, stuck: null, problems: [], neverRecorded: [], scriptErrors: ['late error'] }));
  show({ walk, onAskAi: jest.fn() });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-ok')).toBeInTheDocument();
  expect(walkVerdict(project, config())).toBe('ok');
});

test('a screen that says the same again press after press and records nothing is named, never sent by itself', async () => {
  const onAskAi = jest.fn();
  const walk = jest.fn(async () => ({ ran: true, finished: false, steps: 62, problems: [], stuck: { kind: 'halt', same: true, screen: 'Round 1: best and worst', button: '', answered: ['consent'], error: '' } }));
  show({ walk, onAskAi, config: config(new Date().toISOString()) });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-same')).toHaveTextContent('pressed 62 times and stayed at the screen "Round 1: best and worst"');
  expect(onAskAi).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('studio-walk-fix'));
  expect(onAskAi.mock.calls[0][0]).toContain('press after press the screen says the same thing again and the page records nothing');
  expect(onAskAi.mock.calls[0][0]).toContain('Recorded so far: consent.');
});

test('what to change for a table row, an allocation choice or a single value where a list is expected', () => {
  expect(mismatchAdvice('scale_matrix: Unknown row r1', L)).toContain('rows and columns');
  expect(mismatchAdvice('scale_matrix: Row row1 must be one of 1, 2, 3', L)).toContain('rows and columns');
  expect(mismatchAdvice('budget: Unknown choice trees', L)).toContain('give each choice the value the page records');
  expect(mismatchAdvice('order: Expected an array of choice values, best first', L)).toContain('the page must record an array');
  // Unchanged: a value outside the declared choices.
  expect(mismatchAdvice('pick: Expected one of a, b', L)).toContain('list every value the page records in choices');
});

test('a walk that passed says how many records it stored for the questions asked once per image', async () => {
  const onAskAi = jest.fn();
  const walk = jest.fn(async () => ({ ran: true, finished: true, steps: 24, stuck: null, problems: [], imagesGiven: 12, imagesSeen: 8, neverRecorded: [], scriptErrors: [], recordCounts: { memory_rating: 4, pair_compare: 4 } }));
  show({ walk, onAskAi, config: config(new Date().toISOString()) });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-ok')).toBeInTheDocument();
  // The details sit behind the (i) at the end of the one line.
  fireEvent.mouseOver(screen.getByTestId('studio-walk-details'));
  expect(await screen.findByTestId('studio-walk-counts')).toHaveTextContent('Records stored by one walk: memory_rating 4, pair_compare 4.');
  expect(onAskAi).not.toHaveBeenCalled();
});

test('no question asked once per image: no line about records', async () => {
  const walk = jest.fn(async () => ({ ran: true, finished: true, steps: 6, stuck: null, problems: [], neverRecorded: [], scriptErrors: [], recordCounts: {} }));
  show({ walk, onAskAi: jest.fn(), config: config(new Date().toISOString()) });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-ok')).toBeInTheDocument();
  expect(screen.queryByTestId('studio-walk-counts')).toBeNull();
});

test('a page without contents that stops where the AI could not go on either: a quiet line, and asking the AI asks for contents too', async () => {
  const onAskAi = jest.fn();
  const stays = { ran: true, finished: false, steps: 32, problems: [], noContents: true, stuck: { kind: 'stays', screen: 'Step 5 · Confirm the place', button: 'Next', answered: ['consent'], message: 'Too far from the street (2422 m).', aiTried: true, error: '' } };
  render(<RegionProvider><StudioWalkCheck project={{ ...project, id: 'p-stays-bare' }} config={config('2026-01-01T00:00:00Z')} walk={async () => stays} onAskAi={onAskAi} /></RegionProvider>);
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-unsure')).toHaveTextContent('did not get past "Step 5 · Confirm the place": the page shows "Too far from the street (2422 m)."');
  expect(screen.queryByTestId('studio-walk-stuck')).not.toBeInTheDocument();
  expect(screen.getByTestId('studio-walk-no-contents')).toHaveTextContent('no contents yet');
  fireEvent.click(screen.getByTestId('studio-walk-fix'));
  expect(onAskAi.mock.calls[0][0]).toMatch(/SPSite\.screens/);
});

// Seen on production (2026-12-23): a fix for screen 7 was saved on a page stuck at screen 2 again.
test('a page that stops earlier than before the last fix is said to have gone backwards', () => {
  const stuckAt = (position) => ({ ran: true, finished: false, stuck: { kind: 'same', screen: 'S', button: 'Next', position, total: 10 } });
  window.sessionStorage.setItem('sp_walk_asked:p1', JSON.stringify({ key: 'page-b', mark: 'same|S|Next', position: 7 }));
  expect(wentBackwards('p1', 'page-c', stuckAt(2))).toEqual({ from: 7, to: 2 });
  // Further on, the same place, the same page, or a page that passes: not backwards.
  expect(wentBackwards('p1', 'page-c', stuckAt(8))).toBeNull();
  expect(wentBackwards('p1', 'page-c', stuckAt(7))).toBeNull();
  expect(wentBackwards('p1', 'page-b', stuckAt(2))).toBeNull();
  expect(wentBackwards('p1', 'page-c', { ran: true, finished: true })).toBeNull();
  expect(wentBackwards('p2', 'page-c', stuckAt(2))).toBeNull();
  const L = (en) => en;
  expect(backwardsNote({ from: 7, to: 2 }, L)).toMatch(/reached screen 7/);
  expect(backwardsNote(null, L)).toBe('');
});

// ---- Screens the walk cannot work (2026-12-25) -------------------------------

test('screens the walk went past (a drag, a drawing): still a pass, with one plain line that names them, never a warning', async () => {
  const onAskAi = jest.fn();
  const walk = jest.fn(async () => ({
    ran: true, finished: true, steps: 88, stuck: null, problems: [], contents: { total: 9, titles: [], broken: [] },
    skippedScreens: [{ id: 'c0', title: '1 · Noon', position: 1 }, { id: 'c3', title: '4 · Paint', position: 4 }, { id: 'c4', title: '5 · Shade', position: 5 }],
    // What comes with going past screens, and is not the page's doing: their questions, their images, a late error.
    neverRecorded: ['heat_paint', 'shade_routes'], imagesGiven: 12, imagesSeen: 0, scriptErrors: ['TypeError: late'],
  }));
  show({ walk, onAskAi });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-ok')).toHaveTextContent('Walk-through passed: all 9 screens of the contents open and the walk reached the submit.');
  expect(screen.getByTestId('studio-walk-skipped')).toHaveTextContent('Screens 1, 4, 5 need something the walk-through cannot do (dragging or drawing, for example), so it went past them. Try them once yourself before you publish.');
  // Not said as accepted: the answers of those screens were never given.
  expect(screen.getByTestId('studio-walk-ok')).not.toHaveTextContent('submit was accepted');
  for (const id of ['studio-walk-unmet', 'studio-walk-noimage', 'studio-walk-stuck', 'studio-walk-unsure', 'studio-walk-fix']) expect(screen.queryByTestId(id)).toBeNull();
  expect(onAskAi).not.toHaveBeenCalled();
  expect(walkVerdict(project, config())).toBe('ok');
  expect(walkFactsFor(project, config())).toMatchObject({ verdict: 'ok', skippedScreens: ['1 · Noon', '4 · Paint', '5 · Shade'] });
});

test('one screen gone past reads in the singular, and a pass without any keeps its old words', async () => {
  const walk = jest.fn(async () => ({ ran: true, finished: true, steps: 20, stuck: null, problems: [], contents: { total: 6, titles: [], broken: [] }, skippedScreens: [{ id: 'map', title: 'Map', position: 3 }] }));
  show({ walk, onAskAi: jest.fn() });
  await afterWalk();
  expect(await screen.findByTestId('studio-walk-skipped')).toHaveTextContent('Screen 3 needs something the walk-through cannot do (dragging or drawing, for example), so it went past it. Try it once yourself before you publish.');
  forgetWalks();
  const plain = jest.fn(async () => ({ ran: true, finished: true, steps: 20, stuck: null, problems: [], contents: { total: 6, titles: [], broken: [] }, skippedScreens: [] }));
  render(<RegionProvider><StudioWalkCheck project={project} config={config('2026-11-02T00:00:00Z')} walk={plain} onAskAi={jest.fn()} /></RegionProvider>);
  await afterWalk();
  await waitFor(() => expect(screen.getAllByTestId('studio-walk-ok').some((el) => /submit was accepted/.test(el.textContent))).toBe(true));
});
