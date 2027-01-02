import { withScreens, recordCountsOf, walkBoot, walkJudge, walkPlaceholder, walkStudyPage, WALK_FRAME_STYLE } from './spSiteWalk';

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

describe('where the walk\'s frame sits', () => {
  // A browser slows a frame it counts as out of view to about one timer a second: the walk then takes
  // 3 to 5 seconds a press. So the frame stays inside the window, and is hidden without `visibility`.
  test('inside the window, see-through and never pressed', () => {
    expect(WALK_FRAME_STYLE.position).toBe('fixed');
    expect(parseFloat(WALK_FRAME_STYLE.left)).toBe(0);
    expect(parseFloat(WALK_FRAME_STYLE.top)).toBe(0);
    expect(WALK_FRAME_STYLE.visibility).toBeUndefined();
    expect(WALK_FRAME_STYLE.display).toBeUndefined();
    expect(WALK_FRAME_STYLE.opacity).toBe('0');
    expect(WALK_FRAME_STYLE.pointerEvents).toBe('none');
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
    // The examples' pattern, counted on as in the preview.
    expect(withExamples.media.pairs.map((item) => item.name).slice(0, 4)).toEqual(['s01_before.jpg', 's01_after.jpg', 's02_before.jpg', 's02_after.jpg']);
    expect(withExamples.media.pairs).toHaveLength(40);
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

describe('walkStudyPage: which walks are made, and what they say together', () => {
  const html = page("<script>SPSite.ready(function(){ SPSite.getMedia('streets'); });</script>");
  const config = { pages: [{ name: 'p', elements: [{ type: 'custom', name: 'walk' }] }], spSite: { html, id: 's1', mediaFolders: ['streets'] } };
  const pool = Array.from({ length: 10 }, (_, i) => file('streets', `s${i}.jpg`));
  const ok = (extra = {}) => ({ ran: true, finished: true, steps: 9, stuck: null, problems: [], imagesSeen: 3, screenedOut: false, ...extra });
  const stuckAt = (kind, extra = {}) => ({ ran: true, finished: false, steps: 2, problems: [], imagesSeen: 0, stuck: { kind, screen: 'Survey not ready yet', button: '', answered: [], error: '', ...extra } });
  const files = (options) => options.media.streets.length;

  test('walkBoot with pad: false hands out only what the library holds', () => {
    expect(walkBoot(config, pool, 'u1/p1/').media.streets).toHaveLength(40 + 10 - 10);
    const real = walkBoot(config, pool, 'u1/p1/', { pad: false });
    expect(real.media.streets).toHaveLength(10);
    expect(real.padded).toBe(false);
  });

  test('screens the walk went past stay on the result of a walk that reached the end', async () => {
    const skippedScreens = [{ id: 'paint', title: 'Paint the hot places', position: 3 }];
    const result = await walkStudyPage(config, pool, 'u1/p1/', { walker: jest.fn(async () => ok({ skippedScreens })) });
    expect(result).toMatchObject({ finished: true, stuck: null, skippedScreens });
  });

  test('the page runs on the real files: one walk with them, then the second pass with other choices', async () => {
    const calls = [];
    const walker = jest.fn(async (page, options) => { calls.push({ files: files(options), alt: Boolean(options.alt), edge: Boolean(options.edge) }); return ok(); });
    const result = await walkStudyPage(config, pool, 'u1/p1/', { walker });
    expect(result).toMatchObject({ finished: true, steps: 9 });
    // Both fine: a third, short walk with the first choices looks for a path the other two did not take.
    expect(calls).toEqual([{ files: 10, alt: false, edge: false }, { files: 10, alt: true, edge: false }, { files: 10, alt: false, edge: true }]);
  });

  test('a page that passes rounds its question does not have: named by its rounds, also when the page went on and reached the end', async () => {
    const past = { name: 'duel', declared: 5, played: 6, fromOne: false };
    const refusal = 'duel repeats 5 times and the page passed { trial: 5 }: pass { trial: 0…4 } (the first round is 0)';
    // The page stops at the refused round: the walk that lets refused values through sees how far the page would play.
    const stops = jest.fn(async (page, options) => (options.lenient
      ? ok({ mismatches: [{ name: 'duel', error: refusal }], extraRounds: [{ ...past, played: 12 }] })
      : { ...stuckAt('mismatch', { screen: 'Which is safer?', error: refusal }), extraRounds: [past] }));
    expect((await walkStudyPage(config, pool, 'u1/p1/', { walker: stops })).stuck).toMatchObject({ kind: 'mismatch', screen: 'Which is safer?', rounds: { name: 'duel', declared: 5, played: 12, fromOne: false } });
    // The page goes on all the same and reaches the end: the answers of those rounds were never stored.
    const goesOn = jest.fn(async () => ok({ extraRounds: [{ ...past, played: 12 }] }));
    const silent = await walkStudyPage(config, pool, 'u1/p1/', { walker: goesOn });
    expect(silent).toMatchObject({ finished: false, stuck: { kind: 'mismatch', silent: true, rounds: { name: 'duel', declared: 5, played: 12 } } });
    // Rounds counted from 1, and the page goes on: the submit is refused for that question, and the reason is kept with it.
    const fromOne = { ...past, fromOne: true };
    const counted = jest.fn(async () => ({ ...stuckAt('early_end', { screen: 'Your age', missing: ['duel'] }), extraRounds: [fromOne] }));
    expect((await walkStudyPage(config, pool, 'u1/p1/', { walker: counted })).stuck).toMatchObject({ kind: 'early_end', missing: ['duel'], rounds: fromOne });
    // The walk ran out of time on the long page (or met a screen it could not work) after the round was refused:
    // the refused round is proved all the same and outranks "may simply be long".
    for (const kind of ['long', 'halt', 'stays', 'loop', 'slow']) {
      const unsure = jest.fn(async () => ({ ...stuckAt(kind, { screen: 'Which is safer?' }), extraRounds: [{ ...past, played: 11 }] }));
      // eslint-disable-next-line no-await-in-loop
      expect((await walkStudyPage(config, pool, 'u1/p1/', { walker: unsure })).stuck).toMatchObject({ kind: 'mismatch', silent: true, was: kind, rounds: { name: 'duel', declared: 5, played: 11 } });
    }
    // Another certain fault, or a participant who was screened out: left as it is.
    const other = jest.fn(async () => ({ ...stuckAt('broken', { error: 'x is not defined' }), extraRounds: [past] }));
    expect((await walkStudyPage(config, pool, 'u1/p1/', { walker: other })).stuck).toMatchObject({ kind: 'broken' });
    expect((await walkStudyPage(config, pool, 'u1/p1/', { walker: other })).stuck.rounds).toBeUndefined();
    const screened = jest.fn(async () => ok({ screenedOut: true, extraRounds: [past] }));
    expect((await walkStudyPage(config, pool, 'u1/p1/', { walker: screened })).stuck).toEqual(expect.objectContaining({ kind: 'screened' }));
    expect((await walkStudyPage(config, pool, 'u1/p1/', { walker: screened })).stuck.rounds).toBeUndefined();
  });

  test('only the third walk ends the survey early: reported; a third walk that merely gets stuck changes nothing', async () => {
    const early = stuckAt('early_end', { screen: 'Thank you', missing: ['ratings'] });
    const walker = jest.fn(async (page, options) => (options.edge ? early : ok()));
    const result = await walkStudyPage(config, pool, 'u1/p1/', { walker });
    expect(result).toMatchObject({ finished: false, steps: 9, stuck: { kind: 'early_end', missing: ['ratings'] } });
    const halts = jest.fn(async (page, options) => (options.edge ? stuckAt('halt') : ok()));
    expect(await walkStudyPage(config, pool, 'u1/p1/', { walker: halts })).toMatchObject({ finished: true, steps: 9, stuck: null });
  });

  test('another walk stops on a last screen and the page never submitted: those answers are not saved', async () => {
    const bare = stuckAt('halt', { screen: 'Thank you', bare: true, answered: ['consent', 'age'] });
    const walker = jest.fn(async (page, options) => (options.alt ? bare : ok()));
    const result = await walkStudyPage(config, pool, 'u1/p1/', { walker });
    expect(result.finished).toBe(false);
    expect(result.stuck).toMatchObject({ kind: 'early_end', silent: true, missing: [], screen: 'Thank you', answered: ['consent', 'age'] });
    // The third walk too.
    const third = jest.fn(async (page, options) => (options.edge ? bare : ok()));
    expect((await walkStudyPage(config, pool, 'u1/p1/', { walker: third })).stuck).toMatchObject({ kind: 'early_end', silent: true });
    // A first walk that stops there is reported as it was: no walk has shown that the page can be finished.
    const first = jest.fn(async () => bare);
    expect((await walkStudyPage(config, pool, 'u1/p1/', { walker: first })).stuck).toMatchObject({ kind: 'halt' });
  });

  test('a walk that only reached the end after a refused submit sent it back to skipped questions is an early end', async () => {
    const skipped = { missing: ['choice_task', 'budget'], screen: 'About you', answered: ['consent', 'visits', 'age'] };
    const walker = jest.fn(async (page, options) => (options.edge ? ok({ steps: 40, skippedRequired: skipped }) : ok()));
    const result = await walkStudyPage(config, pool, 'u1/p1/', { walker });
    expect(result.finished).toBe(false);
    expect(result.stuck).toMatchObject({ kind: 'early_end', recovered: true, missing: ['choice_task', 'budget'], screen: 'About you' });
    expect(result.stuck.error).toMatch(/required questions are unanswered: choice_task, budget/);
    // The same on the very first walk: the page is not called fine because the helper found its way back.
    const first = jest.fn(async (page, options) => (!options.alt && !options.edge ? ok({ skippedRequired: skipped }) : ok()));
    expect((await walkStudyPage(config, pool, 'u1/p1/', { walker: first })).stuck).toMatchObject({ kind: 'early_end', recovered: true });
  });

  test('it stops on the real files and reaches the end with more: the library is too small', async () => {
    const walker = jest.fn(async (page, options) => (files(options) === 10 ? stuckAt('halt') : ok()));
    const result = await walkStudyPage(config, pool, 'u1/p1/', { walker });
    expect(result.finished).toBe(false);
    expect(result.stuck).toMatchObject({ kind: 'few_files', was: 'halt', screen: 'Survey not ready yet', folders: [{ folder: 'streets', count: 10 }] });
    // The three walks start together each time (two of them are stopped when the first one is stuck):
    // once on the real files, once with more files.
    expect(walker).toHaveBeenCalledTimes(6);
    // The walks that started together share one stop signal, and it has been used.
    expect(walker.mock.calls.every(([, options]) => options.signal?.aborted)).toBe(true);
    expect(walker.mock.calls[0][1].signal).toBe(walker.mock.calls[2][1].signal);
    expect(walker.mock.calls[0][1].signal).not.toBe(walker.mock.calls[3][1].signal);
  });

  test('going in circles on few files is not called a small library (a page may show the same pictures again)', async () => {
    const walker = jest.fn(async (page, options) => (options.alt ? ok() : files(options) === 10 ? stuckAt('loop') : ok({ steps: 30 })));
    const result = await walkStudyPage(config, pool, 'u1/p1/', { walker });
    expect(result).toMatchObject({ finished: true, steps: 30 });
  });

  test('stuck with any number of files: reported as before, one walk each', async () => {
    const walker = jest.fn(async () => stuckAt('loop', { screen: 'Round 3' }));
    const result = await walkStudyPage(config, pool, 'u1/p1/', { walker });
    expect(result.stuck).toMatchObject({ kind: 'loop', screen: 'Round 3' });
    // Three walks started together on the real files, three with more files; the first of each is the one read.
    expect(walker).toHaveBeenCalledTimes(6);
  });

  test('the first walk ends early, the second needs more files: the small library is named first', async () => {
    const earlyEnd = stuckAt('early_end', { screen: 'Thank you', missing: ['ratings'] });
    const walker = jest.fn(async (page, options) => (!options.alt ? earlyEnd : files(options) === 10 ? stuckAt('halt') : ok()));
    const result = await walkStudyPage(config, pool, 'u1/p1/', { walker });
    expect(result.stuck).toMatchObject({ kind: 'few_files', screen: 'Survey not ready yet', folders: [{ folder: 'streets', count: 10 }] });
  });

  test('with other choices the page ends the survey while required questions are unanswered', async () => {
    const early = stuckAt('early_end', { screen: 'Thank you', missing: ['ratings', 'age'], error: 'SPSite.complete() was refused: required questions are unanswered: ratings, age' });
    const walker = jest.fn(async (page, options) => (options.alt ? early : ok()));
    const result = await walkStudyPage(config, pool, 'u1/p1/', { walker });
    expect(result.finished).toBe(false);
    expect(result.steps).toBe(9);
    expect(result.stuck).toMatchObject({ kind: 'early_end', screen: 'Thank you', missing: ['ratings', 'age'] });
    // The same when the usual choices are the ones that end early.
    const other = jest.fn(async (page, options) => (options.alt ? ok() : early));
    expect((await walkStudyPage(config, pool, 'u1/p1/', { walker: other })).stuck).toMatchObject({ kind: 'early_end', missing: ['ratings', 'age'] });
    // Both walks end that way: still named, with what is missing.
    const always = jest.fn(async () => early);
    expect((await walkStudyPage(config, pool, 'u1/p1/', { walker: always })).stuck.kind).toBe('early_end');
  });

  test('the page can be finished but stores all earlier rounds again with every round: named, with the question', async () => {
    const walker = jest.fn(async (page, options) => ok(options.alt ? { repeatedRounds: ['main_trials'] } : {}));
    const result = await walkStudyPage(config, pool, 'u1/p1/', { walker });
    expect(result.finished).toBe(false);
    expect(result.stuck).toMatchObject({ kind: 'repeats', questions: ['main_trials'] });
    // A page that cannot be finished is reported for that first.
    const stuck = jest.fn(async () => ({ ...stuckAt('loop', { screen: 'Round 3' }), repeatedRounds: ['main_trials'] }));
    expect((await walkStudyPage(config, pool, 'u1/p1/', { walker: stuck })).stuck.kind).toBe('loop');
  });

  test('a second pass that merely gets stuck (a screen the helper cannot work) changes nothing', async () => {
    const walker = jest.fn(async (page, options) => (options.alt ? stuckAt('halt') : ok()));
    expect(await walkStudyPage(config, pool, 'u1/p1/', { walker })).toMatchObject({ finished: true, steps: 9 });
  });

  test('screened out on the first pass: the second pass is the walk of the main part', async () => {
    const main = ok({ steps: 22 });
    const walker = jest.fn(async (page, options) => (options.alt ? main : ok({ steps: 3, screenedOut: true })));
    expect(await walkStudyPage(config, pool, 'u1/p1/', { walker })).toMatchObject({ finished: true, steps: 22 });
    const stuckMain = jest.fn(async (page, options) => (options.alt ? stuckAt('loop', { screen: 'Round 2' }) : ok({ steps: 3, screenedOut: true })));
    expect((await walkStudyPage(config, pool, 'u1/p1/', { walker: stuckMain })).stuck).toMatchObject({ kind: 'loop', screen: 'Round 2' });
    const both = jest.fn(async () => ok({ steps: 3, screenedOut: true }));
    expect((await walkStudyPage(config, pool, 'u1/p1/', { walker: both })).stuck.kind).toBe('screened');
  });
});

describe('walkJudge: the same screen again and again while the recorded values keep changing', () => {
  const press = (over = {}) => ({ moved: true, recorded: true, refused: false, state: 'a', screen: 's1', fresh: false, ...over });

  test('a page that sends a new time with each answer and comes back to the same screen is a loop', () => {
    const judge = walkJudge(15);
    let kind = null;
    let presses = 0;
    // Every press changes the stored answer (a time), so no state is ever seen twice.
    while (!kind && presses < 100) { kind = judge(press({ state: `consent|{"rt":${presses}}` })); presses += 1; }
    expect(kind).toBe('loop');
    expect(presses).toBe(31);
  });

  test('a new round, key or question on the way is progress, however alike the screens look', () => {
    const judge = walkJudge(15);
    for (let round = 0; round < 140; round += 1) expect(judge(press({ state: `fix|${round}`, fresh: true }))).toBeNull();
  });

  test('another screen in between starts the count again', () => {
    const judge = walkJudge(2);
    for (let i = 0; i < 4; i += 1) expect(judge(press({ state: `x${i}` }))).toBeNull();
    expect(judge(press({ state: 'y', screen: 's2' }))).toBeNull();
    for (let i = 0; i < 4; i += 1) expect(judge(press({ state: `z${i}`, screen: 's2' }))).toBe(i === 3 ? 'loop' : null);
  });

  test('going back and forth between two screens while one more record is added each time is a loop too', () => {
    const judge = walkJudge(15);
    let kind = null;
    let presses = 0;
    while (!kind && presses < 100) { kind = judge(press({ state: `consent|${presses}`, screen: presses % 2 ? 's2' : 's1' })); presses += 1; }
    expect(kind).toBe('loop');
    expect(presses).toBe(32);
  });

  test('presses without the screen information are judged as before', () => {
    const judge = walkJudge(3);
    for (let i = 0; i < 40; i += 1) expect(judge({ moved: true, recorded: true, refused: false, state: `n${i}` })).toBeNull();
  });
});

describe('walkStudyPage: what it adds to a walk (stress test, round 3)', () => {
  const config = { title: 't', spSite: { html: page() }, pages: [{ name: 'p', elements: [{ type: 'rating', name: 'a' }, { type: 'rating', name: 'b' }] }] };
  const done = { ran: true, finished: true, steps: 9, stuck: null, problems: [], imagesSeen: 0 };

  test('a question answered again on screen after screen is reported once the page can be finished', async () => {
    const walker = jest.fn(async () => ({ ...done, overwritten: ['a'] }));
    const result = await walkStudyPage(config, [], 'u1/p1/', { walker });
    expect(result.finished).toBe(false);
    expect(result.stuck).toEqual(expect.objectContaining({ kind: 'overwrites', questions: ['a'] }));
  });

  test('answers recorded for pictures the page never read are reported once the page can be finished', async () => {
    const walker = jest.fn(async () => ({ ...done, unseenMedia: ['b'] }));
    const result = await walkStudyPage(config, [], 'u1/p1/', { walker });
    expect(result.finished).toBe(false);
    expect(result.stuck).toEqual(expect.objectContaining({ kind: 'unshown', questions: ['b'] }));
    // A page that also overwrites is told about that first: one thing at a time.
    const both = await walkStudyPage(config, [], 'u1/p1/', { walker: async () => ({ ...done, overwritten: ['a'], unseenMedia: ['b'] }) });
    expect(both.stuck.kind).toBe('overwrites');
  });

  test('a picture the page showed with no file address is reported once the page can be finished', async () => {
    const said = 'A picture is on screen with no file address (src="") on the screen "Rest stop"';
    const result = await walkStudyPage(config, [], 'u1/p1/', { walker: async () => ({ ...done, blankPictures: [said] }) });
    expect(result.finished).toBe(false);
    expect(result.stuck).toEqual(expect.objectContaining({ kind: 'blank', pictures: [said], error: said }));
    // Answers stored with pictures nobody saw come first: one thing at a time.
    const both = await walkStudyPage(config, [], 'u1/p1/', { walker: async () => ({ ...done, unseenMedia: ['b'], blankPictures: [said] }) });
    expect(both.stuck.kind).toBe('unshown');
  });

  test('a choice whose box does not take a click is reported once the page can be finished', async () => {
    const result = await walkStudyPage(config, [], 'u1/p1/', { walker: async () => ({ ...done, deadBoxes: ['I agree to take part'] }) });
    expect(result.finished).toBe(false);
    expect(result.stuck).toEqual(expect.objectContaining({ kind: 'deadbox', boxes: ['I agree to take part'], error: 'I agree to take part' }));
    // An empty picture frame comes first: one thing at a time.
    const both = await walkStudyPage(config, [], 'u1/p1/', { walker: async () => ({ ...done, blankPictures: ['x'], deadBoxes: ['I agree'] }) });
    expect(both.stuck.kind).toBe('blank');
  });

  test('a value its question refuses: one more walk lets it through and names every other such question', async () => {
    const stuck = { kind: 'mismatch', screen: 'S', button: 'Next', answered: [], error: 'a trial 0: Expected an object { dimensionId: number }' };
    const walker = jest.fn(async (html, options) => (options.lenient
      ? { ...done, mismatches: [{ name: 'a', error: stuck.error }, { name: 'b', error: 'b: Expected true or false' }] }
      : { ran: true, finished: false, steps: 5, stuck, problems: [], imagesSeen: 0 }));
    const result = await walkStudyPage(config, [], 'u1/p1/', { walker });
    // The three walks that start together, then the one more that lets the values through.
    expect(walker).toHaveBeenCalledTimes(4);
    expect(walker.mock.calls.map(([, options]) => Boolean(options.lenient))).toEqual([false, false, false, true]);
    expect(result.finished).toBe(false);
    expect(result.stuck.kind).toBe('mismatch');
    expect(result.stuck.others).toEqual([{ name: 'b', error: 'b: Expected true or false' }]);
  });

  test('a walk stuck for another reason is not walked again (only the three that start together)', async () => {
    const walker = jest.fn(async () => ({ ran: true, finished: false, steps: 5, stuck: { kind: 'loop', screen: 'S', button: '', answered: [], error: '' }, problems: [], imagesSeen: 0 }));
    await walkStudyPage(config, [], 'u1/p1/', { walker });
    expect(walker).toHaveBeenCalledTimes(3);
    expect(walker.mock.calls.some(([, options]) => options.lenient)).toBe(false);
  });
});

describe('stress test, round 4: what the walk now tells apart', () => {
  const press = (over = {}) => ({ moved: true, recorded: false, refused: false, state: 'a', ...over });

  test('ids the page writes itself and the declaration does not have are certain mismatches', () => {
    // eslint-disable-next-line global-require
    const { certainRefusal } = require('./spSiteWalk');
    [
      'scale_matrix: Unknown row r1',
      'scale_matrix: Row row1 must be one of 1, 2, 3, 4, 5, 6, 7',
      'budget: Unknown choice trees, benches',
      'pick_many: Every item must be one of a, b, c',
      'order: Expected an array of choice values, best first',
    ].forEach((reason) => expect(certainRefusal('refused', reason)).toBe(true));
    // What the helper's own presses can cause stays a soft refusal.
    expect(certainRefusal('refused', 'order: Rank all 5 items')).toBe(false);
  });

  test('a refusal the page caused is certain on a screen of the contents where the page stays, too', () => {
    // eslint-disable-next-line global-require
    const { certainRefusal } = require('./spSiteWalk');
    // Bench 2026-12-24: "pick your 3 favourite parks" declared as a one-choice picker, three values sent.
    // The walk called it "stays" (no proof) because the page has contents; the refusal is the page's own doing.
    const refusal = 'park_pick: Expected one of image_0, image_1, image_2';
    ['stays', 'same', 'halt', 'loop', 'refused'].forEach((kind) => expect(certainRefusal(kind, refusal)).toBe(true));
    expect(certainRefusal('stays', '')).toBe(false);
    expect(certainRefusal('stays', 'order: Rank all 5 items')).toBe(false);
    expect(certainRefusal('long', refusal)).toBe(false);
  });

  test('a screen that draws other pictures on every press, says the same words and records nothing: stopped after 60 presses', () => {
    const judge = walkJudge(15);
    let kind = null;
    let presses = 0;
    while (!kind && presses < 150) { kind = judge(press({ state: `pictures-${presses}|{}`, screen: `pictures-${presses}`, words: 'round 1 of 2' })); presses += 1; }
    expect(kind).toBe('same');
    expect(presses).toBe(61);
  });

  test('a round counter that moves on, or an answer recorded on the way, is progress', () => {
    const counting = walkJudge(15);
    for (let i = 0; i < 140; i += 1) expect(counting(press({ state: `s${i}`, screen: `s${i}`, words: `image ${i} of 140` }))).toBeNull();
    const recording = walkJudge(15);
    for (let i = 0; i < 140; i += 1) expect(recording(press({ state: `s${i}`, screen: `s${i}`, words: 'rate this street', recorded: i % 50 === 49, fresh: true }))).toBeNull();
  });

  test('a timed screen (a timer of the page still to run) is not called stuck by the same words: it records when its time is up', () => {
    const judge = walkJudge(15);
    for (let i = 0; i < 140; i += 1) expect(judge(press({ state: `s${i}`, screen: `s${i}`, words: 'Viewing', waiting: true }))).toBeNull();
  });

  test('presses without the words are judged as before', () => {
    const judge = walkJudge(15);
    for (let i = 0; i < 140; i += 1) expect(judge(press({ state: `s${i}`, screen: `s${i}` }))).toBeNull();
  });

  const config = { title: 't', spSite: { html: page() }, pages: [{ name: 'p', elements: [{ type: 'rating', name: 'a' }, { type: 'rating', name: 'b' }, { type: 'text', name: 'c' }] }] };
  const done = { ran: true, finished: true, steps: 9, stuck: null, problems: [], imagesSeen: 0 };

  test('a finished walk names the declared questions no walk recorded, with the page\'s script errors', async () => {
    const walker = jest.fn(async (html, options) => ({ ...done, recordedNames: options.alt ? ['a', 'c'] : ['a'], scriptErrors: options.alt ? [] : ['TypeError: pair is undefined'] }));
    const result = await walkStudyPage(config, [], 'u1/p1/', { walker });
    expect(result.finished).toBe(true);
    // c was recorded on the second walk (another choice led there); b on none.
    expect(result.neverRecorded).toEqual(['b']);
    expect(result.scriptErrors).toEqual(['TypeError: pair is undefined']);
  });

  test('every question recorded on some walk: nothing to name', async () => {
    const walker = jest.fn(async () => ({ ...done, recordedNames: ['a', 'b', 'c'], scriptErrors: [] }));
    expect((await walkStudyPage(config, [], 'u1/p1/', { walker })).neverRecorded).toEqual([]);
  });

  test('a walker that does not say what was recorded names nothing', async () => {
    const walker = jest.fn(async () => done);
    expect((await walkStudyPage(config, [], 'u1/p1/', { walker })).neverRecorded).toBeUndefined();
  });
});

describe('stress test, round 5: what one walk stored', () => {
  test('questions recorded once per image or round are counted; single answers and empty rounds are not', () => {
    const answers = {
      consent: true,
      memory_rating: { trials: [{ value: { rating: 4 }, key: 'a' }, { value: { rating: 2 }, key: 'b' }, { value: { rating: 6 }, key: 'c' }, { value: { rating: 1 }, key: 'd' }] },
      pairs: { trials: [{ value: 'left' }, { value: null }, { value: 'right' }] },
      never_reached: { trials: [{ value: null }, { value: null }] },
      scale: 5,
    };
    expect(recordCountsOf(answers)).toEqual({ memory_rating: 4, pairs: 2 });
    // A question with a declared number of rounds is the platform's own loop: not listed.
    expect(recordCountsOf(answers, [{ name: 'pairs', trialCount: 3 }, { name: 'memory_rating' }])).toEqual({ memory_rating: 4 });
    expect(recordCountsOf(null)).toEqual({});
  });

  test('the walk that reached the end hands its counts on', async () => {
    const config = { title: 't', spSite: { html: page() }, pages: [{ name: 'p', elements: [{ type: 'custom', name: 'memory_rating' }] }] };
    const walker = jest.fn(async (html, options) => ({ ran: true, finished: true, steps: 9, stuck: null, problems: [], imagesSeen: 8, recordedNames: ['memory_rating'], recordCounts: { memory_rating: options.alt ? 3 : 4 }, scriptErrors: [] }));
    const result = await walkStudyPage(config, [], 'u1/p1/', { walker });
    expect(result.finished).toBe(true);
    expect(result.recordCounts).toEqual({ memory_rating: 4 });
  });
});

describe('withScreens: what opening every screen of the contents adds', () => {
  const ok = { ran: true, finished: true, steps: 9, stuck: null, problems: [], recordedNames: ['a'] };
  const opened = (broken = []) => ({ ran: true, contents: { list: [{ id: 's1', title: 'Start' }, { id: 's2', title: 'Rate' }], broken } });

  test('a page without contents is said to have none; the walk stays as it was', () => {
    expect(withScreens(ok, { ran: true, contents: { list: null, broken: [] } })).toEqual({ ...ok, noContents: true });
    expect(withScreens(ok, null)).toMatchObject({ finished: true, noContents: true });
  });

  test('every screen opens: the walk keeps its verdict and carries the contents', () => {
    expect(withScreens(ok, opened())).toMatchObject({ finished: true, contents: { total: 2, titles: ['Start', 'Rate'], broken: [] } });
  });

  test('a screen that does not open is a fault, unless the walk found a certain one already', () => {
    const broken = [{ id: 's2', title: 'Rate', error: 'TypeError: x is undefined' }];
    expect(withScreens(ok, opened(broken))).toMatchObject({ finished: false, stuck: { kind: 'screen_broken', screen: 'Rate', broken } });
    const certain = { ...ok, finished: false, stuck: { kind: 'unrecorded', missing: ['language'] } };
    expect(withScreens(certain, opened(broken)).stuck.kind).toBe('unrecorded');
    const vague = { ...ok, finished: false, stuck: { kind: 'stays', screen: 'Start' } };
    expect(withScreens(vague, opened(broken)).stuck.kind).toBe('screen_broken');
  });

  test('a walk that did not run is left alone', () => {
    expect(withScreens({ ran: false, reason: 'no page' }, opened())).toEqual({ ran: false, reason: 'no page' });
  });
});

test('a page that draws 50 files at once gets 50 stand-in files when the library is empty', () => {
  const html = "<script>SPSite.onReady(function(){ SPSite.draw('images', 50); });</script>";
  const config = { pages: [{ name: 'p', elements: [{ type: 'radiogroup', name: 'q', choices: ['a'] }] }], spSite: { html, mediaFolders: ['images'] } };
  const boot = walkBoot(config, []);
  expect(boot.media.images).toHaveLength(50);
  expect(new Set(boot.media.images.map((m) => m.name)).size).toBe(50);
});
