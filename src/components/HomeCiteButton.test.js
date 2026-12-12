import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import HomeCiteButton from './HomeCiteButton';

test('homepage Cite puts the published platform paper only', () => {
  render(<HomeCiteButton language="en" />);
  fireEvent.click(screen.getByRole('button', { name: /cite/i }));
  expect(screen.getByText('How to cite')).toBeTruthy();
  const platform = screen.getByTestId('home-citation-platform').textContent;
  expect(platform).toMatch(/^Yang, S\., Liang, X\., .*& Biljecki, F\. \(2026\)\. SP-Survey: An open-source platform and template library for visual assessment of urban environments\. /);
  expect(platform).toMatch(/Environment and Planning B: Urban Analytics and City Science\. https:\/\/doi\.org\/10\.1177\/23998083261516170$/);
  expect(platform).not.toMatch(/\*/);
  expect(document.body.textContent).not.toMatch(/Thermal comfort|in press|accepted|under review/i);
  expect(document.body.textContent).toMatch(/published in/);
  fireEvent.click(screen.getByRole('tab', { name: 'BibTeX' }));
  const bib = screen.getByTestId('home-citation-platform').textContent;
  expect(bib).toMatch(/@article\{yang2026spsurvey,[\s\S]*year {4}= \{2026\},[\s\S]*doi {5}= \{10\.1177\/23998083261516170\}/);
  expect(bib).not.toMatch(/note/);
});

test('Chinese text', () => {
  render(<HomeCiteButton language="zh" />);
  fireEvent.click(screen.getByRole('button', { name: '引用' }));
  expect(screen.getByText('如何引用')).toBeTruthy();
  expect(document.body.textContent).toMatch(/发表于 Environment and Planning B: Urban Analytics and City Science：/);
  expect(document.body.textContent).not.toMatch(/审稿中|in press/);
});
