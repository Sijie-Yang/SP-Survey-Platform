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

describe('admin overview list', () => {
  const { listAllProjectSummaries } = jest.requireActual('./templateManager');

  test('reads small rows from admin_project_overview()', async () => {
    supabase.rpc = jest.fn().mockResolvedValue({ data: [{
      id: 'a', name: 'A', image_count: 4, copied_from: { projectId: 'z' },
      questions: [{ name: 'q1', type: 'rating' }, { name: 'q1', type: 'text' }],
      site: { hasHtml: false, hasPackage: false, fingerprint: 'x', convertedFrom: null },
      published_site: null, published_questions: null,
    }], error: null });
    const { projects, complete } = await listAllProjectSummaries();
    expect(supabase.rpc).toHaveBeenCalledWith('admin_project_overview');
    expect(supabase.from).not.toHaveBeenCalled();
    expect(complete).toBe(true);
    const [p] = projects;
    expect(p._summary).toBe(true);
    expect(p.imageCount).toBe(4);
    expect(p.preloadedImages).toBeNull();
    expect(p.metadata.copiedFrom.projectId).toBe('z');
    expect(p.config.pages[0].elements.map((e) => e.name)).toEqual(['q1', 'q1']);
    expect(p.overview.site.fingerprint).toBe('x');
  });

  test('without the SQL it falls back to light columns (never select *)', async () => {
    supabase.rpc = jest.fn().mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'not found' } });
    const listQuery = {
      select: jest.fn(() => listQuery),
      order: jest.fn().mockResolvedValue({ data: [{ id: 'b', draft_pages: null, live_pages: [{ name: 'p2', elements: [] }] }], error: null }),
    };
    supabase.from.mockReturnValueOnce(listQuery);
    const { projects, complete } = await listAllProjectSummaries();
    const columns = listQuery.select.mock.calls[0][0];
    expect(columns).not.toMatch(/(^|,)\*($|,)/);
    expect(columns).not.toMatch(/(^|,)(survey_config|survey_config_draft|survey_config_published|preloaded_images|metadata)(,|$)/);
    expect(complete).toBe(false);
    expect(projects[0].config.pages[0].name).toBe('p2');
  });

  test('a database error is thrown, not turned into an empty list', async () => {
    supabase.rpc = jest.fn().mockResolvedValue({ data: null, error: { code: '57014', message: 'statement timeout' } });
    await expect(listAllProjectSummaries()).rejects.toEqual({ code: '57014', message: 'statement timeout' });
  });
});

describe('admin template list', () => {
  const { listAllTemplateSummaries } = jest.requireActual('./templateManager');

  function mockTemplates(rows, extraFull = null) {
    const listQuery = { select: jest.fn(() => listQuery), order: jest.fn() };
    listQuery.order.mockReturnValueOnce(listQuery).mockResolvedValueOnce({ data: rows, error: null });
    supabase.from.mockReturnValueOnce(listQuery);
    if (extraFull) {
      const fullQuery = { select: jest.fn(() => fullQuery), in: jest.fn().mockResolvedValue({ data: extraFull, error: null }) };
      supabase.from.mockReturnValueOnce(fullQuery);
    }
    return listQuery;
  }

  test('reads neither survey_config nor whole media lists, and takes counts from the database', async () => {
    const listQuery = mockTemplates([
      { id: 't1', name: 'One', cover_0: { url: 'https://m/a.jpg', name: 'a.jpg' } },
      { id: 't2', name: 'Two', cover_0: { url: 'https://m/a.mp3', name: 'a.mp3' } },
    ], [{ id: 't2', preloaded_images: [{ url: 'https://m/a.mp3', name: 'a.mp3' }, { url: 'https://m/b.jpg', name: 'b.jpg' }] }]);
    supabase.rpc = jest.fn().mockResolvedValue({ data: [{ id: 't1', image_count: 12 }, { id: 't2', image_count: 9 }], error: null });
    const { templates, complete } = await listAllTemplateSummaries();
    const columns = listQuery.select.mock.calls[0][0];
    expect(columns).not.toMatch(/(^|,)\s*(\*|survey_config|preloaded_images)\s*(,|$)/);
    expect(columns).toContain('cover_0:preloaded_images->0');
    expect(supabase.rpc).toHaveBeenCalledWith('admin_template_image_counts');
    expect(complete).toBe(true);
    expect(templates.map((t) => [t.id, t.imageCount, t._summary])).toEqual([['t1', 12, true], ['t2', 9, true]]);
    // A library starting with audio is read whole so its cover is still its first image.
    expect(templates[1].preloadedImages.map((e) => e.name)).toEqual(['a.mp3', 'b.jpg']);
    expect(templates[0].config).toEqual({});
  });

  test('without the SQL the list still loads, with unknown counts', async () => {
    mockTemplates([{ id: 't1', name: 'One' }]);
    supabase.rpc = jest.fn().mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'missing' } });
    const { templates, complete } = await listAllTemplateSummaries();
    expect(complete).toBe(false);
    expect(templates[0].imageCount).toBeNull();
  });
});
