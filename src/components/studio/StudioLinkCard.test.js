import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import StudioLinkCard from './StudioLinkCard';
import { RegionProvider } from '../../contexts/RegionContext';

jest.mock('../../lib/sharePoster', () => ({
  drawSharePoster: jest.fn(() => new Promise(() => {})),
  canvasToBlob: jest.fn(),
}));

test('the QR icon opens the share picture, with the plain QR code as a button below it', () => {
  const { drawSharePoster } = jest.requireMock('../../lib/sharePoster');
  drawSharePoster.mockImplementation(() => new Promise(() => {}));
  render(
    <RegionProvider><StudioLinkCard
      project={{ id: 'proj_1', name: 'Park study', preloadedImages: [{ url: 'https://media.sp-survey.org/a.jpg', type: 'image' }] }}
      config={{ title: 'Park study', description: 'Rate parks' }}
      status={{ state: 'live' }}
      compact
      onSaveConfig={() => {}}
    /></RegionProvider>,
  );
  fireEvent.click(screen.getByTestId('studio-share-poster'));
  expect(screen.getByTestId('share-dialog-url')).toHaveTextContent('proj_1');
  expect(screen.getByTestId('studio-qr-download')).toBeInTheDocument();
  expect(drawSharePoster).toHaveBeenCalledWith(expect.objectContaining({
    title: 'Park study', byline: 'Rate parks', imageUrl: 'https://media.sp-survey.org/a.jpg',
  }));
});
