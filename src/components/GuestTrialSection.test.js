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
      days: [{ day: '2026-12-18', visitors: 3, tries: 7 }, { day: '2026-12-15', visitors: 9, tries: 20 }],
      totals: { d1: { visitors: 3, tries: 7 }, d7: { visitors: 12, tries: 27 }, d30: { visitors: 12, tries: 27 }, all: { visitors: 12, tries: 27 } },
      kept: { d7: 2, d30: 2, all: 2 },
    },
  });
  render(<GuestTrialSection />);
  const days = await screen.findByTestId('guest-trial-days');
  expect(supabase.rpc).toHaveBeenCalledWith('get_guest_ai_stats');
  expect(within(days.closest('tbody') || days).getByText('2026-12-15')).toBeInTheDocument();
  expect(screen.getByText('用了 7 次')).toBeInTheDocument();
  expect(screen.getAllByText('用了 27 次，2 人注册后带走')).toHaveLength(3);
  expect(screen.getByText(/从 2026-12-14 开始有记录/)).toBeInTheDocument();
});

test('asks for the SQL file when the function is missing', async () => {
  supabase.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.get_guest_ai_stats' } });
  render(<GuestTrialSection />);
  expect(await screen.findByText(/supabase\/guest_ai_stats\.sql/)).toBeInTheDocument();
});
