/**
 * What a request gets from the build once nothing else in the Worker has answered it.
 *
 * The app is a single-page application: an address that matches no file gets the app's page, so
 * the router can show it. That is right for `/studio/…` and wrong for
 * `/static/js/146.03eb8ccb.chunk.js`. While a new version rolls out (a few seconds on every deploy)
 * a browser can ask for a script of the new version at a server that still has the old one. With
 * the asset layer's own single-page fallback it then got `index.html` with status 200 under the
 * cache rule of `/static/*` in `public/_headers` ("immutable" for a year), kept that HTML as the
 * script, and showed "Loading chunk 146 failed" on every later visit until the cache was cleared
 * (seen on production, 2026-12-18).
 *
 * So the fallback is done here (wrangler.jsonc: `not_found_handling: "none"`, which sends an
 * address that matches no file to the Worker): the router's addresses get the app's page, and a
 * build file that is not there is a 404 nobody stores, so the next request asks again and gets the
 * real file. Files that exist never come here: the asset layer serves them without the Worker.
 */

const BUILD_FILE = /^\/static\//;

export function missingBuildFileResponse() {
  return new Response('Not found', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** `assets`: the Workers Assets binding. Answers what the browser should get for `request`. */
export async function serveFromBuild(request, assets) {
  const url = new URL(request.url);
  const response = await assets.fetch(request);
  if (BUILD_FILE.test(url.pathname)) {
    // Not there: a 404 from the asset layer, or (should it ever answer the app's page again) HTML.
    const html = /text\/html/i.test(response.headers.get('content-type') || '');
    return response.status === 404 || html ? missingBuildFileResponse() : response;
  }
  if (response.status !== 404 || !['GET', 'HEAD'].includes(request.method)) return response;
  // One of the router's addresses: the app's page.
  return assets.fetch(new Request(new URL('/', url), { method: request.method, headers: request.headers }));
}
