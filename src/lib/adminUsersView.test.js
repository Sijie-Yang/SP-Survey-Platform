import { churnSummary, daysSince, furthestStep, matchesSearch, sortRows, statusOf, userRow } from './adminUsersView';
import { setAdminLanguage } from './adminLang';

jest.mock('./supabase', () => ({ supabase: null }));

const NOW = Date.parse('2026-12-23T12:00:00Z');
const user = (extra = {}) => ({
  id: 'u1', email: 'a@x.org', signed_up: '2026-11-01T00:00:00Z', last_active: '2026-11-01T03:00:00Z',
  steps: {}, projects: 0, published: 0, responses: 0, ai_runs: 0, project_list: [], ...extra,
});

beforeEach(() => setAdminLanguage('zh'));

test('days and states: 7 days active, 8–30 quiet, more gone', () => {
  expect(daysSince('2026-12-23T01:00:00Z', NOW)).toBe(0);
  expect(statusOf(7).key).toBe('active');
  expect(statusOf(8).key).toBe('quiet');
  expect(statusOf(30).key).toBe('quiet');
  expect(statusOf(31).key).toBe('gone');
  expect(statusOf(null).key).toBe('gone');
});

test('furthest step follows the road; projects, published and responses come from counts', () => {
  expect(furthestStep(user()).label).toBe('只注册');
  expect(furthestStep(user({ projects: 1 })).step.key).toBe('project');
  expect(furthestStep(user({ projects: 1, published: 1 })).step.key).toBe('publish');
  expect(furthestStep(user({ projects: 1, responses: 3, steps: { ai_message: '2026-11-02' } })).step.key).toBe('responses');
  expect(furthestStep(user({ steps: { export: '2026-12-01' } })).step.key).toBe('export');
  expect(furthestStep(user({ ai_runs: 2 })).step.key).toBe('ai_message');
});

test('row: idle days, state, came only once', () => {
  const r = userRow(user(), NOW);
  expect(r.idle).toBe(52);
  expect(r.status.key).toBe('gone');
  expect(r.oneDay).toBe(true);
  const back = userRow(user({ last_active: '2026-12-20T00:00:00Z' }), NOW);
  expect(back.status.key).toBe('active');
  expect(back.oneDay).toBe(false);
  // Signed up yesterday: not counted as "came only once" yet.
  expect(userRow(user({ signed_up: '2026-12-22T00:00:00Z', last_active: '2026-12-22T00:00:00Z' }), NOW).oneDay).toBe(false);
});

test('search finds email, user id start, project name and id', () => {
  const r = userRow(user({ id: 'abcd-1', project_list: [{ id: 'proj_9', name: '公园感知' }] }), NOW);
  expect(matchesSearch(r, '')).toBe(true);
  expect(matchesSearch(r, 'A@X')).toBe(true);
  expect(matchesSearch(r, 'abcd')).toBe(true);
  expect(matchesSearch(r, '公园')).toBe(true);
  expect(matchesSearch(r, 'proj_9')).toBe(true);
  expect(matchesSearch(r, 'zzz')).toBe(false);
});

test('sort by responses both ways', () => {
  const rows = [user({ id: 'a', responses: 2 }), user({ id: 'b', responses: 9 }), user({ id: 'c' })].map((u) => userRow(u, NOW));
  expect(sortRows(rows, 'responses', 'desc').map((r) => r.id)).toEqual(['b', 'a', 'c']);
  expect(sortRows(rows, 'responses', 'asc').map((r) => r.id)).toEqual(['c', 'a', 'b']);
});

test('churn summary: counts, where people stopped, who is worth asking', () => {
  const rows = [
    user({ id: 'active', last_active: '2026-12-22T00:00:00Z', projects: 1 }),
    user({ id: 'only' }),
    user({ id: 'proj', projects: 1, last_active: '2026-12-10T00:00:00Z' }),
    user({ id: 'pub', projects: 2, published: 1, last_active: '2026-11-10T00:00:00Z' }),
  ].map((u) => userRow(u, NOW));
  const s = churnSummary(rows);
  expect(s.total).toBe(4);
  expect(s.counts).toEqual({ active: 1, quiet: 1, gone: 2 });
  expect(s.leftCount).toBe(3);
  expect(s.stops.map((x) => [x.key, x.count])).toEqual([['none', 1], ['project', 1], ['publish', 1]]);
  expect(s.worthAsking.map((r) => r.id)).toEqual(['pub', 'proj']);
});
