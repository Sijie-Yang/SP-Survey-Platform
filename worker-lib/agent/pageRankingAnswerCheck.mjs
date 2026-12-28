/**
 * "Pick the N best and order them" written wrong by the page writer, read from the page's own scripts.
 *
 * The platform supports a top-N ranking: a ranking question (`ranking`, `imageranking`, `mediaranking`)
 * declared with `maxSelectedChoices: N`, answered with ONE array of exactly N values, best first. The
 * model has missed that in two ways, each of which the platform refuses so the participant cannot go
 * on, and until now only Studio's walk-through met them after the page was saved:
 *   1. the question is declared without `maxSelectedChoices` (so every item has to be ranked: "Rank all
 *      12 items") while the page lets the participant pick N and sends those (bench 2026-12-25);
 *   2. each place is sent as its own answer, `SPSite.answer(name, v, { key: 'rank_' + (i + 1) })`,
 *      instead of one array ("Expected an array", bench 2026-12-27).
 *
 * Cautious on purpose, like the one-choice list check. 1 needs the list the page sends to be compared
 * with a plain number below the number of items (`chosen.length !== 3`, `picked.length < 3`) and no
 * other number; 2 needs a `key` in the answer's options and a value that is plainly not a list.
 */
import { answerKindOf, extractEmbeddedScheme, flatElements } from '../../src/lib/spSiteCore.js';
import { inlineScripts } from './pageScriptSyntax.mjs';

