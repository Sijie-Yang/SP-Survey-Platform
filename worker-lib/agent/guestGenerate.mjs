/**
 * Homepage "try without an account": a visitor who is not signed in describes
 * a study and the built-in AI writes the first version of its SP-Scheme page,
 * then they can ask it for changes (`currentHtml` = the page they see).
 *
 * Same page writer as the Assistant (writeSpSchemePage: Studio's import check
 * plus repair rounds), on the shared free model (the first route of 平台管理 →
 * 免费模型), with an empty media library (the preview shows the platform's
 * sample pictures). Nothing is saved: the page goes back to the browser, which
 * shows it and, after sign-in, imports it into the new account's Studio with
 * the same check every upload gets.
 *
 * Limits, counted on the server before the model is called (supabase/guest_ai_trial.sql):
 * GUEST_TRIES_PER_VISITOR per visitor (hashed IP + day) and GUEST_TRIES_PER_DAY in all.
 */

import { writeSpSchemePage } from './spSchemeGenerate.mjs';
import { loadActiveSubsidy, normalizeSubsidyRoutes } from './subsidy.mjs';
import { benchRoute } from './modelBench.mjs';
import { loadSampleLibrary } from './sampleLibrary.mjs';
import { supabaseRest } from '../supabaseUserClient.mjs';

export const GUEST_TRIES_PER_VISITOR = 5;
export const GUEST_TRIES_PER_DAY = 200;
export const GUEST_MAX_PAGE_CHARS = 200000;
export const GUEST_MAX_REQUEST_CHARS = 4000;

function fail(message, status, code) {
  return Object.assign(new Error(message), { status, code });
}

