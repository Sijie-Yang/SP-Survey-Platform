import { studioNextStep } from './studioNextStep';

const page = (html, extra = {}) => ({ pages: [], spSite: { html, id: 's', ...extra } });
const image = (name, folder = '') => ({
  name,
  url: `https://media.example/u1/p1/${folder ? `${folder}/` : ''}${name}`,
  key: `u1/p1/${folder ? `${folder}/` : ''}${name}`,
});
const study = (config, extra = {}) => ({ id: 'p1', userId: 'u1', name: 'Study', preloadedImages: [], _surveyConfig: config, ...extra });
const classic = {
  pages: [{ name: 'p', elements: [{ type: 'imagerating', name: 'q1', imageCount: 1, trialCount: 4, imageSelectionMode: 'huggingface_random', randomImageSelection: true }] }],
};

test('nothing to say before there is a survey', () => {
  expect(studioNextStep(study({ pages: [] }), { status: { state: 'draft' }, responses: 0 })).toBeNull();
  expect(studioNextStep(null, { status: { state: 'draft' }, responses: 0 })).toBeNull();
});

test('a page that reads a folder with an empty library: upload into that folder', () => {
  const project = study(page('<script>SPSite.getMedia("streets")</script>'));
  expect(studioNextStep(project, { status: { state: 'live' }, responses: 0 })).toEqual({ step: 'upload', folder: 'streets', need: 0, template: false, libraryEmpty: true });
});

test('upload comes first even when responses are not counted yet', () => {
  const project = study(page('<script>SPSite.getMedia("streets")</script>'));
  expect(studioNextStep(project, { status: { state: 'live' }, responses: undefined }).step).toBe('upload');
});

test('a study made from a template can take the template images', () => {
  const project = study(page('<script>SPSite.getMedia("views")</script>'), { templateId: 't1' });
  expect(studioNextStep(project, { status: { state: 'live' }, responses: 0 }).template).toBe(true);
});

test('classic questions the platform draws for, with an empty library: upload, with how many', () => {
  const next = studioNextStep(study(classic), { status: { state: 'live' }, responses: 0 });
  expect(next).toEqual({ step: 'upload', folder: '', need: 4, template: false, libraryEmpty: true });
});

test('one of two folders the page reads is still empty: upload into it', () => {
  const project = study(page('<script>SPSite.getMedia("day");SPSite.getMedia("night")</script>', { mediaFolders: ['day', 'night'] }), {
    preloadedImages: [image('a.jpg', 'day'), image('b.jpg', 'day')],
  });
  expect(studioNextStep(project, { status: { state: 'live' }, responses: 0 })).toMatchObject({ step: 'upload', folder: 'night', template: false, libraryEmpty: false });
});

test('images are there and nobody answered: publish, then share', () => {
  const project = study(page('<script>SPSite.getMedia("streets")</script>', { mediaFolders: ['streets'] }), {
    preloadedImages: [image('a.jpg', 'streets'), image('b.jpg', 'streets')],
  });
  expect(studioNextStep(project, { status: { state: 'live' }, responses: 0 })).toEqual({ step: 'publish' });
  expect(studioNextStep(project, { status: { state: 'published' }, responses: 0 })).toEqual({ step: 'share' });
});

test('a survey without images goes straight to publish', () => {
  const project = study({ pages: [{ name: 'p', elements: [{ type: 'text', name: 'age' }] }] });
  expect(studioNextStep(project, { status: { state: 'live' }, responses: 0 })).toEqual({ step: 'publish' });
});

test('quiet once responses come in, while changes wait, or while the count is unknown', () => {
  const project = study({ pages: [{ name: 'p', elements: [{ type: 'text', name: 'age' }] }] });
  expect(studioNextStep(project, { status: { state: 'live' }, responses: 3 })).toBeNull();
  expect(studioNextStep(project, { status: { state: 'published' }, responses: 12 })).toBeNull();
  expect(studioNextStep(project, { status: { state: 'pending' }, responses: 0 })).toBeNull();
  expect(studioNextStep(project, { status: { state: 'live' }, responses: undefined })).toBeNull();
  expect(studioNextStep(project, { status: { state: 'live' }, responses: null })).toBeNull();
});
