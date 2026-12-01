import { renderHook, waitFor } from '@testing-library/react';
import { useCollectingSurveyCount } from './useCollectingSurveyCount';
import { getCollectingSurveyRows } from '../lib/projectManager';

jest.mock('../lib/projectManager', () => ({
  getCollectingSurveyRows: jest.fn(),
}));

const ME = 'user-me';

beforeEach(() => {
  getCollectingSurveyRows.mockReset();
  getCollectingSurveyRows.mockResolvedValue([
    { id: 'mine', userId: ME, accessRole: 'owner', publishedVersion: 1 },
    { id: 'draft', userId: ME, accessRole: 'owner', publishedVersion: 0 },
    { id: 'shared', userId: 'user-other', accessRole: 'collaborator', publishedVersion: 3 },
  ]);
});

test('counts only this user\'s published surveys from getCollectingSurveyRows', async () => {
  const { result } = renderHook(() => useCollectingSurveyCount({ userId: ME, pollMs: 60000 }));
  await waitFor(() => expect(result.current).toBe(1));
  expect(getCollectingSurveyRows).toHaveBeenCalledTimes(1);
});

test('reloads when the open project publish state changes', async () => {
  const { rerender } = renderHook(
    ({ refreshKey }) => useCollectingSurveyCount({ userId: ME, refreshKey, pollMs: 60000 }),
    { initialProps: { refreshKey: 'v0' } },
  );
  await waitFor(() => expect(getCollectingSurveyRows).toHaveBeenCalledTimes(1));
  getCollectingSurveyRows.mockResolvedValue([
    { id: 'mine', userId: ME, accessRole: 'owner', publishedVersion: 1 },
    { id: 'second', userId: ME, accessRole: 'owner', publishedVersion: 1 },
  ]);
  rerender({ refreshKey: 'v1' });
  await waitFor(() => expect(getCollectingSurveyRows).toHaveBeenCalledTimes(2));
});

test('a failed project list shows zero', async () => {
  getCollectingSurveyRows.mockRejectedValue(new Error('offline'));
  const { result } = renderHook(() => useCollectingSurveyCount({ userId: ME, pollMs: 60000 }));
  await waitFor(() => expect(getCollectingSurveyRows).toHaveBeenCalled());
  expect(result.current).toBe(0);
});
