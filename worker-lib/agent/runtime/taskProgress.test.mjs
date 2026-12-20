import test from 'node:test';
import assert from 'node:assert/strict';
import { taskProgress, TASK_PROGRESS_TOOL } from '../taskProgress.mjs';

const taskPage = { spSite: { html: '<script>SPSite.addRecord("track", {lat:1,lng:2}); SPSite.getContinueLink();</script>' } };
const plainPage = { spSite: { html: '<script>SPSite.answer("a", 1)</script>' } };
const data = {
  progress: [
    { participant_id: 'p_1797667218456_a65fdpxun', draft: { surveyData: { street: 'dover_road' }, currentPageNo: 3 }, created_at: '2026-12-19T08:00:00Z', updated_at: '2026-12-19T08:09:00Z' },
    { participant_id: 'p_1797662208975_pg89kqepq', draft: { surveyData: { street: 'clementi' } }, created_at: '2026-12-19T06:36:00Z', updated_at: '2026-12-19T06:39:00Z', completed_at: '2026-12-19T06:39:00Z' },
    { participant_id: 'p_1797667210011_my9uzf56d', draft: { surveyData: {} }, created_at: '2026-12-19T08:00:00Z', updated_at: '2026-12-19T08:00:00Z' },
    { participant_id: 'p_test_00000000000001', draft: { surveyData: { street: 'x' } }, is_test: true, created_at: '2026-12-19T05:00:00Z', updated_at: '2026-12-19T05:00:00Z' },
  ],
  records: [
    { participant_id: 'p_1797667218456_a65fdpxun', list: 'track', item: { lat: 1.29661234, lng: 103.77641234 }, recorded_at: '2026-12-19T08:01:00Z' },
    { participant_id: 'p_1797667218456_a65fdpxun', list: 'track', item: { lat: 1.2970, lng: 103.7770 }, recorded_at: '2026-12-19T08:02:00Z' },
    { participant_id: 'p_1797667218456_a65fdpxun', list: '_files', item: { id: 'f1', name: 'image.jpg', label: '取设备' }, recorded_at: '2026-12-19T08:00:30Z' },
  ],
  cells: [{ tbl: 'booking_slots', cell: '12-24|1100-1300', participant_id: 'p_1797667218456_a65fdpxun', note: null, claimed_at: '2026-12-19T08:00:10Z' }],
};

test(`${TASK_PROGRESS_TOOL}: who is doing the task, from the platform's own reading`, async () => {
  const out = await taskProgress({}, { read: async () => ({ survey_config_draft: taskPage }), load: async () => data });
  assert.equal(out.savesProgress, true);
  assert.deepEqual(out.counts, { inProgress: 1, finished: 1, onlyOpened: 1, testFillsLeftOut: 1 });
  assert.equal(out.timesAre, 'UTC');
  const riding = out.people.find((p) => p.status === 'in_progress');
  assert.equal(riding.participant, 'p_1797…pxun');
  assert.equal(riding.answered, 1);
  assert.equal(riding.screen, undefined, 'the page is one screen to the platform: no step number');
  assert.deepEqual(riding.lists.track, { items: 2, lastAt: '2026-12-19T08:02:00Z', lastPosition: { lat: 1.297, lng: 103.777, at: '2026-12-19T08:02:00Z' } });
  assert.deepEqual(riding.photos, [{ label: '取设备', at: '2026-12-19T08:00:30Z' }]);
  assert.deepEqual(riding.holds, ['booking_slots · 12-24|1100-1300']);
  assert.deepEqual(out.onlyOpened.map((p) => p.participant), ['p_1797…f56d']);
  assert.deepEqual(out.sharedTables, [{ table: 'booking_slots', held: [{ cell: '12-24|1100-1300', by: 'p_1797…pxun', note: null, since: '2026-12-19T08:00:10Z' }] }]);
  assert.match(out.sharedTablesNote, /which are free\) is not known/);
  assert.ok(!JSON.stringify(out).includes('dover_road'), 'answers themselves are not passed on');
});

test(`${TASK_PROGRESS_TOOL}: a page that keeps no progress says so and reads nothing`, async () => {
  let loaded = false;
  const out = await taskProgress({}, { read: async () => ({ survey_config_draft: plainPage }), load: async () => { loaded = true; return data; } });
  assert.equal(out.savesProgress, false);
  assert.equal(loaded, false);
});

test(`${TASK_PROGRESS_TOOL}: the platform without the progress tables`, async () => {
  const out = await taskProgress({}, { read: async () => ({ survey_config_draft: taskPage }), load: async () => ({ missing: true }) });
  assert.equal(out.available, false);
});
