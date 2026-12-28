/* eslint-disable import/first -- Jest mocks must be declared before the router import. */
jest.mock('react-router-dom', () => {
  // The router needs TextEncoder. Its bytes must be this window's Uint8Array, or
  // fflate (which builds the example zip) mistakes them for a folder.
  const { TextEncoder: NodeTextEncoder } = require('util');
  global.TextEncoder = class TextEncoder {
    encode(text) { return new Uint8Array(new NodeTextEncoder().encode(text)); }
  };
  global.Request = require('node-fetch').Request;
  return jest.requireActual('react-router');
}, { virtual: true });

jest.mock('../contexts/AuthContext', () => {
  const auth = { user: { id: 'u1' }, isAuthenticated: true, loading: false };
  return { useAuth: () => auth, useOptionalAuth: () => auth };
});
jest.mock('../components/layout/PublicHeader', () => ({ __esModule: true, default: () => null, PublicFooter: () => null }));
jest.mock('../components/StreetscapeAtmosphere', () => ({ __esModule: true, default: () => null }));
jest.mock('../components/admin/SurveyPreview', () => ({ __esModule: true, default: ({ viewport, siteBarEnd }) => <div data-testid="survey-preview">preview {viewport}{siteBarEnd}</div> }));
jest.mock('../lib/projectManager', () => ({ setActiveProject: jest.fn(), setProjectPublicSlug: jest.fn() }));
jest.mock('../lib/r2', () => ({
  uploadImageToR2: jest.fn(),
  deleteImagesFromR2: jest.fn(),
  projectR2Prefix: (userId, projectId) => `${userId}/${projectId}/`,
  r2KeyFromUrl: () => null,
}));
jest.mock('../lib/templateRequest', () => ({ compressImage: jest.fn() }));
jest.mock('../lib/templateManager', () => ({ getTemplateById: jest.fn(), checkIsAdmin: jest.fn(async () => false) }));
jest.mock('../components/admin/ResultsAnalysis', () => ({ __esModule: true, default: ({ initialDataSource, hideHeader, studioLead }) => <div><div data-testid="results-analysis">{initialDataSource} {hideHeader ? 'no header' : 'header'}</div>{studioLead}</div> }));
jest.mock('../components/admin/ChatAssistant', () => ({ __esModule: true, default: (props) => <div data-testid="chat-assistant">mode {props.assistantMode}{props.settingsOpen ? ' settings open' : ''}</div> }));
jest.mock('../hooks/useSurveyAssistant', () => {
  const calls = [];
  const send = jest.fn();
  const setUserMessage = jest.fn();
  const clear = jest.fn();
  const state = { apiKeyValid: true, messages: [] };
  const hook = (options) => {
    calls.push(options);
    return { assistantMode: options.defaultMode || 'agent', apiKeyValid: state.apiKeyValid, credentialsChecked: true, isLoading: false, loadingStatus: '', messages: state.messages, handleClearHistory: clear, handleSendMessage: send, setUserMessage };
  };
  return {
    __esModule: true,
    default: hook,
    chatPropsFromAssistant: (a) => ({ assistantMode: a.assistantMode }),
    __mock: { calls, send, setUserMessage, clear, state },
  };
});
jest.mock('../lib/studioData', () => ({
  isStudioLocalMode: jest.fn(),
  listStudioProjects: jest.fn(),
  loadStudioProject: jest.fn(),
  loadStudioRelease: jest.fn(),
  saveStudioProject: jest.fn(),
  writeStudioProject: jest.fn(),
  createStudioProject: jest.fn(),
  createStudioProjectFromTemplate: jest.fn(),
  importStudioTemplateMedia: jest.fn(),
  removeStudioProject: jest.fn(),
  countStudioResponses: jest.fn(),
  countStudioTestFills: jest.fn(),
  publishStudioProject: jest.fn(),
  deleteStudioMedia: jest.fn(),
  moveStudioMedia: jest.fn(),
  addStudioMediaFolder: jest.fn(),
  removeStudioMediaFolder: jest.fn(),
}));
jest.mock('../lib/mediaLibraryDownload', () => ({ downloadMediaEntriesZip: jest.fn() }));
jest.mock('../lib/studioFirstRunBackground', () => ({ startFirstVersionInBackground: jest.fn(async () => ({ started: true })) }));

import React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom';
import { strToU8, zipSync } from 'fflate';
import { RegionProvider } from '../contexts/RegionContext';
import { ToastProvider } from '../components/layout/ToastProvider';
import StudioPage from './StudioPage';
import { buildExampleSite, buildExampleZip, readSpSchemeUpload } from '../lib/spScheme';
import { finalizeSpSchemeImport, prepareSpSchemeUpload } from '../lib/spSchemeImport';
import { LEGACY_SURVEY_HTML } from '../lib/__fixtures__/legacySurvey';
import { setActiveProject } from '../lib/projectManager';
import { downloadMediaEntriesZip } from '../lib/mediaLibraryDownload';
import { deleteImagesFromR2, uploadImageToR2 } from '../lib/r2';
import { compressImage } from '../lib/templateRequest';
import { __mock as assistantMock } from '../hooks/useSurveyAssistant';
import { getTemplateById } from '../lib/templateManager';
import { peekGuestStudy, saveGuestStudy } from '../lib/guestStudy';
import { forgetWalks } from '../components/studio/StudioWalkCheck';
import {
  countStudioResponses,
  countStudioTestFills,
  createStudioProject,
  deleteStudioMedia,
  moveStudioMedia,
  addStudioMediaFolder,
  createStudioProjectFromTemplate,
  importStudioTemplateMedia,
  isStudioLocalMode,
  listStudioProjects,
  loadStudioProject,
  loadStudioRelease,
  publishStudioProject,
  saveStudioProject,
  writeStudioProject,
} from '../lib/studioData';

function ClassicStub() {
  const location = useLocation();
  return <div data-testid="classic-editor">{location.search}</div>;
}

function setDesktop(desktop) {
  window.matchMedia = (query) => ({
    matches: desktop && /min-width/.test(query),
    media: query,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  });
}

function openAt(path, { sidebar = 'open' } = {}) {
  localStorage.setItem('sp-survey-language', 'en');
  if (sidebar) localStorage.setItem('sp-studio-sidebar', sidebar);
  else localStorage.removeItem('sp-studio-sidebar');
  const router = createMemoryRouter([
    { path: '/studio', element: <StudioPage /> },
    { path: '/studio/:projectId', element: <StudioPage /> },
    { path: '/admin', element: <ClassicStub /> },
  ], { initialEntries: [path] });
  render(<RegionProvider><ToastProvider><RouterProvider router={router} /></ToastProvider></RegionProvider>);
  return router;
}

const examplePage = { pages: [], spSite: { html: buildExampleSite(), id: 'site-1' } };
const twelveImages = Array.from({ length: 12 }, (_, i) => ({
  url: `https://media.test/u1/p1/images/${i}.jpg`, name: `${i}.jpg`, key: `u1/p1/images/${i}.jpg`, folder: 'images', logicalFolder: 'images', type: 'image',
}));
const readyPage = { pages: [], spSite: { html: buildExampleSite(), id: 'site-1', mediaFolders: ['images'] } };
const classicConfig = { pages: [{ name: 'p', elements: [{ type: 'text', name: 'q1', title: 'Your name' }] }] };

function project(overrides = {}) {
  return {
    id: 'p1',
    userId: 'u1',
    name: 'Street perception study',
    description: '',
    preloadedImages: [],
    imageDatasetConfig: {},
    releaseManaged: false,
    publishedVersion: 0,
    lastModified: new Date().toISOString(),
    _surveyConfig: examplePage,
    ...overrides,
  };
}

// What writeStudioProject does, on the project the test's loadStudioProject returns
// (read without counting as a load).
async function applyChange(id, change) {
  const fresh = await loadStudioProject.getMockImplementation()(id);
  if (!fresh) return { success: false, error: 'not found' };
  const current = fresh._surveyConfig || {};
  const { fields = null, config = null } = change(fresh, current) || {};
  return { success: true, project: { ...fresh, ...(fields || {}), _surveyConfig: config || current } };
}

