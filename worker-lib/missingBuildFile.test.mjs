import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { serveFromBuild } from './missingBuildFile.mjs';

const IMMUTABLE = 'public, max-age=31536000, immutable';
const answer = (body, type, status = 200, cache = IMMUTABLE) => new Response(body, {
  status,
  headers: { 'content-type': type, 'cache-control': cache },
});

/** The asset layer with `not_found_handling: "none"`: a file, or a 404. */
function buildWith(files) {
  const asked = [];
  return {
    asked,
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      asked.push(`${request.method} ${pathname}`);
      const file = files[pathname];
      return file ? answer(file.body, file.type, 200, file.cache || IMMUTABLE) : new Response(null, { status: 404 });
    },
  };
}

const FILES = {
  '/': { body: '<!doctype html><div id="root"></div>', type: 'text/html; charset=utf-8', cache: 'public, max-age=0, must-revalidate' },
  '/static/js/main.4f68692f.js': { body: 'console.log(1)', type: 'text/javascript; charset=utf-8' },
};
const get = (path, init = {}) => new Request(`https://sp-survey.org${path}`, init);

describe('what a request gets from the build', () => {
  it('a build file that is not there is a 404 nobody stores, not the app\'s page kept for a year as that file', async () => {
    const build = buildWith(FILES);
    for (const path of ['/static/js/146.03eb8ccb.chunk.js', '/static/css/main.abc.css', '/static/media/logo.123.png']) {
      const out = await serveFromBuild(get(path), build);
      assert.equal(out.status, 404, path);
      assert.equal(out.headers.get('cache-control'), 'no-store');
      assert.doesNotMatch(out.headers.get('content-type'), /html/);
    }
    // The app's page was never read for them.
    assert.ok(!build.asked.includes('GET /'));
  });

  it('should the asset layer answer the app\'s page for a build file, that is a 404 too', async () => {
    const spa = { fetch: async () => answer('<!doctype html>', 'TEXT/HTML') };
    const out = await serveFromBuild(get('/static/js/146.03eb8ccb.chunk.js'), spa);
    assert.equal(out.status, 404);
    assert.equal(out.headers.get('cache-control'), 'no-store');
  });

  it('a build file that exists goes through as it is', async () => {
    const out = await serveFromBuild(get('/static/js/main.4f68692f.js'), buildWith(FILES));
    assert.equal(out.status, 200);
    assert.equal(out.headers.get('cache-control'), IMMUTABLE);
    assert.equal(await out.text(), 'console.log(1)');
    const notChanged = { fetch: async () => new Response(null, { status: 304 }) };
    assert.equal((await serveFromBuild(get('/static/js/main.4f68692f.js'), notChanged)).status, 304);
  });

  it('the router\'s addresses get the app\'s page', async () => {
    for (const path of ['/studio/proj_1', '/admin?project=p1', '/templates', '/oauth/mcp', '/statics', '/s/abc']) {
      const build = buildWith(FILES);
      const out = await serveFromBuild(get(path, { headers: { 'accept-language': 'zh' } }), build);
      assert.equal(out.status, 200, path);
      assert.match(out.headers.get('content-type'), /text\/html/);
      assert.doesNotMatch(out.headers.get('cache-control'), /immutable/);
      assert.match(await out.text(), /id="root"/);
      assert.equal(build.asked[build.asked.length - 1], 'GET /');
    }
    // HEAD asks for the page the same way; the home page itself is a file.
    const build = buildWith(FILES);
    assert.equal((await serveFromBuild(get('/studio', { method: 'HEAD' }), build)).status, 200);
    assert.equal(build.asked[build.asked.length - 1], 'HEAD /');
    assert.equal((await serveFromBuild(get('/'), buildWith(FILES))).status, 200);
  });

  it('anything but reading a page is not answered with the app\'s page', async () => {
    const build = buildWith(FILES);
    const out = await serveFromBuild(get('/nothing-here', { method: 'POST', body: 'x' }), build);
    assert.equal(out.status, 404);
    assert.deepEqual(build.asked, ['POST /nothing-here']);
  });

  it('the Worker is the one asked for an address that matches no file', () => {
    // Checked with `wrangler dev`: with "single-page-application" the asset layer answers a missing
    // /static file itself (index.html, status 200, "immutable") and the Worker is never asked.
    const config = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
    assert.match(config, /"not_found_handling"\s*:\s*"none"/);
    assert.doesNotMatch(config, /"not_found_handling"\s*:\s*"single-page-application"/);
    const worker = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
    assert.match(worker, /return serveFromBuild\(request, assets\);/);
  });
});
