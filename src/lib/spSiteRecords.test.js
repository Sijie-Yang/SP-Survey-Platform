import { applySiteAnswer, buildSiteQuestions, siteMatchLevel, siteMediaFolders } from './spSite';

const site = (elements, spSite = {}) => ({ pages: [{ name: 'p', elements }], spSite: { html: '<html></html>', ...spSite } });

test('match level tells how much the platform can analyse', () => {
  expect(siteMatchLevel(site([{ type: 'imagerating', name: 'a' }, { type: 'text', name: 'b' }])).level).toBe('full');
  expect(siteMatchLevel(site([{ type: 'imagerating', name: 'a' }, { type: 'custom', name: 'b' }]))).toMatchObject({ level: 'partial', native: 1, custom: 1 });
  expect(siteMatchLevel(site([{ type: 'custom', name: 'b' }])).level).toBe('custom');
  expect(siteMatchLevel(site([{ type: 'html', name: 'intro', html: 'x' }])).level).toBe('none');
  expect(siteMatchLevel(site([])).level).toBe('none');
});

test('media folders for the page: only the folders the survey names, recursively', () => {
  const pool = [
    { url: 'https://m/a/1.jpg', name: '1.jpg', folder: 'sp/a', logicalFolder: 'sp/a' },
    { url: 'https://m/a/sub/2.jpg', name: '2.jpg', folder: 'sp/a/sub', logicalFolder: 'sp/a/sub' },
    { url: 'https://m/b/3.jpg', name: '3.jpg', folder: 'sp/b', logicalFolder: 'sp/b' },
    { url: 'https://m/c/4.jpg', name: '4.jpg', folder: 'sp/c', logicalFolder: 'sp/c' },
  ];
  const config = site([{ type: 'imagerating', name: 'q', mediaFolders: ['sp/b'] }], { mediaFolders: ['sp/a'] });
  const media = siteMediaFolders(pool, config);
  expect(Object.keys(media).sort()).toEqual(['sp/a', 'sp/b']);
  expect(media['sp/a'].map((m) => m.name)).toEqual(['1.jpg', '2.jpg']);
  expect(media['sp/b'][0]).toEqual({ url: 'https://m/b/3.jpg', name: '3.jpg', type: 'image', folder: 'sp/b' });
});

describe('answers recorded by a page that draws media itself', () => {
  const [rating, custom] = buildSiteQuestions(site([
    { type: 'imagerating', name: 'state', rateMin: 0, rateMax: 2, rateLabels: ['a', 'b', 'c'] },
    { type: 'custom', name: 'trace' },
  ]));
  const media = { 'sp/a': [{ url: 'https://m/a/IMG1.jpg', name: 'IMG1.jpg', type: 'image' }] };

  test('one record per key, replaced when the key repeats; shown names resolve to the library file', () => {
    const first = applySiteAnswer(rating, undefined, 1, { key: 'IMG1', shown: ['IMG1.jpg'] }, media);
    expect(first.ok).toBe(true);
    expect(first.stored.trials).toEqual([{ value: 1, shown_images: ['https://m/a/IMG1.jpg'], shown_media_ids: ['IMG1.jpg'], key: 'IMG1' }]);
    const second = applySiteAnswer(rating, first.stored, 2, { key: 'IMG1', shown: ['IMG1.jpg'] }, media);
    expect(second.stored.trials).toHaveLength(1);
    expect(second.stored.trials[0].value).toBe(2);
    const third = applySiteAnswer(rating, second.stored, 0, { key: 'IMG9', shown: ['IMG9.jpg'] }, media);
    expect(third.stored.trials).toHaveLength(2);
    expect(third.stored.trials[1].shown_images).toEqual(['IMG9.jpg']);
  });

  test('values still follow the question type', () => {
    expect(applySiteAnswer(rating, undefined, 7, { key: 'x' }).ok).toBe(false);
  });

  test('a custom question takes any JSON, as is, and rejects huge values', () => {
    const plain = applySiteAnswer(custom, undefined, { path: [[1, 2], [3, 4]], ms: 120 });
    expect(plain).toEqual({ ok: true, stored: { path: [[1, 2], [3, 4]], ms: 120 } });
    const rec = applySiteAnswer(custom, undefined, 'anything', { key: 'k1' });
    expect(rec.stored.trials[0]).toEqual({ value: 'anything', shown_images: [], shown_media_ids: [], key: 'k1' });
    expect(applySiteAnswer(custom, undefined, 'x'.repeat(40000)).ok).toBe(false);
    expect(applySiteAnswer(custom, undefined, () => 1).ok).toBe(false);
  });

  test('clearing a keyed record removes it', () => {
    const one = applySiteAnswer(custom, undefined, 1, { key: 'k1' }).stored;
    expect(applySiteAnswer(custom, one, null, { key: 'k1' }).stored).toBeNull();
  });
});

