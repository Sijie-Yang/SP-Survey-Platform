import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import AdminUsersSection from './AdminUsersSection';
import { getAdminUsers } from '../lib/adminUsersView';
import { getUserSteps } from '../lib/userStepsView';

jest.mock('../lib/adminUsersView', () => ({
  ...jest.requireActual('../lib/adminUsersView'),
  getAdminUsers: jest.fn(),
}));
jest.mock('../lib/userStepsView', () => ({
  ...jest.requireActual('../lib/userStepsView'),
  getUserSteps: jest.fn(),
}));
jest.mock('../lib/adminFollowup', () => ({
  ...jest.requireActual('../lib/adminFollowup'),
  setUserFollowup: jest.fn(),
}));
jest.mock('../lib/supabase', () => ({ supabase: null }));
// eslint-disable-next-line import/first
import { setUserFollowup } from '../lib/adminFollowup';

async function openInfo() {
  await screen.findByTestId('admin-users-next');
  fireEvent.click(screen.getByRole('button', { name: '用户信息' }));
  return screen.getByTestId('admin-users-table');
}

const day = (n) => new Date(Date.now() - n * 86400000).toISOString();
const users = [
  { id: 'u-new', email: 'new@x.org', signed_up: day(2), last_active: day(1), steps: { open: day(1).slice(0, 10) }, projects: 1, published: 0, responses: 0, ai_runs: 3,
    project_list: [{ id: 'proj_a', name: '街道安全感', created_at: day(2), updated_at: day(1), published: false, responses: 0 }] },
  { id: 'u-pub', email: 'pub@x.org', signed_up: day(60), last_active: day(20), steps: { publish: day(40).slice(0, 10) }, projects: 2, published: 1, responses: 12, ai_runs: 5,
    project_list: [{ id: 'proj_b', name: '公园', created_at: day(50), updated_at: day(20), published: true, responses: 12, last_response: day(20) }] },
  { id: 'u-only', email: 'only@x.org', signed_up: day(40), last_active: day(40), steps: {}, projects: 0, published: 0, responses: 0, ai_runs: 0, project_list: [] },
];

beforeEach(() => {
  getAdminUsers.mockResolvedValue({ error: null, data: { users } });
  getUserSteps.mockResolvedValue({ error: null, data: { since: '2026-12-17', weeks: [], accounts: [] } });
});

test('user info: every account, search, and a detail row with projects', async () => {
  render(<AdminUsersSection />);
  const table = await openInfo();
  expect(within(table).getByText('new@x.org')).toBeInTheDocument();
  expect(within(table).getByText('pub@x.org')).toBeInTheDocument();
  expect(within(table).getByText('only@x.org')).toBeInTheDocument();

  fireEvent.change(screen.getByPlaceholderText(/搜邮箱/), { target: { value: '公园' } });
  expect(screen.queryByText('new@x.org')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('pub@x.org'));
  const detail = screen.getByTestId('admin-user-detail-u-pub');
  expect(within(detail).getByText('proj_b')).toBeInTheDocument();
  expect(within(detail).getByText('已发布')).toBeInTheDocument();
});

test('state tiles filter the table', async () => {
  render(<AdminUsersSection />);
  await openInfo();
  fireEvent.click(within(screen.getByTestId('admin-users-info')).getAllByText('流失')[0]);
  const table = screen.getByTestId('admin-users-table');
  expect(within(table).getByText('only@x.org')).toBeInTheDocument();
  expect(within(table).queryByText('new@x.org')).not.toBeInTheDocument();
});

test('churn: where people stopped, who is worth asking, and the weekly table', async () => {
  render(<AdminUsersSection />);
  await screen.findByTestId('admin-users-next');
  fireEvent.click(screen.getByRole('button', { name: '用户流失' }));
  const stops = screen.getByTestId('admin-users-stops');
  expect(within(stops).getByText('只注册')).toBeInTheDocument();
  expect(within(stops).getByText('收到回答')).toBeInTheDocument();
  const asking = screen.getByTestId('admin-users-asking');
  expect(within(asking).getByText('pub@x.org')).toBeInTheDocument();
  expect(within(asking).queryByText('only@x.org')).not.toBeInTheDocument();
  expect(await screen.findByText('走到哪一步')).toBeInTheDocument();
  expect(screen.queryByTestId('user-steps-accounts')).not.toBeInTheDocument();
});

test('next steps: who to contact first, and 已联系 moves them to waiting', async () => {
  setUserFollowup.mockResolvedValue({ error: null, data: { contacted_at: new Date().toISOString(), contacted_stage: 'ended', paper_status: 'none', muted: false, note: '', log: [] } });
  render(<AdminUsersSection />);
  const due = await screen.findByTestId('admin-users-due');
  const rows = within(due).getAllByRole('row').slice(1);
  // pub@x.org: 12 responses, latest 20 days ago → 后期 · 数据收完, P1, first.
  expect(within(rows[0]).getByText('pub@x.org')).toBeInTheDocument();
  expect(within(rows[0]).getByText('后期 · 数据收完')).toBeInTheDocument();
  // only@x.org signed up 40 days ago with nothing: not worth a message any more.
  expect(within(due).queryByText('only@x.org')).not.toBeInTheDocument();
  fireEvent.click(within(rows[0]).getByRole('button', { name: '已联系' }));
  expect(setUserFollowup).toHaveBeenCalledWith('u-pub', 'contacted', 'ended');
  await screen.findByText('已联系、等下次 1 个');
  expect(screen.queryByTestId('admin-users-due')).not.toBeInTheDocument();
  expect(screen.getByText('现在该联系 0 个人')).toBeInTheDocument();
});

test('internal accounts are hidden until asked for', async () => {
  getAdminUsers.mockResolvedValue({ error: null, data: { users: [...users, { ...users[2], id: 'u-me', email: 'me+test@x.org', followup: { internal: true } }] } });
  render(<AdminUsersSection />);
  await screen.findByTestId('admin-users-next');
  fireEvent.click(screen.getByRole('button', { name: '用户信息' }));
  expect(screen.queryByText('me+test@x.org')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '已隐藏 1 个内部账号' }));
  expect(screen.getByText('me+test@x.org')).toBeInTheDocument();
});

test('says which SQL file to run while the function is missing', async () => {
  getAdminUsers.mockResolvedValue({ data: null, error: 'x', missing: true });
  render(<AdminUsersSection />);
  expect(await screen.findByText(/supabase\/admin_users\.sql/)).toBeInTheDocument();
});

// eslint-disable-next-line import/first
import { setAdminLanguage as setAdminLanguageForTest } from '../lib/adminLang';
beforeEach(() => {
  localStorage.setItem('sp-survey-language', 'zh');
  setAdminLanguageForTest('zh');
});
