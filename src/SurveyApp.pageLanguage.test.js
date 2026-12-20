import React from 'react';
import '@testing-library/jest-dom';
import { act, render, screen, within } from '@testing-library/react';
import SurveyApp from './SurveyApp';

const mockSite = {
  title: 'Two languages', locale: 'en',
  pages: [{ name: 'p', elements: [{ type: 'rating', name: 'calm', title: 'Calm?', rateMin: 1, rateMax: 5 }] }],
  spSite: { id: 's1', html: '<!doctype html><html lang="en"><body>page</body></html>' },
};
const mockClassic = { title: 'Classic', locale: 'en', showProgressBar: 'off', pages: [{ name: 'p', elements: [{ type: 'text', name: 'a', title: 'A' }] }] };
let mockConfig = mockSite;
jest.mock('./lib/projectManager', () => ({
  getParticipantProject: async () => ({ id: 'lang_study', _surveyConfig: mockConfig, preloadedImages: [] }),
}));
jest.mock('./lib/supabase', () => ({ isSupabaseConfigured: () => false, saveSurveyResponse: jest.fn() }));
jest.mock('./lib/liveSurveyManager', () => ({ getProjectLiveAccess: async () => ({ gated: false, allowed: true }), formatLiveWindow: () => '' }));
jest.mock('./lib/surveyPublicApi', () => ({ claimBalanceNumber: async () => null, completeBalanceClaim: async () => false, countProjectResponses: async () => 0, fetchConditionCounts: async () => null }));

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  mockConfig = mockSite;
  window.history.replaceState({}, '', '/survey?project=lang_study');
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
afterEach(() => { localStorage.clear(); sessionStorage.clear(); });

function seedDraft(config) {
  localStorage.setItem('survey_draft_lang_study_existing', JSON.stringify({
    participantId: 'existing', surveyData: {}, currentPageNo: 0, finalSurveyJson: config, savedAt: Date.now(),
  }));
}

function pageSays(text) {
  const frame = screen.getByTestId('sp-site-frame');
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, data: { source: 'sp-site', type: 'page', page: { lang: 'en', text } } }));
  });
}

test('someone who comes back is asked to continue in the language they were reading', async () => {
  localStorage.setItem('spPageLanguage:lang_study', 'ja');
  seedDraft(mockSite);
  render(<SurveyApp />);
  const dialog = await screen.findByRole('dialog', {}, { timeout: 5000 });
  expect(within(dialog).getByText('前回の続きから再開しますか？')).toBeInTheDocument();
});

// The first test mounts the whole survey app cold; on a busy CI runner that takes longer than the 1 s default.
test('with nothing kept, the continue dialog is in the study language', async () => {
  seedDraft(mockSite);
  render(<SurveyApp />);
  const dialog = await screen.findByRole('dialog', {}, { timeout: 5000 });
  expect(within(dialog).getByText('Resume previous session?')).toBeInTheDocument();
});

test('a kept page language never changes a study that is not an AI-written page', async () => {
  mockConfig = mockClassic;
  localStorage.setItem('spPageLanguage:lang_study', 'ja');
  seedDraft(mockClassic);
  render(<SurveyApp />);
  const dialog = await screen.findByRole('dialog', {}, { timeout: 5000 });
  expect(within(dialog).getByText('Resume previous session?')).toBeInTheDocument();
});

test('what the page shows is kept on this device for the next visit', async () => {
  render(<SurveyApp />);
  await screen.findByTestId('sp-site-frame', {}, { timeout: 5000 });
  // The frame starts listening in an effect, just after it is on screen.
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  pageSays('请选择你觉得更安全的街道，然后点击下一页继续。');
  expect(localStorage.getItem('spPageLanguage:lang_study')).toBe('zh');
  pageSays('Please choose the street you think is safer, then press next to continue with the survey.');
  expect(localStorage.getItem('spPageLanguage:lang_study')).toBe('en');
});
