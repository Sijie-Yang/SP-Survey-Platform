import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { CandidatePapers } from './ResearchDeepSearch';

jest.mock('../../lib/researchPaperStore', () => ({}));
jest.mock('../../lib/templateManager', () => ({}));
jest.mock('../../lib/researchSearch', () => ({}));

describe('CandidatePapers', () => {
  it('shows nothing without candidates', () => {
    const { container } = render(<CandidatePapers rows={[]} busyIds={new Set()} onDecide={() => {}} />);
    expect(container.innerHTML).toBe('');
  });

  it('lists candidates with a DOI link and approve / reject', () => {
    const onDecide = jest.fn();
    const paper = { id: 'p1', title: 'A new perception survey', doi: '10.5555/new.1', year: 2026, venue: 'LUP', sources: ['weekly_scan', 'crossref'] };
    render(<CandidatePapers rows={[paper]} busyIds={new Set()} onDecide={onDecide} />);
    expect(screen.getByText('待审核候选 1 篇')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'A new perception survey' }).getAttribute('href')).toBe('https://doi.org/10.5555/new.1');
    fireEvent.click(screen.getByRole('button', { name: '通过' }));
    fireEvent.click(screen.getByRole('button', { name: '拒绝' }));
    expect(onDecide.mock.calls.map((c) => c[1])).toEqual(['approved', 'rejected']);
  });

  it('shows what a user sent with a suggestion', () => {
    const paper = { id: 'p2', title: 'T', sources: ['user_submitted'], raw_meta: { submissions: [{ at: '2026-12-01T02:00:00Z', note: 'on topic', pdf_url: 'https://media.example/x.pdf' }] } };
    render(<CandidatePapers rows={[paper]} busyIds={new Set()} onDecide={() => {}} />);
    expect(screen.getByTestId('candidate-submission').textContent).toContain('备注：on topic');
    expect(screen.getByRole('link', { name: 'PDF' }).getAttribute('href')).toBe('https://media.example/x.pdf');
  });
});

// These checks read the Chinese admin texts (the admin screens follow the
// site language; see src/lib/adminLang.js).
// eslint-disable-next-line import/first
import { setAdminLanguage as setAdminLanguageForTest } from '../../lib/adminLang';
beforeEach(() => {
  localStorage.setItem('sp-survey-language', 'zh');
  setAdminLanguageForTest('zh');
});
