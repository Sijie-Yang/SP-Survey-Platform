/* eslint-disable import/first -- Jest mock must be declared before the router import. */
jest.mock('react-router-dom', () => {
  global.TextEncoder = require('util').TextEncoder;
  global.Request = require('node-fetch').Request;
  return jest.requireActual('react-router');
}, { virtual: true });

const mockAuthState = { isAuthenticated: false, loading: false };
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockAuthState,
}));
jest.mock('../../lib/spBenchApi', () => ({
  getBenchPublicStatus: () => Promise.resolve({ enabled: false }),
}));
jest.mock('../../lib/useGithubStars', () => ({
  useGithubStars: () => 3,
}));
const mockCheckIsAdmin = jest.fn(() => Promise.resolve(false));
jest.mock('../../lib/templateManager', () => ({
  checkIsAdmin: () => mockCheckIsAdmin(),
}));

import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RegionProvider } from '../../contexts/RegionContext';
import PublicHeader from './PublicHeader';

function renderHeader() {
  localStorage.setItem('sp-survey-language', 'en');
  return render(
    <MemoryRouter>
      <RegionProvider>
        <PublicHeader />
      </RegionProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  mockAuthState.isAuthenticated = false;
  mockAuthState.loading = false;
  delete mockAuthState.user;
  delete mockAuthState.logout;
  mockCheckIsAdmin.mockImplementation(() => Promise.resolve(false));
  localStorage.clear();
});

test('signed-out visitors see researcher login', () => {
  renderHeader();
  const link = screen.getByRole('link', { name: 'Researcher login' });
  expect(link).toHaveAttribute('href', '/login');
});

test('signed-in visitors open Studio instead of signing in again', () => {
  mockAuthState.isAuthenticated = true;
  renderHeader();
  const link = screen.getByRole('link', { name: 'Open Studio' });
  expect(link).toHaveAttribute('href', '/studio');
});

test('a signed-in researcher has an account menu with sign out', async () => {
  mockAuthState.isAuthenticated = true;
  mockAuthState.user = { id: 'u1', email: 'ana@example.org' };
  mockAuthState.logout = jest.fn();
  renderHeader();

  fireEvent.click(screen.getByTestId('account-menu-button'));
  expect(await screen.findByText('ana@example.org')).toBeInTheDocument();
  expect(screen.getByTestId('account-menu-studio')).toHaveAttribute('href', '/studio');
  expect(screen.getByTestId('account-menu-integrations')).toHaveAttribute('href', '/admin/integrations');
  // Not a platform admin: no admin page in the menu.
  expect(screen.queryByTestId('account-menu-admin')).not.toBeInTheDocument();

  fireEvent.click(screen.getByTestId('account-menu-signout'));
  expect(mockAuthState.logout).toHaveBeenCalledTimes(1);
});

test('a platform admin also finds the admin dashboard there', async () => {
  mockAuthState.isAuthenticated = true;
  mockAuthState.user = { id: 'u1', email: 'ana@example.org' };
  mockCheckIsAdmin.mockImplementation(() => Promise.resolve(true));
  renderHeader();

  fireEvent.click(screen.getByTestId('account-menu-button'));
  expect(await screen.findByTestId('account-menu-admin')).toHaveAttribute('href', '/admin-dashboard');
});

test('no account menu without an account: signed out, or a local build with no sign-in', () => {
  renderHeader();
  expect(screen.queryByTestId('account-menu-button')).not.toBeInTheDocument();
  mockAuthState.isAuthenticated = true; // local build: everyone counts as signed in, nobody is a user
  renderHeader();
  expect(screen.queryByTestId('account-menu-button')).not.toBeInTheDocument();
});