describe('files of the same name in two folders', () => {
  const [pair] = buildSiteQuestions(site([{ type: 'custom', name: 'pair' }]));
  const media = {
    before: [{ url: 'https://m/before/st01.jpg', name: 'st01.jpg', type: 'image', folder: 'before' }, { url: 'https://m/before/st02.jpg', name: 'st02.jpg', type: 'image', folder: 'before' }],
    after: [{ url: 'https://m/after/st01.jpg', name: 'st01.jpg', type: 'image', folder: 'after' }, { url: 'https://m/after/only.jpg', name: 'only.jpg', type: 'image', folder: 'after' }],
  };
  const record = (shown, extra = {}) => applySiteAnswer(pair, undefined, { preferred: 'after' }, { key: 'st01', shown, ...extra }, media).stored.trials[0];

  test('the bare name given twice is the two files, in the order of the folders', () => {
    const entry = record(['st01.jpg', 'st01.jpg']);
    expect(entry.shown_images).toEqual(['https://m/before/st01.jpg', 'https://m/after/st01.jpg']);
    expect(entry.shown_media_ids).toEqual(['before/st01.jpg', 'after/st01.jpg']);
  });

  test('a URL, a folder/name path or the file object says exactly which one', () => {
    expect(record(['https://m/after/st01.jpg']).shown_media_ids).toEqual(['after/st01.jpg']);
    expect(record(['after/st01.jpg', 'before/st01.jpg']).shown_images).toEqual(['https://m/after/st01.jpg', 'https://m/before/st01.jpg']);
    expect(record([media.after[0]]).shown_media_ids).toEqual(['after/st01.jpg']);
    expect(record([{ name: 'st01.jpg', folder: 'after' }]).shown_images).toEqual(['https://m/after/st01.jpg']);
  });

  test('a name that sits in one folder only keeps its plain id; an unknown name is kept as a name', () => {
    const entry = record(['st02.jpg', 'only.jpg', 'elsewhere.jpg']);
    expect(entry.shown_media_ids).toEqual(['st02.jpg', 'only.jpg', 'elsewhere.jpg']);
    expect(entry.shown_images).toEqual(['https://m/before/st02.jpg', 'https://m/after/only.jpg', 'elsewhere.jpg']);
  });

  test('where the files sat on screen is kept as ids in reading order', () => {
    const entry = record(['https://m/before/st01.jpg', 'https://m/after/st01.jpg'], { screen: [1, 0] });
    expect(entry.screen_order).toEqual(['after/st01.jpg', 'before/st01.jpg']);
    // Nonsense from the page is dropped, never stored.
    expect(record(['st02.jpg', 'only.jpg'], { screen: [0, 0] }).screen_order).toBeUndefined();
    expect(record(['st02.jpg', 'only.jpg'], { screen: [0, 5] }).screen_order).toBeUndefined();
    expect(record(['st02.jpg'], { screen: [0] }).screen_order).toBeUndefined();
  });
});

