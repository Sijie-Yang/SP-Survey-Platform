/* eslint-disable import/first -- the mock must come before the imports. */
// jest cannot resolve the package's export map; the router itself is not under test here.
jest.mock('react-router-dom', () => ({ Link: ({ to, children, ...rest }) => <a href={String(to)} {...rest}>{children}</a> }), { virtual: true });

import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import StudioSidebar from './StudioSidebar';
import { RegionProvider } from '../../contexts/RegionContext';

const many = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: i % 2 ? `Park study ${i}` : `Street study ${i}`, _surveyConfig: {} }));
const show = (projects) => render(<RegionProvider><StudioSidebar projects={projects} localMode /></RegionProvider>);

test('a short list has no search box', () => {
  show(many(4));
  expect(screen.queryByTestId('studio-project-search')).toBeNull();
  expect(within(screen.getByTestId('studio-project-list')).getAllByRole('link')).toHaveLength(4);
});

test('a long list can be searched by name; clearing brings every study back', () => {
  show(many(12));
  const box = screen.getByTestId('studio-project-search');
  fireEvent.change(box, { target: { value: 'park' } });
  expect(within(screen.getByTestId('studio-project-list')).getAllByRole('link')).toHaveLength(6);
  fireEvent.change(box, { target: { value: 'no such study' } });
  expect(screen.getByTestId('studio-project-none')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Clear the search' }));
  expect(within(screen.getByTestId('studio-project-list')).getAllByRole('link')).toHaveLength(12);
});
