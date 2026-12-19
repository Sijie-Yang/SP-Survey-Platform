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
