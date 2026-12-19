import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AssistantDownloadData from './AssistantDownloadData';

jest.mock('../../lib/supabase', () => ({ supabase: null }));
jest.mock('../../lib/studioResults', () => ({ downloadStudioResults: jest.fn() }));
jest.mock('../../lib/userSteps', () => ({ recordUserStep: jest.fn() }));

const project = { id: 'proj_1', name: 'Night walk' };

test('nothing is shown without an offered download or without a study', () => {
  const { container, rerender } = render(<AssistantDownloadData download={null} project={project} />);
  expect(container.textContent).toBe('');
  rerender(<AssistantDownloadData download={{ responses: 3 }} project={null} />);
  expect(container.textContent).toBe('');
});

test('one press loads the study and downloads its data', async () => {
  const load = jest.fn(async () => ({ includeResearcherPractice: true }));
  const run = jest.fn(async () => 3);
  render(<AssistantDownloadData download={{ responses: 3 }} project={project} language="zh" load={load} run={run} />);
  const button = screen.getByTestId('ai-download-data');
  expect(button.textContent).toBe('下载数据');
  fireEvent.click(button);
  await waitFor(() => expect(screen.getByTestId('ai-download-data-done').textContent).toContain('已下载'));
  expect(load).toHaveBeenCalledWith('proj_1');
  expect(run).toHaveBeenCalledWith({ project, config: { includeResearcherPractice: true } });
  // It can be pressed again later.
  expect(screen.getByTestId('ai-download-data').disabled).toBe(false);
});

test('a failed download says so and can be tried again', async () => {
  const run = jest.fn(async () => { throw new Error('network'); });
  render(<AssistantDownloadData download={{ responses: null }} project={project} language="en" load={async () => ({})} run={run} />);
  expect(screen.getByTestId('ai-download-data').textContent).toBe('Download data');
  fireEvent.click(screen.getByTestId('ai-download-data'));
  await waitFor(() => expect(screen.getByTestId('ai-download-data-error').textContent).toContain('network'));
  expect(screen.queryByTestId('ai-download-data-done')).toBeNull();
  expect(screen.getByTestId('ai-download-data').disabled).toBe(false);
});
