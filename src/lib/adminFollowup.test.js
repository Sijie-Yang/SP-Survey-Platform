import { followupState, messageFor, nextSteps, stageOf } from './adminFollowup';
import { userRow } from './adminUsersView';
import { setAdminLanguage } from './adminLang';

jest.mock('./supabase', () => ({ supabase: null }));

const NOW = Date.parse('2026-12-23T12:00:00Z');
const day = (n) => new Date(NOW - n * 86400000).toISOString();
const row = (extra = {}, followup = null) => userRow({
  id: extra.id || 'u', email: 'a@gmail.com', signed_up: day(5), last_active: day(3), steps: {}, projects: 0, published: 0, responses: 0,
  ai_runs: 0, project_list: [{ id: 'p', name: 'Park' }], followup, ...extra,
}, NOW);

beforeEach(() => setAdminLanguage('zh'));

test('stage follows the data, then the paper progress the admin set', () => {
  expect(stageOf(row(), NOW).key).toBe('new');
  expect(stageOf(row({ projects: 1 }), NOW).key).toBe('building');
  expect(stageOf(row({ projects: 1, published: 1 }), NOW).key).toBe('waiting');
  expect(stageOf(row({ projects: 1, published: 1, responses: 5, last_response: day(3) }), NOW).key).toBe('collecting');
  expect(stageOf(row({ projects: 1, published: 1, responses: 5, last_response: day(20) }), NOW).key).toBe('ended');
  const data = { projects: 1, published: 1, responses: 5, last_response: day(20) };
  expect(stageOf(row(data, { paper_status: 'submitted' }), NOW).key).toBe('writing');
  expect(stageOf(row(data, { paper_status: 'published' }), NOW).key).toBe('published');
  expect(stageOf(row(data, { paper_status: 'closed' }), NOW).key).toBe('closed');
});

test('when a contact is due', () => {
  // New: only within 14 days of sign-up.
  expect(followupState(row(), NOW).state).toBe('due');
  expect(followupState(row({ signed_up: day(20), last_active: day(20) }), NOW).state).toBe('none');
  // Building: quiet 2–45 days.
  expect(followupState(row({ projects: 1, last_active: day(1) }), NOW).state).toBe('none');
  expect(followupState(row({ projects: 1, last_active: day(10) }), NOW).state).toBe('due');
  expect(followupState(row({ projects: 1, signed_up: day(90), last_active: day(60) }), NOW).state).toBe('none');
  // Contacted at the same stage: waits for the cooldown, then asks again.
  const collecting = { projects: 1, published: 1, responses: 5, last_response: day(2), last_active: day(2) };
  expect(followupState(row(collecting, { contacted_at: day(10), contacted_stage: 'collecting' }), NOW)).toMatchObject({ state: 'waiting', nextAt: day(-20).slice(0, 10) });
  expect(followupState(row(collecting, { contacted_at: day(31), contacted_stage: 'collecting' }), NOW).state).toBe('due');
  // Contacted at an earlier stage: the new stage is due straight away.
  expect(followupState(row(collecting, { contacted_at: day(1), contacted_stage: 'waiting' }), NOW).state).toBe('due');
  // New is asked once only.
  expect(followupState(row({}, { contacted_at: day(100), contacted_stage: 'new' }), NOW)).toMatchObject({ state: 'waiting', nextAt: null });
  // Muted and closed never ask.
  expect(followupState(row(collecting, { muted: true }), NOW).state).toBe('muted');
  expect(followupState(row(collecting, { paper_status: 'closed' }), NOW).state).toBe('none');
});

test('the list puts the closest to a paper first', () => {
  const list = nextSteps([
    row({ id: 'new' }),
    row({ id: 'build', projects: 1, last_active: day(5) }),
    row({ id: 'collect', projects: 1, published: 1, responses: 30, last_response: day(1), last_active: day(1) }),
    row({ id: 'writing', projects: 1, published: 1, responses: 30, last_response: day(60) }, { paper_status: 'writing' }),
  ], NOW);
  expect(list.due.map((x) => x.row.id)).toEqual(['writing', 'collect', 'build', 'new']);
  expect(list.byStage.collecting).toBe(1);
});

test('message language follows the mailbox', () => {
  const r = row({ email: 'x@qq.com', projects: 1 });
  expect(messageFor(r, stageOf(r, NOW))).toMatch(/「Park」/);
  const e = row({ email: 'x@gmail.com', projects: 1 });
  expect(messageFor(e, stageOf(e, NOW))).toMatch(/“Park”/);
});

test('a few responses are not data yet, and long-quiet accounts are not asked', () => {
  const few = row({ projects: 1, published: 1, responses: 3, last_response: day(2), last_active: day(5) });
  expect(stageOf(few, NOW).key).toBe('waiting');
  const cold = row({ projects: 1, published: 1, responses: 40, last_response: day(150), last_active: day(150), signed_up: day(200) });
  expect(stageOf(cold, NOW).key).toBe('ended');
  expect(followupState(cold, NOW).state).toBe('none');
  // The paper stages are set by the admin and still ask.
  expect(followupState(row({ ...{ projects: 1, published: 1, responses: 40, last_response: day(150), last_active: day(150) } }, { paper_status: 'writing' }), NOW).state).toBe('due');
});
