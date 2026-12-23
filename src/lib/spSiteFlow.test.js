import { SP_SITE_FLOW_SOURCE } from './spSiteFlow.js';
import { buildExampleSite } from './spScheme.js';
import { SP_SITE_SDK_SOURCE } from './spSite.js';

// Runs the flow source the way both runtimes do: as a member of window.SPSite.
function makeSite() {
  const calls = [];
  const win = {};
  // eslint-disable-next-line no-new-func
  win.SPSite = new Function('window', `return { ${SP_SITE_FLOW_SOURCE}
    screens: function (list, show) { window.__calls.push(['screens', list.map(function (x) { return x.id; })]); window.__open = show; },
    showing: function (id) { window.__calls.push(['showing', id]); },
    complete: function (o) { window.__calls.push(['complete', o || null]); return Promise.resolve(window.__completeReply || { ok: true }); }
  }; `)(win);
  win.__calls = calls;
  return { win, calls, site: win.SPSite };
}

describe('SPSite.flow', () => {
  it('uses no template literal or backslash (it is pasted into two runtimes)', () => {
    expect(SP_SITE_FLOW_SOURCE).not.toMatch(/[`\\]/);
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
    await expect(flow.next()).resolves.toEqual({ ok: true, moved: true });
    expect(drawn).toEqual(['a', 'b']);
    await expect(flow.next()).resolves.toEqual({ ok: true });
    expect(calls.filter((c) => c[0] === 'showing').map((c) => c[1])).toEqual(['a', 'b']);
    expect(calls.filter((c) => c[0] === 'complete')).toHaveLength(1);
  });

  it('hands back the platform refusal on the last screen and stays there', async () => {
    const { site, win } = makeSite();
    win.__completeReply = { ok: false, error: 'Required questions are unanswered: q1' };
    const flow = site.flow([{ id: 'only', title: 'Only', draw: () => {} }]);
    flow.start('only');
    const reply = await flow.next();
    expect(reply.ok).toBe(false);
    expect(flow.current()).toBe('only');
  });

  it('branches with to(id), ends early with finish, resets on a change of screen but not at start', async () => {
    const { site, win, calls } = makeSite();
    const resets = [];
    const flow = site.flow([
      { id: 'a', title: 'A', draw: () => {} },
      { id: 'b', title: 'B', draw: () => {} },
      { id: 'c', title: 'C', draw: () => {} },
    ], { reset: (id) => resets.push(id) });
    flow.start('b');
    expect(resets).toEqual([]);
    await flow.to('c');
    expect((await flow.to('nope')).ok).toBe(false);
    expect(flow.current()).toBe('c');
    win.__open('a'); // the preview's contents opens a screen
    expect(flow.current()).toBe('a');
    expect(resets).toEqual(['c', 'a']);
    await flow.finish({ screenedOut: true });
    expect(calls[calls.length - 1]).toEqual(['complete', { screenedOut: true }]);
  });

  it('is in the platform runtime, in the preview stand-in, and used by the example page', () => {
    expect(SP_SITE_SDK_SOURCE).toContain('flow: function (list, options)');
    const example = buildExampleSite();
    expect(example.match(/flow: function \(list, options\)/g)).toHaveLength(1);
    expect(example).toContain('SPSite.flow([');
    expect(example).not.toMatch(/SPSite\.screens\(\[|function show\(n\)/);
  });
});
