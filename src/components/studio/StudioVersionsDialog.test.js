import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RegionProvider } from '../../contexts/RegionContext';
import StudioVersionsDialog from './StudioVersionsDialog';
import { listStudioVersions } from '../../lib/studioData';

jest.mock('../../lib/studioData', () => ({ listStudioVersions: jest.fn() }));

const rows = [
  { version: 3, publishedAt: '2026-12-01T08:06:00Z', restorable: true },
  { version: 2, publishedAt: '2026-12-01T08:05:00Z', restorable: true },
  { version: 1, publishedAt: '2026-11-01T08:05:00Z', restorable: false },
];

test('lists versions, marks the live one and restores after one confirm', async () => {
  listStudioVersions.mockResolvedValue(rows);
  const onRestore = jest.fn().mockResolvedValue({ success: true });
  const onClose = jest.fn();
  render(<RegionProvider><StudioVersionsDialog open projectId="p" liveVersion={3} hasChanges onClose={onClose} onRestore={onRestore} /></RegionProvider>);
  await screen.findByTestId('studio-version-2');
  expect(screen.getByTestId('studio-version-1').querySelector('button')).toBeNull();
  fireEvent.click(screen.getByTestId('studio-version-2').querySelector('button'));
  expect(await screen.findByTestId('studio-restore-confirm')).toBeTruthy();
  fireEvent.click(screen.getByTestId('studio-restore-go'));
  await waitFor(() => expect(onRestore).toHaveBeenCalledWith(2));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});

test('shows the error and stays open when restoring fails', async () => {
  listStudioVersions.mockResolvedValue(rows);
  const onRestore = jest.fn().mockResolvedValue({ success: false, error: 'boom' });
  const onClose = jest.fn();
  render(<RegionProvider><StudioVersionsDialog open projectId="p" liveVersion={3} onClose={onClose} onRestore={onRestore} /></RegionProvider>);
  await screen.findByTestId('studio-version-2');
  fireEvent.click(screen.getByTestId('studio-version-2').querySelector('button'));
  fireEvent.click(await screen.findByTestId('studio-restore-go'));
  expect(await screen.findByText('boom')).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
});

test('the live version offers to discard draft changes only when the draft has some', async () => {
  listStudioVersions.mockResolvedValue(rows);
  const onRestore = jest.fn().mockResolvedValue({ success: true });
  const { unmount } = render(<RegionProvider><StudioVersionsDialog open projectId="p" liveVersion={3} hasChanges={false} onClose={() => {}} onRestore={onRestore} /></RegionProvider>);
  await screen.findByTestId('studio-version-2');
  expect(screen.getByTestId('studio-version-3').querySelector('button')).toBeNull();
  unmount();
  render(<RegionProvider><StudioVersionsDialog open projectId="p" liveVersion={3} hasChanges onClose={() => {}} onRestore={onRestore} /></RegionProvider>);
  fireEvent.click(await screen.findByTestId('studio-version-discard'));
  expect(await screen.findByTestId('studio-restore-confirm')).toBeTruthy();
  fireEvent.click(screen.getByTestId('studio-restore-go'));
  await waitFor(() => expect(onRestore).toHaveBeenCalledWith(3));
});
