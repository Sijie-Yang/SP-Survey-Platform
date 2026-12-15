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
