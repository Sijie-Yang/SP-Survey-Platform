import React from 'react';
import { render, act } from '@testing-library/react';

let authListener;
jest.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
      onAuthStateChange: (cb) => { authListener = cb; return { data: { subscription: { unsubscribe() {} } } }; },
      setSession: () => Promise.resolve({}),
    },
  },
  signIn: jest.fn(), signUp: jest.fn(), signOut: jest.fn(),
  requestPasswordReset: jest.fn(), resendSignupConfirmation: jest.fn(), updatePassword: jest.fn(),
}));

// eslint-disable-next-line import/first
import { AuthProvider, isResetPage, useAuth } from './AuthContext';
// eslint-disable-next-line import/first
import { signUp } from '../lib/supabase';

test('only /login?reset=1 counts as the reset page', () => {
  expect(isResetPage({ pathname: '/login', search: '?reset=1' })).toBe(true);
  expect(isResetPage({ pathname: '/', search: '' })).toBe(false);
  expect(isResetPage({ pathname: '/login', search: '' })).toBe(false);
});

test('a password-recovery sign-in elsewhere is sent to the new-password form', async () => {
  const replace = jest.fn();
  const original = window.location;
  delete window.location;
  window.location = { ...original, pathname: '/', search: '', replace };
  try {
    render(<AuthProvider><div /></AuthProvider>);
    await act(async () => { authListener('SIGNED_IN', { user: { id: 'u' } }); });
    expect(replace).not.toHaveBeenCalled();
    await act(async () => { authListener('PASSWORD_RECOVERY', { user: { id: 'u' } }); });
    expect(replace).toHaveBeenCalledWith('/login?reset=1');
  } finally {
    window.location = original;
  }
});

describe('welcome email after sign-up', () => {
  let auth;
  const Grab = () => { auth = useAuth(); return null; };
  const realFetch = global.fetch;
  beforeEach(() => { global.fetch = jest.fn(() => Promise.resolve({ ok: true })); localStorage.setItem('sp-survey-language', 'zh'); });
  afterEach(() => { global.fetch = realFetch; localStorage.clear(); });

  test('a sign-up that signs the person in asks the server for the welcome email, as that person', async () => {
    signUp.mockResolvedValue({ data: { user: { id: 'u' }, session: { access_token: 'tok-1' } }, error: null });
    render(<AuthProvider><Grab /></AuthProvider>);
    await act(async () => { await auth.register('lin@example.com', 'pw'); });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe('/api/welcome-email');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer tok-1');
    expect(JSON.parse(init.body)).toEqual({ language: 'zh' });
  });

  test('sign-up still succeeds when the welcome email request fails; no request without a session', async () => {
    global.fetch = jest.fn(() => Promise.reject(new Error('offline')));
    signUp.mockResolvedValue({ data: { user: { id: 'u' }, session: { access_token: 'tok-2' } }, error: null });
    render(<AuthProvider><Grab /></AuthProvider>);
    let made;
    await act(async () => { made = await auth.register('lin@example.com', 'pw'); });
    expect(made.session.access_token).toBe('tok-2');
    global.fetch = jest.fn();
    signUp.mockResolvedValue({ data: { user: { id: 'u' }, session: null }, error: null });
    await act(async () => { await auth.register('lin@example.com', 'pw'); });
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
