/**
 * A question that takes ONE value, answered by the page with a list.
 *
 * "Pick the 3 parks you like most" declared as a plain `imagepicker` (one choice) while the page
 * collects three and sends `SPSite.answer('park_pick', selected.slice())`: the platform refuses the
 * answer ("Expected one of image_0, …"), the page shows the refusal and the participant cannot go on
 * (bench 2026-12-24, 2 of 10 pages asked for a pick of three). Only Studio's walk-through met it,
 * after the page was saved. Nothing here runs the page: the call is read from its own scripts.
 *
 * Cautious on purpose. Only a question of kind "choice", and only when what is sent is plainly a
 * list: a list written out (`[a, b]`), a copy of one (`x.slice()`), or a name that the page only
 * ever sets up as a list (`var picked = []`, `var values = picked.map(…)`, a chain on a copy such as
 * `picked.slice().sort(…).map(…)`, `Array.from(…)`). A name that is set up
 * as anything else anywhere in the page is left alone.
 */
import { answerKindOf, extractEmbeddedScheme, flatElements } from '../../src/lib/spSiteCore.js';
import { inlineScripts } from './pageScriptSyntax.mjs';

const CALL = /SPSite\s*\.\s*answer\(\s*(['"])([\w-]+)\1\s*,\s*([^,)]{0,80})/g;
const LIST_START = /^(\[|[\w$.]+\.(slice\(\)?$|map\(|filter\()|[\w$.]+\.slice\(\)\.(sort|map|filter|reverse|concat)\(|Array\.from\()/;

function setUpOnlyAsList(code, name) {
  const re = new RegExp(`\\b(?:var|let|const)\\s+${name.replace(/\$/g, '\\$')}\\s*=\\s*([^;\\n]{0,60})`, 'g');
  let seen = 0;
  let match;
  while ((match = re.exec(code))) {
    seen += 1;
    if (!LIST_START.test(match[1].trim())) return false;
  }
  return seen > 0;
}

/** Single-choice questions the page answers with a list: [{ name, type }]. */
export function listAnswersToOneChoice(html) {
  const scheme = extractEmbeddedScheme(html);
  if (!scheme || scheme.__invalid) return [];
  const one = new Map();
  flatElements(scheme.survey?.pages || scheme.pages || []).forEach(({ element }) => {
    if (element?.name && answerKindOf(element) === 'choice') one.set(element.name, element.type);
  });
  if (!one.size) return [];
  const code = inlineScripts(html).map((script) => String(script.code || '')).filter((text) => !/version:\s*'preview'/.test(text)).join('\n');
  const found = new Map();
  CALL.lastIndex = 0;
  let match;
  while ((match = CALL.exec(code))) {
    const name = match[2];
    const sent = match[3].trim();
    if (!one.has(name)) continue;
    const list = /^\[/.test(sent) || /^[\w$.]+\.slice\(\)?$/.test(sent) || (/^[A-Za-z_$][\w$]*$/.test(sent) && setUpOnlyAsList(code, sent));
    if (list) found.set(name, one.get(name));
  }
  return [...found].map(([name, type]) => ({ name, type }));
}

/** The same as problems for the page writer's repair round: [{ path, message }]. */
export function listAnswerProblems(html) {
  return listAnswersToOneChoice(html).map(({ name, type }) => ({
    path: 'index.html',
    message: `"${name}" is declared as "${type}", which takes ONE choice, but the page sends a list (SPSite.answer("${name}", [...])). The platform refuses that answer and the participant cannot go on. If the participant picks several, declare it so: ${/picker$/.test(type) ? `add "multiSelect": true to "${name}" (the answer is then the list of chosen values)` : 'use type "checkbox" with the same choices'}. If they pick one, send that one value.`,
  }));
}