beforeEach(() => {
  setDesktop(true);
  forgetWalks();
  isStudioLocalMode.mockReturnValue(false);
  listStudioProjects.mockResolvedValue([project(), project({ id: 'p2', name: 'Classic one', _surveyConfig: classicConfig })]);
  loadStudioProject.mockImplementation(async (id) => (id === 'p2' ? project({ id: 'p2', name: 'Classic one', _surveyConfig: classicConfig }) : project()));
  loadStudioRelease.mockResolvedValue(undefined);
  saveStudioProject.mockResolvedValue({ success: true });
  writeStudioProject.mockImplementation(applyChange);
  createStudioProject.mockResolvedValue({ success: true, project: { id: 'p1', name: 'Street perception study' }, surveyConfig: { pages: [] } });
  countStudioResponses.mockResolvedValue(0);
  countStudioTestFills.mockResolvedValue(0);
  publishStudioProject.mockResolvedValue({ success: true, publishedVersion: 1 });
  uploadImageToR2.mockImplementation(async (file, key) => ({ success: true, url: `https://media.test/${key}`, key }));
  deleteImagesFromR2.mockResolvedValue({ success: true });
  compressImage.mockImplementation(async (file) => file);
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

test('the new-study screen is one AI box; the classic editor is only a link in the sidebar', async () => {
  openAt('/studio');
  expect(screen.getByRole('heading', { name: 'What are we researching today?' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Let AI make the survey' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Build it question by question' })).not.toBeInTheDocument();
  // "Your own AI" is one line until it is opened.
  const ownAi = screen.getByTestId('studio-own-ai-toggle');
  expect(ownAi).toHaveTextContent('Or use your own AI (ChatGPT, Claude, …)');
  expect(ownAi).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByTestId('studio-own-ai-steps')).toBeNull();
  expect(screen.queryByText('Drop your SP-Scheme survey here')).toBeNull();
  fireEvent.click(ownAi);
  expect(ownAi).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('Drop your SP-Scheme survey here')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Copy SP-Scheme instructions' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Start from the example' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Create and open the classic editor' })).not.toBeInTheDocument();
  const list = await screen.findByTestId('studio-project-list');
  expect(within(list).getByText('Street perception study')).toBeInTheDocument();
  // Not release-managed, with a page or questions: participants already get the latest save.
  expect(within(list).getAllByText('Not published')).toHaveLength(2);
  expect(screen.getByRole('link', { name: /Classic editor/ })).toHaveAttribute('href', '/admin');
  // "Use" on a template in the library comes back to this screen with the template chosen.
  expect(screen.getByRole('link', { name: 'Start from a paper template' })).toHaveAttribute('href', '/templates');
});

const paperTemplate = {
  id: '2023-shen-design',
  name: 'Lawn design preferences',
  author: 'Shen et al.',
  year: '2023',
  config: { pages: [], spSite: { html: buildExampleSite(), id: 'site-t', mediaFolders: ['photos'] } },
  preloadedImages: Array.from({ length: 24 }, (_, i) => ({ url: `https://media.test/templates/t/photos/${i}.jpg`, name: `${i}.jpg` })),
};

function templateStartMocks() {
  getTemplateById.mockResolvedValue(paperTemplate);
  createStudioProjectFromTemplate.mockResolvedValue({ success: true, project: { id: 'p1', name: paperTemplate.name, templateId: paperTemplate.id }, surveyConfig: paperTemplate.config });
  importStudioTemplateMedia.mockImplementation(async (_id, _tpl, { onProgress }) => {
    onProgress({ copied: 24, remaining: 0 });
    return { success: true, copied: 24 };
  });
  assistantMock.send.mockReset();
  assistantMock.send.mockResolvedValue({ success: true });
}

test('"Use" on a template starts on the new-study screen: say what to change, keep its images, and the AI changes it', async () => {
  templateStartMocks();
  const router = openAt('/studio?template=2023-shen-design');
  expect(screen.getByRole('heading', { name: 'Start from a template' })).toBeInTheDocument();
  expect(await screen.findByTestId('studio-template-name')).toHaveTextContent('Lawn design preferences');
  expect(getTemplateById).toHaveBeenCalledWith('2023-shen-design');
  expect(screen.getByRole('radio', { name: "Start with the template's images (24)" })).toBeChecked();
  fireEvent.change(screen.getByRole('textbox', { name: 'What should be different in your study' }), { target: { value: 'Translate the page to Chinese' } });
  fireEvent.click(screen.getByRole('button', { name: 'Start from this template' }));
  await waitFor(() => expect(createStudioProjectFromTemplate).toHaveBeenCalledWith(paperTemplate, 'Lawn design preferences'));
  await waitFor(() => expect(importStudioTemplateMedia).toHaveBeenCalledWith('p1', '2023-shen-design', expect.any(Object)));
  await waitFor(() => expect(assistantMock.send).toHaveBeenCalledWith({ message: 'Translate the page to Chinese', assistantMode: 'spscheme' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/studio/p1'));
  expect(assistantMock.send).toHaveBeenCalledTimes(1);
  assistantMock.send.mockReset();
});

test('a template with my own images copies nothing and tells the AI the page must work with any file names', async () => {
  templateStartMocks();
  const router = openAt('/studio?template=2023-shen-design');
  await screen.findByTestId('studio-template-name');
  fireEvent.click(screen.getByRole('radio', { name: 'Use my own images (upload them after the study opens)' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'What should be different in your study' }), { target: { value: 'Use my street photos' } });
  fireEvent.click(screen.getByRole('button', { name: 'Start from this template' }));
  await waitFor(() => expect(assistantMock.send).toHaveBeenCalledTimes(1));
  expect(assistantMock.send.mock.calls[0][0].message).toMatch(/^Use my street photos\n\nI will upload my own images instead of the template's/);
  expect(importStudioTemplateMedia).not.toHaveBeenCalled();
  await waitFor(() => expect(router.state.location.pathname).toBe('/studio/p1'));
  assistantMock.send.mockReset();
});

test('a template used as it is opens the study at once, without an AI run', async () => {
  templateStartMocks();
  const router = openAt('/studio?template=2023-shen-design');
  await screen.findByTestId('studio-template-name');
  fireEvent.click(screen.getByRole('button', { name: 'Start from this template' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/studio/p1'));
  expect(importStudioTemplateMedia).toHaveBeenCalled();
  expect(assistantMock.send).not.toHaveBeenCalled();
});

test('when the template images are not all copied, the study still opens and says where to copy the rest', async () => {
  templateStartMocks();
  importStudioTemplateMedia.mockResolvedValue({ success: false, copied: 10, error: 'network' });
  const router = openAt('/studio?template=2023-shen-design');
  await screen.findByTestId('studio-template-name');
  fireEvent.click(screen.getByRole('button', { name: 'Start from this template' }));
  expect(await screen.findByTestId('studio-template-copy-error')).toHaveTextContent("Use the template's images");
  fireEvent.click(screen.getByRole('button', { name: 'Open the study' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/studio/p1'));
});

test('a template that is not found offers to start without one', async () => {
  getTemplateById.mockResolvedValue(null);
  const router = openAt('/studio?template=nope');
  expect(await screen.findByTestId('studio-template-missing')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Start without a template' }));
  expect(await screen.findByRole('heading', { name: 'Let AI make the survey' })).toBeInTheDocument();
  expect(router.state.location.search).toBe('');
});

test('the image library asks the AI to fit the page when the page names files the library does not have', async () => {
  assistantMock.send.mockReset();
  const html = buildExampleSite().replace('</body>', "<script>var need = ['lawnA_1slight.jpg'];</script></body>");
  loadStudioProject.mockImplementation(async () => project({ preloadedImages: twelveImages, _surveyConfig: { pages: [], spSite: { html, id: 'site-1', mediaFolders: ['images'] } } }));
  openAt('/studio/p1?tab=media');
  const gaps = await screen.findByTestId('studio-media-gaps');
  expect(gaps).toHaveTextContent('The page asks for 1 file(s) by name that are not in the image library (for example lawnA_1slight.jpg).');
  fireEvent.click(within(gaps).getByRole('button', { name: 'Let AI fit the page' }));
  await waitFor(() => expect(assistantMock.send).toHaveBeenCalledTimes(1));
  expect(assistantMock.send.mock.calls[0][0]).toEqual({ message: expect.stringMatching(/^Fit the page to the images that are in the image library now/), assistantMode: 'spscheme' });
  assistantMock.send.mockReset();
});

test('the image library names the files the page will not show, while they are in the library', async () => {
  const page = (unusedMedia) => ({ pages: [], spSite: { html: buildExampleSite(), id: 'site-1', mediaFolders: ['images'], unusedMedia } });
  loadStudioProject.mockImplementation(async () => project({ preloadedImages: twelveImages, _surveyConfig: page(['3.jpg', '7.jpg', 'deleted-since.jpg']) }));
  openAt('/studio/p1?tab=media');
  const unused = await screen.findByTestId('studio-media-unused');
  expect(unused).toHaveTextContent('The page will not show 2 of your files (3.jpg, 7.jpg): their names do not fit the way the page finds its images.');
  expect(within(unused).getByRole('button', { name: 'Let AI fit the page' })).toBeInTheDocument();
});

test('how images are drawn: the page author\'s note, confirmed once and asked again when the page changes', async () => {
  const read = readSpSchemeUpload(buildExampleZip());
  const prepared = prepareSpSchemeUpload(read, { name: 'example.zip' });
  const config = finalizeSpSchemeImport(prepared.report, prepared.upload, {});
  let stored = project({ preloadedImages: twelveImages, _surveyConfig: config });
  loadStudioProject.mockImplementation(async () => stored);
  writeStudioProject.mockImplementation(async (id, change) => {
    const result = await applyChange(id, change);
    if (result?.project) stored = result.project;
    return result;
  });
  openAt('/studio/p1?tab=media');
  const box = await screen.findByTestId('studio-image-use');
  expect(within(box).getByTestId('studio-image-note')).toHaveTextContent('the two images of a round are not a fixed pair');
  expect(within(box).getByText('Written by the AI that made the page.')).toBeInTheDocument();
  // Under the AI's words, what the platform itself reads, question by question.
  expect(within(box).getByText('Overall')).toBeInTheDocument();
  const rows = within(box).getAllByTestId('studio-image-row');
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent(/^Random.*2 per round, 3 rounds · from the whole image library · no image twice for one participant · the 2 images of a round are put together at random, not a fixed pair or set$/);
  expect(rows[1]).toHaveTextContent(/^Random.*1 image · from the whole image library$/);
  // Twelve images for seven draws: nothing is short.
  expect(screen.queryByTestId('studio-image-need')).toBeNull();
  expect(screen.queryByTestId('studio-link-no-images')).toBeNull();

  fireEvent.click(within(box).getByRole('button', { name: 'Confirm' }));
  expect(await within(box).findByTestId('studio-image-use-confirmed')).toHaveTextContent('Confirmed');
  expect(stored._surveyConfig.imageUseConfirmed.signature).toMatch(/^u[0-9a-z]+$/);
  expect(stored._surveyConfig.spSite.imageNote).toMatch(/Upload at least 7 images/);

  // "Change it" only fills the assistant's box with what stands now.
  assistantMock.setUserMessage.mockClear();
  assistantMock.send.mockClear();
  fireEvent.click(within(box).getByRole('button', { name: 'Change it' }));
  await waitFor(() => expect(assistantMock.setUserMessage).toHaveBeenCalledTimes(1));
  const fill = assistantMock.setUserMessage.mock.calls[0][0];
  const draftText = fill('');
  expect(draftText).toMatch(/^How images are drawn now: Each participant compares two street images[\s\S]*\nPlease change it to: $/);
  // Words already typed in the box stay in front; a second click does not repeat the text.
  expect(fill('Use 10 pairs. ')).toBe(`Use 10 pairs.\n\n${draftText}`);
  expect(fill(`${draftText}fixed pairs`)).toBe(`${draftText}fixed pairs`);
  expect(assistantMock.send).not.toHaveBeenCalled();
});

test('a survey without a note shows what the platform reads from it, and a changed draw is not confirmed any more', async () => {
  const pairwise = (rounds) => ({ pages: [{ name: 'p', elements: [
    { type: 'imagepicker', name: 'safer', title: 'Which street is safer?', imageCount: 2, trialCount: rounds, randomImageSelection: true, imageSelectionMode: 'huggingface_random' },
  ] }] });
  const { imageDrawPlan, imageUseSignature } = require('../lib/imageDrawPlan');
  const signature = imageUseSignature(imageDrawPlan(pairwise(4), []), {});
  loadStudioProject.mockImplementation(async () => project({ preloadedImages: twelveImages, _surveyConfig: { ...pairwise(4), imageUseConfirmed: { signature } } }));
  openAt('/studio/p1?tab=media');
  const box = await screen.findByTestId('studio-image-use');
  expect(within(box).getByTestId('studio-image-row')).toHaveTextContent('RandomWhich street is safer?2 per round, 4 rounds · from the whole image library · no image twice for one participant · the 2 images of a round are put together at random, not a fixed pair or set');
  expect(within(box).getByTestId('studio-image-no-note')).toHaveTextContent('The rows below are read from the survey by the platform.');
  expect(within(box).getByTestId('studio-image-use-confirmed')).toBeInTheDocument();
});

test('fixed images are named in the box, with the ones the library does not hold', async () => {
  const read = readSpSchemeUpload(buildExampleZip());
  const prepared = prepareSpSchemeUpload(read, { name: 'example.zip' });
  const config = finalizeSpSchemeImport(prepared.report, prepared.upload, {});
  config.spSite.html = config.spSite.html.replace('</body>', '<img src="images/3.jpg" alt=""><img src="images/cover-street.jpg" alt=""></body>');
  loadStudioProject.mockImplementation(async () => project({ preloadedImages: twelveImages, _surveyConfig: config }));
  openAt('/studio/p1?tab=media');
  const rows = within(await screen.findByTestId('studio-image-use')).getAllByTestId('studio-image-row');
  const fixed = rows[rows.length - 1];
  expect(fixed).toHaveTextContent('FixedFiles written into the pageAlways these 2 files: images/3.jpg, images/cover-street.jpg.');
  expect(within(fixed).getByTestId('studio-image-row-warn')).toHaveTextContent('Not in the image library yet: images/cover-street.jpg. It shows only after uploading under exactly this name.');
});

test('a survey without images has no box about drawing them', async () => {
  loadStudioProject.mockImplementation(async () => project({ _surveyConfig: classicConfig }));
  openAt('/studio/p1?tab=media');
  await screen.findByTestId('studio-media');
  expect(screen.queryByTestId('studio-image-use')).toBeNull();
});

test('a study from a template with an empty library can take the template images in one click', async () => {
  importStudioTemplateMedia.mockReset();
  importStudioTemplateMedia.mockResolvedValue({ success: true, copied: 24 });
  loadStudioProject.mockImplementation(async () => project({ templateId: '2023-shen-design' }));
  openAt('/studio/p1?tab=media');
  fireEvent.click(await screen.findByRole('button', { name: "Use the template's images" }));
  await waitFor(() => expect(importStudioTemplateMedia).toHaveBeenCalledWith('p1', '2023-shen-design', expect.any(Object)));
  await waitFor(() => expect(loadStudioProject.mock.calls.length).toBeGreaterThan(1));
});

test('describing a study creates it, waits for the first version on the new-study screen, then opens it', async () => {
  assistantMock.send.mockReset();
  let finishRun;
  assistantMock.send.mockImplementation(() => new Promise((resolve) => { finishRun = resolve; }));
  const router = openAt('/studio');
  const box = screen.getByRole('textbox', { name: 'Describe your study' });
  expect(screen.getByRole('button', { name: 'Make it with AI' })).toBeDisabled();
  fireEvent.change(box, { target: { value: 'Compare street photos for cycling safety\n20 pairs' } });
  fireEvent.click(screen.getByRole('button', { name: 'Make it with AI' }));
  expect(await screen.findByTestId('studio-first-run')).toBeInTheDocument();
  // The wait is shown as four stages; the first one is running, the others wait.
  expect(screen.getByTestId('studio-first-run-stage-0')).toHaveAttribute('data-state', 'active');
  expect(screen.getByTestId('studio-first-run-stage-3')).toHaveAttribute('data-state', 'waiting');
  expect(screen.getByTestId('studio-first-run-time')).toBeInTheDocument();
  expect(createStudioProject).toHaveBeenCalledWith('Compare street photos for cycling safety');
  await waitFor(() => expect(assistantMock.send).toHaveBeenCalledWith({ message: 'Compare street photos for cycling safety\n20 pairs', assistantMode: 'spscheme' }));
  expect(router.state.location.pathname).toBe('/studio');
  finishRun({ success: true });
  await waitFor(() => expect(router.state.location.pathname).toBe('/studio/p1'));
  expect(await screen.findByTestId('studio-assistant')).toBeInTheDocument();
  expect(assistantMock.send).toHaveBeenCalledTimes(1);
  assistantMock.send.mockReset();
});

test('images chosen on the new-study screen are uploaded first, and the AI is told to design for them', async () => {
  assistantMock.send.mockReset();
  assistantMock.send.mockResolvedValue({ success: true });
  openAt('/studio');
  expect(screen.getByTestId('studio-ai-writer-images')).toHaveTextContent('No images yet is fine too: the AI makes the page first and tells you what to upload.');
  fireEvent.change(screen.getByRole('textbox', { name: 'Describe your study' }), { target: { value: 'Before and after street pairs' } });
  const files = [
    new File(['a'], 'A1.jpg', { type: 'image/jpeg' }),
    new File(['b'], 'A2.jpg', { type: 'image/jpeg' }),
    new File(['c'], 'notes.txt', { type: 'text/plain' }),
  ];
  fireEvent.change(screen.getByTestId('studio-ai-writer-files'), { target: { files } });
  expect(screen.getByTestId('studio-ai-writer-images')).toHaveTextContent('2 file(s) chosen: the AI designs the page for these images and their file names. 1 file(s) are not images, video or audio and were left out.');
  fireEvent.click(screen.getByRole('button', { name: 'Make it with AI' }));
  await waitFor(() => expect(uploadImageToR2).toHaveBeenCalledTimes(2));
  expect(uploadImageToR2.mock.calls[0][1]).toMatch(/^u1\/p1\/images\/A1__.+\.jpg$/);
  await waitFor(() => expect(assistantMock.send).toHaveBeenCalledTimes(1));
  expect(assistantMock.send.mock.calls[0][0]).toEqual({
    message: 'Before and after street pairs\n\nI have uploaded 2 file(s) to the image library. Design the page for these files and their names as they are.',
    assistantMode: 'spscheme',
  });
  const written = await writeStudioProject.mock.results.at(-1).value;
  expect(written.project.preloadedImages.map((item) => item.name)).toEqual(['A1.jpg', 'A2.jpg']);
  assistantMock.send.mockReset();
});

test('leaving the new-study screen while images upload still has the AI write the first version', async () => {
  const { startFirstVersionInBackground } = require('../lib/studioFirstRunBackground');
  startFirstVersionInBackground.mockClear();
  assistantMock.send.mockReset();
  const release = [];
  uploadImageToR2.mockImplementation((file, key) => new Promise((resolve) => { release.push(() => resolve({ success: true, url: `https://media.test/${key}`, key })); }));
  const router = openAt('/studio');
  fireEvent.change(screen.getByRole('textbox', { name: 'Describe your study' }), { target: { value: 'Which photo feels more comfortable' } });
  fireEvent.change(screen.getByTestId('studio-ai-writer-files'), { target: { files: [new File(['a'], 'A1.jpg', { type: 'image/jpeg' }), new File(['b'], 'A2.jpg', { type: 'image/jpeg' })] } });
  fireEvent.click(screen.getByRole('button', { name: 'Make it with AI' }));
  // Both files go up at once.
  await waitFor(() => expect(release).toHaveLength(2));
  await act(async () => { router.navigate('/admin'); });
  expect(await screen.findByTestId('classic-editor')).toBeInTheDocument();
  await act(async () => { release.forEach((go) => go()); });
  await waitFor(() => expect(startFirstVersionInBackground).toHaveBeenCalledTimes(1));
  const handed = startFirstVersionInBackground.mock.calls[0][0];
  expect(handed.project.id).toBe('p1');
  expect(handed.request).toBe('Which photo feels more comfortable\n\nI have uploaded 2 file(s) to the image library. Design the page for these files and their names as they are.');
  expect(handed.mode).toBe('spscheme');
  expect(assistantMock.send).not.toHaveBeenCalled();
});

test('leaving after the AI was asked does not ask it a second time', async () => {
  const { startFirstVersionInBackground } = require('../lib/studioFirstRunBackground');
  startFirstVersionInBackground.mockClear();
  assistantMock.send.mockReset();
  assistantMock.send.mockImplementation(() => new Promise(() => {}));
  const router = openAt('/studio');
  fireEvent.change(screen.getByRole('textbox', { name: 'Describe your study' }), { target: { value: 'Rate parks' } });
  fireEvent.click(screen.getByRole('button', { name: 'Make it with AI' }));
  await waitFor(() => expect(assistantMock.send).toHaveBeenCalledTimes(1));
  await act(async () => { router.navigate('/admin'); });
  await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  expect(startFirstVersionInBackground).not.toHaveBeenCalled();
  assistantMock.send.mockReset();
});

test('without a model the new study opens with the description waiting in its chat box', async () => {
  assistantMock.send.mockReset();
  assistantMock.setUserMessage.mockClear();
  assistantMock.state.apiKeyValid = false;
  try {
    const router = openAt('/studio');
    fireEvent.change(screen.getByRole('textbox', { name: 'Describe your study' }), { target: { value: 'Rate parks' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make it with AI' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/studio/p1'));
    await waitFor(() => expect(assistantMock.setUserMessage).toHaveBeenCalledWith('Rate parks'));
    expect(assistantMock.send).not.toHaveBeenCalled();
  } finally {
    assistantMock.state.apiKeyValid = true;
  }
});

test('a study with a page has the built-in assistant in SP-Scheme mode', async () => {
  assistantMock.send.mockClear();
  openAt('/studio/p1');
  expect(await screen.findByTestId('chat-assistant')).toHaveTextContent('mode spscheme');
  expect(assistantMock.calls.at(-1).defaultMode).toBe('spscheme');
  expect(assistantMock.calls.at(-1).currentProject.id).toBe('p1');
  expect(assistantMock.send).not.toHaveBeenCalled();
});

test('a classic study keeps the same AI assistant in Studio, opening in Classic mode', async () => {
  openAt('/studio/p2');
  expect(await screen.findByTestId('studio-project-name')).toHaveTextContent('Classic one');
  expect(await screen.findByTestId('chat-assistant')).toHaveTextContent('mode agent');
  expect(assistantMock.calls.at(-1).defaultMode).toBe('agent');
});
test('copying the instructions puts SP-Scheme on the clipboard', async () => {
  const writeText = jest.fn(() => Promise.resolve());
  Object.assign(navigator, { clipboard: { writeText } });
  openAt('/studio');
  fireEvent.click(screen.getByTestId('studio-own-ai-toggle'));
  fireEvent.click(screen.getByRole('button', { name: 'Copy SP-Scheme instructions' }));
  expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  expect(writeText.mock.calls[0][0]).toContain('SPSite.answer');
});

test('starting from the example imports it as a new study and opens it', async () => {
  const router = openAt('/studio');
  fireEvent.click(screen.getByTestId('studio-own-ai-toggle'));
  fireEvent.click(screen.getByRole('button', { name: 'Start from the example' }));
  expect(await screen.findByTestId('studio-import-verdict')).toHaveTextContent('Matches SP-Scheme: the platform records and analyses 3 question(s).');
  expect(screen.queryByTestId('studio-import-hosts')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Import' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/studio/p1'));
  expect(createStudioProject).toHaveBeenCalledWith('Street perception study');
  expect(saveStudioProject).toHaveBeenCalledTimes(1);
  expect(saveStudioProject.mock.calls[0][1].spSite.html).toContain('SPSite.onReady');
  expect(await screen.findByTestId('studio-project-name')).toHaveTextContent('Street perception study');
});

test('a page with a broken SP-Scheme block is not imported, and lists what the AI must fix and the sites it uses', async () => {
  openAt('/studio');
  fireEvent.click(screen.getByTestId('studio-own-ai-toggle'));
  const broken = LEGACY_SURVEY_HTML.replace('<head>', '<head><script id="sp-scheme" type="application/json">{"format":"sp-scheme-package","spScheme":"2.0","survey":{"pages":[{"name":"p","elements":[{"type":"imagepicker","name":"q","choices":[{"value":"a","imageLink":"https://x.org/a.jpg"}]}]}]}}</script>');
  fireEvent.change(screen.getByTestId('studio-file'), { target: { files: [new File([broken], 'survey.html', { type: 'text/html' })] } });
  expect(await screen.findByTestId('studio-import-verdict')).toHaveTextContent('This file cannot be imported yet');
  expect(screen.getByTestId('studio-import-problems')).toHaveTextContent(/media URLs are not allowed/);
  expect(screen.getByRole('button', { name: 'Copy the instructions and these problems for your AI' })).toBeInTheDocument();
  const hosts = screen.getByTestId('studio-import-hosts');
  expect(within(hosts).getByRole('checkbox', { name: /cdn\.legacy-lab\.org/ })).toBeChecked();
  expect(within(hosts).getByRole('checkbox', { name: /api\.legacy-lab\.org/ })).not.toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByText('Drop your SP-Scheme survey here')).toBeInTheDocument();
});

test('a study that is not release-managed is live: saves go live, publishing fixes a version', async () => {
  openAt('/studio/p1');
  expect(await screen.findByTestId('studio-project-name')).toHaveTextContent('Street perception study');
  expect(screen.getByText(/^AI page · changed/)).toBeInTheDocument();
  expect(screen.getByTestId('studio-status')).toHaveTextContent('Not published · the link shows the latest draft');
  const publish = screen.getByRole('button', { name: 'Publish a fixed version' });
  expect(publish).toBeEnabled();
  fireEvent.mouseOver(publish);
  expect(await screen.findByRole('tooltip')).toHaveTextContent('After you publish, participants see only this version. Later changes take effect when you publish again.');
  expect(screen.getByRole('button', { name: 'Use another page' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Copy for your AI to edit' })).toBeInTheDocument();
  expect(screen.getByTestId('studio-share-url')).toHaveTextContent(`${window.location.origin}/survey?project=p1`);
  expect(screen.queryByText(/After you publish, send the link/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Phone' }));
  expect(screen.getByTestId('survey-preview')).toHaveTextContent('preview mobile');
});

test('an empty study is a draft: no link yet, and the drop zone is in the preview card', async () => {
  loadStudioProject.mockResolvedValue(project({ _surveyConfig: { pages: [{ name: 'p', elements: [] }] } }));
  openAt('/studio/p1');
  const preview = await screen.findByTestId('studio-preview');
  expect(screen.getByTestId('studio-status')).toHaveTextContent('Draft, not published yet');
  expect(screen.getByRole('button', { name: 'Publish and get the link' })).toBeEnabled();
  expect(screen.getByTestId('studio-link')).toHaveTextContent('The participant link appears after you publish.');
  expect(within(preview).getByText('Drop your SP-Scheme survey here')).toBeInTheDocument();
  expect(within(preview).getByRole('button', { name: 'open the classic editor' })).toBeInTheDocument();
});

// The walk-through has just started on a freshly opened study, so publishing asks first.
async function publishAnyway(name = 'Publish a fixed version') {
  fireEvent.click(await screen.findByRole('button', { name }));
  expect(await screen.findByTestId('studio-publish-ask')).toHaveTextContent('The platform is walking through the page');
  fireEvent.click(screen.getByRole('button', { name: 'Publish anyway' }));
}

test('publishing while the walk-through is still running asks first; waiting publishes nothing', async () => {
  loadStudioProject.mockResolvedValue(project({ preloadedImages: twelveImages, _surveyConfig: readyPage }));
  openAt('/studio/p1');
  fireEvent.click(await screen.findByRole('button', { name: 'Publish a fixed version' }));
  expect(await screen.findByTestId('studio-publish-ask')).toHaveTextContent('you can wait for the result and publish then');
  fireEvent.click(screen.getByRole('button', { name: 'Wait for the check' }));
  await waitFor(() => expect(screen.queryByTestId('studio-publish-ask')).toBeNull());
  expect(publishStudioProject).not.toHaveBeenCalled();
});

test('publishing checks what is stored now, releases it once and reloads the study', async () => {
  loadStudioProject.mockResolvedValue(project({ preloadedImages: twelveImages, _surveyConfig: readyPage }));
  openAt('/studio/p1');
  await publishAnyway();
  await waitFor(() => expect(publishStudioProject).toHaveBeenCalledWith('p1'));
  expect(publishStudioProject).toHaveBeenCalledTimes(1);
  // First open, the fresh read before checking, and the reload after publishing.
  await waitFor(() => expect(loadStudioProject).toHaveBeenCalledTimes(3));
});

test('the example page cannot be published while the image library is empty', async () => {
  const read = readSpSchemeUpload(buildExampleZip());
  const prepared = prepareSpSchemeUpload(read, { name: 'example.zip' });
  const config = finalizeSpSchemeImport(prepared.report, prepared.upload, {});
  loadStudioProject.mockResolvedValue(project({ _surveyConfig: config }));
  openAt('/studio/p1?tab=media');
  expect(await screen.findByTestId('studio-image-need')).toHaveTextContent('One question of this survey shows one participant 6 different images. The image library is still empty.');
  expect(screen.getByTestId('studio-link-no-images')).toHaveTextContent("the link now shows the platform's sample images, and a fill is kept only as a test fill, not counted in the results");
  await publishAnyway();
  // Two questions short of images are named in one line.
  const problems = await screen.findByTestId('studio-publish-problems');
  expect(problems).toHaveTextContent(/2 questions do not have enough images \(for example ".+"\)\. Add images in the image library\./);
  expect(within(problems).getAllByRole('listitem')).toHaveLength(1);
  expect(publishStudioProject).not.toHaveBeenCalled();
});

test('publishing stops with plain reasons when the page needs images that are not there', async () => {
  loadStudioProject.mockResolvedValue(project({ _surveyConfig: { pages: [], spSite: { html: '<script>SPSite.getMedia("streets")</script>', id: 's' } } }));
  openAt('/studio/p1?tab=media');
  expect(await screen.findByTestId('studio-missing-folder')).toHaveTextContent('The page uses the folder streets, but it has no images yet.');
  await publishAnyway();
  expect(await screen.findByTestId('studio-publish-problems')).toHaveTextContent('The page uses the folder streets, but it has no images yet. Upload images first.');
  expect(publishStudioProject).not.toHaveBeenCalled();
});

test('the database setup message is for admins; others are told to contact the administrator', async () => {
  loadStudioProject.mockResolvedValue(project({ preloadedImages: twelveImages, _surveyConfig: readyPage }));
  publishStudioProject.mockResolvedValue({ success: false, code: 'site-pages-sql', error: 'draft has no pages' });
  openAt('/studio/p1');
  await publishAnyway();
  expect(await screen.findByTestId('studio-publish-problems')).toHaveTextContent('run supabase/release_site_pages.sql once in Supabase');
  fireEvent.click(screen.getByRole('button', { name: 'OK' }));
  await waitFor(() => expect(screen.queryByTestId('studio-publish-problems')).toBeNull());
  publishStudioProject.mockResolvedValue({ success: false, code: 'site-pages-unsupported', error: 'draft has no pages' });
  // By now the walk-through may or may not have ended.
  fireEvent.click(screen.getByRole('button', { name: 'Publish a fixed version' }));
  const again = screen.queryByRole('button', { name: 'Publish anyway' });
  if (again) fireEvent.click(again);
  const problems = await screen.findByTestId('studio-publish-problems');
  expect(problems).toHaveTextContent('This kind of page cannot be published yet. Please contact the administrator.');
  expect(problems).not.toHaveTextContent('supabase');
});

test('a published study shows its link; the clocks alone never make it look changed', async () => {
  // The draft was saved after publishing (a rename, say), but participants get the same survey.
  const published = { releaseManaged: true, publishedVersion: 3, publishedAt: '2026-01-01T10:00:00Z', draftUpdatedAt: '2026-01-05T10:00:00Z', publicSlug: 'campus' };
  loadStudioProject.mockResolvedValue(project(published));
  loadStudioRelease.mockResolvedValue({ config: examplePage, media: { preloadedImages: [], imageDatasetConfig: {} } });
  countStudioResponses.mockResolvedValue(12);
  openAt('/studio/p1?tab=results');
  expect(await screen.findByRole('button', { name: 'Published' })).toBeDisabled();
  expect(screen.getByTestId('studio-status')).toHaveTextContent('Published v3');
  expect(screen.getByTestId('studio-meta')).toHaveTextContent('The link gives v3; new responses count as v3');
  expect(screen.getByTestId('studio-share-url')).toHaveTextContent(`${window.location.origin}/s/campus`);
  await waitFor(() => expect(screen.getByTestId('studio-response-count')).toHaveTextContent('12'));
  expect(countStudioResponses).toHaveBeenCalledWith('p1', expect.anything());
  expect(await screen.findByTestId('results-analysis')).toHaveTextContent('human no header');
  expect(screen.getByTestId('studio-tab-results')).toHaveTextContent('Results12');
  expect(screen.queryByText(/After you publish/)).toBeNull();
  expect(loadStudioRelease).toHaveBeenCalledWith('p1', expect.objectContaining({ id: 'p1' }));
});

test('with real responses the results tab opens on them; test fills are not in the count', async () => {
  loadStudioProject.mockResolvedValue(project());
  countStudioResponses.mockResolvedValue(3);
  countStudioTestFills.mockResolvedValue(1);
  openAt('/studio/p1?tab=results');
  await waitFor(() => expect(screen.getByTestId('studio-response-count')).toHaveTextContent('3'));
  // The analysis itself has the test fills as a button beside the versions.
  expect(await screen.findByTestId('results-analysis')).toHaveTextContent('human');
  expect(screen.queryByTestId('studio-results-preview')).toBeNull();
  expect(screen.getByTestId('studio-what-counts')).toHaveAttribute('aria-label', 'What counts as a response');
  expect(countStudioTestFills).toHaveBeenCalledWith('p1');
});

test('with test fills only, the results tab shows their analysis as a preview', async () => {
  loadStudioProject.mockResolvedValue(project());
  countStudioResponses.mockResolvedValue(0);
  countStudioTestFills.mockResolvedValue(2);
  openAt('/studio/p1?tab=results');
  expect(await screen.findByTestId('studio-results-preview')).toHaveTextContent("A preview of your results. Below is the analysis of your test fills on the newest draft, finished in the preview or filled through the link on the platform's sample images. They are not counted in the results and are not in a download.");
  expect(await screen.findByTestId('results-analysis')).toHaveTextContent('practice');
  expect(screen.queryByTestId('studio-results-empty')).toBeNull();
  // Nothing to download.
  expect(screen.queryByRole('button', { name: 'Download data' })).toBeNull();
  expect(screen.queryByTestId('studio-response-count')).toBeNull();
});

test('an empty image library does not hide the results: one fill through the link shows the analysis', async () => {
  const open = jest.spyOn(window, 'open').mockImplementation(() => null);
  loadStudioProject.mockResolvedValue(project({ _surveyConfig: { pages: [], spSite: { html: '<script>SPSite.getMedia("streets")</script>', id: 's' } } }));
  countStudioResponses.mockResolvedValue(0);
  countStudioTestFills.mockResolvedValue(0);
  openAt('/studio/p1?tab=results');
  const empty = await screen.findByTestId('studio-results-empty');
  expect(empty).toHaveTextContent('Want to see what the results look like first? Fill the study once yourself.');
  fireEvent.click(within(empty).getByRole('button', { name: 'Fill it once' }));
  expect(open).toHaveBeenCalledWith(expect.stringContaining('p1'), '_blank', 'noopener');
  // Back from the other tab with one test fill: it is counted again and shown.
  countStudioTestFills.mockResolvedValue(1);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  act(() => { window.dispatchEvent(new Event('focus')); });
  expect(await screen.findByTestId('studio-results-preview')).toBeInTheDocument();
  expect(await screen.findByTestId('results-analysis')).toHaveTextContent('practice');
  // The next-step line offers the same fill on the other tabs; here it only asks for the images.
  expect(screen.getByTestId('studio-next-step')).toHaveTextContent(/^Next: upload your images\. The page takes them from the folder streets\. ?Upload images$/);
  fireEvent.click(screen.getByTestId('studio-tab-survey'));
  fireEvent.click(within(screen.getByTestId('studio-next-step')).getByRole('button', { name: 'Try it first' }));
  expect(open).toHaveBeenCalledTimes(2);
  open.mockRestore();
});

test('the link sits in the header beside the tabs; images and results are tabs with their counts', async () => {
  loadStudioProject.mockResolvedValue(project({ preloadedImages: twelveImages }));
  countStudioResponses.mockResolvedValue(7);
  openAt('/studio/p1');
  const link = await screen.findByTestId('studio-link');
  const bar = screen.getByTestId('studio-bar');
  expect(bar).toContainElement(link);
  expect(bar).toContainElement(screen.getByTestId('studio-tab-survey'));
  expect(bar).not.toContainElement(screen.getByTestId('studio-preview'));
  expect(screen.getByTestId('studio-tab-media')).toHaveTextContent('Images12');
  await waitFor(() => expect(screen.getByTestId('studio-tab-results')).toHaveTextContent('Results7'));
  // The AI is beside the tabs on a wide screen, not a tab of its own.
  expect(screen.queryByTestId('studio-tab-ai')).toBeNull();
  expect(screen.getByTestId('studio-assistant')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('studio-tab-media'));
  expect(await screen.findByTestId('studio-media-tab')).toBeInTheDocument();
  expect(screen.getAllByTestId('studio-media-file')).toHaveLength(12);
  fireEvent.click(screen.getByTestId('studio-tab-results'));
  expect(await screen.findByTestId('results-analysis')).toBeInTheDocument();
});

test('the results tab is there before the first publish, with how responses come in', async () => {
  loadStudioProject.mockResolvedValue(project({ _surveyConfig: { pages: [] } }));
  countStudioResponses.mockResolvedValue(0);
  openAt('/studio/p1?tab=results');
  expect(await screen.findByTestId('studio-results-empty')).toHaveTextContent('No responses yet');
  expect(screen.getByTestId('studio-results-empty')).toHaveTextContent('Publish the study and send the participant link.');
  expect(screen.queryByTestId('results-analysis')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Download data' })).toBeNull();
});

test('files are deleted from the image library after one confirmation', async () => {
  loadStudioProject.mockResolvedValue(project({ preloadedImages: twelveImages }));
  deleteStudioMedia.mockResolvedValue({ success: true, removed: 2 });
  openAt('/studio/p1?tab=media');
  const boxes = await screen.findAllByRole('checkbox', { name: /^Select / });
  fireEvent.click(boxes[0]);
  fireEvent.click(boxes[1]);
  fireEvent.click(screen.getByTestId('studio-media-delete'));
  expect(await screen.findByRole('dialog')).toHaveTextContent('Delete 2 file(s)?');
  fireEvent.click(screen.getByTestId('studio-media-delete-confirm'));
  await waitFor(() => expect(deleteStudioMedia).toHaveBeenCalledTimes(1));
  expect(deleteStudioMedia.mock.calls[0][0]).toBe('p1');
  expect(deleteStudioMedia.mock.calls[0][1]).toHaveLength(2);
});

test('the image library finds files by name and downloads what is shown as a ZIP', async () => {
  loadStudioProject.mockResolvedValue(project({ preloadedImages: twelveImages }));
  downloadMediaEntriesZip.mockResolvedValue({ filename: 'x.zip', succeeded: 1, failed: 0, failures: [] });
  openAt('/studio/p1?tab=media');
  expect(await screen.findAllByTestId('studio-media-file')).toHaveLength(12);
  const first = twelveImages[11].name;
  fireEvent.change(screen.getByTestId('studio-media-search'), { target: { value: first.toUpperCase() } });
  expect(screen.getAllByTestId('studio-media-file')).toHaveLength(1);
  fireEvent.click(screen.getByTestId('studio-media-download'));
  await waitFor(() => expect(downloadMediaEntriesZip).toHaveBeenCalledTimes(1));
  expect(downloadMediaEntriesZip.mock.calls[0][0].map((f) => f.name)).toEqual([first]);
  expect(await screen.findByTestId('studio-media-note')).toHaveTextContent('ZIP saved with 1 file(s).');
  fireEvent.change(screen.getByTestId('studio-media-search'), { target: { value: 'no such file' } });
  expect(screen.getByTestId('studio-media-no-match')).toBeInTheDocument();
});

test('ticked files move to a new folder in one step, and a folder can be added empty', async () => {
  loadStudioProject.mockResolvedValue(project({ preloadedImages: twelveImages }));
  moveStudioMedia.mockResolvedValue({ success: true, moved: 2 });
  addStudioMediaFolder.mockResolvedValue({ success: true });
  openAt('/studio/p1?tab=media');
  const boxes = await screen.findAllByRole('checkbox', { name: /^Select / });
  fireEvent.click(boxes[0]);
  fireEvent.click(boxes[1]);
  fireEvent.click(screen.getByTestId('studio-media-move'));
  fireEvent.click(await screen.findByTestId('studio-media-move-new'));
  fireEvent.change(await screen.findByTestId('studio-media-folder-name'), { target: { value: 'night streets' } });
  fireEvent.click(screen.getByTestId('studio-media-folder-create'));
  await waitFor(() => expect(moveStudioMedia).toHaveBeenCalledTimes(1));
  expect(moveStudioMedia.mock.calls[0][0]).toBe('p1');
  expect(moveStudioMedia.mock.calls[0][1]).toHaveLength(2);
  expect(moveStudioMedia.mock.calls[0][2]).toBe('night_streets');
  expect(await screen.findByTestId('studio-media-note')).toHaveTextContent('Moved 2 file(s) to "night_streets".');

  fireEvent.click(screen.getByTestId('studio-media-new-folder'));
  fireEvent.change(await screen.findByTestId('studio-media-folder-name'), { target: { value: 'day' } });
  fireEvent.click(screen.getByTestId('studio-media-folder-create'));
  await waitFor(() => expect(addStudioMediaFolder).toHaveBeenCalledWith('p1', 'day'));
});

test('on a study page the list of studies starts folded into a rail, and stays as the researcher leaves it', async () => {
  openAt('/studio/p1', { sidebar: null });
  expect(await screen.findByTestId('studio-sidebar-open')).toBeInTheDocument();
  expect(screen.queryByTestId('studio-project-list')).toBeNull();
  fireEvent.click(screen.getByTestId('studio-sidebar-open'));
  expect(await screen.findByTestId('studio-project-list')).toBeInTheDocument();
  expect(localStorage.getItem('sp-studio-sidebar')).toBe('open');
});

test('the assistant in Studio has its settings and, once there is a conversation, a way to clear it', async () => {
  openAt('/studio/p1');
  await screen.findByTestId('studio-assistant');
  // Nothing said yet: nothing to clear.
  expect(screen.queryByTestId('studio-assistant-clear')).toBeNull();
  fireEvent.click(screen.getByTestId('studio-assistant-settings'));
  expect(screen.getByTestId('chat-assistant')).toHaveTextContent('settings open');
});

test('clearing the conversation asks once and then clears it', async () => {
  assistantMock.state.messages = [{ role: 'user', content: 'Make it shorter' }];
  try {
    openAt('/studio/p1');
    fireEvent.click(await screen.findByTestId('studio-assistant-clear'));
    expect(assistantMock.clear).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('The survey itself does not change.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }));
    expect(assistantMock.clear).toHaveBeenCalledTimes(1);
  } finally {
    assistantMock.state.messages = [];
    assistantMock.clear.mockReset();
  }
});

test('on a phone the AI assistant is the first tab, and a request from the image box opens it', async () => {
  setDesktop(false);
  openAt('/studio/p1');
  expect(await screen.findByTestId('studio-tab-ai')).toBeInTheDocument();
  // Kept mounted behind the other tabs (it also keeps the study's comments), but not shown.
  expect(screen.getByTestId('studio-assistant')).not.toBeVisible();
  fireEvent.click(screen.getByTestId('studio-tab-ai'));
  await waitFor(() => expect(screen.getByTestId('studio-assistant')).toBeVisible());
  setDesktop(true);
});

test('a published study whose draft differs from the release offers a new version', async () => {
  loadStudioProject.mockResolvedValue(project({ releaseManaged: true, publishedVersion: 3, publishedAt: '2026-01-02T10:00:00Z', draftUpdatedAt: '2026-01-01T10:00:00Z' }));
  loadStudioRelease.mockResolvedValue({ config: { pages: [], spSite: { html: '<p>older page</p>', id: 'site-0' } }, media: { preloadedImages: [], imageDatasetConfig: {} } });
  openAt('/studio/p1');
  expect(await screen.findByRole('button', { name: 'Publish new version' })).toBeEnabled();
  expect(screen.getByTestId('studio-status')).toHaveTextContent('v3 · changes not published yet');
  expect(screen.getByTestId('studio-meta')).toHaveTextContent('Preview shows the draft; the link still gives v3 and new responses count as v3');
  fireEvent.mouseOver(screen.getByRole('button', { name: 'Publish new version' }));
  expect(await screen.findByRole('tooltip')).toHaveTextContent('Participants now see v3. Your changes take effect after you publish.');
});

test('a classic study is edited in the classic editor', async () => {
  openAt('/studio/p2');
  expect(await screen.findByText(/^Question by question/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Use another page' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Edit in the classic editor' }));
  expect(await screen.findByTestId('classic-editor')).toHaveTextContent('?project=p2&tab=builder');
  expect(setActiveProject).toHaveBeenCalledWith('p2');
});

test('renaming writes the name on a fresh read and updates the list in place', async () => {
  openAt('/studio/p1');
  fireEvent.click(await screen.findByTestId('studio-project-name'));
  const input = screen.getByRole('textbox', { name: 'Study name' });
  fireEvent.change(input, { target: { value: 'Walkability' } });
  fireEvent.blur(input);
  await waitFor(() => expect(writeStudioProject).toHaveBeenCalledTimes(1));
  expect(writeStudioProject.mock.calls[0][0]).toBe('p1');
  expect(await screen.findByTestId('studio-project-name')).toHaveTextContent('Walkability');
  expect(within(screen.getByTestId('studio-project-list')).getByText('Walkability')).toBeInTheDocument();
  // No whole-project reload after the write: the write result is shown.
  expect(loadStudioProject).toHaveBeenCalledTimes(1);
  expect(listStudioProjects).toHaveBeenCalledTimes(1);
});

test('while a write runs, publish, settings, rename and upload wait', async () => {
  let finish;
  writeStudioProject.mockImplementationOnce((id, change) => new Promise((resolve) => { finish = () => resolve(applyChange(id, change)); }));
  openAt('/studio/p1');
  fireEvent.click(await screen.findByTestId('studio-project-name'));
  const input = screen.getByRole('textbox', { name: 'Study name' });
  fireEvent.change(input, { target: { value: 'Walkability' } });
  fireEvent.blur(input);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Settings' })).toBeDisabled());
  expect(screen.getByRole('button', { name: 'Publish a fixed version' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Use another page' })).toBeDisabled();
  expect(screen.getByTestId('studio-project-name')).toHaveAttribute('aria-disabled', 'true');
  finish();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Settings' })).toBeEnabled());
  expect(screen.getByRole('button', { name: 'Publish a fixed version' })).toBeEnabled();
});

test('uploading images compresses them, puts them in the folder the page reads and links it', async () => {
  loadStudioProject.mockResolvedValue(project({ _surveyConfig: { pages: [], spSite: { html: '<script>SPSite.getMedia("streets")</script>', id: 's' } } }));
  openAt('/studio/p1?tab=media');
  fireEvent.click(await screen.findByRole('button', { name: 'Upload images' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByRole('combobox', { name: 'Folder' })).toHaveValue('streets');
  fireEvent.change(within(dialog).getByTestId('studio-upload-files'), {
    target: { files: [new File([new Uint8Array([1, 2])], 'a.jpg', { type: 'image/jpeg' }), new File(['x'], 'notes.txt', { type: 'text/plain' })] },
  });
  expect(within(dialog).getByText(/1 file\(s\) selected\./)).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
  await waitFor(() => expect(writeStudioProject).toHaveBeenCalledTimes(1));
  expect(compressImage).toHaveBeenCalledTimes(1);
  expect(uploadImageToR2.mock.calls[0][1]).toMatch(/^u1\/p1\/streets\/a__.+\.jpg$/);
  const written = await writeStudioProject.mock.results[0].value;
  expect(written.project.preloadedImages).toEqual([expect.objectContaining({ folder: 'streets', name: 'a.jpg' })]);
  expect(written.project._surveyConfig.spSite.mediaFolders).toEqual(['streets']);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(saveStudioProject).not.toHaveBeenCalled();
});

test('a classic survey uploads without asking for a folder', async () => {
  openAt('/studio/p2?tab=media');
  fireEvent.click(await screen.findByRole('button', { name: 'Upload images' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).queryByRole('combobox', { name: 'Folder' })).toBeNull();
  expect(within(dialog).getByRole('button', { name: 'Choose files' })).toBeInTheDocument();
});

test('a folder with images that the page reads but is not linked to can be linked in one click', async () => {
  const streets = [{ url: 'https://media.test/u1/p1/streets/a.jpg', name: 'a.jpg', key: 'u1/p1/streets/a.jpg', folder: 'streets', logicalFolder: 'streets', type: 'image' }];
  loadStudioProject.mockResolvedValue(project({ preloadedImages: streets, _surveyConfig: { pages: [], spSite: { html: '<script>SPSite.getMedia("streets")</script>', id: 's' } } }));
  openAt('/studio/p1?tab=media');
  const alert = await screen.findByTestId('studio-missing-folder');
  expect(alert).toHaveTextContent('The page uses the folder streets, but it is not linked to the page yet.');
  fireEvent.click(within(alert).getByRole('button', { name: 'Link' }));
  await waitFor(() => expect(writeStudioProject).toHaveBeenCalledTimes(1));
  const written = await writeStudioProject.mock.results[0].value;
  expect(written.project._surveyConfig.spSite.mediaFolders).toEqual(['streets']);
  await waitFor(() => expect(screen.queryByTestId('studio-missing-folder')).toBeNull());
});

test('the settings dialog saves the response limit into the survey and words the delete plainly', async () => {
  openAt('/studio/p1');
  fireEvent.click(await screen.findByRole('button', { name: 'Settings' }));
  const limit = await screen.findByRole('spinbutton', { name: 'Response limit' });
  fireEvent.change(limit, { target: { value: '120' } });
  fireEvent.blur(limit);
  await waitFor(() => expect(writeStudioProject).toHaveBeenCalledTimes(1));
  const written = await writeStudioProject.mock.results[0].value;
  expect(written.project._surveyConfig.responseQuota).toBe(120);
  expect(written.project._surveyConfig.spSite.id).toBe('site-1');
  expect(screen.getByRole('button', { name: 'Delete this study' })).toBeInTheDocument();
  expect(screen.getByText('Deletes the survey, its images and its settings. This cannot be undone.')).toBeInTheDocument();
});

test('the replace dialog cannot be closed while the import runs', async () => {
  let finishSave;
  saveStudioProject.mockImplementationOnce(() => new Promise((resolve) => { finishSave = () => resolve({ success: true }); }));
  openAt('/studio/p1');
  fireEvent.click(await screen.findByRole('button', { name: 'Use another page' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.change(within(dialog).getByTestId('studio-file'), { target: { files: [new File([buildExampleSite()], 'index.html', { type: 'text/html' })] } });
  fireEvent.click(await within(dialog).findByRole('button', { name: 'Import' }));
  await waitFor(() => expect(saveStudioProject).toHaveBeenCalledTimes(1));
  expect(within(dialog).getByRole('button', { name: 'Close' })).toBeDisabled();
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  finishSave();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

test('inside a study with a page, step 1 copies the instructions with the current page', async () => {
  const writeText = jest.fn(() => Promise.resolve());
  Object.assign(navigator, { clipboard: { writeText } });
  openAt('/studio/p1');
  fireEvent.click(await screen.findByRole('button', { name: 'Use another page' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByTestId('studio-own-ai-steps')).toHaveTextContent('Copy the SP-Scheme instructions and your current page, and paste them to your AI');
  expect(within(dialog).getByTestId('studio-drop-scheme-note')).toHaveTextContent('Pages that do not follow SP-Scheme still upload');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Copy instructions + page' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const text = writeText.mock.calls[0][0];
  expect(text).toContain('SPSite.answer');
  expect(text).toContain('## My current index.html');
});

test('dropping the same zip again says how many images were new, replaced or already there', async () => {
  const library = [
    { url: 'https://media.test/u1/p1/images/a__1.jpg', name: 'a.jpg', key: 'u1/p1/images/a__1.jpg', logicalFolder: 'images', original_bytes: 3 },
    { url: 'https://media.test/u1/p1/images/b__1.jpg', name: 'b.jpg', key: 'u1/p1/images/b__1.jpg', logicalFolder: 'images', original_bytes: 99 },
  ];
  loadStudioProject.mockResolvedValue(project({ preloadedImages: library, _surveyConfig: readyPage }));
  const zip = zipSync({
    'study/index.html': strToU8(buildExampleSite()),
    'study/images/a.jpg': new Uint8Array([1, 2, 3]),
    'study/images/b.jpg': new Uint8Array([4, 5, 6]),
    'study/images/c.jpg': new Uint8Array([7, 8, 9]),
  });
  openAt('/studio/p1');
  fireEvent.click(await screen.findByRole('button', { name: 'Use another page' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.change(within(dialog).getByTestId('studio-file'), { target: { files: [new File([zip], 'study.zip', { type: 'application/zip' })] } });
  fireEvent.click(await within(dialog).findByRole('button', { name: 'Import' }));
  expect(await screen.findByText(
    'The page was replaced. 1 new image(s) uploaded. 1 image(s) with the same name replaced the old ones. 1 image(s) were already in the image library and were not uploaded again.',
  )).toBeInTheDocument();
  expect(uploadImageToR2).toHaveBeenCalledTimes(2);
  expect(deleteImagesFromR2).toHaveBeenCalledWith(['u1/p1/images/b__1.jpg'], { allowedPrefix: 'u1/p1/' });
});

test('recruitment links appear once a platform is chosen, and typing is never reset by the save', async () => {
  openAt('/studio/p1');
  fireEvent.click(await screen.findByRole('button', { name: 'Recruitment and short link' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).queryByTestId('recruitment-main-link')).toBeNull();
  expect(within(dialog).queryByText(/Survey Builder/)).toBeNull();
  fireEvent.mouseDown(within(dialog).getByRole('combobox', { name: 'Platform' }));
  fireEvent.click(screen.getByRole('option', { name: 'Prolific' }));
  await waitFor(() => expect(writeStudioProject).toHaveBeenCalledTimes(1));
  expect(within(dialog).getByTestId('recruitment-main-link')).toBeInTheDocument();
  const code = within(dialog).getByRole('textbox', { name: 'Completion code' });
  fireEvent.change(code, { target: { value: 'C1ABC' } });
  fireEvent.blur(code);
  fireEvent.change(code, { target: { value: 'C1ABCD' } });
  await waitFor(() => expect(writeStudioProject).toHaveBeenCalledTimes(2));
  const written = await writeStudioProject.mock.results[1].value;
  expect(written.project._surveyConfig.recruitment).toEqual({ platform: 'prolific', completionCode: 'C1ABC' });
  expect(code).toHaveValue('C1ABCD');
});

test('unsaved classic-editor edits are pointed out, with a way to open them', async () => {
  sessionStorage.setItem('project_editing_states', JSON.stringify({ p1: { surveyConfig: { title: 'x' }, hasUnsavedChanges: true } }));
  openAt('/studio/p1');
  const note = await screen.findByTestId('studio-classic-unsaved');
  expect(note).toHaveTextContent('The classic editor still has changes that are not saved. Open the classic editor to save or drop them.');
  fireEvent.click(within(note).getByRole('button', { name: 'Open the classic editor' }));
  expect(await screen.findByTestId('classic-editor')).toHaveTextContent('?project=p1');
  expect(setActiveProject).toHaveBeenCalledWith('p1');
});

test('the sidebar opens the selected study in the classic editor', async () => {
  openAt('/studio/p2');
  await screen.findByText(/^Question by question/);
  const link = screen.getByTestId('studio-classic-link');
  expect(link).toHaveAttribute('href', '/admin?project=p2');
  fireEvent.click(link);
  expect(setActiveProject).toHaveBeenCalledWith('p2');
  expect(await screen.findByTestId('classic-editor')).toHaveTextContent('?project=p2');
});

test('copying a page imported as it is leaves out the blocks the platform added', async () => {
  const writeText = jest.fn(() => Promise.resolve());
  Object.assign(navigator, { clipboard: { writeText } });
  const html = '<html><head>\n<script type="application/json" id="sp-scheme">\n{"format":"sp-scheme-package"}\n</script>\n<title>t</title></head><body>hi</body></html>';
  loadStudioProject.mockResolvedValue(project({ _surveyConfig: { pages: [], spSite: { html, id: 's', convertedFrom: 'index.html' } } }));
  openAt('/studio/p1');
  fireEvent.click(await screen.findByRole('button', { name: 'Copy for your AI to edit' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const text = writeText.mock.calls[0][0];
  // The page goes back as the AI wrote it: the injected declaration is gone.
  expect(text).toContain('<html><head>\n<title>t</title></head><body>hi</body></html>');
  expect(text).not.toContain('{"format":"sp-scheme-package"}\n</script>');
});

test('a study that cannot be read (deleted, or another account\'s) says it was not found', async () => {
  loadStudioProject.mockResolvedValue(null);
  openAt('/studio/p1');
  expect(await screen.findByText('This study was not found.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull();
});

test('local mode needs no publishing and links to the survey directly', async () => {
  isStudioLocalMode.mockReturnValue(true);
  openAt('/studio/p1');
  expect(await screen.findByTestId('studio-local-note')).toHaveTextContent('Local mode: saved changes are live right away.');
  expect(screen.queryByRole('button', { name: 'Publish and get the link' })).toBeNull();
  expect(screen.getByTestId('studio-share-url')).toHaveTextContent(`${window.location.origin}/survey?project=p1`);
});

test('on a phone the list of studies opens from a button', async () => {
  setDesktop(false);
  openAt('/studio');
  expect(screen.queryByTestId('studio-project-list')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'My studies' }));
  const list = await screen.findByTestId('studio-project-list');
  expect(within(list).getByText('Classic one')).toBeInTheDocument();
});

test('an empty image library says the preview shows sample pictures and how to name the files', async () => {
  const prepared = prepareSpSchemeUpload(readSpSchemeUpload(buildExampleZip()), { name: 'example.zip' });
  const config = finalizeSpSchemeImport(prepared.report, prepared.upload, {});
  config.spSite.exampleFiles = ['street01_before.jpg', 'street01_after.jpg'];
  loadStudioProject.mockImplementation(async () => project({ preloadedImages: [], _surveyConfig: config }));
  openAt('/studio/p1?tab=media');
  const note = await screen.findByTestId('studio-media-samples');
  expect(note).toHaveTextContent('Upload your own images before you publish (the preview uses sample pictures until then).');
  expect(within(note).getByTestId('studio-media-examples')).toHaveTextContent('The page now looks for names like street01_before.jpg, street01_after.jpg. Your own file names are fine too: upload them, then let the AI fit the page to them.');
  expect(screen.queryByTestId('studio-media-unchecked')).not.toBeInTheDocument();
});

test('a library that changed after a page that finds files by name was written asks for one AI check', async () => {
  assistantMock.send.mockReset();
  const site = (importedAt) => ({ pages: [], spSite: { html: buildExampleSite(), id: 'site-1', mediaFolders: ['images'], exampleFiles: ['street01_before.jpg'], importedAt } });
  loadStudioProject.mockImplementation(async () => project({ preloadedImages: twelveImages, preloadedAt: '2026-11-29T10:00:00Z', _surveyConfig: site('2026-11-29T09:00:00Z') }));
  const first = openAt('/studio/p1?tab=media');
  const alert = await screen.findByTestId('studio-media-unchecked');
  expect(alert).toHaveTextContent('The image library changed after the page was written. Let the AI check once: it fits the page to your files and their names');
  expect(screen.queryByTestId('studio-media-fit')).not.toBeInTheDocument();
  fireEvent.click(within(alert).getByRole('button', { name: 'Let AI check' }));
  await waitFor(() => expect(assistantMock.send).toHaveBeenCalledTimes(1));
  expect(assistantMock.send.mock.calls[0][0]).toEqual({ message: expect.stringMatching(/^I changed the images in the image library\. Check the page against the library/), assistantMode: 'spscheme' });
  assistantMock.send.mockReset();
  expect(first).toBeTruthy();
});

test('a page written after the last change of the library asks for no check', async () => {
  loadStudioProject.mockImplementation(async () => project({ preloadedImages: twelveImages, preloadedAt: '2026-11-29T10:00:00Z', _surveyConfig: { pages: [], spSite: { html: buildExampleSite(), id: 'site-1', mediaFolders: ['images'], exampleFiles: ['street01_before.jpg'], importedAt: '2026-11-29T11:00:00Z' } } }));
  openAt('/studio/p1?tab=media');
  expect(await screen.findByTestId('studio-media-fit')).toBeInTheDocument();
  expect(screen.queryByTestId('studio-media-unchecked')).not.toBeInTheDocument();
});

test('a survey made on the homepage before signing in becomes a new study of the account', async () => {
  saveGuestStudy({ prompt: 'Street safety for cycling, 20 pairs', html: buildExampleSite(), reply: 'Done' });
  const router = openAt('/studio');
  await waitFor(() => expect(router.state.location.pathname).toBe('/studio/p1'));
  expect(createStudioProject).toHaveBeenCalledTimes(1);
  const [, savedConfig] = saveStudioProject.mock.calls[0];
  expect(savedConfig.spSite.html).toContain('SPSite');
  // Taken once: Studio does not import it again.
  expect(peekGuestStudy()).toBeNull();
});

test('a description typed on the homepage is written by the AI right after signing in', async () => {
  saveGuestStudy({ prompt: 'Rate 10 park photos for restorativeness' });
  openAt('/studio');
  await waitFor(() => expect(createStudioProject).toHaveBeenCalledWith('Rate 10 park photos for restorativeness'));
  await waitFor(() => expect(assistantMock.send).toHaveBeenCalledWith(expect.objectContaining({ message: 'Rate 10 park photos for restorativeness', assistantMode: 'spscheme' })));
  expect(peekGuestStudy()).toBeNull();
});

test('after the first page, an empty image library is the next step: one line, one button, the upload window', async () => {
  loadStudioProject.mockResolvedValue(project({ _surveyConfig: { pages: [], spSite: { html: '<script>SPSite.getMedia("streets")</script>', id: 's' } } }));
  openAt('/studio/p1');
  const step = await screen.findByTestId('studio-next-step');
  expect(step).toHaveAttribute('data-step', 'upload');
  expect(step).toHaveTextContent('Next: upload your images. The page takes them from the folder streets. No images at hand? Fill it once yourself first: the link now shows the platform\'s sample images, and the Results tab then shows what the analysis looks like. That fill is a test fill, not counted in the results.');
  fireEvent.click(within(step).getByRole('button', { name: 'Upload images' }));
  // The image library opens with the upload window on the folder the page reads.
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByRole('combobox', { name: 'Folder' })).toHaveValue('streets');
  expect(screen.queryByTestId('studio-next-step')).toBeNull();
  // Files dropped on the window are taken like chosen ones.
  fireEvent.drop(within(dialog).getByTestId('studio-upload-drop'), {
    dataTransfer: { files: [new File([new Uint8Array([1, 2])], 'a.jpg', { type: 'image/jpeg' })] },
  });
  expect(within(dialog).getByText(/1 file\(s\) selected\./)).toBeInTheDocument();
  // Closing it and coming back to the library does not open it again.
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByTestId('studio-tab-survey'));
  fireEvent.click(screen.getByTestId('studio-tab-media'));
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('a study made from a template is sent to the image library, where its images are one click away', async () => {
  loadStudioProject.mockResolvedValue(project({ templateId: 't1', _surveyConfig: { pages: [], spSite: { html: '<script>SPSite.getMedia("views")</script>', id: 's' } } }));
  openAt('/studio/p1');
  const step = await screen.findByTestId('studio-next-step');
  expect(step).toHaveTextContent("You can also take the template's images there in one click.");
  fireEvent.click(within(step).getByRole('button', { name: 'Open the image library' }));
  expect(await screen.findByRole('button', { name: "Use the template's images" })).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('the window that stops publishing for missing images offers the upload itself', async () => {
  loadStudioProject.mockResolvedValue(project({ _surveyConfig: { pages: [], spSite: { html: '<script>SPSite.getMedia("streets")</script>', id: 's' } } }));
  openAt('/studio/p1');
  await publishAnyway();
  expect(await screen.findByTestId('studio-publish-problems')).toHaveTextContent('Upload images first.');
  fireEvent.click(screen.getByTestId('studio-publish-upload'));
  await waitFor(() => expect(screen.queryByTestId('studio-publish-problems')).toBeNull());
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByRole('combobox', { name: 'Folder' })).toHaveValue('streets');
});

test('with images in place and nobody answering yet, the next step is to publish', async () => {
  loadStudioProject.mockResolvedValue(project({ preloadedImages: twelveImages, _surveyConfig: readyPage }));
  openAt('/studio/p1');
  const step = await screen.findByTestId('studio-next-step');
  expect(step).toHaveAttribute('data-step', 'publish');
  expect(step).toHaveTextContent('Next: publish, then send the link to participants.');
  fireEvent.click(within(step).getByRole('button', { name: 'Publish' }));
  // The same road as the Publish button: the walk-through is asked about first.
  expect(await screen.findByTestId('studio-publish-ask')).toBeInTheDocument();
});

test('published with no response yet: the next step copies the link; with responses there is no next step', async () => {
  const published = { releaseManaged: true, publishedVersion: 1, publishedAt: '2026-01-01T10:00:00Z', draftUpdatedAt: '2026-01-01T10:00:00Z', publicSlug: 'campus', preloadedImages: twelveImages, _surveyConfig: readyPage };
  loadStudioProject.mockResolvedValue(project(published));
  loadStudioRelease.mockResolvedValue({ config: readyPage, media: { preloadedImages: twelveImages, imageDatasetConfig: {} } });
  const writeText = jest.fn().mockResolvedValue();
  Object.assign(navigator, { clipboard: { writeText } });
  openAt('/studio/p1');
  const step = await screen.findByTestId('studio-next-step');
  expect(step).toHaveAttribute('data-step', 'share');
  fireEvent.click(within(step).getByRole('button', { name: 'Copy the link' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('campus')));
  expect(await within(step).findByRole('button', { name: 'Copied' })).toBeInTheDocument();
});

test('a study that is collecting responses shows no next step', async () => {
  countStudioResponses.mockResolvedValue(7);
  loadStudioProject.mockResolvedValue(project({ preloadedImages: twelveImages, _surveyConfig: readyPage }));
  openAt('/studio/p1');
  expect(await screen.findByTestId('studio-preview')).toBeInTheDocument();
  await waitFor(() => expect(countStudioResponses).toHaveBeenCalled());
  expect(screen.queryByTestId('studio-next-step')).toBeNull();
});
