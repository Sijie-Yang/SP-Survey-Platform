import { recordUserStep, userStepsInternals } from './userSteps';
import { supabase } from './supabase';

jest.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: jest.fn() },
    rpc: jest.fn(),
  },
}));

const signedIn = (id) => supabase.auth.getSession.mockResolvedValue({ data: { session: id ? { user: { id } } : null } });

beforeEach(() => {
  jest.useFakeTimers();
  window.localStorage.clear();
  userStepsInternals.memory.clear();
  supabase.rpc.mockReset().mockResolvedValue({ data: null, error: null });
  supabase.auth.getSession.mockReset();
  delete window.requestIdleCallback;
});

afterEach(() => jest.useRealTimers());

const settle = async () => {
  jest.runOnlyPendingTimers();
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

describe('recordUserStep', () => {
  test('returns at once and sends later, in the background', async () => {
    signedIn('u1');
    expect(recordUserStep('upload')).toBeUndefined();
    expect(supabase.rpc).not.toHaveBeenCalled();
    await settle();
    expect(supabase.rpc).toHaveBeenCalledWith('record_user_step', { p_step: 'upload' });
  });

  test('a step is sent once a day, however often it happens', async () => {
    signedIn('u1');
    for (let i = 0; i < 20; i += 1) recordUserStep('ai_message');
    await settle();
    recordUserStep('ai_message');
    await settle();
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    // Remembered across page loads.
    userStepsInternals.memory.clear();
    recordUserStep('ai_message');
    await settle();
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    // Another step, and another account on the same browser, are their own.
    recordUserStep('publish');
    await settle();
    signedIn('u2');
    recordUserStep('ai_message');
    await settle();
    expect(supabase.rpc).toHaveBeenCalledTimes(3);
  });

  test('a new day sends again', async () => {
    signedIn('u1');
    window.localStorage.setItem(`${userStepsInternals.MEMO_PREFIX}u1`, JSON.stringify({ open: '2000-01-01' }));
    recordUserStep('open');
    await settle();
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
  });

  test('nothing is sent when signed out or for a step that is not on the list', async () => {
    signedIn(null);
    recordUserStep('open');
    recordUserStep('page_view');
    await settle();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  test('a failing call is swallowed and not repeated on every action', async () => {
    signedIn('u1');
    supabase.rpc.mockRejectedValue(new Error('function does not exist'));
    expect(() => recordUserStep('export')).not.toThrow();
    await settle();
    recordUserStep('export');
    await settle();
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
  });
});
