import { SP_SITE_SDK_SOURCE } from './spSite';

// The SDK runs inside the participant page; here it runs in jsdom with a boot block.
function startSdk({ questions, media = {} }) {
  delete window.SPSite;
  window.__SP_SITE_BOOT__ = { questions, survey: { language: 'en' }, answers: {}, media };
  const sent = [];
  const realPost = window.parent.postMessage;
  window.parent.postMessage = (msg) => { sent.push(msg); };
  // jsdom lays nothing out: every element counts as on screen.
  const rects = Element.prototype.getClientRects;
  Element.prototype.getClientRects = function () { return [{ width: 10, height: 10 }]; };
  new Function(SP_SITE_SDK_SOURCE)(); // eslint-disable-line no-new-func
  return {
    sent,
    restore() { window.parent.postMessage = realPost; Element.prototype.getClientRects = rects; delete window.__SP_SITE_BOOT__; },
  };
}

const lib = { streets: [{ url: 'https://media.sp-survey.org/u/p/streets/a.jpg', name: 'a.jpg', type: 'image' }, { url: 'https://media.sp-survey.org/u/p/streets/b.jpg', name: 'b.jpg', type: 'image' }] };
const rating = { name: 'safety', kind: 'rating', type: 'rating', rateMin: 1, rateMax: 7, trialCount: 2, trials: [{ media: [] }, { media: [] }] };

afterEach(() => { document.body.innerHTML = ''; });

test('getMedia gives the list at once and also works as a promise', async () => {
  const sdk = startSdk({ questions: [rating], media: lib });
  const list = window.SPSite.getMedia('streets');
  expect(list.map((m) => m.name)).toEqual(['a.jpg', 'b.jpg']);
  expect(Object.keys(list)).toEqual(['0', '1']);
  const viaThen = await window.SPSite.getMedia('streets').then((files) => files.length);
  expect(viaThen).toBe(2);
  expect(JSON.stringify(window.SPSite.getMedia('streets'))).toContain('a.jpg');
  sdk.restore();
});

test('an answer is refused while a slider on screen was never moved', async () => {
  const sdk = startSdk({ questions: [rating], media: lib });
  document.body.innerHTML = '<input type="range" id="r" min="1" max="7" value="4">';
  const refused = await window.SPSite.answer('safety', 4, { trial: 0 });
  expect(refused).toMatchObject({ ok: false, error: 'Please move the slider to give your rating.' });
  expect(sdk.sent.some((m) => m.type === 'answer')).toBe(false);
  expect(document.getElementById('sp-site-notice').textContent).toMatch(/move the slider/);
  document.getElementById('r').dispatchEvent(new Event('input', { bubbles: true }));
  window.SPSite.answer('safety', 4, { trial: 0 });
  expect(sdk.sent.filter((m) => m.type === 'answer')).toHaveLength(1);
  sdk.restore();
});

test('a round answered with { trial } and no shown records the library image on screen', () => {
  const sdk = startSdk({ questions: [rating], media: lib });
  document.body.innerHTML = '<img src="https://media.sp-survey.org/u/p/streets/b.jpg">';
  window.SPSite.answer('safety', 7, { trial: 1 });
  const sent = sdk.sent.find((m) => m.type === 'answer');
  expect(sent).toMatchObject({ name: 'safety', value: 7, trial: 1, shown: ['b.jpg'] });
  // What the page passes itself is kept.
  window.SPSite.answer('safety', 6, { trial: 0, shown: ['a.jpg'] });
  expect(sdk.sent.filter((m) => m.type === 'answer')[1].shown).toEqual(['a.jpg']);
  sdk.restore();
});

describe('what the page showed, made exact before it is sent', () => {
  const U = 'https://media.sp-survey.org/u/p';
  const pairs = {
    before: [{ url: `${U}/before/st01.jpg`, name: 'st01.jpg', type: 'image', folder: 'before' }, { url: `${U}/before/st02.jpg`, name: 'st02.jpg', type: 'image', folder: 'before' }],
    after: [{ url: `${U}/after/st01.jpg`, name: 'st01.jpg', type: 'image', folder: 'after' }, { url: `${U}/after/st02.jpg`, name: 'st02.jpg', type: 'image', folder: 'after' }],
  };
  const pair = { name: 'pair', kind: 'custom', type: 'custom' };
  const place = (id, left, top) => { document.getElementById(id).getBoundingClientRect = () => ({ left, top, width: 300, height: 200 }); };

  test('a name that sits in two folders is sent as the files on screen, with their places left to right', () => {
    const sdk = startSdk({ questions: [pair], media: pairs });
    // The "after" picture is on the left this time.
    document.body.innerHTML = `<img id="l" src="${U}/after/st02.jpg"><img id="r" src="${U}/before/st02.jpg">`;
    place('l', 0, 50); place('r', 400, 50);
    window.SPSite.answer('pair', { preferred: 'after' }, { key: 'st02', shown: ['st02.jpg', 'st02.jpg'] });
    const sent = sdk.sent.find((m) => m.type === 'answer');
    expect(sent.shown).toEqual([`${U}/before/st02.jpg`, `${U}/after/st02.jpg`]);
    expect(sent.screen).toEqual([1, 0]);
    sdk.restore();
  });

  test('only one of them on screen: that one is sent', () => {
    const sdk = startSdk({ questions: [pair], media: pairs });
    document.body.innerHTML = `<img id="l" src="${U}/after/st01.jpg">`;
    place('l', 0, 0);
    window.SPSite.answer('pair', 3, { key: 'x', shown: ['st01.jpg'] });
    const sent = sdk.sent.find((m) => m.type === 'answer');
    expect(sent.shown).toEqual([`${U}/after/st01.jpg`]);
    expect(sent.screen).toBeUndefined();
    sdk.restore();
  });

  test('names that are unique stay as the page gave them; rows come before columns in the order on screen', () => {
    const one = { streets: lib.streets.concat([{ url: 'https://media.sp-survey.org/u/p/streets/c.jpg', name: 'c.jpg', type: 'image' }]) };
    const sdk = startSdk({ questions: [pair], media: one });
    document.body.innerHTML = one.streets.map((m, i) => `<img id="i${i}" src="${m.url}">`).join('');
    place('i0', 400, 300); place('i1', 0, 0); place('i2', 400, 0);
    window.SPSite.answer('pair', { best: 'a.jpg' }, { key: 'r1', shown: ['a.jpg', 'b.jpg', 'c.jpg'] });
    const sent = sdk.sent.find((m) => m.type === 'answer');
    expect(sent.shown).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
    expect(sent.screen).toEqual([1, 2, 0]);
    sdk.restore();
  });

  test('complete({ screenedOut: true }) tells the platform the survey ends early', () => {
    const sdk = startSdk({ questions: [pair], media: pairs });
    window.SPSite.complete({ screenedOut: true });
    window.SPSite.complete();
    expect(sdk.sent.filter((m) => m.type === 'complete').map((m) => m.screenedOut)).toEqual([true, false]);
    sdk.restore();
  });
});
