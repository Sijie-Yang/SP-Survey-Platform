import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { listSummary, useStudyProgress } from './StudyProgressSection';
import { loadStudyProgress } from '../../lib/studyProgress';

jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../lib/studyProgress', () => {
  const actual = jest.requireActual('../../lib/studyProgress');
  return { ...actual, loadStudyProgress: jest.fn() };
});

const row = (id, status) => ({ participant_id: id, created_at: '2026-12-19T08:00:00Z', updated_at: '2026-12-19T08:01:00Z', completed_at: status === 'finished' ? '2026-12-19T08:05:00Z' : null, is_test: false, draft: {} });
const seen = [];
const NO_ROWS = [];
function Probe({ everyMs }) {
  const progress = useStudyProgress('proj_x', true, NO_ROWS, { everyMs });
  seen.push(progress.people);
  return <div data-testid="n">{progress.people.length}:{progress.people.filter((p) => p.status === 'finished').length}</div>;
}

beforeEach(() => { jest.useFakeTimers(); seen.length = 0; loadStudyProgress.mockReset(); });
afterEach(() => { jest.useRealTimers(); });

test('reads the progress again on its own while the page is open', async () => {
  loadStudyProgress.mockResolvedValueOnce({ progress: [row('p1', 'in_progress')], records: [], cells: [] })
    .mockResolvedValueOnce({ progress: [row('p1', 'in_progress'), row('p2', 'in_progress')], records: [], cells: [] })
    .mockResolvedValue({ progress: [row('p1', 'finished'), row('p2', 'in_progress')], records: [], cells: [] });
  render(<Probe everyMs={1000} />);
  await act(async () => {});
  expect(screen.getByTestId('n').textContent).toBe('1:0');
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(screen.getByTestId('n').textContent).toBe('2:0');
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(screen.getByTestId('n').textContent).toBe('2:1');
});

test('a read that finds nothing new keeps the same list (panels are not drawn again)', async () => {
  loadStudyProgress.mockResolvedValue({ progress: [row('p1', 'in_progress')], records: [], cells: [] });
  render(<Probe everyMs={1000} />);
  await act(async () => {});
  const first = seen[seen.length - 1];
  await act(async () => { jest.advanceTimersByTime(3000); });
  expect(loadStudyProgress.mock.calls.length).toBeGreaterThanOrEqual(3);
  expect(seen[seen.length - 1]).toBe(first);
});

test('time marks from a lab study are named as such, other lists by their name', () => {
  const marks = [{ mark: 'sync' }, { mark: 'image_on' }, { mark: 'image_off' }];
  expect(listSummary('marks', marks, true)).toBe('时间标记 3 个（同步闪 1 次）');
  expect(listSummary('marks', marks, false)).toBe('3 time marks (1 sync flash)');
  expect(listSummary('track', [{}, {}], true)).toBe('track 2 条');
  const gaze = [{ name: 'a.jpg', screen: 'rate', points: [[1, 0.1, 0.2], [2, 0.1, 0.2]] }, { name: 'a.jpg', screen: 'rate', points: [[3, 0.1, 0.2]] }, { name: 'b.jpg', screen: 'rate', points: [] }];
  expect(listSummary('gaze', gaze, true)).toBe('注视记录 2 段（3 个点）');
  expect(listSummary('gaze', gaze, false)).toBe('2 gaze recordings (3 points)');
  const view = [{ name: 'p.jpg', screen: 'look', mode: 'vr', points: [[1, 0.5, 0.5]] }, { name: 'q.jpg', screen: 'look', mode: 'screen', points: [[1, 0.5, 0.5], [2, 0.4, 0.5]] }];
  expect(listSummary('view', view, true)).toBe('全景观看 2 张（3 个朝向点，用了头显）');
  expect(listSummary('view', view.slice(1), false)).toBe('1 panorama viewed (2 direction points)');
});
