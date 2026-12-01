const mockRpc = jest.fn(() => Promise.resolve({ data: null, error: null }));
jest.mock('./supabase', () => ({ supabase: { rpc: (...a) => mockRpc(...a) } }));
// eslint-disable-next-line import/first
import { recordLibraryEvent, recordPaperEvent } from './libraryUsage';

beforeEach(() => { mockRpc.mockClear(); window.sessionStorage.clear(); });

test('counts each item × action once per tab session', () => {
  recordLibraryEvent('template', 't1', 'preview');
  recordLibraryEvent('template', 't1', 'preview');
  recordLibraryEvent('template', 't1', 'download');
  expect(mockRpc).toHaveBeenCalledTimes(2);
  expect(mockRpc).toHaveBeenCalledWith('record_library_event', { p_kind: 'template', p_item: 't1', p_action: 'preview' });
});

test('papers without a database id are skipped', () => {
  recordPaperEvent({ id: 'paper-3' }, 'open');
  recordPaperEvent({ id: '0b6f0c2e-1d1a-4c55-9a43-6a1f1c2b3d4e' }, 'open');
  expect(mockRpc).toHaveBeenCalledTimes(1);
});
