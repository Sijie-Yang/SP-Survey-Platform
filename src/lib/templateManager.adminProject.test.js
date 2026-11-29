import { supabase } from './supabase';
import { listAllProjects, updateProjectAdmin } from './templateManager';

jest.mock('./supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('./r2', () => ({}));

function mockProjectQuery(result) {
  const query = {};
  ['update', 'eq', 'is', 'select', 'order'].forEach(method => {
    query[method] = jest.fn(() => query);
  });
  query.maybeSingle = jest.fn().mockResolvedValue(result);
  supabase.from.mockReturnValue(query);
  return query;
}

beforeEach(() => jest.clearAllMocks());

test('admin overview reads the same draft config as participant links', async () => {
  const query = mockProjectQuery({});
  const current = { locale: 'zh', pages: [] };
  query.order.mockResolvedValue({ data: [{
    id: 'project', survey_config: { locale: 'en' }, survey_config_draft: current,
    draft_updated_at: '2026-09-09T12:00:00.000Z',
  }], error: null });
  const [project] = await listAllProjects();
  expect(project.config).toEqual(current);
  expect(project.draftUpdatedAt).toBe('2026-09-09T12:00:00.000Z');
});

test('legacy projects without a draft still load their saved config', async () => {
  const query = mockProjectQuery({});
  query.order.mockResolvedValue({ data: [{
    id: 'legacy', survey_config: { locale: 'zh' }, survey_config_draft: null,
  }], error: null });
  expect((await listAllProjects())[0].config.locale).toBe('zh');
});

test('admin survey saves update the participant draft and legacy config together', async () => {
  const query = mockProjectQuery({ data: { id: 'project' }, error: null });
  const config = { locale: 'zh', pages: [{ name: 'original', elements: [] }] };
  const version = '2026-09-09T12:00:00.000Z';
  await updateProjectAdmin('project', { survey_config: config }, { expectedDraftUpdatedAt: version });
  const saved = query.update.mock.calls[0][0];
  expect(saved.survey_config).toEqual(config);
  expect(saved.survey_config_draft).toEqual(config);
  expect(saved.draft_updated_at).toBe(saved.updated_at);
  expect(saved.last_writer.source).toBe('admin');
  expect(query.eq).toHaveBeenCalledWith('draft_updated_at', version);
  expect(saved).not.toHaveProperty('user_id');
  expect(saved).not.toHaveProperty('survey_config_published');
});

test('metadata edits leave survey revisions untouched', async () => {
  const query = mockProjectQuery({ data: { id: 'project' }, error: null });
  await updateProjectAdmin('project', { name: 'Renamed' });
  const saved = query.update.mock.calls[0][0];
  expect(saved.name).toBe('Renamed');
  expect(saved).not.toHaveProperty('survey_config_draft');
  expect(saved).not.toHaveProperty('draft_updated_at');
});

test('a stale or unauthorized save fails instead of reporting success', async () => {
  const query = mockProjectQuery({ data: null, error: null });
  await expect(updateProjectAdmin('project', { survey_config: { locale: 'zh' } }, {
    expectedDraftUpdatedAt: null,
  })).rejects.toThrow('保存失败');
  expect(query.is).toHaveBeenCalledWith('draft_updated_at', null);
});

describe('admin overview light list', () => {
  const { listAllProjectSummaries } = jest.requireActual('./templateManager');

  function mockList(rowsResult, pagesResult) {
    const listQuery = { select: jest.fn(() => listQuery), order: jest.fn().mockResolvedValue(rowsResult) };
    const pageQuery = { select: jest.fn(() => pageQuery), or: jest.fn().mockResolvedValue(pagesResult) };
    supabase.from.mockReturnValueOnce(listQuery).mockReturnValueOnce(pageQuery);
    return { listQuery, pageQuery };
  }

  test('reads no page HTML, configs or media lists, and marks uploaded-page rows', async () => {
    const { listQuery } = mockList(
      { data: [
        { id: 'a', name: 'A', draft_pages: [{ name: 'p1', elements: [] }], live_pages: null },
        { id: 'b', name: 'B', draft_pages: null, live_pages: [{ name: 'p2', elements: [] }] },
      ], error: null },
      { data: [{ id: 'b' }], error: null },
    );
    const rows = await listAllProjectSummaries();
    const columns = listQuery.select.mock.calls[0][0];
    expect(columns).not.toMatch(/(^|,)\*($|,)/);
    expect(columns).not.toMatch(/(^|,)(survey_config|survey_config_draft|survey_config_published|preloaded_images|metadata)(,|$)/);
    expect(rows.map((r) => [r.id, r._summary, r._hasPage])).toEqual([['a', true, false], ['b', true, true]]);
    expect(rows[0].config.pages[0].name).toBe('p1');
    expect(rows[1].config.pages[0].name).toBe('p2');
    expect(rows[0].preloadedImages).toBeNull();
  });

  test('throws instead of returning an empty list when the database fails', async () => {
    mockList({ data: null, error: { message: 'statement timeout' } }, { data: [], error: null });
    await expect(listAllProjectSummaries()).rejects.toEqual({ message: 'statement timeout' });
  });
});
