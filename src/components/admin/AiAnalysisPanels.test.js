import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RegionProvider } from '../../contexts/RegionContext';
import AiAnalysisPanels from './AiAnalysisPanels';
import { generatePanel } from '../../lib/analysisPanels';
import { runAnalysisUnsandboxed } from '../../lib/aiQuestionAnalysis';
import { runAnalysisInSandbox } from '../../lib/aiAnalysisSandbox';

jest.mock('../../lib/agentApi', () => ({ writeQuestionAnalysis: jest.fn() }));
jest.mock('../../lib/aiAnalysisSandbox', () => ({ runAnalysisInSandbox: jest.fn() }));

const IMAGES = ['s1.jpg', 's2.jpg', 's3.jpg', 's4.jpg', 's5.jpg'];
const questions = [
  { name: 'gender', type: 'radiogroup', title: 'Gender', choices: [{ value: 'f', text: 'Female' }, { value: 'm', text: 'Male' }] },
  { name: 'safe', type: 'rating', title: 'Safety', rateMin: 1, rateMax: 5 },
  { name: 'beauty', type: 'rating', title: 'Beauty', rateMin: 1, rateMax: 5 },
];
const rows = Array.from({ length: 6 }, (_, p) => ({
  participant_id: `p${p + 1}`,
  responses: {
    gender: p % 2 ? 'm' : 'f',
    safe: { trials: IMAGES.map((name, i) => ({ value: 1 + i, shown_images: [name], shown_media_ids: [name] })) },
    beauty: { trials: IMAGES.map((name, i) => ({ value: 5 - i, shown_images: [name], shown_media_ids: [name] })) },
  },
}));
const runner = async (code, records) => runAnalysisUnsandboxed(code, records);
// Saved panels start folded: open each one, as a researcher would.
const opened = (view) => {
  view.container.querySelectorAll('[data-testid="ai-panel"] [aria-expanded="false"]').forEach((one) => fireEvent.click(one));
  return view;
};
const show = (panels, onChange = jest.fn()) => opened(render(<RegionProvider><AiAnalysisPanels questions={questions} rows={rows} panels={panels} onChange={onChange} pageHtmlOf={async () => ''} /></RegionProvider>));

test('with nothing picked the button is off', () => {
  show([]);
  expect(screen.getByTestId('ai-panel-generate').disabled).toBe(true);
  expect(screen.queryByTestId('ai-panel')).toBeNull();
});

test('a saved panel shows its groups, each question and the questions side by side', async () => {
  const made = await generatePanel({ questions, picked: ['gender', 'safe', 'beauty'], rows, runner });
  show([made.panel]);
  await screen.findByTestId('ai-panel-together');
  expect(screen.getByTestId('ai-panel-groups').textContent).toMatch(/Female/);
  expect(screen.getAllByTestId('ai-panel-section')).toHaveLength(2);
  expect(screen.getByTestId('ai-panel-together').textContent).toMatch(/SafetyBeauty5-1-1/);
});

test('removing a panel saves the list without it', async () => {
  const made = await generatePanel({ questions, picked: ['gender', 'safe'], rows, runner });
  const onChange = jest.fn(async () => {});
  show([made.panel], onChange);
  await screen.findByTestId('ai-panel-remove');
  fireEvent.click(screen.getByTestId('ai-panel-remove'));
  await waitFor(() => expect(onChange).toHaveBeenCalled());
  expect(onChange.mock.calls[0][0]([made.panel, { id: 'other', questions: ['safe'] }])).toEqual([{ id: 'other', questions: ['safe'] }]);
});

test('regenerating keeps the place and id of the panel', async () => {
  const made = await generatePanel({ questions, picked: ['gender', 'safe'], rows, runner });
  const onChange = jest.fn(async () => {});
  show([made.panel], onChange);
  await screen.findByTestId('ai-panel-regenerate');
  fireEvent.click(screen.getByTestId('ai-panel-regenerate'));
  await waitFor(() => expect(onChange).toHaveBeenCalled());
  const next = onChange.mock.calls[0][0]([{ id: 'first', questions: ['beauty'] }, made.panel]);
  expect(next.map((p) => p.id)).toEqual(['first', made.panel.id]);
  expect(next[1].questions).toEqual(['gender', 'safe']);
});