const CALL = /SPSite\s*\.\s*answer\(\s*(['"])([\w-]+)\1\s*,\s*([^,)]{0,80})/g;
const LIST_START = /^(\[|[\w$.]+\.(slice|map|filter|concat)\(|Array\.from\()/;
const escape = (name) => name.replace(/\$/g, '\\$');

function declarations(code, name) {
  const re = new RegExp(`\\b(?:var|let|const)\\s+${escape(name)}\\s*=\\s*([^;\\n]{0,80})`, 'g');
  const out = [];
  let match;
  while ((match = re.exec(code))) out.push(match[1].trim());
  return out;
}

// The names whose length decides how many are sent: the value itself and the list it is made from
// (`var value = chosen.map(…)` → value, chosen), two steps at most.
function listNames(code, sent) {
  const names = [];
  const add = (expr, depth) => {
    const base = /^([A-Za-z_$][\w$]*)/.exec(String(expr || '').trim())?.[1];
    if (!base || names.includes(base) || /^(SPSite|Array|Object|JSON|Math|window|document)$/.test(base)) return;
    names.push(base);
    if (depth < 2) declarations(code, base).forEach((init) => { if (LIST_START.test(init) && !/^\[/.test(init)) add(init, depth + 1); });
  };
  add(sent, 0);
  return names;
}

// The numbers those lists' lengths are held against, in two sets. `need`: the count the page waits for
// (`x.length !== 3`, `x.length < 3`, `x.length >= 3`, `3 === x.length`). `above`: an upper bound the page
// tests with `>` / `<=` (`x.length > 5` in a range, or `x.length > 1` that only shows a "swap first two"
// button): such a number is not the count sent, so it never counts as the top N on its own.
function lengthLimits(code, names) {
  const need = new Set();
  const above = new Set();
  names.forEach((name) => {
    const n = escape(name);
    const after = new RegExp(`\\b${n}\\.length\\s*(===?|!==?|<=?|>=?)\\s*(\\d+)\\b`, 'g');
    const before = new RegExp(`\\b(\\d+)\\s*(===?|!==?|<=?|>=?)\\s*${n}\\.length\\b`, 'g');
    let match;
    while ((match = after.exec(code))) (/^(>|<=)$/.test(match[1]) ? above : need).add(Number(match[2]));
    while ((match = before.exec(code))) (/^(<|>=)$/.test(match[2]) ? above : need).add(Number(match[1]));
  });
  need.delete(0);
  return { need: [...need], above: [...above] };
}

// The options object of an SPSite.answer call, from the end of its value on (first 200 characters).
function optionsAfter(code, from) {
  const rest = code.slice(from, from + 200);
  return /^\s*,\s*(\{[^}]*\})/.exec(rest)?.[1] || '';
}

function itemCount(element) {
  if (/^(imageranking|mediaranking)$/.test(element.type) && Number(element.imageCount) > 0) return Math.floor(Number(element.imageCount));
  const choices = Array.isArray(element.choices) ? element.choices.length : 0;
  return choices || 0;
}

/** Ranking questions the page answers in a way the platform refuses: [{ name, type, problem, n?, items? }]. */
export function rankingAnswerSlips(html) {
  const scheme = extractEmbeddedScheme(html);
  if (!scheme || scheme.__invalid) return [];
  const rankings = new Map();
  flatElements(scheme.survey?.pages || scheme.pages || []).forEach(({ element }) => {
    if (element?.name && answerKindOf(element) === 'ranking') rankings.set(element.name, element);
  });
  if (!rankings.size) return [];
  const code = inlineScripts(html).map((script) => String(script.code || '')).filter((text) => !/version:\s*'preview'/.test(text)).join('\n');
  const found = new Map();
  CALL.lastIndex = 0;
  let match;
  while ((match = CALL.exec(code))) {
    const name = match[2];
    const element = rankings.get(name);
    if (!element || found.has(name)) continue;
    const sent = match[3].trim();
    const options = optionsAfter(code, match.index + match[0].length);
    // One value: written out, one item of a list, a choice's value; or a bare name (a loop's item) under a key
    // that numbers the places ('rank_' + (i + 1), 'top' + n, 'place' …). A ranking keyed by something else
    // (one ranking per landscape, { key: landscape }) with a list as its value is right and left alone.
    const key = /\bkey\s*:\s*([^,}]*)/.exec(options)?.[1] || '';
    const placeKey = /rank|place|top|pos|第|名|\+\s*1\b/i.test(key);
    const oneValue = /^(['"`\d]|true\b|false\b)/.test(sent) || /\[[^\]]+\]$/.test(sent) || /\.(value|name|id)$/.test(sent)
      || (placeKey && /^[A-Za-z_$][\w$]*$/.test(sent) && !declarations(code, sent).some((init) => LIST_START.test(init) || /^\[/.test(init)));
    if (key && !LIST_START.test(sent) && oneValue) {
      found.set(name, { name, type: element.type, problem: 'keyed' });
      continue;
    }
    const items = itemCount(element);
    const declared = Math.floor(Number(element.maxSelectedChoices)) || 0;
    const { need, above } = lengthLimits(code, listNames(code, sent));
    // A range (`< 3 || > 5`) is not one top N either.
    if (items > 1 && need.length === 1 && need[0] < items && need[0] !== declared && !above.some((k) => k >= need[0])) {
      found.set(name, { name, type: element.type, problem: 'top', n: need[0], items, declared });
    }
  }
  return [...found.values()];
}

/** The same as problems for the page writer's repair round: [{ path, message }]. */
export function rankingAnswerProblems(html) {
  return rankingAnswerSlips(html).map((slip) => ({
    path: 'index.html',
    message: slip.problem === 'keyed'
      ? `"${slip.name}" is a ranking ("${slip.type}"), whose answer is ONE array of values, best first, but the page sends each place as its own answer with a key (SPSite.answer("${slip.name}", value, { key: … })). The platform refuses that ("Expected an array") and the participant cannot go on. Send the whole order in one call: SPSite.answer("${slip.name}", [first, second, …]) with the choices' values, best first (keep { shown } if the page sends it), and no key.`
      : `"${slip.name}" is a ranking ("${slip.type}") of ${slip.items} items, and the page sends only the top ${slip.n}, but the question is declared ${slip.declared ? `with "maxSelectedChoices": ${slip.declared}` : 'without "maxSelectedChoices"'}, so the platform ${slip.declared ? `expects exactly ${slip.declared}` : `expects all ${slip.items} ranked ("Rank all ${slip.items} items")`} and refuses the answer: the participant cannot go on. For "pick the ${slip.n} best and order them" declare "maxSelectedChoices": ${slip.n} on "${slip.name}" and send one array of exactly ${slip.n} values, best first. If every item is to be ranked, let the participant rank all ${slip.items}.`,
  }));
}
