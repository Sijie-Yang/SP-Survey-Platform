import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ResultsAnalysis from './ResultsAnalysis';
import { RegionProvider } from '../../contexts/RegionContext';

// The page has loaded n responses: the count at the left end of the bar.
// Opens a question card (the first one is open from the start).
const openCard = async (name) => {
  const button = await screen.findByRole('button', { name: new RegExp(`^(Expand|Collapse) analysis: ${name}$`) });
  if (button.getAttribute('aria-expanded') !== 'true') fireEvent.click(button);
  return button;
};
const loaded = (n) => waitFor(() => expect(screen.getByTestId('results-count').textContent).toMatch(new RegExp(`^${n}\\D`)));
import { fetchAdminResponsePage } from '../../lib/adminResults';

jest.mock('../../lib/supabase', () => ({ supabase: null }));
jest.mock('../../lib/skillManager', () => ({ getSkillById: jest.fn() }));
jest.mock('../../lib/projectManager', () => ({ saveProjectFull: jest.fn() }));
jest.mock('./ImagePerceptionPanel', () => () => null);
jest.mock('../../lib/adminResults', () => ({
  fetchAdminResponsePage: jest.fn(),
  fetchOwnerResponsePage: jest.fn(),
  createResponseLoadSession: () => ({ contracts: new Map(), mode: 'auto' }),
}));

// A page written in two languages declares its texts as { en, zh }.
const two = (en, zh) => ({ en, zh });
const config = {
  title: two('Park study', '公园研究'),
  pages: [{ name: 'p1', title: two('Part one', '第一部分'), elements: [
    { type: 'rating', name: 'calm', title: two('I feel calm', '我感到平静'), rateMin: 1, rateMax: 5, minRateDescription: two('Disagree', '不同意'), maxRateDescription: two('Agree', '同意') },
    { type: 'radiogroup', name: 'visits', title: two('Visits', '次数'), choices: [{ value: 'none', text: two('0', '0 次') }, { value: 'some', text: two('1–5', '1–5 次') }] },
    { type: 'boolean', name: 'consent', title: two('I agree', '我同意'), labelTrue: two('Yes', '是'), labelFalse: two('No', '否') },
    { type: 'text', name: 'postcode', title: two('Postcode', '邮编') },
    { type: 'custom', name: 'choice', title: two('Which design', '哪个设计') },
  ] }],
};
const responses = [
  { id: 'one', participant_id: 'p1', responses: { calm: 4, visits: 'none', consent: true, postcode: '2000', choice: { value: 'a' } } },
  { id: 'two', participant_id: 'p2', responses: { calm: 2, visits: 'some', consent: true, postcode: '2010', choice: { value: 'b' } } },
];

test('a study whose texts are written in two languages opens on every Results tab', async () => {
  fetchAdminResponsePage.mockResolvedValueOnce(responses).mockResolvedValue([]);
  render(<RegionProvider><ResultsAnalysis currentProject={{ id: 'p', name: 'Two languages' }} surveyConfig={config} adminMode /></RegionProvider>);
  await loaded(2);
  fireEvent.click(screen.getByRole('tab', { name: /^Questions$/i }));
  expect(await screen.findByTestId('ai-panels')).toBeTruthy();
  expect(screen.getAllByText(/I feel calm/).length).toBeGreaterThan(0);
  for (const name of ['calm', 'visits', 'consent', 'postcode', 'choice']) {
    await openCard(name);
  }
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(expect.arrayContaining(['Overview', 'Questions']));
  const others = screen.getAllByRole('tab').filter((tab) => !/^(Overview|Questions)$/.test(tab.textContent));
  others.forEach((tab) => fireEvent.click(tab));
  fireEvent.click(screen.getByRole('tab', { name: /Response records/i }));
  fireEvent.click(screen.getAllByRole('button', { name: 'View' })[0]);
  expect(await screen.findByText(/我感到平静|I feel calm/)).toBeTruthy();
});
