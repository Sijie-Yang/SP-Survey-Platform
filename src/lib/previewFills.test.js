import { previewFillResponse, savePreviewFill, isPreviewFill } from './previewFills';
import { isTestFill, rowIsResult } from './practiceRows';

const config = { pages: [{ name: 'p1', elements: [{ type: 'text', name: 'age' }] }] };

test('a preview fill is a test fill marked as from the preview, with the draft revision', async () => {
  const row = await previewFillResponse({ projectId: 'p', config, responses: { age: '30' }, skipped: true });
  expect(row.project_id).toBe('p');
  expect(row.responses).toEqual({ age: '30' });
  expect(row.survey_metadata.survey_revision).toMatch(/^(sha256|contract-v1):/);
  expect(row.survey_metadata.published_version).toBeNull();
  expect(row.survey_metadata.completion_code).toBeTruthy();
  expect(row.survey_metadata.preview_skipped).toBe(true);
  expect(isTestFill(row)).toBe(true);
  expect(isPreviewFill(row)).toBe(true);
  expect(rowIsResult(row, true)).toBe(false);
});

test('savePreviewFill saves through the given function and never throws', async () => {
  const save = jest.fn().mockResolvedValue({ success: true });
  expect(await savePreviewFill({ projectId: 'p', config, responses: { age: '1' } }, { save })).toEqual({ success: true });
  expect(save).toHaveBeenCalledTimes(1);
  expect((await savePreviewFill({ projectId: 'p', config, responses: {} }, { save })).success).toBe(false);
  expect((await savePreviewFill({ projectId: '', config, responses: { age: '1' } }, { save })).success).toBe(false);
  const failing = jest.fn().mockRejectedValue(new Error('down'));
  expect((await savePreviewFill({ projectId: 'p', config, responses: { age: '1' } }, { save: failing })).success).toBe(false);
});

test('what the page recorded in the preview is saved with the fill, as a test, before the response', async () => {
  const order = [];
  const rpc = jest.fn(async (name, args) => { order.push(name); return { data: name === 'add_participant_records' ? { ok: true, added: args.p_items.length } : { ok: true }, error: null }; });
  const save = jest.fn(async () => { order.push('response'); return { success: true }; });
  const records = [
    { list: 'gaze', item: { name: 'a.jpg', points: [[0, 0.5, 0.5]] }, at: '2026-12-22T00:00:00.000Z' },
    { list: 'marks', item: { mark: 'image_on' }, at: '2026-12-22T00:00:01.000Z' },
    { list: '_files', item: {}, at: '2026-12-22T00:00:02.000Z' },
  ];
  const result = await savePreviewFill({ projectId: 'p', config, responses: { age: '1' }, records }, { save, rpc });
  expect(result).toEqual({ success: true, recordsKept: 2, recordsFailed: false });
  expect(order).toEqual(['save_participant_progress', 'add_participant_records', 'response']);
  const [, first] = rpc.mock.calls[0];
  expect(first.p_is_test).toBe(true);
  expect(first.p_token.length).toBeGreaterThanOrEqual(20);
  const [, added] = rpc.mock.calls[1];
  // The same participant as the response, the same token, and no platform-owned list.
  expect(added.p_participant_id).toBe(save.mock.calls[0][0].participant_id);
  expect(added.p_token).toBe(first.p_token);
  expect(added.p_items.map((i) => i.list)).toEqual(['gaze', 'marks']);
});

test('a fill is still saved when its records cannot be, and nothing is sent when the page recorded nothing', async () => {
  const save = jest.fn().mockResolvedValue({ success: true });
  const down = jest.fn().mockRejectedValue(new Error('offline'));
  const result = await savePreviewFill({ projectId: 'p', config, responses: { age: '1' }, records: [{ list: 'gaze', item: {}, at: null }] }, { save, rpc: down });
  expect(result.success).toBe(true);
  expect(result.recordsFailed).toBe(true);
  const rpc = jest.fn();
  expect(await savePreviewFill({ projectId: 'p', config, responses: { age: '1' } }, { save, rpc })).toEqual({ success: true });
  expect(rpc).not.toHaveBeenCalled();
});
