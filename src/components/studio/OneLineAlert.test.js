import '@testing-library/jest-dom';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import OneLineAlert from './OneLineAlert';

describe('a notice that takes one line', () => {
  it('cuts what does not fit, keeps every word in the page, and shows all of it on a click', () => {
    render(<OneLineAlert severity="warning"><strong>Next: upload your images. </strong>A long explanation that would have run over three lines.</OneLineAlert>);
    const words = screen.getByTestId('one-line-words');
    // Every word is there for a screen reader and for search, also while it is cut.
    expect(words).toHaveTextContent('Next: upload your images. A long explanation that would have run over three lines.');
    expect(words).toHaveStyle({ whiteSpace: 'nowrap', textOverflow: 'ellipsis' });
    expect(words).toHaveAttribute('aria-expanded', 'false');
    expect(words.title).toContain('A long explanation');
    fireEvent.click(words);
    expect(words).toHaveAttribute('aria-expanded', 'true');
    expect(words).not.toHaveStyle({ whiteSpace: 'nowrap' });
    fireEvent.keyDown(words, { key: 'Enter' });
    expect(words).toHaveAttribute('aria-expanded', 'false');
  });
});
