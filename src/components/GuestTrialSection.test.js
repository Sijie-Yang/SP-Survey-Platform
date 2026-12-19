import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, within } from '@testing-library/react';
import GuestTrialSection from './GuestTrialSection';
import { supabase } from '../lib/supabase';

jest.mock('../lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('../lib/adminLang', () => ({ tr: (zh) => zh }));

test('shows people, tries and kept for each period and the days', async () => {
  supabase.rpc.mockResolvedValue({
    error: null,
    data: {
      today: '2026-12-18',
      since: '2026-12-14',
      outcome_since: '2026-12-18',
      days: [{ day: '2026-12-18', visitors: 3, tries: 7, ok: 5, failed: 1, seconds: 180, save_clicks: 2 }, { day: '2026-12-15', visitors: 9, tries: 20, ok: 0, failed: 0, seconds: 0, save_clicks: 0 }],
      totals: Object.fromEntries(['d1', 'd7', 'd30', 'all'].map((k) => [k, { visitors: k === 'd1' ? 3 : 12, tries: k === 'd1' ? 7 : 27, ok: 5, failed: 1, seconds: 180, save_clicks: 2 }])),
      kept: { d7: 2, d30: 2, all: 2 },
    },
  });
  render(<GuestTrialSection />);
  const days = await screen.findByTestId('guest-trial-days');
  expect(supabase.rpc).toHaveBeenCalledWith('get_guest_ai_stats');
  expect(within(days.closest('tbody') || days).getByText('2026-12-15')).toBeInTheDocument();
  expect(screen.getByText('用了 7 次')).toBeInTheDocument();
  expect(screen.getAllByText('用了 27 次')).toHaveLength(3);
  expect(screen.getAllByText('成功 5 次，失败 1 次，平均等 30 秒')).toHaveLength(4);
  expect(screen.getByText('2 人点了保存')).toBeInTheDocument();
  expect(screen.getAllByText('2 人点了保存，2 人注册后带走')).toHaveLength(3);
  expect(screen.getByText(/人数和次数从 2026-12-14 开始有记录/)).toBeInTheDocument();
  // The day before outcomes were counted shows "—", not 0.
  const old = within(days).getByText('2026-12-15').closest('tr');
  expect(within(old).getAllByText('—')).toHaveLength(4);
  expect(within(within(days).getByText('2026-12-18').closest('tr')).getByText('30 秒')).toBeInTheDocument();
});

test('asks for the SQL file when the function is missing', async () => {
  supabase.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.get_guest_ai_stats' } });
  render(<GuestTrialSection />);
  expect(await screen.findByText(/supabase\/guest_ai_stats\.sql/)).toBeInTheDocument();
});
