/**
 * The server's walk of a study page: a real browser (Cloudflare Browser Rendering, binding BROWSER)
 * opens the site's own /walk-runner page and runs the same walk-through as Studio (src/lib/pageWalkRun.js),
 * so "the page was read and looks right" becomes "a participant can get through it".
 *
 * Page scripts cannot run inside a Worker (no eval), which is why a browser is needed. The walk never
 * decides alone: when there is no browser, it cannot start, or it takes too long, the answer is
 * `ran: false` with a reason, and the caller goes on as it did before there was a walk.
 *
 *   { ran: true,  verdict: 'passed' | 'broken' | 'unsure' | 'not_walked', kind?, screen?, error?, …, ms, browserMs }
 *   { ran: false, reason: 'no_browser' | 'page_too_large' | 'browser_failed' | 'timeout', error?, browserMs }
 */

export const WALK_RUNNER_PATH = '/walk-runner';
export const MAX_WALK_HTML_BYTES = 2 * 1024 * 1024;
/** The walk itself gives up after about a minute; this is the whole budget, the browser's start included. */
export const WALK_BUDGET_MS = 90 * 1000;

const clip = (text, max = 300) => String(text == null ? '' : text).slice(0, max);

async function cloudflareLaunch(env) {
  const { default: puppeteer } = await import('@cloudflare/puppeteer');
  return puppeteer.launch(env.BROWSER);
}

function within(promise, ms) {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('The walk took too long.'), { code: 'timeout' })), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/**
 * @param {object} env the Worker's env (BROWSER binding, APP_URL)
 * @param {string} html the page
 * @param {{ origin?: string, pool?: Array, launch?: Function, budgetMs?: number, now?: Function }} [options]
 *   origin: where /walk-runner is served (default env.APP_URL); launch: (env) => browser, for tests.
 */
export async function walkPageOnServer(env, html, { origin = null, pool = [], launch = null, budgetMs = WALK_BUDGET_MS, now = Date.now } = {}) {
  const started = now();
  const took = () => now() - started;
  const text = String(html || '');
  if (!launch && !env?.BROWSER) return { ran: false, reason: 'no_browser', browserMs: 0 };
  if (new TextEncoder().encode(text).length > MAX_WALK_HTML_BYTES) return { ran: false, reason: 'page_too_large', browserMs: 0 };
  const base = String(origin || env?.APP_URL || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base)) return { ran: false, reason: 'no_browser', error: 'No address for the walk page.', browserMs: 0 };
  let browser = null;
  try {
    const result = await within((async () => {
      browser = await (launch || cloudflareLaunch)(env);
      const page = await browser.newPage();
      await page.goto(`${base}${WALK_RUNNER_PATH}`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction('typeof window.__spWalk === "function"', { timeout: 30000 });
      return page.evaluate((source, files) => window.__spWalk(source, { pool: files }), text, pool);
    })(), budgetMs);
    if (!result || typeof result !== 'object' || !result.verdict) return { ran: false, reason: 'browser_failed', error: 'The walk gave no verdict.', browserMs: took() };
    return { ran: true, ...result, browserMs: took() };
  } catch (error) {
    return { ran: false, reason: error?.code === 'timeout' ? 'timeout' : 'browser_failed', error: clip(error?.message), browserMs: took() };
  } finally {
    // A browser left open keeps counting browser time.
    if (browser) { try { await browser.close(); } catch { /* already gone */ } }
  }
}

/**
 * The walk as the page writer, the model bench and the MCP import take it: (html) => verdict.
 * null without a browser binding, so those run exactly as they did before.
 */
export function serverWalk(env, options = {}) {
  if (!env?.BROWSER) return null;
  // A researcher is waiting for the page: a walk that has not answered in 30 seconds is given up (the page is saved as before).
  return (html) => walkPageOnServer(env, html, { origin: env.APP_URL || null, budgetMs: 30000, ...options });
}
