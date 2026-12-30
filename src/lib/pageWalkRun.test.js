import { runPageWalk, walkVerdictOf } from './pageWalkRun';
import { buildExampleSite } from './spScheme';

// jsdom has no TextEncoder; browsers do.
if (typeof global.TextEncoder === 'undefined') {
  const util = require('util');
  global.TextEncoder = util.TextEncoder;
  global.TextDecoder = util.TextDecoder;
}

describe('walkVerdictOf', () => {
  it('passes a walk that reached the end', () => {
    expect(walkVerdictOf({ ran: true, finished: true })).toEqual({ verdict: 'passed' });
  });

  it('calls a stop that proves a page fault broken, with where and why', () => {
    expect(walkVerdictOf({ ran: true, finished: false, stuck: { kind: 'mismatch', screen: 'Pick 3', position: 2, total: 4, error: 'park_pick: Expected one of image_0' } }))
      .toEqual({ verdict: 'broken', kind: 'mismatch', screen: 'Pick 3', position: 2, total: 4, error: 'park_pick: Expected one of image_0' });
    expect(walkVerdictOf({ ran: true, finished: false, stuck: { kind: 'unshown', questions: ['safety'], screen: '' } }).verdict).toBe('broken');
  });

  it('calls a stop that only says the walk found no way forward unsure', () => {
    expect(walkVerdictOf({ ran: true, finished: false, stuck: { kind: 'stays', screen: 'Record your voice' } }).verdict).toBe('unsure');
    expect(walkVerdictOf({ ran: true, finished: false, stuck: null })).toEqual({ verdict: 'unsure', kind: 'halt', screen: '' });
  });

  it('does not pass a walk that reached the end by going past a screen (bench 2026-12-30: pick 3 of 12)', () => {
    expect(walkVerdictOf({ ran: true, finished: true, neverRecorded: ['park_top3'] })).toEqual({ verdict: 'unsure', kind: 'passed_over', neverRecorded: ['park_top3'] });
  });

  it('says when nothing was walked', () => {
    expect(walkVerdictOf({ ran: false, reason: 'needs files' })).toEqual({ verdict: 'not_walked', reason: 'needs files' });
    expect(walkVerdictOf(null).verdict).toBe('not_walked');
  });
});

describe('runPageWalk', () => {
  it('reads and checks the page, then hands the study to the walk', async () => {
    const walk = jest.fn(async () => ({ ran: true, finished: true }));
    const out = await runPageWalk(buildExampleSite(), { walk, pool: [{ name: 'a.jpg' }] });
    expect(out.verdict).toBe('passed');
    expect(typeof out.ms).toBe('number');
    expect(walk.mock.calls[0][0].spSite.html).toContain('sp-scheme');
    expect(walk.mock.calls[0][1]).toEqual([{ name: 'a.jpg' }]);
  });

  it('does not walk a page with no SP-Scheme block, and never throws', async () => {
    const walk = jest.fn();
    expect((await runPageWalk('<html><body>hello</body></html>', { walk })).verdict).toBe('not_walked');
    expect(walk).not.toHaveBeenCalled();
    const failing = async () => { throw new Error('frame gone'); };
    expect(await runPageWalk(buildExampleSite(), { walk: failing })).toMatchObject({ verdict: 'not_walked', reason: 'walk failed', error: 'frame gone' });
  });
});
