import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import HomeCiteButton from './HomeCiteButton';

test('homepage Cite puts the accepted platform paper first, Thermal comfort in sight second', () => {
  render(<HomeCiteButton language="en" />);
  fireEvent.click(screen.getByRole('button', { name: /cite/i }));
  expect(screen.getByText('How to cite')).toBeTruthy();
  const platform = screen.getByTestId('home-citation-platform').textContent;
  expect(platform).toMatch(/^Yang, S\., Liang, X\., .*& Biljecki, F\. \(in press\)\. SP-Survey: An Open-source Platform/);
  expect(platform).toMatch(/Environment and Planning B: Urban Analytics and City Science\.$/);
  expect(screen.getByTestId('home-citation-methods').textContent).toMatch(/Thermal comfort in sight.*Building and Environment, 271, 112569/);
  expect(document.body.textContent).toMatch(/accepted for publication in/);
  expect(document.body.textContent).not.toMatch(/under review|published in|doi\.org\/10\.1177/i);
  fireEvent.click(screen.getByRole('tab', { name: 'BibTeX' }));
  expect(screen.getByTestId('home-citation-platform').textContent).toMatch(/@article\{yang2026spsurvey,[\s\S]*year {4}= \{2026\},[\s\S]*note {4}= \{Accepted for publication, in press\}/);
  expect(screen.getByTestId('home-citation-platform').textContent).not.toMatch(/doi|volume|pages/);
  expect(screen.getByTestId('home-citation-methods').textContent).toMatch(/@article\{yang2025thermal/);
});

test('Chinese text', () => {
  render(<HomeCiteButton language="zh" />);
  fireEvent.click(screen.getByRole('button', { name: '引用' }));
  expect(screen.getByText('如何引用')).toBeTruthy();
  expect(document.body.textContent).toMatch(/已被 Environment and Planning B: Urban Analytics and City Science 接收（in press）/);
  expect(document.body.textContent).not.toMatch(/审稿中/);
});
