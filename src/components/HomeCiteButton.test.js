import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import HomeCiteButton from './HomeCiteButton';

test('homepage Cite asks for Thermal comfort in sight and says the platform paper is under review', () => {
  render(<HomeCiteButton language="en" />);
  fireEvent.click(screen.getByRole('button', { name: /cite/i }));
  expect(screen.getByText('How to cite')).toBeTruthy();
  expect(screen.getByTestId('home-citation-text').textContent).toMatch(/Thermal comfort in sight.*Building and Environment, 271, 112569/);
  expect(screen.getByText(/manuscript under review/)).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/Environment and Planning B/);
  fireEvent.click(screen.getByRole('tab', { name: 'BibTeX' }));
  expect(screen.getByTestId('home-citation-text').textContent).toMatch(/@article\{yang2025thermal/);
});

test('Chinese text', () => {
  render(<HomeCiteButton language="zh" />);
  fireEvent.click(screen.getByRole('button', { name: '引用' }));
  expect(screen.getByText('如何引用')).toBeTruthy();
  expect(screen.getByText(/正在审稿中/)).toBeTruthy();
});
