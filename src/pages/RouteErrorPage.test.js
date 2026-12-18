import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import RouteErrorPage from './RouteErrorPage';
import { recoverFromChunkError } from '../lib/chunkRecovery';

let mockRouteError = null;
jest.mock('react-router-dom', () => ({ useRouteError: () => mockRouteError }), { virtual: true });
jest.mock('../lib/chunkRecovery', () => ({
  ...jest.requireActual('../lib/chunkRecovery'),
  recoverFromChunkError: jest.fn(),
}));

const chunkError = () => Object.assign(
  new Error('Loading chunk 146 failed.\n(missing: https://sp-survey.org/static/js/146.03eb8ccb.chunk.js)'),
  { name: 'ChunkLoadError' },
);

describe('the page for when a page cannot be shown', () => {
  let logged;
  beforeEach(() => {
    logged = jest.spyOn(console, 'error').mockImplementation(() => {});
    window.localStorage.setItem('sp-survey-language', 'zh');
    recoverFromChunkError.mockReset();
  });
  afterEach(() => { logged.mockRestore(); window.localStorage.clear(); });

  test('a part of the app that did not load: the reload is tried, nothing alarming is shown meanwhile', async () => {
    recoverFromChunkError.mockResolvedValue(true);
    mockRouteError = chunkError();
    render(<RouteErrorPage />);
    await waitFor(() => expect(recoverFromChunkError).toHaveBeenCalledTimes(1));
    expect(recoverFromChunkError).toHaveBeenCalledWith(mockRouteError);
    expect(screen.queryByTestId('route-error')).toBeNull();
    expect(screen.getByRole('status')).toBeTruthy();
  });

  test('the reload did not help: plain words and a reload button, nothing for developers', async () => {
    recoverFromChunkError.mockResolvedValue(false);
    mockRouteError = chunkError();
    render(<RouteErrorPage />);
    expect(await screen.findByText('页面没有加载完整')).toBeTruthy();
    expect(screen.getByRole('button', { name: '重新加载' })).toBeTruthy();
    expect(screen.queryByText(/Loading chunk/)).toBeNull();
  });

  test('any other error: said plainly in the interface language, with the line to send us', async () => {
    window.localStorage.setItem('sp-survey-language', 'en');
    mockRouteError = new Error("Cannot read properties of undefined (reading 'pages')");
    render(<RouteErrorPage />);
    expect(await screen.findByText('Something went wrong on this page')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(screen.getByText(/Cannot read properties of undefined/)).toBeTruthy();
    expect(recoverFromChunkError).not.toHaveBeenCalled();
  });
});
