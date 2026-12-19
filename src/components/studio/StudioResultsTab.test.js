import React from 'react';
import { act, render, screen } from '@testing-library/react';
import StudioResultsTab from './StudioResultsTab';

jest.mock('./studioUi', () => {
  const actual = jest.requireActual('./studioUi');
  return { ...actual, useL: () => (en, zh) => zh };
});
jest.mock('../../lib/studioData', () => ({ countStudioResponses: jest.fn(), countStudioTestFills: jest.fn() }));
let reportPeople = null;
jest.mock('../admin/ResultsAnalysis', () => ({
  __esModule: true,
  default: ({ onProgressPeople, studio, studioLead }) => { reportPeople = onProgressPeople; return <div data-testid="analysis" data-studio={String(studio)}>{studioLead}</div>; },
}));

const taskPage = { spSite: { html: '<script>SPSite.watchLocation(() => {}); SPSite.getContinueLink();</script>' } };
const plainPage = { spSite: { html: '<script>SPSite.answer("a", 1)</script>' } };
const counts = (count, reload = jest.fn()) => ({ count, tests: 0, latest: null, version: 1, reload });

beforeEach(() => { reportPeople = null; });

test('a task page with nobody submitted yet still opens the analysis, which shows who is part-way', async () => {
  render(<StudioResultsTab project={{ id: 'p' }} config={taskPage} counts={counts(0)} published />);
  expect(await screen.findByTestId('analysis')).toBeTruthy();
  expect(screen.queryByTestId('studio-results-empty')).toBeNull();
  expect(screen.getByTestId('analysis').getAttribute('data-studio')).toBe('true');
});

test('the response count sits in the analysis bar, with no lines of text around it', async () => {
  render(<StudioResultsTab project={{ id: 'p' }} config={plainPage} counts={{ ...counts(7), latest: 3, version: 2 }} published />);
  await screen.findByTestId('analysis');
  expect(screen.getByTestId('studio-response-count').textContent).toBe('7');
  expect(screen.getByTestId('studio-results').textContent).toBe('7份回答');
});

test('someone finishing while the page is open counts the responses again', async () => {
  const reload = jest.fn();
  render(<StudioResultsTab project={{ id: 'p' }} config={taskPage} counts={counts(1, reload)} published />);
  await screen.findByTestId('analysis');
  await act(async () => { reportPeople([{ status: 'in_progress' }]); });
  const before = reload.mock.calls.length;
  await act(async () => { reportPeople([{ status: 'finished' }]); });
  expect(reload.mock.calls.length).toBeGreaterThan(before);
});

test('a page without progress keeps the empty card', () => {
  render(<StudioResultsTab project={{ id: 'p' }} config={plainPage} counts={counts(0)} published />);
  expect(screen.getByTestId('studio-results-empty')).toBeTruthy();
});
