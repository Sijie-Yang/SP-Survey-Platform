import { SP_SITE_SDK_SOURCE } from './spSite';
import { balancedSlice, pageBalancesItself, siteBalanceBoot } from './balancedDraw';
import { hashSeed } from './shuffle';

// The SDK runs inside the participant page; here it runs in jsdom with a boot block.
function startSdk(boot) {
  delete window.SPSite;
  window.__SP_SITE_BOOT__ = { questions: [], survey: { language: 'en' }, answers: {}, media: {}, ...boot };
  const sent = [];
  const realPost = window.parent.postMessage;
  window.parent.postMessage = (msg) => { sent.push(msg); };
  new Function(SP_SITE_SDK_SOURCE)(); // eslint-disable-line no-new-func
  return {
    sent,
    restore() {
      window.parent.postMessage = realPost;
      delete window.__SP_SITE_BOOT__;
    },
  };
}

const files = (n) => Array.from({ length: n }, (_, i) => ({ url: `https://media.sp-survey.org/u/p/images/img${String(i).padStart(3, '0')}.jpg`, name: `img${String(i).padStart(3, '0')}.jpg`, type: 'image' }));

function forParticipant(n, boot, fn) {
  const sdk = startSdk({ ...boot, survey: { language: 'en', balance: { n, seed: 'proj_x' }, ...(boot.survey || {}) } });
  try { return fn(window.SPSite); } finally { sdk.restore(); }
}

describe('SPSite.draw is balanced across participants', () => {
  test('the page copy of the scheme picks exactly what balancedDraw.js picks', () => {
    for (const [size, per] of [[66, 6], [12, 5], [7, 3], [412, 25], [5, 5]]) {
      for (let k = 0; k < 40; k += 1) {
        const seed = hashSeed('proj_x', 'draw', 'list:' + size);
        const items = Array.from({ length: size }, (_, i) => i);
        const got = forParticipant(k, {}, (sp) => sp.draw(items, per)).slice().sort((a, b) => a - b);
        const want = per >= size ? items : balancedSlice(size, per, k, seed).slice().sort((a, b) => a - b);
        expect(got).toEqual(want);
      }
    }
  });

  test('66 pairs, 6 each: after 480 participants every pair was shown 43 or 44 times', () => {
    const pairs = Array.from({ length: 66 }, (_, i) => `P${String(i + 1).padStart(3, '0')}`);
    const count = new Map();
    for (let k = 0; k < 480; k += 1) {
      const got = forParticipant(k, {}, (sp) => sp.draw(pairs, 6, { key: 'pairs' }));
      expect(new Set(got).size).toBe(6);
      got.forEach((p) => count.set(p, (count.get(p) || 0) + 1));
    }
    expect(count.size).toBe(66);
    expect(Math.min(...count.values())).toBeGreaterThanOrEqual(43);
    expect(Math.max(...count.values())).toBeLessThanOrEqual(44);
  });

  test('a folder: every file drawn equally often, none twice for one person', () => {
    const media = { images: files(30) };
    const count = new Map();
    for (let k = 0; k < 60; k += 1) {
      forParticipant(k, { media }, (sp) => {
        const a = sp.draw('images', 8);
        expect(new Set(a.map((f) => f.name)).size).toBe(8);
        a.forEach((f) => count.set(f.name, (count.get(f.name) || 0) + 1));
      });
    }
    // 60 × 8 = 480 draws over 30 files: 16 each.
    expect(count.size).toBe(30);
    expect([...count.values()].every((v) => v === 16)).toBe(true);
  });

  test('a draw per round (the same call again) gives other files each time, balanced over participants', () => {
    const media = { images: files(40) };
    const count = new Map();
    for (let k = 0; k < 40; k += 1) {
      forParticipant(k, { media }, (sp) => {
        const mine = [];
        for (let round = 0; round < 5; round += 1) mine.push(...sp.draw('images', 2).map((f) => f.name));
        // 5 rounds of 2: ten different files for one person.
        expect(new Set(mine).size).toBe(10);
        mine.forEach((name) => count.set(name, (count.get(name) || 0) + 1));
      });
    }
    // 400 draws over 40 files: 10 each when perfectly even; pure random spreads about 4 to 17.
    expect(count.size).toBe(40);
    expect(Math.min(...count.values())).toBeGreaterThanOrEqual(7);
    expect(Math.max(...count.values())).toBeLessThanOrEqual(13);
  });

  test('a reload gives the participant the same files in the same calls', () => {
    const media = { images: files(40) };
    const run = () => forParticipant(7, { media }, (sp) => [sp.draw('images', 3), sp.draw('images', 3)].map((d) => d.map((f) => f.name)));
    expect(run()).toEqual(run());
  });

  test('more rounds than the folder holds: starts over instead of running dry', () => {
    forParticipant(2, { media: { images: files(5) } }, (sp) => {
      for (let round = 0; round < 6; round += 1) expect(new Set(sp.draw('images', 2).map((f) => f.name)).size).toBe(2);
    });
  });

  test('the folder order the library comes in does not change who gets what', () => {
    const a = forParticipant(3, { media: { images: files(20) } }, (sp) => sp.draw('images', 5).map((f) => f.name).sort());
    const b = forParticipant(3, { media: { images: files(20).reverse() } }, (sp) => sp.draw('images', 5).map((f) => f.name).sort());
    expect(b).toEqual(a);
  });

  test('without a number (preview, walk-through) it still draws without repeats; without a count, all files', () => {
    const sdk = startSdk({ media: { images: files(10) } });
    try {
      const some = window.SPSite.draw('images', 4);
      expect(new Set(some.map((f) => f.name)).size).toBe(4);
      expect(window.SPSite.draw('images').length).toBe(10);
      expect(window.SPSite.draw('images', 50).length).toBe(10);
      expect(window.SPSite.draw('images', 0)).toEqual([]);
    } finally { sdk.restore(); }
  });
});

