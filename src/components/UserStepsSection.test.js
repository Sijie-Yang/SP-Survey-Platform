import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import UserStepsSection from './UserStepsSection';
import { getUserSteps } from '../lib/userStepsView';

jest.mock('../lib/userStepsView', () => ({
  ...jest.requireActual('../lib/userStepsView'),
  getUserSteps: jest.fn(),
}));
jest.mock('../lib/supabase', () => ({ supabase: null }));

const account = (i, extra = {}) => ({ email: `user${i}@x.org`, signed_up: '2026-12-18', last_at: null, project: false, responses: false, steps: {}, ...extra });

test('shows each sign-up week and the newest accounts with the furthest step', async () => {
  getUserSteps.mockResolvedValue({
    error: null,
    data: {
      since: '2026-12-17',
      weeks: [
        { week: '2026-12-14', signups: 4, project: 3, responses: 1, steps: { open: 4, ai_message: 3, upload: 1 } },
        { week: '2026-12-07', signups: 0, project: 0, responses: 0, steps: {} },
        { week: '2026-11-16', signups: 2, project: 1, responses: 0, steps: { ai_message: 1 } },
      ],
      accounts: [
        account(0, { last_at: '2026-12-18', project: true, steps: { open: '2026-12-18', ai_message: '2026-12-18', upload: '2026-12-18' } }),
        ...Array.from({ length: 13 }, (_, i) => account(i + 1)),
      ],
    },
  });
  render(<UserStepsSection />);
  const weeks = await screen.findByTestId('user-steps-weeks');
  expect(within(weeks).getByText('12/14 – 12/20')).toBeInTheDocument();
  expect(within(weeks).queryByText('12/7 – 12/13')).not.toBeInTheDocument();
  expect(within(weeks).getAllByText('75%')).toHaveLength(2);
  // The older week: steps that were not being recorded yet are "—", not 0.
  const old = within(weeks).getByText('11/16 – 11/22').closest('tr');
  expect(within(old).getAllByText('—')).toHaveLength(5);
  expect(screen.getByText(/从 2026-12-17 开始记录/)).toBeInTheDocument();

  const accounts = screen.getByTestId('user-steps-accounts');
  const first = within(accounts).getByText('user0@x.org').closest('tr');
  expect(within(first).getByText('上传图片')).toBeInTheDocument();
  expect(within(first).getAllByLabelText('到过')).toHaveLength(4);
  expect(within(accounts).getAllByText('只注册')).toHaveLength(11);
  fireEvent.click(screen.getByText('显示全部 14 个'));
  expect(within(accounts).getAllByText('只注册')).toHaveLength(13);
});

test('says which SQL file to run while the function is missing', async () => {
  getUserSteps.mockResolvedValue({ data: null, error: 'x', missing: true });
  render(<UserStepsSection />);
  expect(await screen.findByText(/supabase\/user_steps\.sql/)).toBeInTheDocument();
});

// These checks read the Chinese admin texts (the admin screens follow the
// site language; see src/lib/adminLang.js).
// eslint-disable-next-line import/first
import { setAdminLanguage as setAdminLanguageForTest } from '../lib/adminLang';
beforeEach(() => {
  localStorage.setItem('sp-survey-language', 'zh');
  setAdminLanguageForTest('zh');
});
