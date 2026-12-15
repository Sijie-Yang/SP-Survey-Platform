import React from 'react';
import { render, screen } from '@testing-library/react';
import { RegionProvider } from '../../contexts/RegionContext';
import { AiAnalysisBlocks } from './AiQuestionAnalysis';
import { ImageResolverContext } from './imageResolverContext';
import { computeAnalysisBlocks } from '../../lib/aiQuestionAnalysis';

const block = (points) => computeAnalysisBlocks([{ type: 'points', title: 'Where to sit', note: '3 clicks', points }]);
const show = (blocks, library = new Map()) => render(<RegionProvider><ImageResolverContext.Provider value={library}><AiAnalysisBlocks blocks={blocks} /></ImageResolverContext.Provider></RegionProvider>);

test('clicks are drawn on the image at their share of its width and height', () => {
  // The library keeps the file under its stored name; the page named it as it was uploaded.
  const library = new Map([['https://m/p/plan__6f1d2c3a-0b1c-4d2e-8f3a-9b8c7d6e5f4a.jpg', 'https://m/p/plan__6f1d2c3a-0b1c-4d2e-8f3a-9b8c7d6e5f4a.jpg']]);
  show(block([{ image: 'plan.jpg', x: 0.25, y: 0.5, rater: 'p1' }, { image: 'plan.jpg', x: 0.8, y: 0.1, rater: 'p2' }]), library);
  const view = screen.getByTestId('ai-points');
  expect(view.textContent).toMatch(/Where to sit3 clicksplan\.jpg · 2 points/);
  expect(screen.getByRole('img').getAttribute('src')).toBe('https://m/p/plan__6f1d2c3a-0b1c-4d2e-8f3a-9b8c7d6e5f4a.jpg');
  const dots = screen.getAllByTestId('ai-point');
  expect(dots.map((d) => [d.style.left, d.style.top])).toEqual([['25%', '50%'], ['80%', '10%']]);
});

test('an image that is not in the library still shows where the clicks were, and says so', () => {
  show(block([{ image: 'gone.jpg', x: 0.5, y: 0.5 }]));
  const view = screen.getByTestId('ai-points');
  expect(screen.queryByRole('img')).toBeNull();
  expect(view.textContent).toMatch(/gone\.jpg · 1 point · this image is not in the media library: only the positions are drawn/);
  expect(screen.getAllByTestId('ai-point')).toHaveLength(1);
});

test('each image gets its own picture, the one with most clicks first', () => {
  show(block([{ image: 'b.jpg', x: 0.1, y: 0.1 }, { image: 'a.jpg', x: 0.2, y: 0.2 }, { image: 'a.jpg', x: 0.3, y: 0.3 }]));
  expect(screen.getByTestId('ai-points').textContent).toMatch(/a\.jpg · 2 points.*b\.jpg · 1 point/);
});
