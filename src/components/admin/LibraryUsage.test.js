import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import LibraryUsage from './LibraryUsage';
import { getLibraryUsage } from '../../lib/libraryUsage';

jest.mock('../../lib/libraryUsage', () => ({ getLibraryUsage: jest.fn() }));

const data = {
  clicks_since: '2026-12-02',
  templates: [
    { id: 'a', name: 'Alpha', preview: 9, download: 0, use: 1, projects: 1, responses: 0 },
    { id: 'b', name: 'Beta', preview: 2, download: 1, use: 3, projects: 4, responses: 120 },
    { id: 'c', name: 'Never touched', preview: 0, download: 0, use: 0, projects: 0, responses: 0 },
  ],
  papers: [
    { id: 'p1', title: 'Paper one', year: 2024, doi: '10.1/x', open: 5, template: 1 },
  ],
};

const names = (table) => within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[1].textContent);

test('ranks templates and papers, sortable by column, hides untouched templates', async () => {
  getLibraryUsage.mockResolvedValue({ data, error: null });
  render(<LibraryUsage />);
  expect(await screen.findByText('Beta')).toBeInTheDocument();
  const [tplTable, paperTable] = screen.getAllByRole('table');
  expect(names(tplTable)).toEqual(['Beta', 'Alpha']);
  fireEvent.click(within(tplTable).getByText('预览'));
  expect(names(tplTable)).toEqual(['Alpha', 'Beta']);
  expect(screen.queryByText('Never touched')).not.toBeInTheDocument();
  expect(within(paperTable).getByText('Paper one · 2024')).toBeInTheDocument();
  expect(within(paperTable).getByRole('link', { name: '打开论文原文' })).toHaveAttribute('href', 'https://doi.org/10.1/x');
  expect(screen.getByText(/点击从 2026-12-02 开始记录/)).toBeInTheDocument();
});

test('says which SQL to run when the function is missing', async () => {
  getLibraryUsage.mockResolvedValue({ data: null, error: 'Could not find the function', missing: true });
  render(<LibraryUsage />);
  expect(await screen.findByText('supabase/library_usage.sql')).toBeInTheDocument();
});

test('period buttons reload with the number of days', async () => {
  getLibraryUsage.mockResolvedValue({ data, error: null });
  render(<LibraryUsage />);
  await screen.findByText('Beta');
  fireEvent.click(screen.getByText('近 30 天'));
  expect(getLibraryUsage).toHaveBeenLastCalledWith(30);
});

// These checks read the Chinese admin texts (the admin screens follow the
// site language; see src/lib/adminLang.js).
// eslint-disable-next-line import/first
import { setAdminLanguage as setAdminLanguageForTest } from '../../lib/adminLang';
beforeEach(() => {
  localStorage.setItem('sp-survey-language', 'zh');
  setAdminLanguageForTest('zh');
});
