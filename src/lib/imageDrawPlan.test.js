import { imageDrawPlan, imageDrawPlanLines } from './imageDrawPlan';

const file = (folder, name) => ({ url: `https://media.example/u/p/${folder ? `${folder}/` : ''}${name}`, name, folder });
const library = (folder, n) => Array.from({ length: n }, (_, i) => file(folder, `img_${String(i + 1).padStart(2, '0')}.jpg`));

const random = { imageSelectionMode: 'huggingface_random', randomImageSelection: true, excludePreviouslyUsedImages: true };

test('a pairwise question drawn by the platform: rounds, images per round and how many are needed', () => {
  const config = { pages: [{ name: 'duel', elements: [
    { type: 'imagepicker', name: 'safer', title: 'Which street is safer?', imageCount: 2, trialCount: 20, ...random },
    { type: 'radiogroup', name: 'gender', choices: ['a', 'b'] },
  ] }] };
  const plan = imageDrawPlan(config, library('streets', 24));
  expect(plan.questions).toEqual([expect.objectContaining({ name: 'safer', how: 'random', perRound: 2, rounds: 20, need: 40, available: 24 })]);
  expect(plan).toMatchObject({ need: 40, available: 24, total: 24, short: true, usesImages: true });
  const lines = imageDrawPlanLines(plan);
  expect(lines[0]).toMatch(/draws 2 images at random from the media library for each of 20 rounds \(40 images for one participant\)/);
  expect(lines[0]).toMatch(/NOT a fixed pair or set/);
  expect(lines[lines.length - 1]).toMatch(/needs 40 different images .* only 24 can be drawn/);
});

test('enough images: nothing is short, and one image per round is not called a pair', () => {
  const config = { pages: [{ name: 'rate', elements: [
    { type: 'imagerating', name: 'beauty', imageCount: 1, trialCount: 8, ...random },
  ] }] };
  const plan = imageDrawPlan(config, library('', 8));
  expect(plan).toMatchObject({ need: 8, available: 8, short: false });
  expect(imageDrawPlanLines(plan).join(' ')).not.toMatch(/fixed pair|repeat/);
});

test('a question limited to folders counts only those folders', () => {
  const config = { pages: [{ name: 'p', elements: [
    { type: 'imagepicker', name: 'pick', imageCount: 2, trialCount: 4, mediaFolders: ['parks'], ...random },
  ] }] };
  const plan = imageDrawPlan(config, [...library('parks', 6), ...library('streets', 30)]);
  expect(plan.questions[0]).toMatchObject({ folders: ['parks'], available: 6, need: 8 });
  expect(plan).toMatchObject({ available: 6, total: 36, short: true });
});

test('questions that may reuse images need only one full round', () => {
  const config = { pages: [{ name: 'p', elements: [
    { type: 'imagepicker', name: 'pick', imageCount: 2, trialCount: 10, ...random, excludePreviouslyUsedImages: false },
  ] }] };
  expect(imageDrawPlan(config, library('', 5))).toMatchObject({ need: 2, short: false });
});

test('the same image under two different questions is not a shortage; only one question running out is', () => {
  const question = (name) => ({ type: 'imagepicker', name, imageCount: 2, trialCount: 18, ...random });
  const config = { pages: [{ name: 'p', elements: [question('thermal'), question('overall'), question('humidity')] }] };
  // 3 questions x 36 draws = 108 draws from 50 images: each question still finds 36 different ones.
  expect(imageDrawPlan(config, library('', 50))).toMatchObject({ need: 36, available: 50, short: false });
  expect(imageDrawPlan(config, library('', 30))).toMatchObject({ need: 36, available: 30, short: true });
});