describe('SPSite.assign gives groups and conditions in turn', () => {
  test('17 groups: after 170 participants each group has 10', () => {
    const groups = Array.from({ length: 17 }, (_, i) => String(i + 1).padStart(2, '0'));
    const count = new Map();
    for (let k = 0; k < 170; k += 1) {
      const g = forParticipant(k, {}, (sp) => sp.assign('assigned_group', groups));
      count.set(g, (count.get(g) || 0) + 1);
    }
    expect(count.size).toBe(17);
    expect([...count.values()].every((v) => v === 10)).toBe(true);
  });

  test('any run of participants is balanced, not just full rounds', () => {
    const count = new Map();
    for (let k = 0; k < 29; k += 1) {
      const c = forParticipant(k, {}, (sp) => sp.assign('condition', ['A', 'B', 'C']));
      count.set(c, (count.get(c) || 0) + 1);
    }
    expect(Math.max(...count.values()) - Math.min(...count.values())).toBeLessThanOrEqual(1);
  });

  test('a participant who comes back keeps their group, and the question of that name is answered', () => {
    const questions = [{ name: 'assigned_group', type: 'radiogroup', choices: [{ value: '01' }, { value: '02' }, { value: '03' }] }];
    const sdk = startSdk({ questions, answers: { assigned_group: '02' }, survey: { language: 'en', balance: { n: 0, seed: 's' } } });
    try {
      expect(window.SPSite.assign('assigned_group', ['01', '02', '03'])).toBe('02');
    } finally { sdk.restore(); }
    const fresh = startSdk({ questions, survey: { language: 'en', balance: { n: 0, seed: 's' } } });
    try {
      const g = window.SPSite.assign('assigned_group', ['01', '02', '03']);
      expect(['01', '02', '03']).toContain(g);
      expect(window.SPSite.assign('assigned_group', ['01', '02', '03'])).toBe(g);
      const answered = fresh.sent.filter((m) => m && m.type === 'answer' && m.name === 'assigned_group');
      expect(answered.length).toBe(1);
      expect(answered[0].value).toBe(g);
    } finally { fresh.restore(); }
  });

  test('the researcher\'s own way wins: shares in turn, or an independent pick', () => {
    const count = new Map();
    for (let k = 0; k < 100; k += 1) {
      const c = forParticipant(k, {}, (sp) => sp.assign('arm', ['A', 'B'], { weights: [7, 3] }));
      count.set(c, (count.get(c) || 0) + 1);
    }
    expect(count.get('A')).toBe(70);
    expect(count.get('B')).toBe(30);
    // { random: true }: an independent pick, so not the balanced sequence.
    const picks = Array.from({ length: 60 }, (_, k) => forParticipant(k, {}, (sp) => sp.assign('arm', ['A', 'B', 'C'], { random: true })));
    picks.forEach((p) => expect(['A', 'B', 'C']).toContain(p));
    const drawn = forParticipant(0, { media: { images: files(10) } }, (sp) => sp.draw('images', 4, { random: true }));
    expect(new Set(drawn.map((f) => f.name)).size).toBe(4);
    expect(forParticipant(0, {}, (sp) => sp.assign('arm', ['A', 'B'], { weights: [0, 0] }))).toBeNull();
  });

  test('an empty list gives null', () => {
    expect(forParticipant(0, {}, (sp) => sp.assign('x', []))).toBeNull();
  });
});

