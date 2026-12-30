import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { walkBrief, walkFaultText } from './pageWalkReport.mjs';
import { MAX_WALK_HTML_BYTES, serverWalk, walkPageOnServer } from './pageWalkServer.mjs';

function fakeBrowser({ verdict = { verdict: 'passed', ms: 12 }, fail = null, hang = false } = {}) {
  const seen = { closed: 0, url: null, html: null, pool: null };
  const launch = async () => {
    if (fail === 'launch') throw new Error('429 browser time used up');
    return {
      newPage: async () => ({
        goto: async (url) => { seen.url = url; },
        waitForFunction: async () => { if (fail === 'load') throw new Error('Waiting failed: 30000ms exceeded'); },
        evaluate: async (_fn, html, pool) => { seen.html = html; seen.pool = pool; if (hang) return new Promise(() => {}); return verdict; },
      }),
      close: async () => { seen.closed += 1; },
    };
  };
  return { launch, seen };
}

describe('walkPageOnServer', () => {
  it('says so when there is no browser, and asks nothing of one', async () => {
    assert.deepEqual(await walkPageOnServer({ APP_URL: 'https://sp-survey.org' }, '<html></html>'), { ran: false, reason: 'no_browser', browserMs: 0 });
  });

  it('opens the site\'s own walk page, hands it the page and the files, and closes the browser', async () => {
    const { launch, seen } = fakeBrowser({ verdict: { verdict: 'broken', kind: 'mismatch', screen: 'Pick 3', error: 'Expected one of image_0', ms: 900 } });
    const out = await walkPageOnServer({ APP_URL: 'https://sp-survey.org/' }, '<html>page</html>', { launch, pool: [{ name: 'a.jpg' }] });
    assert.equal(seen.url, 'https://sp-survey.org/walk-runner');
    assert.equal(seen.html, '<html>page</html>');
    assert.deepEqual(seen.pool, [{ name: 'a.jpg' }]);
    assert.equal(seen.closed, 1);
    assert.equal(out.ran, true);
    assert.equal(out.verdict, 'broken');
    assert.equal(out.kind, 'mismatch');
    assert.equal(typeof out.browserMs, 'number');
  });

  it('uses the address it is given (a preview deploy walks with its own build)', async () => {
    const { launch, seen } = fakeBrowser();
    await walkPageOnServer({ APP_URL: 'https://sp-survey.org' }, '<html></html>', { launch, origin: 'https://pr-1.example.workers.dev' });
    assert.equal(seen.url, 'https://pr-1.example.workers.dev/walk-runner');
  });

  it('never throws: a browser that cannot start, a walk page that does not load, a walk that hangs', async () => {
    const a = fakeBrowser({ fail: 'launch' });
    assert.deepEqual((({ ran, reason }) => ({ ran, reason }))(await walkPageOnServer({}, '<html></html>', { launch: a.launch, origin: 'https://x.test' })), { ran: false, reason: 'browser_failed' });
    const b = fakeBrowser({ fail: 'load' });
    const outB = await walkPageOnServer({}, '<html></html>', { launch: b.launch, origin: 'https://x.test' });
    assert.equal(outB.reason, 'browser_failed');
    assert.equal(b.seen.closed, 1);
    const c = fakeBrowser({ hang: true });
    const outC = await walkPageOnServer({}, '<html></html>', { launch: c.launch, origin: 'https://x.test', budgetMs: 30 });
    assert.equal(outC.reason, 'timeout');
    assert.equal(c.seen.closed, 1);
  });

  it('leaves a page over the size limit and an answer with no verdict alone', async () => {
    const { launch, seen } = fakeBrowser({ verdict: {} });
    assert.equal((await walkPageOnServer({}, 'x'.repeat(MAX_WALK_HTML_BYTES + 1), { launch, origin: 'https://x.test' })).reason, 'page_too_large');
    assert.equal(seen.url, null);
    assert.equal((await walkPageOnServer({}, '<html></html>', { launch, origin: 'https://x.test' })).reason, 'browser_failed');
  });
});

describe('the walk as the writer, the bench and the MCP import take it', () => {
  it('is null without a browser binding, so nothing changes there', () => {
    assert.equal(serverWalk({}), null);
    assert.equal(serverWalk(null), null);
  });

  it('walks at the app\'s own address', async () => {
    const { launch, seen } = fakeBrowser();
    const walk = serverWalk({ BROWSER: {}, APP_URL: 'https://sp-survey.org' }, { launch });
    const out = await walk('<html></html>');
    assert.equal(seen.url, 'https://sp-survey.org/walk-runner');
    assert.equal(out.ran, true);
  });

  it('says where a proven fault is, in one sentence', () => {
    assert.equal(
      walkFaultText({ kind: 'blank', screen: 'Rate', position: 3, total: 5 }),
      'The platform opened the page in a real browser and went through it like a participant on the screen "Rate" (screen 3 of 5): the page put a picture on screen with no file address (an empty frame).',
    );
    assert.deepEqual(walkBrief({ ran: true, verdict: 'passed', kind: '', questions: null, extra: 1, ms: 5 }), { ran: true, verdict: 'passed', ms: 5 });
  });
});
