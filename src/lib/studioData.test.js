import {
  countStudioResponses,
  loadStudioProject,
  loadStudioRelease,
  publishStudioProject,
  removeStudioProject,
  restoreStudioVersion,
  pageWriteAllowed,
  writeStudioProject,
} from './studioData';
import { isSupabaseConfigured } from './supabase';
import {
  deleteProject,
  getProjectById,
  getProjectDraftStamp,
  getProjectReleaseState,
  publishProjectConfig,
  releaseProjectVersion,
  saveProjectDraftOptimistic,
  saveProjectFull,
} from './projectManager';
import { countOwnerResponses } from './adminResults';
import { deleteImagesFromR2, isR2Configured, listImagesFromR2 } from './r2';
import { checkIsAdmin } from './templateManager';

jest.mock('./supabase', () => ({ isSupabaseConfigured: jest.fn() }));
jest.mock('./projectManager', () => ({
  createProject: jest.fn(),
  deleteProject: jest.fn(),
  getProjectById: jest.fn(),
  getProjectDraftStamp: jest.fn(),
  getProjectReleaseState: jest.fn(),
  getUserProjects: jest.fn(),
  publishProjectConfig: jest.fn(),
  releaseProjectVersion: jest.fn(),
  saveProjectDraftOptimistic: jest.fn(),
  saveProjectFull: jest.fn(),
}));
jest.mock('./adminResults', () => ({ countOwnerResponses: jest.fn() }));
jest.mock('./r2', () => ({ deleteImagesFromR2: jest.fn(), isR2Configured: jest.fn(), listImagesFromR2: jest.fn() }));
jest.mock('./surveyStorage', () => ({ loadSurveyConfig: jest.fn() }));
jest.mock('./templateManager', () => ({ checkIsAdmin: jest.fn() }));
jest.mock('./studioResults', () => ({ loadStudioResponses: jest.fn(), studioExportRows: jest.fn() }));

const stored = (overrides = {}) => ({
  id: 'p1',
  userId: 'u1',
  name: 'Study',
  preloadedImages: [],
  draftUpdatedAt: '2026-01-01T00:00:00Z',
  _surveyConfig: { pages: [], title: 'A' },
  ...overrides,
});

beforeEach(() => {
  isSupabaseConfigured.mockReturnValue(true);
  getProjectById.mockResolvedValue(stored());
  saveProjectFull.mockResolvedValue({ success: true });
  saveProjectDraftOptimistic.mockResolvedValue({ success: true, draftUpdatedAt: '2026-01-02T00:00:00Z' });
});

afterEach(() => sessionStorage.clear());

test('on the platform a project read without an owner (someone else\'s) is not found', async () => {
  getProjectById.mockResolvedValue(stored({ userId: null }));
  expect(await loadStudioProject('p1')).toBeNull();
  isSupabaseConfigured.mockReturnValue(false);
  expect(await loadStudioProject('p1')).toMatchObject({ id: 'p1' });
});

test('the release participants get is read for release-managed projects only', async () => {
  getProjectReleaseState.mockResolvedValue({ release_managed: true, survey_config_published: { title: 'v1' }, published_media: { preloadedImages: [] } });
  expect(await loadStudioRelease('p1')).toEqual({ config: { title: 'v1' }, media: { preloadedImages: [] } });
  getProjectReleaseState.mockResolvedValue({ release_managed: false });
  expect(await loadStudioRelease('p1')).toBeUndefined();
  getProjectReleaseState.mockRejectedValue(new Error('offline'));
  expect(await loadStudioRelease('p1')).toBeNull();
});

test('a project read in full gives its live version without another read', async () => {
  getProjectReleaseState.mockClear();
  const project = { id: 'p1' };
  Object.defineProperty(project, '_releaseState', {
    value: { release_managed: true, survey_config_published: { title: 'v2' }, published_media: {} },
  });
  expect(await loadStudioRelease('p1', project)).toEqual({ config: { title: 'v2' }, media: {} });
  expect(getProjectReleaseState).not.toHaveBeenCalled();
  // Another project's row is never used.
  getProjectReleaseState.mockResolvedValue({ release_managed: true, survey_config_published: { title: 'v9' }, published_media: {} });
  expect(await loadStudioRelease('p2', project)).toEqual({ config: { title: 'v9' }, media: {} });
});

test('a config change is a patch on the fresh draft, saved with its draft stamp', async () => {
  const result = await writeStudioProject('p1', (fresh, config) => ({ config: { ...config, responseQuota: 50 } }));
  expect(saveProjectDraftOptimistic).toHaveBeenCalledWith('p1', { pages: [], title: 'A', responseQuota: 50 }, { expectedDraftUpdatedAt: '2026-01-01T00:00:00Z' });
  expect(saveProjectFull).not.toHaveBeenCalled();
  expect(result).toMatchObject({ success: true, project: { name: 'Study', draftUpdatedAt: '2026-01-02T00:00:00Z', _surveyConfig: { responseQuota: 50 } } });
});

