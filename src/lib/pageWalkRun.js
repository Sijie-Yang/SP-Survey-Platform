/**
 * One walk of a study page, as a plain verdict: what the server's walk (worker-lib/agent/pageWalkServer.mjs)
 * asks of a real browser. The page is read, checked and walked with the same code as Studio's
 * walk-through (walkStudyPage), with the files given (none: the walk's stand-in pictures).
 *
 * verdict:
 *   'passed'      the page can be finished and nothing certain is wrong
 *   'broken'      a fault of the page itself (a participant meets the same): `kind`, `screen`, `error`
 *   'unsure'      the walk found no way forward, or reached the end only by going past a screen it could
 *                 not work (kind 'passed_over': `neverRecorded` names the questions no walk recorded);
 *                 that proves nothing about the page
 *   'not_walked'  nothing to walk (no SP-Scheme block, import errors, needs the researcher's files)
 */
import { applySpSchemePackage, readSpSchemeUpload, validateSpSchemePackage } from './spScheme';
import { walkStudyPage, WALK_DEAD_KINDS } from './spSiteWalk';

const clip = (text, max = 300) => String(text == null ? '' : text).slice(0, max);

/** The verdict of a walkStudyPage result. */
export function walkVerdictOf(found) {
  if (!found || !found.ran) return { verdict: 'not_walked', reason: clip(found?.reason || 'not walked', 80) };
  const stuck = found.stuck || null;
  const base = {
    ...(found.neverRecorded?.length ? { neverRecorded: found.neverRecorded.slice(0, 20) } : {}),
    ...(found.scriptErrors?.length ? { scriptErrors: found.scriptErrors.slice(0, 3).map((e) => clip(e)) } : {}),
    ...(found.screenedOut ? { screenedOut: true } : {}),
  };
  if (found.finished && base.neverRecorded) return { verdict: 'unsure', kind: 'passed_over', ...base };
  if (found.finished) return { verdict: 'passed', ...base };
  const where = {
    kind: stuck?.kind || 'halt',
    screen: clip(stuck?.screen, 120),
    ...(stuck?.position ? { position: stuck.position, total: stuck.total } : {}),
    ...(stuck?.error ? { error: clip(stuck.error) } : {}),
    ...(stuck?.questions?.length ? { questions: stuck.questions.slice(0, 10) } : {}),
    ...(stuck?.rounds ? { rounds: stuck.rounds } : {}),
  };
  return { verdict: WALK_DEAD_KINDS.has(where.kind) ? 'broken' : 'unsure', ...where, ...base };
}

/**
 * @param {string} html the page (index.html with its SP-Scheme block)
 * @param {{ pool?: Array, walk?: Function }} [options] pool: the study's media files, as Studio passes them
 */
export async function runPageWalk(html, { pool = [], walk = walkStudyPage } = {}) {
  const started = Date.now();
  const done = (out) => ({ ...out, ms: Date.now() - started });
  let upload;
  try {
    upload = readSpSchemeUpload(new TextEncoder().encode(String(html || '')));
  } catch (error) {
    return done({ verdict: 'not_walked', reason: 'unreadable', error: clip(error?.message) });
  }
  if (!upload?.pkg) return done({ verdict: 'not_walked', reason: 'no SP-Scheme block' });
  const report = validateSpSchemePackage(upload.pkg, { siteHtml: upload.siteHtml });
  if ((report.errors || []).length) {
    return done({ verdict: 'not_walked', reason: 'import errors', importErrors: report.errors.slice(0, 3).map((e) => clip(e?.message || e)) });
  }
  try {
    return done(walkVerdictOf(await walk(applySpSchemePackage(report), pool)));
  } catch (error) {
    return done({ verdict: 'not_walked', reason: 'walk failed', error: clip(error?.message) });
  }
}
