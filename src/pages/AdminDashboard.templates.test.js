import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import AdminDashboard from './AdminDashboard';
import { checkIsAdmin, listAllTemplateSummaries, getAdminTemplates } from '../lib/templateManager';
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
jest.mock('../components/layout/AdminShell', () => ({ children }) => <div>{children}</div>);
jest.mock('../components/admin/SurveyBuilder', () => (props) => (
  <div data-testid="builder">{(props.initialConfig?.pages || []).length} pages</div>
));

const full = {
  id: '2025-test-tpl', name: '测试模板', author: 'A', year: '2025', category: 'Paper', tags: [],
  config: { pages: [{ name: 'p1', elements: [] }] }, preloadedImages: [{ url: 'https://m/x.jpg', name: 'x.jpg' }],
  imageDatasetConfig: {}, is_approved: true, createdAt: '2026-11-01T00:00:00Z',
};
const row = (t, extra = {}) => ({ ...t, config: {}, preloadedImages: t.preloadedImages.slice(0, 1), imageCount: 37, _summary: true, ...extra });

async function openTemplates() {
  render(<AdminDashboard />);
  fireEvent.click(await screen.findByRole('tab', { name: '模板管理' }));
}

beforeEach(() => {
  jest.clearAllMocks();
  checkIsAdmin.mockResolvedValue(true);
  resolveCoverStatuses.mockResolvedValue({});
  listAllTemplateSummaries.mockResolvedValue({ templates: [row(full)], complete: true });
  getAdminTemplates.mockResolvedValue([full]);
});

test('list rows show the image count from the database, not the cover entries', async () => {
  await openTemplates();
  expect(await screen.findByText('测试模板')).toBeTruthy();
  expect(screen.getByText('37 张')).toBeTruthy();
  expect(resolveCoverStatuses).toHaveBeenCalledWith([expect.objectContaining({ id: '2025-test-tpl' })]);
});

test('a failed list shows the error and a retry, not "no templates"', async () => {
  listAllTemplateSummaries.mockRejectedValueOnce(new Error('statement timeout'));
  await openTemplates();
  expect(await screen.findByText(/模板列表没加载出来：statement timeout/)).toBeTruthy();
  expect(screen.queryByText('暂无模板数据')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByText('测试模板')).toBeTruthy();
});

test('before the SQL is run the count shows … and the page says why', async () => {
  listAllTemplateSummaries.mockResolvedValue({ templates: [row(full, { imageCount: null })], complete: false });
  await openTemplates();
  expect(await screen.findByText('…')).toBeTruthy();
  expect(screen.getByText(/admin_project_overview\.sql/)).toBeTruthy();
});

test('编辑调查内容 reads the full template before opening the builder', async () => {
  await openTemplates();
  await screen.findByText('测试模板');
  fireEvent.click(screen.getByRole('button', { name: '编辑调查内容' }));
  expect(await screen.findByTestId('builder')).toBeTruthy();
  expect(getAdminTemplates).toHaveBeenCalledWith(['2025-test-tpl']);
});

// These checks read the Chinese admin texts (the admin screens follow the
// site language; see src/lib/adminLang.js).
// eslint-disable-next-line import/first
import { setAdminLanguage as setAdminLanguageForTest } from '../lib/adminLang';
beforeEach(() => {
  localStorage.setItem('sp-survey-language', 'zh');
  setAdminLanguageForTest('zh');
});
