import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RegionProvider } from '../../contexts/RegionContext';
import AiAnalysisPanels from './AiAnalysisPanels';
import { generatePanel } from '../../lib/analysisPanels';
import { runAnalysisUnsandboxed } from '../../lib/aiQuestionAnalysis';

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
const show = (panels, onChange = jest.fn()) => render(<RegionProvider><AiAnalysisPanels questions={questions} rows={rows} panels={panels} onChange={onChange} pageHtmlOf={async () => ''} /></RegionProvider>);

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
