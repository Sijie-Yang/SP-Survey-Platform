import { ROAD, accountRow, weekLabel, weekRows } from './userStepsView';

jest.mock('./supabase', () => ({ supabase: null }));

const cell = (row, key) => row.cells.find((c) => c.key === key);

describe('user steps admin view', () => {
  test('a week is named by its first and last day', () => {
    expect(weekLabel('2026-12-14')).toBe('12/14 – 12/20');
    expect(weekLabel('2026-12-28')).toBe('12/28 – 1/3');
  });

  test('weeks without sign-ups are left out and shares are of that week\'s sign-ups', () => {
    const rows = weekRows({
      since: '2026-12-17',
      weeks: [
        { week: '2026-12-14', signups: 4, project: 2, responses: 1, steps: { open: 3, upload: 1 } },
        { week: '2026-12-07', signups: 0, project: 0, responses: 0, steps: {} },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(cell(rows[0], 'open')).toEqual({ key: 'open', value: 3, share: 0.75 });
    expect(cell(rows[0], 'project').value).toBe(2);
    expect(cell(rows[0], 'export')).toEqual({ key: 'export', value: 0, share: 0 });
  });

  test('before recording began an empty recorded step is unknown, not zero', () => {
    const [row] = weekRows({
      since: '2026-12-17',
      weeks: [{ week: '2026-11-16', signups: 2, project: 1, responses: 0, steps: { ai_message: 1, results_view: 1 } }],
    });
    expect(cell(row, 'open')).toEqual({ key: 'open', unknown: true });
    expect(cell(row, 'ai_message').value).toBe(1);
    expect(cell(row, 'responses').value).toBe(0);
    // Someone from that week came back and was noted: the number is shown.
    expect(cell(row, 'results_view').value).toBe(1);
    // Nothing recorded at all yet: every recorded step is unknown.
    const [blank] = weekRows({ since: null, weeks: [{ week: '2026-12-14', signups: 1, steps: {} }] });
    expect(ROAD.filter((s) => s.recorded).every((s) => cell(blank, s.key).unknown)).toBe(true);
  });

  test('an account shows the furthest step it reached', () => {
    const row = accountRow({
      email: 'a@x.org', signed_up: '2026-12-17', last_at: '2026-12-18', project: true, responses: false,
      steps: { open: '2026-12-17', ai_message: '2026-12-17', upload: '2026-12-18' },
    }, '2026-12-17');
    expect(row.furthest).toBe('上传图片');
    expect(cell(row, 'upload').reached).toBe('2026-12-18');
    expect(cell(row, 'publish').reached).toBe(false);
    expect(accountRow({ signed_up: '2026-12-18', steps: {} }, '2026-12-17').furthest).toBe('只注册');
  });

  test('an older account that has not come back: recorded steps are unknown', () => {
    const row = accountRow({ signed_up: '2026-11-20', project: true, steps: { ai_message: '2026-11-20' } }, '2026-12-17');
    expect(cell(row, 'open').reached).toBeNull();
    expect(cell(row, 'publish').reached).toBe(false);
    expect(row.furthest).toBe('发 AI 消息');
    const back = accountRow({ signed_up: '2026-11-20', steps: { open: '2026-12-18' } }, '2026-12-17');
    expect(cell(back, 'upload').reached).toBe(false);
  });
});

// These checks read the Chinese admin texts (the admin screens follow the
// site language; see src/lib/adminLang.js).
// eslint-disable-next-line import/first
import { setAdminLanguage as setAdminLanguageForTest } from './adminLang';
beforeEach(() => {
  localStorage.setItem('sp-survey-language', 'zh');
  setAdminLanguageForTest('zh');
});
