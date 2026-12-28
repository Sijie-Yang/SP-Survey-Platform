import { SP_SITE_FLOW_SOURCE } from './spSiteFlow.js';
import { buildExampleSite } from './spScheme.js';
import { SP_SITE_SDK_SOURCE } from './spSite.js';

// Runs the flow source the way both runtimes do: as a member of window.SPSite.
function makeSite({ platform = false, kept = null } = {}) {
  const calls = [];
  const win = {};
  // eslint-disable-next-line no-new-func
  win.SPSite = new Function('window', `return { ${SP_SITE_FLOW_SOURCE}
    screens: function (list, show) { window.__calls.push(['screens', list.map(function (x) { return x.id; })]); window.__open = show; },
    showing: function (id) { window.__calls.push(['showing', id]); },
    complete: function (o) { window.__calls.push(['complete', o || null]); return Promise.resolve(window.__completeReply || { ok: true }); }
  }; `)(win);
  win.__calls = calls;
  win.SPSite.platform = platform;
  const store = kept ? { 'sp-flow': kept } : {};
  win.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  win.__store = store;
  return { win, calls, site: win.SPSite };
}

describe('SPSite.flow', () => {
  it('uses no template literal or backslash (it is pasted into two runtimes)', () => {
    expect(SP_SITE_FLOW_SOURCE).not.toMatch(/[`\\]/);
  });

  it('draws a rounds entry whose only page is one step (no draw of its own) instead of dropping it', async () => {
    // qwen3.8-flash 2026-12-29: { id: 'ratings', rounds: 30, steps: [{ title, draw }] } was left out,
    // so next() after consent submitted with every rating unanswered.
    const { site, calls } = makeSite();
    const drawn = [];
    const flow = site.flow([
      { id: 'hello', title: 'Hello', draw: () => drawn.push('hello') },
      { id: 'rate', title: 'Rate', rounds: 2, steps: [{ title: 'Look and rate', draw: (round, f, step) => drawn.push(`rate${round}.${step}`) }] },
    ]);
    expect(calls[0]).toEqual(['screens', ['hello', 'rate']]);
    flow.start();
    flow.next();
    flow.next();
    expect(drawn).toEqual(['hello', 'rate0.0', 'rate1.0']);
    expect(flow.steps()).toBe(1);
    expect(calls.some((c) => c[0] === 'complete')).toBe(false);
    await expect(flow.next()).resolves.toEqual({ ok: true });
  });

  it('gives the contents, shows screens in order and submits after the last one', async () => {
    const { site, calls } = makeSite();
    const drawn = [];
    const flow = site.flow([
      { id: 'a', title: 'A', draw: () => drawn.push('a') },
      { id: 'b', title: 'B', draw: () => drawn.push('b') },
    ]);
    expect(calls[0]).toEqual(['screens', ['a', 'b']]);
    flow.start();
    expect(flow.current()).toBe('a');
    flow.next();
    expect(drawn).toEqual(['a', 'b']);
    await expect(flow.next()).resolves.toEqual({ ok: true });
    expect(calls.filter((c) => c[0] === 'showing').map((c) => c[1])).toEqual(['a', 'b']);
    expect(calls.filter((c) => c[0] === 'complete')).toHaveLength(1);
  });

  it('gives the contents each screen\'s rounds, opens one round for them, and tells again when a number changes', () => {
    const calls = [];
    const win = {};
    // eslint-disable-next-line no-new-func
    win.SPSite = new Function('window', `return { ${SP_SITE_FLOW_SOURCE}
      screens: function (list, show) { window.__calls.push(['screens', list.map(function (x) { return x.id + ':' + x.rounds; })]); window.__open = show; },
      showing: function (id, round) { window.__calls.push(['showing', id, round]); },
      complete: function () { return Promise.resolve({ ok: true }); }
    }; `)(win);
    win.__calls = calls;
    let photos = 0;
    const drawn = [];
    const flow = win.SPSite.flow([
      { id: 'intro', title: 'Intro', draw: () => drawn.push('intro') },
      { id: 'rate', title: 'Rate', rounds: () => photos, draw: (round) => drawn.push(`rate${round}`) },
    ]);
    expect(calls).toEqual([['screens', ['intro:1', 'rate:1']]]);
    photos = 4; // the images arrived after the flow was made
    flow.start();
    expect(calls.filter((c) => c[0] === 'screens')).toEqual([['screens', ['intro:1', 'rate:1']], ['screens', ['intro:1', 'rate:4']]]);
    win.__open('rate', 2);
    expect(drawn).toEqual(['intro', 'rate2']);
    expect(calls[calls.length - 1]).toEqual(['showing', 'rate', 2]);
    expect(flow.round()).toBe(2);
    win.__open('rate'); // no round asked for: stays on the round on show
    expect(drawn).toEqual(['intro', 'rate2', 'rate2']);
    win.__open('rate', 99); // past the end: the last round
    expect(flow.round()).toBe(3);
    win.__open('intro');
    win.__open('rate'); // coming from another screen: the first round
    expect(flow.round()).toBe(0);
    expect(calls.filter((c) => c[0] === 'screens')).toHaveLength(2);
  });

  it('hands back the platform refusal on the last screen, stays there, and can submit again', async () => {
    const { site, win, calls } = makeSite();
    win.__completeReply = { ok: false, error: 'Required questions are unanswered: q1' };
    const drawn = [];
    const flow = site.flow([
      { id: 'only', title: 'Only', draw: () => drawn.push('only') },
      { id: 'thanks', title: 'Thanks', end: true, draw: () => drawn.push('thanks') },
    ]);
    flow.start();
    const reply = await flow.next();
    expect(reply.ok).toBe(false);
    expect(flow.current()).toBe('only');
    expect(drawn).toEqual(['only']); // the thank-you screen is not shown for a refused submit
    win.__completeReply = { ok: true };
    await expect(flow.next()).resolves.toEqual({ ok: true });
    expect(drawn).toEqual(['only', 'thanks']);
    expect(calls.filter((c) => c[0] === 'complete')).toHaveLength(2);
  });

  it('keeps the rounds of a screen: next() goes round by round, then to the next screen', async () => {
    const { site } = makeSite();
    const drawn = [];
    const flow = site.flow([
      { id: 'pairs', title: 'Pairs', rounds: 3, draw: (round) => drawn.push(`pairs${round}`) },
      { id: 'after', title: 'After', rounds: () => 1, draw: (round) => drawn.push(`after${round}`) },
    ]);
    flow.start();
    expect(flow.rounds()).toBe(3);
    flow.next();
    flow.next();
    expect(flow.round()).toBe(2);
    flow.next();
    expect(drawn).toEqual(['pairs0', 'pairs1', 'pairs2', 'after0']);
    expect(flow.current()).toBe('after');
  });

  it('keeps the pages inside one round: next() goes step by step, then round by round, then to the next screen', async () => {
    const win = {};
    const calls = [];
    // eslint-disable-next-line no-new-func
    win.SPSite = new Function('window', `return { ${SP_SITE_FLOW_SOURCE}
      screens: function (list, show) { window.__calls.push(['screens', JSON.stringify(list)]); window.__open = show; },
      showing: function (id, round, step) { window.__calls.push(['showing', id + '/' + round + '/' + step]); },
      complete: function () { return Promise.resolve({ ok: true }); }
    }; `)(win);
    win.__calls = calls;
    win.SPSite.platform = true;
    const store = {};
    win.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
    const drawn = [];
    const list = () => [
      { id: 'hello', title: 'Hello', draw: () => drawn.push('hello') },
      {
        id: 'trial', title: 'Trial', rounds: 2,
        // A step without a draw of its own uses the entry's.
        draw: (round, flow, step) => drawn.push(`trial${round}.${step}(entry)`),
        steps: [
          { title: 'Look', draw: (round, flow, step) => drawn.push(`look${round}.${step}`) },
          { title: 'Rate', draw: (round) => drawn.push(`rate${round}`) },
          { title: 'Say why' },
        ],
      },
      { id: 'about', title: 'About you', steps: [{ title: 'Only one', draw: () => drawn.push('never') }], draw: () => drawn.push('about') },
    ];
    const flow = win.SPSite.flow(list());
    // The contents get the titles of the steps; one step alone is no step.
    expect(JSON.parse(calls[0][1])).toEqual([
      { id: 'hello', title: 'Hello', rounds: 1, steps: [] },
      { id: 'trial', title: 'Trial', rounds: 2, steps: ['Look', 'Rate', 'Say why'] },
      { id: 'about', title: 'About you', rounds: 1, steps: [] },
    ]);
    flow.start();
    for (let i = 0; i < 7; i += 1) flow.next();
    expect(drawn).toEqual(['hello', 'look0.0', 'rate0', 'trial0.2(entry)', 'look1.0', 'rate1', 'trial1.2(entry)', 'about']);
    expect(calls.filter((c) => c[0] === 'showing').map((c) => c[1]).slice(0, 5)).toEqual(['hello/0/0', 'trial/0/0', 'trial/0/1', 'trial/0/2', 'trial/1/0']);
    // The contents open one step of one round; a round alone opens its first step; the screen alone stays where it is.
    drawn.length = 0;
    win.__open('trial', 1, 2);
    expect([flow.round(), flow.step(), flow.steps()]).toEqual([1, 2, 3]);
    win.__open('trial', 0);
    expect([flow.round(), flow.step()]).toEqual([0, 0]);
    win.__open('trial', 1, 1);
    win.__open('trial');
    expect([flow.round(), flow.step()]).toEqual([1, 1]);
    expect(drawn).toEqual(['trial1.2(entry)', 'look0.0', 'rate1', 'rate1']);
    // A returning participant comes back to the step, not to the start of the round.
    flow.to('trial', 1, 1);
    expect(JSON.parse(store['sp-flow'])).toEqual({ id: 'trial', round: 1, step: 1 });
    drawn.length = 0;
    win.SPSite.flow(list()).start();
    expect(drawn).toEqual(['rate1']);
  });

  it('answers only about a submit: what a screen planned for after next() never runs over the next screen', async () => {
    const { site } = makeSite();
    let screen = '';
    const flow = site.flow([
      { id: 'scales', title: 'Scales', draw: () => { screen = 'scales'; } },
      { id: 'voice', title: 'Voice', draw: () => { screen = 'voice'; } },
    ]);
    flow.start();
    // The old last screen, left as it was when a screen was added after it.
    const after = (reply) => { if (reply.ok) screen = 'Submitting your answers…'; };
    flow.next().then(after);
    flow.to('scales').then(after);
    flow.to('voice').then(after);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen).toBe('voice');
    await flow.next().then(after); // the real last screen: now it is a submit, and the line runs
    expect(screen).toBe('Submitting your answers…');
  });

  it('submits before an end screen is shown, once, and never walks into one on the way', async () => {
    const { site, calls } = makeSite();
    const drawn = [];
    const flow = site.flow([
      { id: 'screen', title: 'Screening', draw: () => drawn.push('screen') },
      { id: 'out', title: 'Not eligible', end: true, screenedOut: true, draw: () => drawn.push('out') },
      { id: 'task', title: 'Task', draw: () => drawn.push('task') },
      { id: 'thanks', title: 'Thank you', end: true, draw: () => drawn.push('thanks') },
    ]);
    flow.start();
    flow.next(); // passes the not-eligible screen
    expect(flow.current()).toBe('task');
    expect(calls.some((c) => c[0] === 'complete')).toBe(false);
    const first = flow.next(); // after the last ordinary screen: submit, then the thank-you screen
    const second = flow.next(); // a double press
    await Promise.all([first, second]);
    expect(drawn).toEqual(['screen', 'task', 'thanks']);
    expect(calls.filter((c) => c[0] === 'complete')).toEqual([['complete', null]]);
    await flow.to('task'); // nothing moves once the answers are in
    expect(flow.current()).toBe('thanks');
  });

  it('ends early: to() an end screen marked screenedOut, or finish({ screenedOut })', async () => {
    const one = makeSite();
    const drawn = [];
    const list = () => [
      { id: 'screen', title: 'Screening', draw: () => drawn.push('screen') },
      { id: 'out', title: 'Not eligible', end: true, screenedOut: true, draw: () => drawn.push('out') },
      { id: 'thanks', title: 'Thank you', end: true, draw: () => drawn.push('thanks') },
    ];
    const flow = one.site.flow(list());
    flow.start();
    await flow.to('out');
    expect(one.calls.filter((c) => c[0] === 'complete')).toEqual([['complete', { screenedOut: true }]]);
    expect(drawn).toEqual(['screen', 'out']);
    const two = makeSite();
    const other = two.site.flow(list());
    other.start();
    await other.finish({ screenedOut: true });
    expect(two.calls.filter((c) => c[0] === 'complete')).toEqual([['complete', { screenedOut: true }]]);
    expect(other.current()).toBe('out');
    await other.to('screen'); // already submitted: nothing moves
    expect(other.current()).toBe('out');
  });

  it('gives a participant ONE last page: on the platform the end screen is not drawn, in a preview it is', async () => {
    const run = async (preview) => {
      const { site, win } = makeSite({ platform: true });
      win.SPSite.isPreview = () => preview;
      const drawn = [];
      const flow = site.flow([
        { id: 'a', title: 'A', draw: () => drawn.push('a') },
        { id: 'thanks', title: 'Thank you', end: true, draw: () => drawn.push('thanks') },
      ]);
      flow.start();
      await expect(flow.next()).resolves.toEqual({ ok: true });
      return drawn;
    };
    expect(await run(false)).toEqual(['a']); // the platform's completion page follows
    expect(await run(true)).toEqual(['a', 'thanks']);
  });

  it('opens a screen for the contents without submitting or saving the place', async () => {
    const { site, win, calls } = makeSite({ platform: true });
    const flow = site.flow([
      { id: 'a', title: 'A', draw: () => {} },
      { id: 'b', title: 'B', rounds: 4, draw: () => {} },
      { id: 'thanks', title: 'Thank you', end: true, draw: () => {} },
    ]);
    flow.start();
    flow.next();
    flow.next();
    expect(JSON.parse(win.__store['sp-flow'])).toEqual({ id: 'b', round: 1, step: 0 });
    win.__open('thanks');
    expect(flow.current()).toBe('thanks');
    expect(calls.some((c) => c[0] === 'complete')).toBe(false);
    win.__open('a');
    expect(JSON.parse(win.__store['sp-flow'])).toEqual({ id: 'b', round: 1, step: 0 });
    expect((await flow.to('nope')).ok).toBe(false);
  });

  it('continues where a returning participant stopped (platform only), else starts at the first screen', () => {
    const back = makeSite({ platform: true, kept: JSON.stringify({ id: 'b', round: 2 }) });
    const drawn = [];
    const list = () => [
      { id: 'a', title: 'A', draw: () => drawn.push('a') },
      { id: 'b', title: 'B', rounds: 4, draw: (round) => drawn.push(`b${round}`) },
    ];
    back.site.flow(list()).start();
    expect(drawn).toEqual(['b2']);
    const gone = makeSite({ platform: true, kept: JSON.stringify({ id: 'removed', round: 9 }) });
    gone.site.flow(list()).start();
    const alone = makeSite({ platform: false, kept: JSON.stringify({ id: 'b', round: 2 }) });
    alone.site.flow(list()).start();
    const own = makeSite({ platform: true, kept: JSON.stringify({ id: 'b', round: 2 }) });
    own.site.flow(list()).start('b', 1); // the page's own choice wins
    expect(drawn).toEqual(['b2', 'a', 'a', 'b1']);
  });

  it('is in the platform runtime, in the preview stand-in, and used by the example page', () => {
    expect(SP_SITE_SDK_SOURCE).toContain('flow: function (list)');
    const example = buildExampleSite();
    expect(example.match(/flow: function \(list\)/g)).toHaveLength(1);
    expect(example).toContain('SPSite.flow([');
    expect(example).not.toMatch(/thanks|Thank you/);
    expect(example).not.toMatch(/SPSite\.screens\(\[|function show\(n\)|var trial\b/);
  });
});
