import { walkBoot, walkJudge, walkPlaceholder, walkStudyPage } from './spSiteWalk';

const random = { imageSelectionMode: 'huggingface_random', randomImageSelection: true };
const file = (folder, name) => ({ url: `https://media.example/u1/p1/${folder ? `${folder}/` : ''}${name}`, name, folder });
const page = (body = '') => `<!doctype html><html><body><script type="application/json" id="sp-scheme">{}</script>${body}</body></html>`;

describe('walkJudge: when the walk calls a page a dead end', () => {
  const press = (over = {}) => ({ moved: true, recorded: false, refused: false, state: 'a', ...over });

  test('a button that records the same answer and comes back to the same screen, again and again, is a loop', () => {
    const judge = walkJudge(15);
    let kind = null;
    let presses = 0;
    // The first press records the answer; every later press lands on that very state again.
    while (!kind && presses < 40) { kind = judge(press({ moved: false, recorded: true, state: 'walk|{"impression":3}' })); presses += 1; }
    expect(kind).toBe('loop');
    expect(presses).toBe(16);
  });

  test('a long task that shows a new picture or records a new answer each round is never a loop', () => {
    const judge = walkJudge(15);
    for (let round = 0; round < 120; round += 1) {
      expect(judge(press({ recorded: true, state: `rate|{"beauty":${round}}` }))).toBeNull();
    }
  });

  test('one new state in between starts the count again', () => {
    const judge = walkJudge(3);
    const again = press({ recorded: true, state: 'a' });
    expect(judge(again)).toBeNull();
    expect(judge(again)).toBeNull();
    expect(judge(again)).toBeNull();
    expect(judge(press({ recorded: true, state: 'b' }))).toBeNull();
    expect(judge(again)).toBeNull();
    expect(judge(again)).toBeNull();
    expect(judge(again)).toBe('loop');
  });

  test('going round without recording anything (a message that comes and goes) is only a halt, never a loop', () => {
    const judge = walkJudge(15);
    let kind = null;
    for (let i = 0; i < 40 && !kind; i += 1) kind = judge(press({ state: i % 2 ? 'rows|{}' : 'rows + please answer|{}' }));
    expect(kind).toBe('halt');
  });

  test('nothing happens twice in a row: a halt, or a refusal when the platform refused the answer', () => {
    const halt = walkJudge();
    expect(halt(press({ moved: false }))).toBeNull();
    expect(halt(press({ moved: false }))).toBe('halt');
    const refused = walkJudge();
    expect(refused(press({ moved: false, refused: true }))).toBeNull();
    expect(refused(press({ moved: false, refused: true }))).toBe('refused');
  });

  test('one press without effect between working presses is not a halt', () => {
    const judge = walkJudge();
    expect(judge(press({ moved: false }))).toBeNull();
    expect(judge(press({ state: 'b' }))).toBeNull();
    expect(judge(press({ moved: false }))).toBeNull();
    expect(judge(press({ state: 'c' }))).toBeNull();
  });
});

describe('walkBoot: what the page is started with', () => {
  test('every image question gets its own placeholder pictures, one set per round, named after library files', () => {
    const config = {
      pages: [{ name: 'p', elements: [
        { type: 'imagerating', name: 'beauty', imageCount: 1, trialCount: 3, ...random },
        { type: 'imagepicker', name: 'safer', imageCount: 2, ...random },
        { type: 'text', name: 'age' },
      ] }],
      spSite: { html: page(), id: 's1' },
    };
    const boot = walkBoot(config, [file('', 'a.jpg'), file('', 'b.jpg')], 'u1/p1/');
    const beauty = boot.questions.find((q) => q.name === 'beauty');
    const safer = boot.questions.find((q) => q.name === 'safer');
    expect(beauty.trials).toHaveLength(3);
    expect(safer.media).toHaveLength(2);
    const urls = [...beauty.trials.flatMap((trial) => trial.media), ...safer.media].map((item) => item.url);
    expect(new Set(urls).size).toBe(5);
    urls.forEach((url) => expect(url).toMatch(/^data:image\/svg\+xml/));
    expect(boot.images).toBe(5);
    expect(boot.ready).toBe(true);
  });

  test('a page that reads a folder itself gets stand-in files when the library is empty', () => {
    const config = {
      pages: [{ name: 'p', elements: [{ type: 'custom', name: 'walk' }] }],
      spSite: { html: page("<script>SPSite.ready(function(){ SPSite.getMedia('streets'); });</script>"), id: 's1', mediaFolders: ['streets'] },
    };
    const boot = walkBoot(config, [], 'u1/p1/');
    expect(boot.ready).toBe(true);
    expect(boot.media.streets.length).toBe(40);
    expect(boot.media.streets[0].url).toMatch(/^data:image\/svg\+xml/);
  });

  test('a page that finds its files by name is tried with its example names, and not at all without any name', () => {
    const html = page("<script>SPSite.ready(function(){ var files = SPSite.getMedia('pairs'); files.filter(function (f) { return /_before\\./.test(f.name); }); });</script>");
    const base = { pages: [{ name: 'p', elements: [{ type: 'custom', name: 'pair' }] }] };
    const withExamples = walkBoot({ ...base, spSite: { html, id: 's1', mediaFolders: ['pairs'], exampleFiles: ['s01_before.jpg', 's01_after.jpg'] } }, [], null);
    expect(withExamples.ready).toBe(true);
    // The examples' pattern, counted on to about as many as the preview's sample pictures.
    expect(withExamples.media.pairs.map((item) => item.name).slice(0, 4)).toEqual(['s01_before.jpg', 's01_after.jpg', 's02_before.jpg', 's02_after.jpg']);
    expect(withExamples.media.pairs).toHaveLength(12);
    const without = walkBoot({ ...base, spSite: { html, id: 's1', mediaFolders: ['pairs'] } }, [], null);
    expect(without.ready).toBe(false);
  });
});

test('placeholders differ from one another and carry their number', () => {
  expect(walkPlaceholder(0)).not.toBe(walkPlaceholder(1));
  expect(decodeURIComponent(walkPlaceholder(6))).toContain('id="spw-6"');
});

test('nothing to walk: no page, no questions, or no browser (this test environment)', async () => {
  expect(await walkStudyPage({ pages: [] })).toMatchObject({ ran: false, reason: 'no page' });
  expect(await walkStudyPage({ pages: [], spSite: { html: page(), id: 's1' } })).toMatchObject({ ran: false, reason: 'no questions' });
  const config = { pages: [{ name: 'p', elements: [{ type: 'text', name: 'age' }] }], spSite: { html: page(), id: 's1' } };
  expect(await walkStudyPage(config)).toMatchObject({ ran: false, finished: false, reason: 'no browser' });
});