/** The visitor's key for today: a hash of IP and day, never the address itself. */
export async function visitorHash(ip, day, salt = '') {
  const data = new TextEncoder().encode(`${salt}|${day}|${String(ip || 'unknown').trim()}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

export function requestIp(request) {
  const ip = request.headers.get('cf-connecting-ip')
    || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim()
    || 'unknown';
  return visitorAddress(ip);
}

/**
 * The part of the address that stays the same for one visitor: an IPv6
 * device changes the last 64 bits often (privacy addresses), so only the
 * first 64 bits (its network) are kept. IPv4 addresses are kept as they are.
 */
export function visitorAddress(ip) {
  const text = String(ip || '').trim().toLowerCase();
  if (!text.includes(':')) return text || 'unknown';
  const [head, tail = ''] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const full = text.includes('::')
    ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
    : left;
  return `${full.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

/** Count one try; throws 429 when the visitor or the day has none left, 503 when the counter is missing. */
export async function claimGuestTry(env, ipHash, { rest = supabaseRest } = {}) {
  let result;
  try {
    result = await rest(env, {
      path: '/rest/v1/rpc/claim_guest_ai',
      method: 'POST',
      serviceRole: true,
      body: { p_ip_hash: ipHash, p_per_visitor: GUEST_TRIES_PER_VISITOR, p_per_day: GUEST_TRIES_PER_DAY },
    });
  } catch {
    // No counter (SQL not run, database down): no free tries rather than unlimited ones.
    throw fail('Trying without an account is not available right now. Sign up (free) to use the AI.', 503, 'GUEST_TRIAL_UNAVAILABLE');
  }
  if (!result?.allowed) {
    throw fail(
      result?.reason === 'day'
        ? 'Today\'s free tries without an account are used up. Sign up (free) to keep going.'
        : `You have used today's ${GUEST_TRIES_PER_VISITOR} free tries without an account. Sign up (free) to keep going.`,
      429,
      result?.reason === 'day' ? 'GUEST_DAY_LIMIT' : 'GUEST_VISITOR_LIMIT',
    );
  }
  return result;
}

/** The free model's first route, with its key; throws 503 when no free model is shared. */
export async function guestRoute(env, { loadSubsidy = loadActiveSubsidy, resolveRoute = benchRoute } = {}) {
  const subsidy = await loadSubsidy(env).catch(() => null);
  const first = subsidy ? normalizeSubsidyRoutes(subsidy.allowed_routes)[0] : null;
  if (!first) throw fail('The free AI model is not available right now. Sign up to use your own model.', 503, 'SUBSIDY_UNAVAILABLE');
  try {
    const route = await resolveRoute(env, subsidy.donor_user_id, first.provider, first.model);
    return {
      ...route,
      meter: { env, guest: true, source: 'subsidy', keyOwnerId: subsidy.donor_user_id, feature: 'guest-page', projectId: 'guest' },
    };
  } catch {
    throw fail('The free AI model is not available right now. Sign up to use your own model.', 503, 'SUBSIDY_UNAVAILABLE');
  }
}

/**
 * One more for today's count of how tries end (supabase/guest_ai_stats.sql):
 * 'ok' or 'failed' with the seconds the visitor waited, 'save_click' when they
 * press Save / sign up. Numbers only. Never throws and never holds up the reply
 * for long: a missing counter just means nothing is counted.
 */
export async function noteGuestOutcome(env, field, seconds = 0, { rest = supabaseRest } = {}) {
  try {
    await rest(env, {
      path: '/rest/v1/rpc/bump_guest_ai_day',
      method: 'POST',
      serviceRole: true,
      body: { p_field: field, p_seconds: Math.max(0, Math.min(3600, Math.round(Number(seconds) || 0))) },
    });
  } catch {
    // Not counted.
  }
}

/** POST /api/agent/sp-scheme/guest-event { event: 'save_click' } → { success: true }. */
export async function handleGuestEvent(env, body, deps = {}) {
  if (body?.event === 'save_click') await (deps.note || noteGuestOutcome)(env, 'save_click');
  return { success: true };
}

/**
 * POST /api/agent/sp-scheme/guest-generate { request, currentHtml? } → { html, reply, check }.
 * With currentHtml the request is a change to that page; every call counts as one try.
 * deps let tests replace the counter, the route, the model and the sample library.
 */
export async function handleGuestGenerate(env, request, body, deps = {}) {
  const text = String(body?.request || '').trim();
  if (!text) throw fail('Describe the study first.', 400, 'BAD_REQUEST');
  if (text.length > GUEST_MAX_REQUEST_CHARS) {
    throw fail(`The description is too long for a try without an account (over ${GUEST_MAX_REQUEST_CHARS} characters). Sign up to paste a longer survey.`, 400, 'BAD_REQUEST');
  }
  const currentHtml = typeof body?.currentHtml === 'string' ? body.currentHtml : '';
  if (currentHtml.length > GUEST_MAX_PAGE_CHARS) throw fail('The page is too large to change here. Sign up to keep changing it.', 400, 'BAD_REQUEST');
  // The model must be there before a try is counted.
  const route = await (deps.guestRoute || guestRoute)(env);
  const day = new Date().toISOString().slice(0, 10);
  const salt = env.GUEST_TRIAL_SALT || env.SUPABASE_SERVICE_ROLE_KEY || '';
  const ipHash = await visitorHash(requestIp(request), day, salt);
  const claimed = await (deps.claim || claimGuestTry)(env, ipHash);
  const chat = deps.chat || (await import('./runtime/providers.mjs')).chatCompletions;
  const note = deps.note || noteGuestOutcome;
  const startedAt = Date.now();
  const waited = () => (Date.now() - startedAt) / 1000;
  let written;
  try {
    written = await writeSpSchemePage({
      chat,
      route,
      request: text,
      currentHtml,
      mediaLibrary: [],
      sampleLibrary: await (deps.loadSampleLibrary || loadSampleLibrary)(env),
    });
  } catch (error) {
    await note(env, 'failed', waited());
    throw error;
  }
  await note(env, written.passed ? 'ok' : 'failed', waited());
  const triesLeft = Math.max(0, GUEST_TRIES_PER_VISITOR - (Number(claimed?.used) || GUEST_TRIES_PER_VISITOR));
  if (!written.passed) {
    throw Object.assign(fail('The AI did not manage to write a working page this time. Try describing the study a little differently.', 422, 'GUEST_PAGE_FAILED'), {
      details: { triesLeft },
    });
  }
  return {
    success: true,
    html: written.html,
    reply: written.reply || '',
    triesLeft,
    check: {
      title: written.check.title,
      questionCount: written.check.questionCount,
      imagePlan: written.check.imagePlan,
      awaitsUpload: written.check.awaitsUpload,
      emptyFolders: written.check.emptyFolders,
      exampleFiles: written.check.exampleFiles,
    },
  };
}
