import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AddPaperButton, { splitDoiOrTitle } from './AddPaperButton';

jest.mock('../../lib/r2', () => ({ getR2ServerUrl: () => 'https://api.example' }));

afterEach(() => { delete global.fetch; });

test('splits a DOI or link from a title', () => {
  expect(splitDoiOrTitle('https://doi.org/10.1016/j.x.2025.1')).toEqual({ doi: '10.1016/j.x.2025.1', title: '' });
  expect(splitDoiOrTitle('  Perceived safety of streets ')).toEqual({ doi: '', title: 'Perceived safety of streets' });
});

test('sends the suggestion and thanks the user', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ success: true, result: 'received', title: 'T' }) }));
  render(<AddPaperButton language="zh" />);
  fireEvent.click(screen.getByRole('button', { name: '添加论文' }));
  fireEvent.change(screen.getByLabelText(/DOI 或论文标题/), { target: { value: '10.1234/abc' } });
  fireEvent.change(screen.getByLabelText(/备注/), { target: { value: 'nice' } });
  fireEvent.click(screen.getByRole('button', { name: '提交' }));
  await waitFor(() => expect(screen.getByTestId('add-paper-done')).toBeTruthy());
  const [url, init] = global.fetch.mock.calls[0];
  expect(url).toBe('https://api.example/api/paper-suggest');
  expect(JSON.parse(init.body)).toMatchObject({ doi: '10.1234/abc', title: '', note: 'nice' });
});
