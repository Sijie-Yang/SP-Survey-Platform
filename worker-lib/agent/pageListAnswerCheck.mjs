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

const ONE_VALUE = { number: 'a number', rating: 'a number on its scale', boolean: 'true or false', text: 'a text', choice: 'ONE of its choices' };

// A one-choice answer may be a choice object: the platform reads its value, text or name.
const CHOICE_OBJECT = /[{,]\s*['"]?(value|text|name)['"]?\s*[:,}]/;

function setUpOnlyAsObject(code, name, kind, at) {
  const re = new RegExp(`\\b(?:var|let|const)\\s+${name.replace(/\$/g, '\\$')}\\s*=\\s*([^;\\n]{0,60})`, 'g');
  if (kind === 'choice') {
    // A short name such as `value` is set up in many places: take the set-up just before the call,
    // and only when it is a whole object with no choice value in it.
    let last = null;
    let match;
    while ((match = re.exec(code)) && match.index < at) last = match[1].trim();
    return Boolean(last && /^\{/.test(last) && /\}/.test(last) && !CHOICE_OBJECT.test(last));
  }
  let seen = 0;
  let match;
  while ((match = re.exec(code))) {
    seen += 1;
    if (!/^\{/.test(match[1].trim())) return false;
  }
  return seen > 0;
}

/**
 * A question that takes ONE plain value (number, rating, yes/no, text) answered with an object.
 *
 * Bench 2026-12-29 (qwen3.8-flash, "增加音频数据"): `SPSite.answer('audio_rating', { value: rating, played: true }, …)`
 * on a 1–7 rating: the platform refuses it ("Expected a number from 1 to 7") and the participant
 * cannot go on; a text question would even store "[object Object]". Only an object written out
 * (`{ … }`) or a name the page only ever sets up as one is taken. A rating with its own
 * rateValues is left alone (it reads `.value` of an object).
 *
 * One-choice questions too, when the object carries no value/text/name (the platform reads those):
 * bench 2026-12-30 (deepseek-v4.1-flash, "pick 3 of 12 parks"): a plain imagepicker answered with
 * `var value = { order: order.slice() }` → "Expected one of image_0, …", participant stuck.
 */
export function objectAnswersToOneValue(html) {
  const scheme = extractEmbeddedScheme(html);
  if (!scheme || scheme.__invalid) return [];
  const one = new Map();
  flatElements(scheme.survey?.pages || scheme.pages || []).forEach(({ element }) => {
    const kind = element?.name ? answerKindOf(element) : '';
    if (ONE_VALUE[kind] && !(kind === 'rating' && Array.isArray(element.rateValues) && element.rateValues.length)) one.set(element.name, { type: element.type, kind });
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
    const { kind } = one.get(name);
    const literal = /^\{/.test(sent) && (kind !== 'choice' || (/\}/.test(sent) && !CHOICE_OBJECT.test(sent)));
    if (literal || (/^[A-Za-z_$][\w$]*$/.test(sent) && setUpOnlyAsObject(code, sent, kind, match.index))) found.set(name, one.get(name));
  }
  return [...found].map(([name, { type, kind }]) => ({ name, type, kind }));
}

/**
 * A required question the page only reads and never answers.
 *
 * Bench 2027-01-01 (deepseek-v4.1-flash, "rate 30 street images on four scales"): the page declared
 * `rate_scene` (imagerating, required) to get each round's picture, read it with
 * `var q = SPSite.getQuestion('rate_scene')`, and recorded only the four scales. After the 30th image
 * SPSite.complete() was refused ("required questions are unanswered: rate_scene") and every participant
 * was stuck (checked on a real link: 0 of 3 fills saved). The walk-repair round did not put it right.
 *
 * Cautious on purpose: only a required question whose name is written in the scripts solely as
 * `var x = SPSite.getQuestion('name')` (with `x` then used only for its fields: never `x.name`, never
 * handed to a function) or `SPSite.getQuestion('name').field`. A name written anywhere else, or not at all, may be answered through a
 * variable and is left alone.
 */
export function requiredNeverAnswered(html) {
  const scheme = extractEmbeddedScheme(html);
  if (!scheme || scheme.__invalid) return [];
  const required = new Map();
  flatElements(scheme.survey?.pages || scheme.pages || []).forEach(({ element }) => {
    if (element?.name && element.isRequired === true && /^[\w-]+$/.test(element.name)) required.set(element.name, element.type);
  });
  if (!required.size) return [];
  const code = inlineScripts(html).map((script) => String(script.code || '')).filter((text) => !/version:\s*'preview'/.test(text)).join('\n');
  const found = [];
  required.forEach((type, name) => {
    const literal = new RegExp(`(['"\`])${name}\\1`, 'g');
    const uses = code.match(literal)?.length || 0;
    if (!uses) return;
    const reads = [...code.matchAll(new RegExp(`\\b(?:var|let|const)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*SPSite\\s*\\.\\s*getQuestion\\(\\s*(['"])${name}\\2\\s*\\)\\s*[;\\n]`, 'g'))];
    // `SPSite.getQuestion('name').trialCount`: a field read in place (not its name).
    const fieldReads = [...code.matchAll(new RegExp(`SPSite\\s*\\.\\s*getQuestion\\(\\s*(['"])${name}\\1\\s*\\)\\s*\\.\\s*(\\w+)`, 'g'))].filter((m) => m[2] !== 'name');
    if (reads.length + fieldReads.length !== uses) return;
    const handedOn = reads.some(([, v]) => {
      const x = v.replace(/\$/g, '\\$');
      return new RegExp(`\\b${x}\\s*\\.\\s*name\\b`).test(code)
        || new RegExp(`[(,]\\s*${x}\\s*[,)]`).test(code)
        || new RegExp(`[=:]\\s*${x}\\s*[;,}\\n]`).test(code)
        || new RegExp(`\\breturn\\s+${x}\\b`).test(code);
    });
    if (!handedOn) found.push({ name, type });
  });
  return found;
}

/** The same as problems for the page writer's repair round (lists to one choice, objects to one value): [{ path, message }]. */
export function listAnswerProblems(html) {
  return [...listAnswersToOneChoice(html).map(({ name, type }) => ({
    path: 'index.html',
    message: `"${name}" is declared as "${type}", which takes ONE choice, but the page sends a list (SPSite.answer("${name}", [...])). The platform refuses that answer and the participant cannot go on. If the participant picks several, declare it so: ${/picker$/.test(type) ? `add "multiSelect": true to "${name}" (the answer is then the list of chosen values)` : 'use type "checkbox" with the same choices'}. If they pick one, send that one value.`,
  })), ...objectAnswersToOneValue(html).map(({ name, type, kind }) => ({
    path: 'index.html',
    message: kind === 'choice'
      ? `"${name}" is declared as "${type}", which takes ONE of its choices, but the page sends an object (SPSite.answer("${name}", { ... })) with no choice value in it. The platform refuses that answer and the participant cannot go on. Send the chosen choice's value (e.g. "image_3"). If the participant picks or orders several, declare it so: ${/picker$/.test(type) ? `"multiSelect": true (the answer is the list of chosen values), or type "imageranking" with "maxSelectedChoices" for a top N in order` : 'type "checkbox" (a list), or "ranking" for an order'}.`
      : `"${name}" is declared as "${type}", which takes ${ONE_VALUE[kind]}, but the page sends an object (SPSite.answer("${name}", { ... })). The platform refuses that answer and the participant cannot go on. Send the value itself (e.g. SPSite.answer("${name}", rating, { trial, key, shown })); keep anything else the page wants to record in its own question (type "custom").`,
  })), ...requiredNeverAnswered(html).map(({ name, type }) => ({
    path: 'index.html',
    message: `"${name}" ("${type}") is required, but the page only reads it (SPSite.getQuestion("${name}")) and never records it with SPSite.answer("${name}", ...). At the end SPSite.complete() is refused ("required questions are unanswered: ${name}") and every participant is stuck. Either record its answer on its screen (e.g. SPSite.answer("${name}", value, { trial: round })), or, if the page uses it only to get its pictures, set "isRequired": false on "${name}".`,
  }))];
}
