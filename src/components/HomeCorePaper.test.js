import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import HomeCorePaper, { corePaperAuthors } from './HomeCorePaper';

test('homepage Core Paper line names the platform paper with its links', () => {
  render(<HomeCorePaper language="en" />);
  const box = screen.getByTestId('home-core-paper');
  expect(box.textContent).toMatch(/^Core Paper — Yang, S\., Liang, X\., .*& Biljecki, F\. \(2026\)\. SP-Survey: An open-source platform/);
  expect(box.textContent).toMatch(/Environment and Planning B: Urban Analytics and City Science\. \[PDF\] \[ResearchGate\] \[Code\] \[Cite\]$/);
  expect(screen.getByTestId('home-core-paper-title').getAttribute('href')).toBe('https://doi.org/10.1177/23998083261516170');
  expect(screen.getByTestId('home-core-paper-code').getAttribute('href')).toBe('https://github.com/Sijie-Yang/SP-Survey');
  fireEvent.click(screen.getByTestId('home-core-paper-cite'));
  expect(screen.getByText('How to cite')).toBeTruthy();
});

test('Chinese label and authors', () => {
  render(<HomeCorePaper language="zh" />);
  expect(screen.getByTestId('home-core-paper').textContent).toMatch(/^核心论文 — .*\[代码\] \[引用\]$/);
  expect(corePaperAuthors()).toBe('Yang, S., Liang, X., Gu, Y., Quintana, M., Ito, K., Li, J., Torkko, J., Fan, Z., & Biljecki, F.');
});