describe('the host side', () => {
  test('a page that draws or assigns itself needs a participant number', () => {
    expect(pageBalancesItself('<script>SPSite.draw("images", 5)</script>')).toBe(true);
    expect(pageBalancesItself('<script>var g = SPSite.assign("group", G)</script>')).toBe(true);
    expect(pageBalancesItself('<script>var order = SPSite.shuffle(names)</script>')).toBe(true);
    expect(pageBalancesItself('<script>SPSite.getMedia("images")</script>')).toBe(false);
    expect(pageBalancesItself('')).toBe(false);
  });

  test('the page is told the number and the study seed only', () => {
    expect(siteBalanceBoot({ n: 4, claim: 'server', claim_id: 'c', seed: 'proj_1' })).toEqual({ n: 4, seed: 'proj_1' });
    expect(siteBalanceBoot(null)).toBeNull();
    expect(siteBalanceBoot({ n: -1 })).toBeNull();
  });
});

describe('SPSite.shuffle keeps its order after a refresh', () => {
  const names = Array.from({ length: 20 }, (_, i) => `s${i}`);
  test('the same participant gets the same orders again, call by call', () => {
    const first = forParticipant(7, {}, (sp) => [sp.shuffle(names), sp.shuffle(names)]);
    const again = forParticipant(7, {}, (sp) => [sp.shuffle(names), sp.shuffle(names)]);
    expect(again).toEqual(first);
    expect(first[0]).not.toEqual(first[1]);
    expect(first[0].slice().sort()).toEqual(names.slice().sort());
  });
  test('other participants get other orders, every position filled evenly over many', () => {
    const firstPlace = new Map();
    const orders = new Set();
    for (let k = 0; k < 400; k += 1) {
      const o = forParticipant(k, {}, (sp) => sp.shuffle(names));
      orders.add(o.join(','));
      firstPlace.set(o[0], (firstPlace.get(o[0]) || 0) + 1);
    }
    expect(orders.size).toBeGreaterThan(390);
    expect(firstPlace.size).toBe(20);
    expect(Math.max(...firstPlace.values())).toBeLessThan(45);
  });
  test('the list given is not changed', () => {
    const list = names.slice();
    forParticipant(1, {}, (sp) => sp.shuffle(list));
    expect(list).toEqual(names);
  });
});
