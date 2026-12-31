// A participant who refreshes the page (or comes back from a continue link) goes on
// from their draft. The time on the survey must count from when they first started,
// not from the refresh: otherwise a careful participant is flagged "too fast".
import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SurveyApp from './SurveyApp';

const mockSurvey = () => ({
  title: 'Street study',
  showProgressBar: 'off',
  pages: [
    { name: 'p1', elements: [{ type: 'text', name: 'feel', title: 'How do you feel' }] },
    { name: 'p2', elements: [{ type: 'text', name: 'why', title: 'Why' }] },
  ],
});

jest.mock('./lib/projectManager', () => ({
  getParticipantProject: async (id) => ({ id, _surveyConfig: mockSurvey(), preloadedImages: [] }),
  resolveSurveySlug: async () => null,
}));
jest.mock('./lib/supabase', () => ({
  isSupabaseConfigured: () => false,
  saveSurveyResponse: jest.fn(async () => ({ success: true, data: { id: 'r1' }, storage: 'supabase' })),
}));
jest.mock('./lib/liveSurveyManager', () => ({ getProjectLiveAccess: async () => ({ gated: false, allowed: true }), formatLiveWindow: () => '' }));
jest.mock('./lib/surveyPublicApi', () => ({
  claimBalanceNumber: jest.fn(async () => null),
  completeBalanceClaim: jest.fn(async () => true),
  countProjectResponses: async () => 0,
  fetchConditionCounts: async () => null,
}));

const { saveSurveyResponse } = jest.requireMock('./lib/supabase');
let clock;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  clock = 1_800_000_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  saveSurveyResponse.mockReset().mockResolvedValue({ success: true, data: { id: 'r1' }, storage: 'supabase' });
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.history.replaceState({}, '', '/survey?project=streets');
});
afterEach(() => jest.restoreAllMocks());

async function answer(name, value) {
  const box = await screen.findByRole('textbox', { name });
  fireEvent.change(box, { target: { value } });
  fireEvent.blur(box);
}

test('after a refresh the survey time still counts from the first start', async () => {
  const first = render(<SurveyApp />);
  await answer('How do you feel', 'calm');
  clock += 90_000; // 90 s on the first page
  fireEvent.click(screen.getByRole('button', { name: /next/i }));
  await screen.findByRole('textbox', { name: 'Why' });
  await answer('Why', 'trees');
  await waitFor(() => expect(Object.keys(localStorage).some((k) => k.startsWith('survey_draft_'))).toBe(true), { timeout: 3000 });
  first.unmount();

  clock += 10_000; // the refresh
  render(<SurveyApp />);
  fireEvent.click(await screen.findByRole('button', { name: /continue|resume|继续/i }));
  await screen.findByRole('textbox', { name: 'Why' });
  clock += 5_000;
  fireEvent.click(screen.getByRole('button', { name: /complete/i }));
  await waitFor(() => expect(saveSurveyResponse).toHaveBeenCalledTimes(1));
  const timing = saveSurveyResponse.mock.calls[0][0].survey_metadata.timing;
  expect(timing.total_seconds).toBe(105);
  expect(timing.page_seconds.p1).toBe(90);
});