describe('scale and the researcher\'s own request', () => {
  const scaleQuestions = [
    ...questions,
    { name: 'calm', type: 'rating', title: 'I feel calm', rateMin: 1, rateMax: 5 },
    { name: 'tense', type: 'rating', title: 'I feel tense', rateMin: 1, rateMax: 5 },
  ];
  const scaleRows = rows.map((row, p) => ({ ...row, responses: { ...row.responses, calm: 1 + (p % 5), tense: 5 - (p % 5) } }));
  const showScale = (panels, onChange = jest.fn(async () => {})) => opened(render(<RegionProvider><AiAnalysisPanels questions={scaleQuestions} rows={scaleRows} panels={panels} onChange={onChange} pageHtmlOf={async () => ''} /></RegionProvider>));

  test('picked statements show one scale score; clicking a statement marks it reverse-worded and saves the mark', async () => {
    const made = await generatePanel({ questions: scaleQuestions, picked: ['calm', 'tense'], rows: scaleRows, runner });
    const onChange = jest.fn(async () => {});
    showScale([made.panel], onChange);
    await screen.findByTestId('ai-panel-scale');
    const chips = screen.getAllByTestId('ai-panel-reverse');
    expect(chips.map((c) => c.textContent)).toEqual(['I feel calm', 'I feel tense']);
    fireEvent.click(chips[1]);
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const [next] = onChange.mock.calls[0][0]([made.panel]);
    expect(next.reverse).toEqual({ tense: true });
    expect(next.id).toBe(made.panel.id);
  });

  test('a saved mark shows on the statement and in the numbers', async () => {
    const made = await generatePanel({ questions: scaleQuestions, picked: ['calm', 'tense'], rows: scaleRows, runner, reverse: { tense: true } });
    showScale([made.panel]);
    await screen.findByTestId('ai-panel-scale');
    expect(screen.getAllByTestId('ai-panel-reverse').map((c) => c.textContent)).toEqual(['I feel calm', 'I feel tense · reversed']);
    // calm 1..5 and tense 5..1 turned round are the same answers: each person's score is their calm answer.
    expect(screen.getByTestId('ai-panel-scale').textContent).toMatch(/n=6 · mean=2\.67/);
  });

  test('the model\'s answer to the request is its own section and says the numbers are not checked', async () => {
    const code = 'function analyze(records) { return { blocks: [{ type: "table", title: "Calm by gender", columns: ["gender", "n"], rows: [["f", records.filter(function (r) { return r.answer.gender === "f"; }).length]] }] }; }';
    const made = await generatePanel({ questions: scaleQuestions, picked: ['gender', 'calm'], rows: scaleRows, runner, ask: 'How many women', request: async () => ({ code, model: 'test-model' }) });
    runAnalysisInSandbox.mockImplementation(runner);
    showScale([made.panel]);
    const section = await screen.findByTestId('ai-panel-ask-answer');
    expect(section.textContent).toMatch(/computed by code that test-model wrote for your request\. The platform has not checked these numbers/);
    expect(section.textContent).toMatch(/Calm by gender/);
    expect(screen.queryByTestId('ai-panel-ask-failed')).toBeNull();
  });

  test('when nothing could be added for the request, the panel says so once', async () => {
    const made = await generatePanel({ questions: scaleQuestions, picked: ['gender', 'calm'], rows: scaleRows, runner, ask: 'Something', request: async () => ({ code: 'function analyze() { return { blocks: [] }; }', model: 'm' }) });
    showScale([made.panel]);
    expect((await screen.findByTestId('ai-panel-ask-failed')).textContent).toMatch(/Nothing was added for what you asked/);
    expect(screen.queryByTestId('ai-panel-ask-answer')).toBeNull();
  });
});

test('a table of statements shows the survey\'s own wording; clicking a statement saves the researcher\'s mark', async () => {
  runAnalysisInSandbox.mockImplementation(runner);
  const table = {
    name: 'alert', type: 'matrix', title: 'How alert are you',
    rows: [{ value: 's1', text: 'I stay alert' }, { value: 's2', text: 'I feel fully relaxed' }, { value: 's3', text: 'I watch the exits' }],
    columns: [{ value: '1', text: 'Disagree' }, { value: '2', text: 'Neutral' }, { value: '3', text: 'Agree' }],
  };
  const people = Array.from({ length: 6 }, (_, p) => ({ participant_id: `q${p + 1}`, responses: { alert: { type: 'matrix', answer: { s1: '3', s2: '1', s3: p % 2 ? '3' : '2' }, shown_images: [], shown_media_ids: [] } } }));
  const made = await generatePanel({ questions: [table], picked: ['alert'], rows: people, site: true, runner });
  const onChange = jest.fn(async () => {});
  opened(render(<RegionProvider><AiAnalysisPanels questions={[table]} rows={people} site panels={[made.panel]} onChange={onChange} pageHtmlOf={async () => ''} /></RegionProvider>));
  const chips = await screen.findAllByTestId('ai-panel-statement');
  expect(chips.map((c) => c.textContent)).toEqual(['I stay alert', 'I feel fully relaxed', 'I watch the exits']);
  fireEvent.click(chips[1]);
  await waitFor(() => expect(onChange).toHaveBeenCalled());
  expect(onChange.mock.calls[0][0]([made.panel])[0].reverse).toEqual({ 'alert.s2': true });
});
