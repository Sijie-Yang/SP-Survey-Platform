/* eslint-disable import/first -- Jest mock must be declared before the router import. */
jest.mock('react-router-dom', () => {
  global.TextEncoder = require('util').TextEncoder;
  global.Request = require('node-fetch').Request;
  return jest.requireActual('react-router');
}, { virtual: true });
jest.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: false, loading: false }),
}));
jest.mock('../lib/spBenchApi', () => ({
  getBenchPublicStatus: () => Promise.resolve({ enabled: false }),
}));
jest.mock('../lib/useGithubStars', () => ({
  useGithubStars: () => 3,
}));

import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RegionProvider } from '../contexts/RegionContext';
import StatusPage, { loadHealth } from './StatusPage';

const reply = (body) => () => Promise.resolve({ json: () => Promise.resolve(body) });

function renderPage(language, fetchImpl) {
  localStorage.setItem('sp-survey-language', language);
  return render(<MemoryRouter><RegionProvider><StatusPage fetchImpl={fetchImpl} /></RegionProvider></MemoryRouter>);
}

afterEach(() => localStorage.clear());

const allOk = {
  status: 'ok',
  checkedAt: '2026-12-01T08:00:00Z',
  components: {
    database: { status: 'ok', ms: 120 },
    storage: { status: 'ok', ms: 300 },
    queue: { status: 'ok', ms: 90 },
    freeModel: { status: 'ok', ms: 1500 },
  },
};

test('all ok shows a green headline and every part', async () => {
  renderPage('en', reply(allOk));
  expect(await screen.findByText('All systems operational')).toBeInTheDocument();
  expect(within(screen.getByTestId('status-row-database')).getByText('Operational')).toBeInTheDocument();
  expect(within(screen.getByTestId('status-row-freeModel')).getByText('1.5 s')).toBeInTheDocument();
  expect(screen.getByTestId('status-row-website')).toHaveTextContent('Operational');
});

test('a broken part shows in Chinese', async () => {
  renderPage('zh', reply({ ...allOk, status: 'down', components: { ...allOk.components, storage: { status: 'down', ms: 8000, code: 'timeout' } } }));
  expect(await screen.findByText('部分服务出现故障')).toBeInTheDocument();
  expect(within(screen.getByTestId('status-row-storage')).getByText('故障')).toBeInTheDocument();
  expect(within(screen.getByTestId('status-row-database')).getByText('正常')).toBeInTheDocument();
});

test('no answer means the website is down', async () => {
  const out = await loadHealth(() => Promise.reject(new Error('offline')));
  expect(out.status).toBe('down');
  expect(out.unreachable).toBe(true);
});
