/**
 * Pictures declared in a way the page does not use, found by reading the page (no code is run).
 *
 * Every question declared with pictures (an image type, "imageCount") gets a draw of its own from
 * the platform. Two slips of the page writer follow from that, and both pass the import check
 * (seen 2026-12-24 on pages asked for as "each round: click on the picture, then rate the same picture"):
 *
 * 1. The page draws its own files (SPSite.draw / SPSite.getMedia) and never reads the platform's
 *    pictures at all. The declared question still gets a draw, and its answers are stored with
 *    pictures the participant never saw.
 * 2. Several questions asked within ONE round of a repeated task are each declared with pictures.
 *    The round is about one picture, the platform draws one per question: the steps of a round show
 *    different pictures, or the answers of one picture are stored under several.
 *
 * Until now only Studio's walk-through met the first (after the page was saved) and nothing met the
 * second. Both are named to the writer here, before the page is saved.
 *
 * Deliberately cautious, as a wrong report would make the writer change a page that works. Nothing
 * is reported when a script comes from another file or does not parse, and
 * - for 1: the page reads `.media` of anything or uses SPSite.imageSlot, or it reads `.choices` and a
 *   question with pictures is of a type that hands them out there (a picker, a ranking); or the page
 *   records the question with what it showed ({ shown } / { key }), which is then what is stored;
 * - for 2: the list is not written out as one `SPSite.flow([{ … }, …])` with plain entries; a
 *   question is counted for a round only where its name is written inside code that belongs to that
 *   entry alone (a function or a list two entries share is left out); and two questions with pictures in two
 *   entries are fine (each entry then has its own picture).
 */
import { parse } from 'acorn';
import { inlineScripts } from './pageScriptSyntax.mjs';
import { extractEmbeddedScheme, flatElements } from '../../src/lib/spSiteCore.js';
import { imageDrawPlan } from '../../src/lib/imageDrawPlan.js';

const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
// A question of these types has its pictures in `.media` only; the others may also hand them out in `.choices`.
const MEDIA_ONLY = new Set(['imagerating', 'imageannotation', 'imageslidergroup', 'image', 'mediadisplay', 'mediarating', 'mediaslidergroup']);

function children(node) {
  const out = [];
  for (const [key, value] of Object.entries(node)) {
    if (Array.isArray(value)) value.forEach((child) => { if (child && typeof child.type === 'string') out.push([child, key]); });
    else if (value && typeof value.type === 'string') out.push([value, key]);
  }
  return out;
}

function entryValue(object, name) {
  const found = object.properties.find((p) => p.type === 'Property' && !p.computed
    && ((p.key.type === 'Identifier' && p.key.name === name) || (p.key.type === 'Literal' && p.key.value === name)));
  return found ? found.value : null;
}

const list = (names) => names.map((name) => `"${name}"`).join(', ');

/** The questions of the page's survey the platform draws pictures for, in the survey's order: [{ name, type }]. */
export function drawnQuestions(html) {
  const scheme = extractEmbeddedScheme(html);
  const survey = scheme && !scheme.__invalid ? (scheme.survey || scheme) : null;
  if (!survey || typeof survey !== 'object' || !Array.isArray(survey.pages)) return [];
  try {
    const types = new Map(flatElements(survey.pages).map(({ element }) => [String(element?.name || ''), String(element?.type || '')]));
    return imageDrawPlan({ pages: survey.pages, spSite: { html } }, []).questions
      .filter((q) => q.how !== 'manual' && q.name)
      .map((q) => ({ name: q.name, type: types.get(q.name) || '' }));
  } catch {
    return [];
  }
}

/**
 * @returns {{ path: string, message: string, pictures: string[] }[]} at most one problem
 */
