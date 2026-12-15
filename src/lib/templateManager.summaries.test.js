import { supabase } from './supabase';
import { listTemplateSummaries, loadFullTemplate } from './templateManager';

jest.mock('./supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('./r2', () => ({}));

function mockQuery(listResult, singleResult) {
  const query = {};
  ['select', 'order', 'eq', 'or'].forEach((m) => { query[m] = jest.fn(() => query); });
  query.then = (resolve, reject) => Promise.resolve(listResult).then(resolve, reject);
  query.maybeSingle = jest.fn().mockResolvedValue(singleResult);
  supabase.from.mockReturnValue(query);
  return query;
}

beforeEach(() => jest.clearAllMocks());

test('picker list never asks for survey configs or whole image libraries', async () => {
  const query = mockQuery({ data: [
    { id: 'a', name: 'A', first_media: { url: 'x.jpg' } },
    { id: 'b', name: 'B', first_media: null },
  ], error: null });
  const list = await listTemplateSummaries('user-1');
  const columns = query.select.mock.calls[0][0];
  expect(columns).not.toMatch(/survey_config/);
  expect(columns).not.toMatch(/preloaded_images(?!->0)/);
  expect(query.or).toHaveBeenCalledWith('is_approved.eq.true,user_id.eq.user-1');
  expect(list.map((t) => [t.id, t.hasImages, t.config, t._summary])).toEqual([
    ['a', true, null, true],
    ['b', false, null, true],
  ]);
});

test('a picked template is read in full before it is used', async () => {
  mockQuery({ data: [], error: null }, { data: { id: 'a', name: 'A', survey_config: { pages: [] }, preloaded_images: [{ url: 'x.jpg' }] }, error: null });
  const summary = { id: 'a', config: null };
  Object.defineProperty(summary, '_summary', { value: true });
  const full = await loadFullTemplate(summary);
  expect(full.config).toEqual({ pages: [] });
  expect(full.preloadedImages).toHaveLength(1);
  const plain = { id: 'local', config: {} };
  expect(await loadFullTemplate(plain)).toBe(plain);
});