describe('ways a page reports what it showed and answered (stress test, round 3)', () => {
  const { missingRequired } = require('./spSite');
  const questions = buildSiteQuestions(site([
    { type: 'custom', name: 'best' },
    { type: 'rating', name: 'safety', rateMin: 1, rateMax: 7 },
    { type: 'boolean', name: 'turn_back', isRequired: true },
    { type: 'text', name: 'why', isRequired: true },
  ]));
  const [best, safety, turnBack] = questions;
  const stored = (n) => `https://media.example/u/p/streets/${n}__0f1e2d3c-aaaa-bbbb-cccc-1234567890ab.jpg`;
  const media = { streets: ['g0w0_10', 'g0w1_07', 'g1w1_01', 'g1w0_04'].map((n) => ({ url: stored(n), name: `${n}.jpg`, type: 'image', folder: 'streets' })) };

  test('a shown list wrapped once more is the same list', () => {
    const r = applySiteAnswer(best, undefined, 'g1w1_01.jpg', { key: 'round0', shown: [['g0w0_10.jpg', 'g0w1_07.jpg', 'g1w1_01.jpg', 'g1w0_04.jpg']] }, media);
    expect(r.ok).toBe(true);
    expect(r.stored.trials[0].shown_media_ids).toEqual(['g0w0_10.jpg', 'g0w1_07.jpg', 'g1w1_01.jpg', 'g1w0_04.jpg']);
    expect(r.stored.trials[0].shown_images).toEqual(['g0w0_10', 'g0w1_07', 'g1w1_01', 'g1w0_04'].map(stored));
  });

  test('the stored file name without its extension still means the library file', () => {
    const r = applySiteAnswer(safety, undefined, 6, { key: 'a', shown: ['g1w1_01__0f1e2d3c-aaaa-bbbb-cccc-1234567890ab'] }, media);
    expect(r.stored.trials[0]).toEqual(expect.objectContaining({ shown_images: [stored('g1w1_01')], shown_media_ids: ['g1w1_01.jpg'] }));
    const bare = applySiteAnswer(safety, undefined, 6, { key: 'a', shown: ['g1w1_01'] }, media);
    expect(bare.stored.trials[0].shown_media_ids).toEqual(['g1w1_01.jpg']);
  });

  test('a name that two files answer to is kept as given, not guessed', () => {
    const twice = { a: [{ url: 'https://m/a/x__1.jpg', name: 'x.jpg', type: 'image', folder: 'a' }], b: [{ url: 'https://m/b/x__2.png', name: 'x.png', type: 'image', folder: 'b' }] };
    const r = applySiteAnswer(safety, undefined, 3, { key: 'a', shown: ['x'] }, twice);
    expect(r.stored.trials[0].shown_images).toEqual(['x']);
  });

  test('a required yes/no question recorded once per image counts as answered', () => {
    let value;
    ['step01', 'step02'].forEach((key, i) => { value = applySiteAnswer(turnBack, value, i === 1, { key, shown: [`${key}.jpg`] }).stored; });
    expect(missingRequired(questions, { turn_back: value, why: 'x' })).toEqual([]);
    expect(missingRequired(questions, { why: 'x' })).toEqual(['turn_back']);
    expect(missingRequired(questions, { turn_back: { trials: [] }, why: 'x' })).toEqual(['turn_back']);
    expect(missingRequired(questions, { turn_back: { trials: [{ value: 'yes' }] }, why: 'x' })).toEqual(['turn_back']);
    expect(missingRequired(questions, { turn_back: false, why: { trials: [{ value: '' }] } })).toEqual(['why']);
  });
});

describe('a round answered again ({ trial, shown }, question declared once)', () => {
  const [q] = buildSiteQuestions(site([{ type: 'custom', name: 'pair' }]));
  const index = { imgs: ['a', 'b', 'c', 'd', 'z'].map((n) => ({ url: `https://m/i/${n}.jpg`, name: `${n}.jpg`, type: 'image' })) };
  test('the same round with the same files replaces its entry', () => {
    let stored = applySiteAnswer(q, undefined, { chosen: 'a.jpg' }, { trial: 0, shown: ['a.jpg', 'b.jpg'] }, index).stored;
    stored = applySiteAnswer(q, stored, { chosen: 'c.jpg' }, { trial: 1, shown: ['c.jpg', 'd.jpg'] }, index).stored;
    stored = applySiteAnswer(q, stored, { chosen: 'b.jpg' }, { trial: 0, shown: ['b.jpg', 'a.jpg'] }, index).stored;
    expect(stored.trials).toHaveLength(2);
    expect(stored.trials[0].value).toEqual({ chosen: 'b.jpg' });
    expect(stored.trials[1].value).toEqual({ chosen: 'c.jpg' });
  });
  test('a round number used again with other files is a new entry', () => {
    let stored = applySiteAnswer(q, undefined, 1, { trial: 0, shown: ['a.jpg'] }, index).stored;
    stored = applySiteAnswer(q, stored, 2, { trial: 0, shown: ['z.jpg'] }, index).stored;
    expect(stored.trials.map((t) => t.value)).toEqual([1, 2]);
  });
});

describe('a matrix answered one row at a time with { key: row }', () => {
  const [mx] = buildSiteQuestions(site([
    { type: 'matrix', name: 'aspects', isRequired: true, rows: ['clean', 'green'], columns: ['1', '2', '3'] },
  ]));

  test('rows merge into one { row: column } answer that counts as answered', () => {
    const one = applySiteAnswer(mx, undefined, '2', { key: 'clean' });
    expect(one).toEqual({ ok: true, stored: { clean: '2' } });
    const two = applySiteAnswer(mx, one.stored, 3, { key: 'green' });
    expect(two).toEqual({ ok: true, stored: { clean: '2', green: '3' } });
    expect(applySiteAnswer(mx, two.stored, '1', { key: 'clean' }).stored).toEqual({ clean: '1', green: '3' });
  });

  test('a wrong column is still refused, and null clears the row', () => {
    expect(applySiteAnswer(mx, undefined, '9', { key: 'clean' }).ok).toBe(false);
    expect(applySiteAnswer(mx, { clean: '2' }, null, { key: 'clean' })).toEqual({ ok: true, stored: null });
  });

  test('the whole object as before still works', () => {
    expect(applySiteAnswer(mx, undefined, { clean: '1', green: '2' }).stored).toEqual({ clean: '1', green: '2' });
  });
});
