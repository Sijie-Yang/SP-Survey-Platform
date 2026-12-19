import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import WebsiteSetup from './WebsiteSetup';
import { RegionProvider } from '../../contexts/RegionContext';
import { adminI18n } from '../../contexts/adminI18n';
import { setProjectPublicSlug } from '../../lib/projectManager';

jest.mock('../../lib/projectManager', () => ({
  setProjectPublicSlug: jest.fn(),
}));

const project = { id: 'proj_1', name: 'Campus', publicSlug: '', publishedVersion: 0 };

// Renders the share tab; `openCustom` presses 自定义链接 / Custom link, which starts folded.
function renderShare(language = 'en', openCustom = true) {
  localStorage.setItem('sp-survey-language', language);
  const view = render(
    <RegionProvider>
      <WebsiteSetup currentProject={project} surveyConfig={{ pages: [{ elements: [{ type: 'text', name: 'q1' }] }] }} />
    </RegionProvider>,
  );
  if (openCustom) fireEvent.click(screen.getByTestId('share-custom-open'));
  return view;
}

afterEach(() => {
  localStorage.clear();
  setProjectPublicSlug.mockReset();
});

test('share copy exists in English and Chinese', () => {
  ['shareCustomLink', 'shareCustomLinkTaken', 'shareCustomLinkReserved', 'shareCustomLinkInvalid', 'shareCustomLinkKeepId']
    .forEach((key) => {
      expect(adminI18n.en[key]).toBeTruthy();
      expect(adminI18n.zh[key]).toBeTruthy();
    });
});

test('share tab shows the custom link field and keeps the project-id link', () => {
  renderShare('en');
  expect(screen.getByRole('textbox', { name: adminI18n.en.shareCustomLinkLabel })).toBeInTheDocument();
  expect(screen.getByText('http://localhost/survey?project=proj_1')).toBeInTheDocument();
});

test('reserved names show a clear error and do not save', async () => {
  renderShare('zh');
  fireEvent.change(screen.getByRole('textbox', { name: adminI18n.zh.shareCustomLinkLabel }), { target: { value: 'Admin' } });
  fireEvent.click(screen.getByRole('button', { name: adminI18n.zh.shareCustomLinkSave }));
  expect(await screen.findByText(adminI18n.zh.shareCustomLinkReserved)).toBeInTheDocument();
  expect(setProjectPublicSlug).not.toHaveBeenCalled();
});

test('a taken slug shows the server error and a saved slug becomes the share link', async () => {
  setProjectPublicSlug.mockResolvedValueOnce({ success: false, code: 'taken', error: 'slug_taken' });
  renderShare('en');
  const field = screen.getByRole('textbox', { name: adminI18n.en.shareCustomLinkLabel });
  fireEvent.change(field, { target: { value: 'campus-study' } });
  fireEvent.click(screen.getByRole('button', { name: adminI18n.en.shareCustomLinkSave }));
  expect(await screen.findByText(adminI18n.en.shareCustomLinkTaken)).toBeInTheDocument();

  setProjectPublicSlug.mockResolvedValueOnce({ success: true, publicSlug: 'campus-study' });
  fireEvent.click(screen.getByRole('button', { name: adminI18n.en.shareCustomLinkSave }));
  expect(await screen.findByText('http://localhost/s/campus-study')).toBeInTheDocument();
  expect(screen.getByText(/http:\/\/localhost\/survey\?project=proj_1/)).toBeInTheDocument();
  await waitFor(() => expect(setProjectPublicSlug).toHaveBeenLastCalledWith('proj_1', 'campus-study'));
});

test('the link is one bar with copy and open; the custom link and the QR code start folded', () => {
  renderShare('en', false);
  expect(screen.getByTestId('share-link')).toHaveTextContent('http://localhost/survey?project=proj_1');
  expect(screen.getByRole('button', { name: adminI18n.en.shareCopyLink })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: adminI18n.en.shareOpenSurvey })).toHaveAttribute('href', 'http://localhost/survey?project=proj_1');
  const custom = screen.getByTestId('share-custom-open');
  const qr = screen.getByTestId('share-qr-open');
  expect(custom).toHaveAttribute('aria-expanded', 'false');
  expect(qr).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(custom);
  expect(custom).toHaveAttribute('aria-expanded', 'true');
  // Opening the other one folds the first: one section at a time.
  fireEvent.click(qr);
  expect(custom).toHaveAttribute('aria-expanded', 'false');
  expect(qr).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(qr);
  expect(qr).toHaveAttribute('aria-expanded', 'false');
});