test('hand-picked images and plain questions ask nothing of the library', () => {
  const config = { pages: [{ name: 'p', elements: [
    { type: 'imagepicker', name: 'fixed', imageCount: 2, imageSelectionMode: 'huggingface_manual' },
    { type: 'imagepicker', name: 'own_choices', imageCount: 2, randomImageSelection: false },
    { type: 'text', name: 'age' },
  ] }] };
  const plan = imageDrawPlan(config, []);
  expect(plan.questions.map((q) => [q.name, q.how])).toEqual([['fixed', 'manual']]);
  expect(plan).toMatchObject({ need: 0, short: false, usesImages: true });
});

test('a page that reads its folders itself is reported as such, with the file counts', () => {
  const html = '<script>SPSite.onReady(function () { var a = SPSite.getMedia("pairs"); var b = SPSite.getMedia(folderName); });</script>';
  const plan = imageDrawPlan({ pages: [], spSite: { html } }, library('pairs', 16));
  expect(plan.page).toEqual({ folders: [{ folder: 'pairs', count: 16 }], dynamic: true, named: [] });
  expect(plan).toMatchObject({ need: 0, short: false, usesImages: true });
  expect(imageDrawPlanLines(plan)[0]).toMatch(/The page itself reads folder "pairs" \(16 files now\)/);
});

test('a survey without images has an empty plan', () => {
  const plan = imageDrawPlan({ pages: [{ name: 'p', elements: [{ type: 'text', name: 'q' }] }] }, library('', 3));
  expect(plan).toMatchObject({ questions: [], need: 0, usesImages: false, short: false });
  expect(imageDrawPlanLines(plan)).toEqual([]);
});

test('on an AI-written page, a "hand-picked" question with nothing picked counts as a random draw', () => {
  const pages = [{ name: 'p', elements: [{ type: 'imagerating', name: 'safe', title: 'Safe?', imageCount: 1, trialCount: 4, imageSelectionMode: 'huggingface_manual', choices: [] }] }];
  const pool = ['a', 'b', 'c', 'd'].map((n) => ({ name: `${n}.jpg`, url: `https://m/x/streets/${n}.jpg`, folder: 'streets' }));
  const onPage = imageDrawPlan({ pages, spSite: { html: '<html></html>' } }, pool);
  expect(onPage.questions[0]).toMatchObject({ how: 'random', perRound: 1, rounds: 4, need: 4 });
  expect(onPage.usesImages).toBe(true);
  // Classic surveys keep the mode: the researcher picks the files in the editor.
  expect(imageDrawPlan({ pages }, pool).questions[0].how).toBe('manual');
  // Picked files stay hand-picked on a page too.
  const picked = [{ name: 'p', elements: [{ ...pages[0].elements[0], selectedImageUrls: ['https://m/x/streets/a.jpg'] }] }];
  expect(imageDrawPlan({ pages: picked, spSite: { html: '<html></html>' } }, pool).questions[0].how).toBe('manual');
});

test('files a page fixes by name are listed, with whether the library holds them', () => {
  const html = '<img src="streets/A.jpg"><script>var second = "streets/missing.png"; SPSite.onReady(function () {});</script>'
    + '<script type="application/json" id="sp-scheme">{"survey":{"imageNote":"Upload (streets/other.jpg) first.","pages":[]}}</script>';
  const pool = [{ name: 'A.jpg', url: 'https://m/x/streets/A.jpg', folder: 'streets' }];
  const plan = imageDrawPlan({ pages: [], spSite: { html } }, pool);
  // The words of the note name no file the page shows.
  expect(plan.page.named).toEqual([{ name: 'streets/A.jpg', inLibrary: true }, { name: 'streets/missing.png', inLibrary: false }]);
  expect(plan.usesImages).toBe(true);
  expect(imageDrawPlanLines(plan).join(' ')).toMatch(/The page fixes 2 files by name: streets\/A\.jpg, streets\/missing\.png\. The media library does not hold 1 of them \(streets\/missing\.png\)/);
  // An empty library holds none of them.
  expect(imageDrawPlan({ pages: [], spSite: { html } }, []).page.named.every((file) => !file.inLibrary)).toBe(true);
});
