import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import AdminDashboard from './AdminDashboard';
import {
  checkIsAdmin, copyProjectToAdmin, listAllProjectSummaries, getAdminProjects,
} from '../lib/templateManager';
import { setActiveProject } from '../lib/projectManager';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }), { virtual: true });
jest.mock('../lib/supabase', () => ({ supabase: null }));
jest.mock('../lib/templateManager', () => ({
  ...jest.requireActual('../lib/templateManager'),
  checkIsAdmin: jest.fn(),
  listAllProjectSummaries: jest.fn(),
  getAdminProjects: jest.fn(),
  copyProjectToAdmin: jest.fn(),
}));
jest.mock('../lib/projectManager', () => ({ setActiveProject: jest.fn() }));
jest.mock('../components/SiteGrowthSection', () => () => null);
jest.mock('../components/layout/AdminShell', () => ({ children }) => <div>{children}</div>);
jest.mock('../components/admin/SurveyBuilder', () => (props) => (
  <div data-testid="builder">{props.hideAssistant ? 'assistant hidden' : 'assistant shown'}</div>
));

const project = {
  id: 'proj_src', name: '儿童环境公平', description: '', user_id: 'owner', template_id: null,
  config: { pages: [] }, preloadedImages: [], imageDatasetConfig: {}, metadata: {},
  updated_at: '2026-10-28T00:00:00Z',
};
const copy = {
  ...project, id: 'proj_new', name: '儿童环境公平（副本）', user_id: 'admin',
  metadata: { copiedFrom: { projectId: 'proj_src', projectName: '儿童环境公平' } },
};

// What the light list returns: no configs or media lists.
const summary = (p, extra = {}) => ({
  ...p, config: { pages: p.config?.pages || [] }, preloadedImages: null, imageCount: 3, _summary: true, overview: null, ...extra,
});
const list = (...projects) => ({ projects, complete: true });

async function openProjects() {
  render(<AdminDashboard />);
  fireEvent.click(await screen.findByRole('tab', { name: '项目概览' }));
  await screen.findByText('儿童环境公平');
}

beforeEach(() => {
  checkIsAdmin.mockResolvedValue(true);
  listAllProjectSummaries.mockResolvedValue(list(summary(project)));
  getAdminProjects.mockImplementation(async (ids) => [project, copy].filter((p) => ids.includes(p.id)));
});

test('admin 编辑调查内容 uses the Builder without the old inline AI Assistant', async () => {
  await openProjects();
  fireEvent.click(screen.getByRole('button', { name: '编辑调查内容' }));
  expect((await screen.findByTestId('builder')).textContent).toContain('assistant hidden');
});

test('复制项目 explains, copies into the admin account and opens the copy', async () => {
  copyProjectToAdmin.mockResolvedValue({
    success: true, project: { id: 'proj_new', name: '儿童环境公平（副本）' }, copiedMedia: 2, failedMedia: [],
  });
  await openProjects();
  fireEvent.click(screen.getByRole('button', { name: '复制项目：儿童环境公平' }));
  const dialog = await screen.findByRole('dialog');
  expect((dialog).textContent).toContain('儿童环境公平（副本）');
  expect((dialog).textContent).toContain('原项目不会有任何改动');
  expect((dialog).textContent).toContain('参与者的回答');
  expect(copyProjectToAdmin).not.toHaveBeenCalled();

  listAllProjectSummaries.mockResolvedValue(list(summary(copy), summary(project)));
  fireEvent.click(within(dialog).getByRole('button', { name: '复制' }));
  expect(await within(dialog).findByText(/已创建「儿童环境公平（副本）」/)).toBeTruthy();
  expect(copyProjectToAdmin).toHaveBeenCalledWith('proj_src', expect.any(Object));
  // The table refreshes and tags the copy.
  expect(await screen.findByText('副本')).toBeTruthy();

  fireEvent.click(within(dialog).getByRole('button', { name: '在 Builder 打开副本' }));
  expect(setActiveProject).toHaveBeenCalledWith('proj_new');
  expect(mockNavigate).toHaveBeenCalledWith('/admin');
});

test('a failed copy says the original is unchanged', async () => {
  copyProjectToAdmin.mockRejectedValue(new Error('permission denied'));
  await openProjects();
  fireEvent.click(screen.getByRole('button', { name: '复制项目：儿童环境公平' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '复制' }));
  expect(await screen.findByText(/复制失败：permission denied。原项目没有改动/)).toBeTruthy();
});

test('a list that fails to load shows the error and a retry, not "0 projects"', async () => {
  listAllProjectSummaries.mockRejectedValueOnce(new Error('canceling statement due to statement timeout'));
  render(<AdminDashboard />);
  fireEvent.click(await screen.findByRole('tab', { name: '项目概览' }));
  expect(await screen.findByText(/项目列表没加载出来：canceling statement due to statement timeout/)).toBeTruthy();
  expect(screen.queryByText('暂无项目数据')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByText('儿童环境公平')).toBeTruthy();
});

test('light rows show image counts, and dialogs open with the full project', async () => {
  await openProjects();
  expect(await screen.findByText('3 张')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '编辑调查内容' }));
  await screen.findByTestId('builder');
  expect(getAdminProjects).toHaveBeenCalledWith(['proj_src']);
});

test('the SP-Scheme column comes from the overview row; the diagnosis opens the full project', async () => {
  const site = {
    ...project, id: 'proj_site', name: '上传页面项目',
    config: { pages: [], spSite: { html: '<html><body>hi</body></html>', convertedFrom: 'html' } },
  };
  listAllProjectSummaries.mockResolvedValue(list(summary(site, {
    overview: { site: { hasHtml: true, convertedFrom: 'html', fingerprint: 'f1', hasPackage: false }, questions: [] },
  })));
  getAdminProjects.mockImplementation(async (ids) => [site].filter((p) => ids.includes(p.id)));
  render(<AdminDashboard />);
  fireEvent.click(await screen.findByRole('tab', { name: '项目概览' }));
  fireEvent.click(await screen.findByText('原样导入'));
  expect(getAdminProjects).toHaveBeenCalledWith(['proj_site']);
});

test('before the overview SQL is run the list still works and says what is missing', async () => {
  listAllProjectSummaries.mockResolvedValue({ projects: [summary(project, { imageCount: null })], complete: false });
  await openProjects();
  expect(screen.getByText(/admin_project_overview\.sql/)).toBeTruthy();
  expect(screen.getByText('…')).toBeTruthy();
});

test('the table shows 50 projects per page and pages through the rest', async () => {
  const many = Array.from({ length: 60 }, (_, i) => summary({ ...project, id: `proj_${i}`, name: `项目${i}` }));
  listAllProjectSummaries.mockResolvedValue(list(...many));
  render(<AdminDashboard />);
  fireEvent.click(await screen.findByRole('tab', { name: '项目概览' }));
  expect(await screen.findByText('项目0')).toBeTruthy();
  expect(screen.queryByText('项目50')).toBeNull();
  expect(screen.getByText('1–50，共 60 个项目')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /next page/i }));
  expect(await screen.findByText('项目50')).toBeTruthy();
  expect(screen.queryByText('项目0')).toBeNull();
}, 20000);

// These checks read the Chinese admin texts (the admin screens follow the
// site language; see src/lib/adminLang.js).
// eslint-disable-next-line import/first
import { setAdminLanguage as setAdminLanguageForTest } from '../lib/adminLang';
beforeEach(() => {
  localStorage.setItem('sp-survey-language', 'zh');
  setAdminLanguageForTest('zh');
});
