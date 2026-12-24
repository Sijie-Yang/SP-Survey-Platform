import { SITE_SHIM_END, SITE_SHIM_START } from '../../../src/lib/spSiteCore.js';
import { checkGeneratedPage, renamedChoiceValues } from '../spSchemeGenerate.mjs';
import { importSpScheme } from '../spSchemeAgent.mjs';
import { loadOwned } from '../projectLifecycle.mjs';

/**
 * Retyping a piece of the page's text in place, without the AI.
 *
 * The researcher clicks words in Studio's preview and types what they should
 * say. The platform changes the page's code itself, and only when it is sure:
 *
 * - the old words stand in the code exactly once (as they are, or with &, <, >
 *   written as HTML entities), outside the platform's preview stand-in;
 * - they are not one bare word of letters and digits ("Start", "age"): such a
 *   word can also be a name or a stored value in the code, which must not be
 *   retyped; and where they start or end with a letter or digit, no letter,
 *   digit, _ or $ touches them there;
 * - no question stores other values afterwards (an option written as plain
 *   text is also what is stored: renaming it would cut it off from the answers
 *   already given);
 * - the new words hold nothing that means something to HTML or a script
 *   (< > & " ' ` \ and line breaks), so they are safe wherever the old words
 *   stood: in the markup, in a string of the script, in the survey JSON;
 * - the page passes the platform's check afterwards as well as it did before.
 *
 * Anything else is not changed here; Studio then keeps the request as a note
 * for the AI, which changes the page the usual way.
 */
const MAX_WORDS = 300;
const UNSAFE = /[<>&"'`\\\r\n]|\$\{/;
const WORD = /[A-Za-z0-9_$]/;
// A letter of any script: a name in a script may hold them too.
const LETTER = /[A-Za-z0-9_$\u0080-\uffff]/;
const BARE_WORD = /^[A-Za-z0-9_$.-]+$/;

function entities(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Where `piece` stands in the page, outside the platform's stand-in (at most `max` places).
function placesOutsideShim(page, piece, max = 3) {
  const shims = [];
  for (let start = page.indexOf(SITE_SHIM_START); start >= 0; start = page.indexOf(SITE_SHIM_START, start + 1)) {
    const end = page.indexOf(SITE_SHIM_END, start);
    if (end < 0) break;
    shims.push([start, end + SITE_SHIM_END.length]);
  }
  const places = [];
  for (let at = page.indexOf(piece); at >= 0 && places.length < max; at = page.indexOf(piece, at + piece.length)) {
    if (!shims.some(([from, to]) => at >= from && at < to)) places.push(at);
  }
  return places;
}

/**
 * The page with `original` replaced by `replacement`, or why not.
 * @returns {{ ok: true, html: string } | { ok: false, reason: 'empty'|'same'|'chars'|'code'|'notfound'|'many'|'inside' }}
 */
export function retypeOnce(html, original, replacement) {
  const from = String(original == null ? '' : original).trim();
  const to = String(replacement == null ? '' : replacement).trim();
  if (!from || !to || from.length > MAX_WORDS || to.length > MAX_WORDS) return { ok: false, reason: 'empty' };
  if (from === to) return { ok: false, reason: 'same' };
  if (UNSAFE.test(to)) return { ok: false, reason: 'chars' };
  if (BARE_WORD.test(from)) return { ok: false, reason: 'code' };
  const page = String(html || '');
  const found = [...new Set([from, entities(from)])]
    .map((form) => ({ form, places: placesOutsideShim(page, form) }))
    .filter((item) => item.places.length);
  const total = found.reduce((n, item) => n + item.places.length, 0);
  if (!total) return { ok: false, reason: 'notfound' };
  if (total > 1) return { ok: false, reason: 'many' };
  const { form, places: [at] } = found[0];
  const before = page[at - 1] || '';
  const after = page[at + form.length] || '';
  if ((LETTER.test(form[0]) && WORD.test(before)) || (LETTER.test(form[form.length - 1]) && WORD.test(after))) return { ok: false, reason: 'inside' };
  return { ok: true, html: page.slice(0, at) + to + page.slice(at + form.length) };
}

/** POST /api/agent/projects/:id/page-text: retype text of the study's draft page. */
export async function retypeStudyPageText(env, { accessToken, userId }, { projectId, original, replacement }, request, io = {}) {
  const load = io.loadOwned || loadOwned;
  const save = io.importSpScheme || importSpScheme;
  if (!projectId) throw Object.assign(new Error('projectId is required'), { status: 400 });
  const row = await load(env, { accessToken, userId, projectId });
  const site = (row?.survey_config_draft ?? row?.survey_config ?? {})?.spSite || null;
  const html0 = site?.html || '';
  if (!html0) return { success: true, changed: false, reason: 'nopage' };
  const made = retypeOnce(html0, original, replacement);
  if (!made.ok) return { success: true, changed: false, reason: made.reason };
  if (renamedChoiceValues(html0, made.html).length) return { success: true, changed: false, reason: 'value' };
  // No worse than before: a page that already had a problem is not held to more than it was.
  const was = new Set((checkGeneratedPage(html0).problems || []).map((p) => String(p?.message || p)));
  const fresh = (checkGeneratedPage(made.html).problems || []).map((p) => String(p?.message || p)).filter((message) => !was.has(message));
  if (fresh.length) return { success: true, changed: false, reason: 'check', problems: fresh.slice(0, 3) };
  const imported = await save(env, { accessToken, userId, writer: { tool: 'text-edit' } }, {
    projectId,
    html: made.html,
    expectedDraftUpdatedAt: row.draft_updated_at || undefined,
    // Whose page it is stays as it was: Studio lets the walk-through send an AI page back to the AI, never an uploaded one.
    ...(site?.writtenBy === 'assistant' ? { writtenBy: 'assistant' } : {}),
  }, request);
  if (!imported?.imported) return { success: true, changed: false, reason: 'save', problems: (imported?.summary?.problems || []).slice(0, 3).map((p) => String(p?.message || p)) };
  return { success: true, changed: true, draftUpdatedAt: imported.draftUpdatedAt || null };
}