export function pictureProblems(html) {
  const page = String(html || '');
  if (/<script\b[^>]*\ssrc\s*=/i.test(page)) return [];
  const questions = drawnQuestions(page);
  if (!questions.length) return [];
  const drawn = questions.map((q) => q.name);
  const reads = new Set(['media', 'imageSlot']);
  if (questions.some((q) => !MEDIA_ONLY.has(q.type))) reads.add('choices');
  const roots = [];
  for (const script of inlineScripts(page)) {
    if (/version:\s*'preview'/.test(script.code)) continue; // the preview stand-in of SPSite
    try {
      roots.push(parse(script.code, { ecmaVersion: 'latest', sourceType: script.module ? 'module' : 'script', allowHashBang: true }));
    } catch {
      return []; // the syntax check reports this page
    }
  }

  // One reading of the page: what it reads, the SPSite.flow list, and everything kept under a name
  // (a function, or a value such as var SCALES = ['a', 'b']) with the function it is declared in.
  let readsPictures = false;
  // Answers recorded without { shown } / { key }: by name, and under a name the code works out (looseBare).
  const bare = new Set();
  const told = new Set();
  let looseBare = false;
  const flows = []; // { node, home }
  const named = new Map(); // name -> [{ node, home, value }]
  const outer = new Map(); // function -> the function around it (null at the top)
  const params = new Set();
  const keep = (name, node, home, value = false) => { if (!named.has(name)) named.set(name, []); named.get(name).push({ node, home, value }); };
  const first = (node, home) => {
    let inside = home;
    if (FUNCTION_TYPES.has(node.type)) {
      outer.set(node, home);
      inside = node;
      node.params.forEach((param) => { if (param.type === 'Identifier') params.add(param.name); });
      if (node.type === 'FunctionDeclaration' && node.id) keep(node.id.name, node, home);
    }
    if (node.type === 'MemberExpression') {
      const name = !node.computed && node.property.type === 'Identifier' ? node.property.name : (node.property.type === 'Literal' ? node.property.value : null);
      if (reads.has(name)) readsPictures = true;
    }
    const spSiteCall = (method) => node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && node.callee.object.type === 'Identifier'
      && node.callee.object.name === 'SPSite' && !node.callee.computed && node.callee.property.name === method;
    if (spSiteCall('answer')) {
      // SPSite.answer(name, value, { shown } / { key }): the page says itself what it showed, and that is what is stored.
      const [who, , options] = node.arguments;
      const name = who?.type === 'Literal' && typeof who.value === 'string' ? who.value : null;
      const says = options && (options.type !== 'ObjectExpression'
        || options.properties.some((p) => p.type !== 'Property' || p.computed || ['shown', 'key'].includes(p.key.name || p.key.value)));
      if (name == null) { if (!says) looseBare = true; } else if (says) told.add(name); else bare.add(name);
    }
    // const { media } = question
    if (node.type === 'Property' && node.key.type === 'Identifier' && reads.has(node.key.name)) readsPictures = true;
    if (spSiteCall('flow')) flows.push({ node, home });
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) keep(node.id.name, node.init, home, !FUNCTION_TYPES.has(node.init.type));
    if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier' && FUNCTION_TYPES.has(node.right.type)) keep(node.left.name, node.right, home);
    children(node).forEach(([child]) => first(child, inside));
  };
  roots.forEach((root) => first(root, null));
  // A value is followed only under a name the page declares once and never uses for a parameter,
  // and the list of screens itself is no such value (every screen mentions `flow`).
  named.forEach((kept, name) => {
    const fine = kept.filter((k) => !k.value || (kept.length === 1 && !params.has(name) && !flows.some((f) => f.node === k.node)));
    if (fine.length) named.set(name, fine); else named.delete(name);
  });
  // What a name means where it is written: the nearest declaration around that place.
  const meant = (name, from) => {
    const kept = named.get(name);
    if (!kept) return [];
    for (let at = from; ; at = outer.get(at)) {
      const here = kept.filter((k) => k.home === (at || null));
      if (here.length || !at) return here;
    }
  };

  // A question whose answers the page stores with what it showed ({ shown } / { key }) is stored rightly whatever was drawn for it.
  const unread = readsPictures ? [] : drawn.filter((name) => !told.has(name) && (bare.has(name) || looseBare));
  if (unread.length) {
    const one = unread.length === 1;
    return [{
      path: 'index.html',
      pictures: unread,
      message: `${list(unread)} ${one ? 'is' : 'are'} declared with pictures from the platform (an image type or "imageCount"), so the platform draws pictures for ${one ? 'it' : 'each of them'}, but the page never reads those pictures (SPSite.getQuestion(name).trials[i].media): it shows files of its own, or none. Every answer of ${one ? 'that question' : 'those questions'} would be stored with a picture the participant never saw. Do ONE of these: show the platform's pictures for the question (SPSite.getQuestion(name).trials[round].media[0].url, or .media[0].url without rounds) instead of drawing files yourself; or keep the page's own draw and declare ${one ? 'the question' : 'those questions'} as plain ${one ? 'question' : 'questions'} with no "imageCount" ("rating" for a scale, "radiogroup" for a choice, "custom" for anything else), each recorded with { trial: i, shown: [file.name] } (or { key: file.name, shown: [file.name] }).`,
    }];
  }

  // The rounds of a repeated task: which questions with pictures each entry of the list asks.
  if (flows.length !== 1) return [];
  const entries = flows[0].node.arguments[0];
  if (!entries || entries.type !== 'ArrayExpression') return [];
  const wanted = new Set(drawn);
  const scan = new Map(); // node -> { names, mentions }
  const read = (kept) => {
    if (scan.has(kept.node)) return scan.get(kept.node);
    const found = { names: new Set(), mentions: new Set() };
    scan.set(kept.node, found);
    const walk = (node, parent, key, inside) => {
      const within = FUNCTION_TYPES.has(node.type) ? node : inside;
      if (node.type === 'Literal' && typeof node.value === 'string' && wanted.has(node.value)) found.names.add(node.value);
      if (node.type === 'Identifier'
        && !(parent?.type === 'MemberExpression' && key === 'property' && !parent.computed)
        && !(parent?.type === 'Property' && key === 'key' && !parent.computed)) meant(node.name, within).forEach((k) => found.mentions.add(k));
      children(node).forEach(([child, childKey]) => walk(child, node, childKey, within));
    };
    walk(kept.node, null, null, kept.home);
    return found;
  };
  const reach = (starts) => {
    const seen = new Set();
    const queue = [...starts];
    while (queue.length) {
      const kept = queue.shift();
      if (seen.has(kept.node)) continue;
      seen.add(kept.node);
      read(kept).mentions.forEach((next) => queue.push(next));
    }
    return seen;
  };
  const tasks = [];
  for (const entry of entries.elements) {
    if (!entry || entry.type !== 'ObjectExpression' || entry.properties.some((p) => p.type !== 'Property' || p.computed)) return [];
    const id = entryValue(entry, 'id');
    const rounds = entryValue(entry, 'rounds');
    const steps = entryValue(entry, 'steps');
    const draws = [entryValue(entry, 'draw')];
    if (steps) {
      if (steps.type !== 'ArrayExpression' || steps.elements.some((step) => !step || step.type !== 'ObjectExpression')) return [];
      steps.elements.forEach((step) => draws.push(entryValue(step, 'draw')));
    }
    const starts = [];
    for (const draw of draws) {
      if (!draw) continue;
      if (FUNCTION_TYPES.has(draw.type)) starts.push({ node: draw, home: flows[0].home });
      else if (draw.type === 'Identifier') starts.push(...meant(draw.name, flows[0].home));
      else return [];
    }
    const repeats = Boolean(rounds) && !(rounds.type === 'Literal' && !(Number(rounds.value) > 1));
    tasks.push({ id: id?.type === 'Literal' ? String(id.value) : '', repeats, nodes: reach(starts) });
  }
  // Code two entries share says nothing about either of them.
  const uses = new Map();
  tasks.forEach((task) => task.nodes.forEach((node) => uses.set(node, (uses.get(node) || 0) + 1)));
  for (const task of tasks) {
    if (!task.repeats) continue;
    const asked = new Set();
    task.nodes.forEach((node) => { if (uses.get(node) === 1) scan.get(node).names.forEach((name) => asked.add(name)); });
    const names = drawn.filter((name) => asked.has(name));
    if (names.length < 2) continue;
    const [keep, ...rest] = names;
    return [{
      path: 'index.html',
      pictures: names,
      message: `One round of "${task.id}" is about one picture, but ${list(names)} are each declared with pictures (an image type or "imageCount"), and the platform draws separately for every such question: within one round the participant would see a different picture for each of them, or the answers about one picture would be stored under several. Keep the picture on ONE question, "${keep}", and declare ${list(rest)} as plain ${rest.length === 1 ? 'question' : 'questions'} with no "imageCount" ("rating" for a scale, "radiogroup" for a choice, "custom" for anything else), with the same "trialCount" and on the same page of the scheme. In every step of the round show the picture of "${keep}" (SPSite.getQuestion('${keep}').trials[round].media) and record each question with { trial: round }; Results then gives each of them per picture. Only if every one of them is really meant to show a different picture of its own, give each its own entry in SPSite.flow instead.`,
    }];
  }
  return [];
}