test('when another write landed first, the change is applied again to the newer draft', async () => {
  getProjectById
    .mockResolvedValueOnce(stored())
    .mockResolvedValueOnce(stored({ draftUpdatedAt: '2026-01-03T00:00:00Z', _surveyConfig: { pages: [], title: 'Changed elsewhere' } }));
  saveProjectDraftOptimistic
    .mockResolvedValueOnce({ success: false, conflict: true, error: 'conflict' })
    .mockResolvedValueOnce({ success: true, draftUpdatedAt: '2026-01-04T00:00:00Z' });
  const result = await writeStudioProject('p1', (fresh, config) => ({ config: { ...config, responseQuota: 50 } }));
  expect(saveProjectDraftOptimistic).toHaveBeenCalledTimes(2);
  expect(saveProjectDraftOptimistic.mock.calls[1]).toEqual(['p1', { pages: [], title: 'Changed elsewhere', responseQuota: 50 }, { expectedDraftUpdatedAt: '2026-01-03T00:00:00Z' }]);
  expect(result.success).toBe(true);
});

test('row fields (name, media list) are saved on the fresh row; a no-op writes nothing', async () => {
  const result = await writeStudioProject('p1', () => ({ fields: { name: 'Renamed' } }));
  expect(saveProjectFull).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1', name: 'Renamed', preloadedImages: [] }), { pages: [], title: 'A' });
  expect(saveProjectFull.mock.calls[0][0]).not.toHaveProperty('_surveyConfig');
  expect(result.project.name).toBe('Renamed');
  saveProjectFull.mockClear();
  expect(await writeStudioProject('p1', (fresh, config) => ({ config: { ...config } }))).toMatchObject({ success: true, unchanged: true });
  expect(saveProjectFull).not.toHaveBeenCalled();
  expect(saveProjectDraftOptimistic).not.toHaveBeenCalled();
});

test('without the draft RPC a config change falls back to a full save', async () => {
  saveProjectDraftOptimistic.mockResolvedValue({ success: false, code: 'DRAFT_SAVE_RPC_MISSING', error: 'missing' });
  const result = await writeStudioProject('p1', (fresh, config) => ({ config: { ...config, title: 'B' } }));
  expect(saveProjectFull).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }), { pages: [], title: 'B' });
  expect(result.success).toBe(true);
});

test('a write keeps a classic working copy with unsaved edits and drops a clean one', async () => {
  sessionStorage.setItem('project_editing_states', JSON.stringify({ p1: { hasUnsavedChanges: true }, p2: { hasUnsavedChanges: false } }));
  await writeStudioProject('p1', () => ({ fields: { name: 'X' } }));
  expect(JSON.parse(sessionStorage.getItem('project_editing_states')).p1).toEqual({ hasUnsavedChanges: true });
  getProjectById.mockResolvedValue(stored({ id: 'p2' }));
  await writeStudioProject('p2', () => ({ fields: { name: 'Y' } }));
  expect(JSON.parse(sessionStorage.getItem('project_editing_states')).p2).toBeUndefined();
});

test('a study is deleted before its images, and a failed delete keeps the images', async () => {
  isR2Configured.mockReturnValue(true);
  listImagesFromR2.mockResolvedValue({ success: true, images: [{ key: 'u1/p1/a.jpg' }, { key: 'templates/x.jpg' }] });
  deleteImagesFromR2.mockResolvedValue({ success: true });
  deleteProject.mockResolvedValueOnce({ success: false, error: 'denied' });
  expect(await removeStudioProject('p1', { userId: 'u1' })).toMatchObject({ success: false });
  expect(deleteImagesFromR2).not.toHaveBeenCalled();
  deleteProject.mockResolvedValueOnce({ success: true });
  expect(await removeStudioProject('p1', { userId: 'u1' })).toMatchObject({ success: true });
  expect(deleteImagesFromR2).toHaveBeenCalledWith(['u1/p1/a.jpg'], { allowedPrefix: 'u1/p1/' });
  expect(deleteProject.mock.invocationCallOrder[1]).toBeLessThan(deleteImagesFromR2.mock.invocationCallOrder[0]);
});

test('the response count matches the download: practice runs are left out unless the survey includes them', async () => {
  countOwnerResponses.mockImplementation(async (id, { filters } = {}) => (filters ? 3 : 10));
  expect(await countStudioResponses('p1', {})).toBe(7);
  expect(countOwnerResponses).toHaveBeenLastCalledWith('p1', { filters: { 'survey_metadata->>practice_mode': 'eq.true' } });
  // With practice included, test fills (sample images) are still taken off.
  expect(await countStudioResponses('p1', { includeResearcherPractice: true })).toBe(7);
  expect(countOwnerResponses).toHaveBeenLastCalledWith('p1', { filters: { 'survey_metadata->>practice_reason': 'eq.preview_media_library' } });
  countOwnerResponses.mockImplementation(async (id, { filters } = {}) => (filters ? null : 10));
  expect(await countStudioResponses('p1', {})).toBeNull();
  countOwnerResponses.mockResolvedValue(0);
  expect(await countStudioResponses('p1', {})).toBe(0);
});

