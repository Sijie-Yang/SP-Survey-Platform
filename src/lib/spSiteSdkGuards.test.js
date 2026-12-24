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
  // What this SDK listens to goes again with it: one document serves every test here, and an SDK left
  // listening (with answers of its test never replied to) would take part in the presses of the next.
  const listening = [];
  [document, window].forEach((target) => {
    const add = target.addEventListener;
    target.addEventListener = function (...args) { listening.push([target, args]); return add.apply(target, args); };
    listening.push([target, null, add]);
  });
  new Function(SP_SITE_SDK_SOURCE)(); // eslint-disable-line no-new-func
  listening.filter((entry) => !entry[1]).forEach(([target, , add]) => { target.addEventListener = add; });
  return {
    sent,
    restore() {
      window.parent.postMessage = realPost; Element.prototype.getClientRects = rects; delete window.__SP_SITE_BOOT__;
      listening.filter((entry) => entry[1]).forEach(([target, args]) => target.removeEventListener(...args));
    },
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

test('getMedia() with no folder: every folder by name, and usable as one list of all files', () => {
  const two = { ...lib, parks: [{ url: 'https://media.sp-survey.org/u/p/parks/c.jpg', name: 'c.jpg', type: 'image' }], __page_files__: [{ url: 'x', name: 'logo.png', type: 'image' }] };
  const sdk = startSdk({ questions: [rating], media: two });
  const all = window.SPSite.getMedia();
  expect(Object.keys(all)).toEqual(['streets', 'parks', '__page_files__']);
  expect(all.parks.map((m) => m.name)).toEqual(['c.jpg']);
  // As an AI-written page used it: (pool || []).filter(...), pool.length.
  expect((all || []).filter((f) => f.type === 'image').map((f) => f.name)).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
  expect(all.length).toBe(3);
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

test('several sliders on a screen, each recorded as it is moved: the slider in hand is taken', async () => {
  const comfort = { ...rating, name: 'comfort' };
  const sdk = startSdk({ questions: [rating, comfort], media: lib });
  document.body.innerHTML = '<div id="box"><input type="range" id="a" min="1" max="7" value="4"><input type="range" id="b" min="1" max="7" value="4"></div><button id="next">Next</button>';
  const results = [];
  // The page's own listener, as AI-written pages do it: record inside the slider's input event.
  document.getElementById('box').addEventListener('input', (e) => { results.push(window.SPSite.answer(e.target.id === 'a' ? 'safety' : 'comfort', Number(e.target.value), { trial: 0 })); });
  document.getElementById('a').dispatchEvent(new Event('input', { bubbles: true }));
  // Slider b has not been moved yet, and the answer for slider a is taken all the same.
  expect(sdk.sent.filter((m) => m.type === 'answer').map((m) => m.name)).toEqual(['safety']);
  expect(sdk.sent.some((m) => m.type === 'refused')).toBe(false);
  // Once that event is over, the rule is the old one: an answer sent from a button while b is untouched is refused,
  // and the host is told which question it was.
  document.getElementById('next').dispatchEvent(new Event('click', { bubbles: true }));
  const late = await window.SPSite.answer('comfort', 4, { trial: 0 });
  expect(late).toMatchObject({ ok: false, error: 'Please move the slider to give your rating.' });
  expect(sdk.sent.filter((m) => m.type === 'refused')).toEqual([expect.objectContaining({ name: 'comfort', message: 'Please move the slider to give your rating.' })]);
  // Without a press in between as well: the slider's event has been through the page's listeners.
  const after = await window.SPSite.answer('comfort', 4, { trial: 0 });
  expect(after.ok).toBe(false);
  document.getElementById('b').dispatchEvent(new Event('input', { bubbles: true }));
  expect(sdk.sent.filter((m) => m.type === 'answer').map((m) => m.name)).toEqual(['safety', 'comfort']);
  sdk.restore();
});

test('a page that records every slider of the screen when one is moved: the ones not moved are still refused', () => {
  const comfort = { ...rating, name: 'comfort' };
  const sdk = startSdk({ questions: [rating, comfort], media: lib });
  document.body.innerHTML = '<div id="box"><input type="range" id="a" min="1" max="7" value="4"><input type="range" id="b" min="1" max="7" value="4"></div>';
  document.getElementById('box').addEventListener('input', () => {
    window.SPSite.answer('safety', Number(document.getElementById('a').value), { trial: 0 });
    window.SPSite.answer('comfort', Number(document.getElementById('b').value), { trial: 0 });
  });
  const a = document.getElementById('a');
  a.value = '6';
  a.dispatchEvent(new Event('input', { bubbles: true }));
  // Slider a was moved to 6 and its answer is 6: taken. Slider b still stands at its starting point 4: refused.
  expect(sdk.sent.filter((m) => m.type === 'answer').map((m) => [m.name, m.value])).toEqual([['safety', 6]]);
  expect(sdk.sent.filter((m) => m.type === 'refused').map((m) => m.name)).toEqual(['comfort']);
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

describe('answers about pictures the page never read', () => {
  const pic = (n) => ({ url: `https://media.sp-survey.org/u/p/streets/${n}.jpg`, name: `${n}.jpg`, type: 'image' });
  const scale = (name, from) => ({ name, kind: 'rating', type: 'imagerating', rateMin: 1, rateMax: 7, trialCount: 2, trials: [{ media: [pic(from)] }, { media: [pic(from + 1)] }] });
  const answersSent = (sdk) => sdk.sent.filter((m) => m.type === 'answer').map((m) => [m.name, m.trial, m.unseen === true]);

  test('three scales under one picture, each with a draw of its own: only the scale whose picture was read is clean', () => {
    const sdk = startSdk({ questions: [scale('crowding', 1), scale('comfort', 3), scale('character', 5)] });
    // As a page does it: the first question's picture on screen, every scale recorded under it.
    const qs = ['crowding', 'comfort', 'character'].map((n) => window.SPSite.getQuestion(n));
    document.body.innerHTML = `<img src="${qs[0].trials[0].media[0].url}">`;
    qs.forEach((q) => window.SPSite.answer(q.name, 4, { trial: 0 }));
    expect(answersSent(sdk)).toEqual([['crowding', 0, false], ['comfort', 0, true], ['character', 0, true]]);
    sdk.restore();
  });

  test('read once is read: by round, from the list of all questions, or from what onReady is given', () => {
    const sdk = startSdk({ questions: [scale('crowding', 1), scale('comfort', 3), scale('character', 5)] });
    // Round 0 of comfort read, round 1 not.
    expect(window.SPSite.getQuestion('comfort').trials[0].media[0].name).toBe('3.jpg');
    window.SPSite.answer('comfort', 4, { trial: 0 });
    window.SPSite.answer('comfort', 4, { trial: 1 });
    // A page that copies everything first (JSON) has read every picture.
    let given = null;
    window.SPSite.onReady((ctx) => { given = ctx.questions; });
    expect(JSON.parse(JSON.stringify(given)).find((q) => q.name === 'character').trials[1].media[0].name).toBe('6.jpg');
    window.SPSite.answer('character', 2, { trial: 1 });
    expect(answersSent(sdk)).toEqual([['comfort', 0, false], ['comfort', 1, true], ['character', 1, false]]);
    // The same object every time, and what the page writes on it stays.
    expect(window.SPSite.getQuestion('comfort')).toBe(window.SPSite.getQuestions()[1]);
    window.SPSite.getQuestion('comfort').trials[1].media = [];
    expect(window.SPSite.getQuestion('comfort').trials[1].media).toEqual([]);
    sdk.restore();
  });

  test('nothing is said for a page that names what it showed, for questions with no picture, or for picture choices read from the choices', () => {
    const duel = { name: 'duel', kind: 'choice', type: 'imagepicker', trialCount: 2, trials: [1, 3].map((n) => ({ media: [pic(n), pic(n + 1)], choices: [{ value: 'image_0', text: 'A', imageLink: pic(n).url }, { value: 'image_1', text: 'B', imageLink: pic(n + 1).url }] })) };
    const single = { name: 'one', kind: 'rating', type: 'imagerating', rateMin: 1, rateMax: 5, media: [pic(9)] };
    const sdk = startSdk({ questions: [scale('comfort', 3), rating, duel, single], media: lib });
    window.SPSite.answer('comfort', { rating: 4 }, { key: 'a.jpg', shown: ['a.jpg'] });
    window.SPSite.answer('safety', 4, { trial: 0 });
    expect(window.SPSite.getQuestion('duel').trials[0].choices[1].imageLink).toMatch(/2\.jpg$/);
    window.SPSite.answer('duel', 'image_1', { trial: 0 });
    window.SPSite.answer('duel', 'image_1', { trial: 1 });
    window.SPSite.answer('one', 3);
    expect(window.SPSite.getQuestion('one').media[0].name).toBe('9.jpg');
    window.SPSite.answer('one', 3);
    expect(sdk.sent.filter((m) => m.type === 'answer').map((m) => [m.name, m.unseen === true])).toEqual([
      ['comfort', false], ['safety', false], ['duel', false], ['duel', true], ['one', true], ['one', false],
    ]);
    sdk.restore();
  });
});

describe('a forward button pressed again while its answers are being saved', () => {
  // The button is let go one turn after the last reply (the page's own "then" runs first).
  const tick = () => new Promise((resolve) => { setTimeout(() => setTimeout(resolve, 0), 0); });
  const reply = (msg, ok = true) => window.dispatchEvent(new MessageEvent('message', { source: window.parent, data: { source: 'sp-site-host', type: 'result', requestId: msg.requestId, name: msg.name, stored: msg.value, result: ok ? { ok: true } : { ok: false, error: 'no' } } }));
  // The page as AI-written pages do it: Next switches itself off, saves, and goes on; a tap on a rating switches Next on again.
  function page() {
    document.body.innerHTML = '<button id="opt">4</button><button id="next">Next</button>';
    const next = document.getElementById('next');
    const state = { saves: 0, moved: 0 };
    document.getElementById('opt').onclick = () => { next.disabled = false; };
    next.onclick = () => {
      next.disabled = true;
      state.saves += 1;
      window.SPSite.answer('safety', 4, { trial: 0 }).then((r) => { if (r.ok) state.moved += 1; else next.disabled = false; });
    };
    return { next, opt: document.getElementById('opt'), state };
  }

  test('the second press does nothing until the first is saved', async () => {
    const sdk = startSdk({ questions: [rating], media: lib });
    const { next, opt, state } = page();
    next.click();
    await tick();
    opt.click();
    expect(next.disabled).toBe(false);
    next.click();
    expect(state.saves).toBe(1);
    reply(sdk.sent.filter((m) => m.type === 'answer')[0]);
    await tick();
    expect(state.moved).toBe(1);
    // Saved: the button is the page's again.
    opt.click();
    next.click();
    expect(state.saves).toBe(2);
    sdk.restore();
  });

  test('a save that failed gives the button back for another try', async () => {
    const sdk = startSdk({ questions: [rating], media: lib });
    const { next, state } = page();
    next.click();
    await tick();
    reply(sdk.sent.filter((m) => m.type === 'answer')[0], false);
    await tick();
    expect(next.disabled).toBe(false);
    next.click();
    expect(state.saves).toBe(2);
    sdk.restore();
  });

  test('a button the page leaves on (a stepper that records every press) is never held', async () => {
    const sdk = startSdk({ questions: [rating], media: lib });
    document.body.innerHTML = '<button id="plus">+</button>';
    let presses = 0;
    document.getElementById('plus').onclick = () => { presses += 1; window.SPSite.answer('safety', presses, { trial: 0 }); };
    document.getElementById('plus').click();
    await tick();
    document.getElementById('plus').click();
    expect(presses).toBe(2);
    sdk.restore();
  });
});
