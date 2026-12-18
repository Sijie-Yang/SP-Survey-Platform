import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import AdminDashboard from './AdminDashboard';
import { RegionProvider } from '../contexts/RegionContext';
import { checkIsAdmin, listAllTemplateSummaries } from '../lib/templateManager';
import { resolveCoverStatuses } from '../lib/templateCover';

jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }), { virtual: true });
jest.mock('../lib/supabase', () => ({ supabase: null }));
jest.mock('../lib/templateManager', () => ({
  ...jest.requireActual('../lib/templateManager'),
  checkIsAdmin: jest.fn(),
  listAllTemplateSummaries: jest.fn(),
  getAdminTemplates: jest.fn(),
}));
jest.mock('../lib/templateCover', () => ({
  ...jest.requireActual('../lib/templateCover'),
  resolveCoverStatuses: jest.fn(),
}));
jest.mock('../lib/projectManager', () => ({ setActiveProject: jest.fn() }));
jest.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'admin' } }) }));
jest.mock('../components/SiteGrowthSection', () => () => null);

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.setItem('sp-survey-language', 'en');
  checkIsAdmin.mockResolvedValue(true);
  resolveCoverStatuses.mockResolvedValue({});
  listAllTemplateSummaries.mockResolvedValue({ templates: [], complete: true });
});

test('the admin dashboard follows the site language and switches on the spot', async () => {
  render(<RegionProvider><AdminDashboard /></RegionProvider>);
  expect(await screen.findByText('Platform admin')).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: 'Templates' }));
  expect(await screen.findByRole('button', { name: 'Export template library CSV' })).toBeTruthy();
  expect(screen.queryByText('模板管理')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: /Language/ }));
  fireEvent.click(within(screen.getByRole('menu')).getByText('简体中文'));
  expect(await screen.findByText('平台管理')).toBeTruthy();
  expect(screen.getByRole('tab', { name: '模板管理' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '导出模板库 CSV' })).toBeTruthy();
  expect(localStorage.getItem('sp-survey-language')).toBe('zh');
});