test('a page-only draft the database refuses gets the SQL hint for admins only', async () => {
  publishProjectConfig.mockResolvedValue({ success: false, error: 'draft has no pages' });
  checkIsAdmin.mockResolvedValue(true);
  expect(await publishStudioProject('p1')).toMatchObject({ code: 'site-pages-sql' });
  checkIsAdmin.mockResolvedValue(false);
  expect(await publishStudioProject('p1')).toMatchObject({ code: 'site-pages-unsupported' });
  publishProjectConfig.mockResolvedValue({ success: false, error: 'network' });
  expect(await publishStudioProject('p1')).toMatchObject({ code: 'failed', error: 'network' });
});

test('restoring a version publishes it again from the current draft stamp', async () => {
  getProjectById.mockResolvedValue(stored());
  releaseProjectVersion.mockResolvedValue({ publishedVersion: 4, restoredFrom: 2 });
  expect(await restoreStudioVersion('p1', 2)).toMatchObject({ success: true, publishedVersion: 4 });
  expect(releaseProjectVersion).toHaveBeenCalledWith('p1', '2026-01-01T00:00:00Z', { restoreVersion: 2 });
  releaseProjectVersion.mockRejectedValue(new Error('This historical snapshot has no media manifest and cannot be restored as a complete release.'));
  expect(await restoreStudioVersion('p1', 1)).toMatchObject({ success: false, code: 'old' });
  releaseProjectVersion.mockRejectedValue(new Error('conflict: refresh the draft before releasing'));
  expect(await restoreStudioVersion('p1', 1)).toMatchObject({ success: false, code: 'conflict' });
});

// Seen on production (2026-12-23): the AI's fix was saved, then the page from before it was written
// back over it, and the next fix was made on the old page.
describe('a Studio write never puts an older page over the stored one', () => {
  const page = (html, extra = {}) => ({ pages: [], title: 'A', spSite: { id: 's1', html }, ...extra });

  test('a whole survey made on an older page is refused, and the stored study is handed back', async () => {
    getProjectById.mockResolvedValue(stored({ _surveyConfig: page('<p>fixed</p>') }));
    const result = await writeStudioProject('p1', () => ({ config: page('<p>old</p>', { responseQuota: 5 }) }));
    expect(result).toMatchObject({ success: false, code: 'PAGE_CHANGED', project: { _surveyConfig: { spSite: { html: '<p>fixed</p>' } } } });
    expect(saveProjectDraftOptimistic).not.toHaveBeenCalled();
    expect(saveProjectFull).not.toHaveBeenCalled();
  });

  test('a survey that drops the page is refused too; one that keeps the stored page is saved', async () => {
    getProjectById.mockResolvedValue(stored({ _surveyConfig: page('<p>fixed</p>') }));
    expect(await writeStudioProject('p1', () => ({ config: { pages: [], title: 'B' } }))).toMatchObject({ success: false, code: 'PAGE_CHANGED' });
    expect((await writeStudioProject('p1', (fresh, config) => ({ config: { ...config, responseQuota: 5 } }))).success).toBe(true);
    expect(saveProjectDraftOptimistic).toHaveBeenCalledTimes(1);
  });

  test('undo puts the earlier page back only while the page it takes back is still the stored one', async () => {
    getProjectById.mockResolvedValue(stored({ _surveyConfig: page('<p>fixed</p>') }));
    expect((await writeStudioProject('p1', () => ({ config: page('<p>old</p>') }), { replacesPage: '<p>fixed</p>' })).success).toBe(true);
    saveProjectDraftOptimistic.mockClear();
    // The AI saved another page after the one this undo belongs to.
    getProjectById.mockResolvedValue(stored({ _surveyConfig: page('<p>fixed again</p>') }));
    expect(await writeStudioProject('p1', () => ({ config: page('<p>old</p>') }), { replacesPage: '<p>fixed</p>' })).toMatchObject({ success: false, code: 'PAGE_CHANGED' });
    expect(saveProjectDraftOptimistic).not.toHaveBeenCalled();
  });

  test('a study without a page takes any survey', () => {
    expect(pageWriteAllowed(page('<p>new</p>'), { pages: [] })).toBe(true);
    expect(pageWriteAllowed({ pages: [] }, { pages: [] })).toBe(true);
    expect(pageWriteAllowed(page('<p>old</p>'), page('<p>fixed</p>'), '')).toBe(false);
  });

  test('a rename starts again from the newer draft when the draft changed after it was read', async () => {
    getProjectById
      .mockResolvedValueOnce(stored({ _surveyConfig: page('<p>old</p>') }))
      .mockResolvedValueOnce(stored({ draftUpdatedAt: '2026-01-03T00:00:00Z', _surveyConfig: page('<p>fixed</p>') }));
    getProjectDraftStamp.mockResolvedValueOnce('2026-01-03T00:00:00Z').mockResolvedValueOnce('2026-01-03T00:00:00Z');
    const result = await writeStudioProject('p1', () => ({ fields: { name: 'Renamed' } }));
    expect(saveProjectFull).toHaveBeenCalledTimes(1);
    expect(saveProjectFull.mock.calls[0][1].spSite.html).toBe('<p>fixed</p>');
    expect(result.success).toBe(true);
  });
});
