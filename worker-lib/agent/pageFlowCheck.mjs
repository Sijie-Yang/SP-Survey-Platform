/**
 * A screen with no way forward, found by reading the page (no code is run).
 *
 * A page that keeps its screens with SPSite.flow moves in one way only:
 * flow.next(), flow.to(id) or flow.finish(). So for every screen in the list
 * the code its draw function leads to can be read: when none of it ever calls
 * one of those, a participant who reaches that screen can neither go on nor
 * submit. The usual case (2026-12-24 review): a "thank you" screen written as
 * the last entry without `end: true`, shown with nothing saved. The same
 * reading finds a page that never calls flow.start() (nothing is ever shown).
 *
 * Before SPSite.flow every page moved in its own way and this could only be
 * found by opening the page (Studio's walk-through); the page writer, the
 * model bench and an import over MCP never open it.
 *
 * It is deliberately cautious, because a wrong report would make the writer
 * change a page that works. Nothing is reported when:
 * - the list is not written out as `SPSite.flow([{ … }, …])` with plain entries,
 *   or the page calls SPSite.flow more than once;
 * - the flow object is handed on (passed to a function, stored elsewhere), so
 *   its calls cannot all be seen;
 * - any move sits outside the page's named functions (one handler for the
 *   whole page may then move every screen).
 * A function counts as leading forward when it, any function nested in it, or
 * any named function it mentions (also inside a string, as in onclick="…")
 * holds a move.
 */
import { parse } from 'acorn';
import { inlineScripts } from './pageScriptSyntax.mjs';

const MAX_PROBLEMS = 3;
const MOVES = new Set(['next', 'to', 'finish']);
const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

function children(node) {
  const out = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'range') continue;
    if (Array.isArray(value)) value.forEach((child) => { if (child && typeof child.type === 'string') out.push([child, key]); });
    else if (value && typeof value.type === 'string') out.push([value, key]);
  }
  return out;
}

function propertyName(member) {
  if (!member.computed && member.property.type === 'Identifier') return member.property.name;
  if (member.property.type === 'Literal' && typeof member.property.value === 'string') return member.property.value;
  return null;
}

function entryValue(object, name) {
  const found = object.properties.find((p) => p.type === 'Property' && !p.computed
    && ((p.key.type === 'Identifier' && p.key.name === name) || (p.key.type === 'Literal' && p.key.value === name)));
  return found ? found.value : null;
}

/** The page's own inline scripts: the preview stand-in of SPSite (which defines flow itself) left out. */
function ownScripts(html) {
  return inlineScripts(html).filter((script) => !/version:\s*'preview'/.test(script.code));
}

/**
 * Screens of an SPSite.flow page that lead nowhere, and a flow that is never started.
 * @returns {{ path: string, message: string, deadEnd?: string }[]}
 */
export function flowProblems(html) {
  const page = String(html || '');
  if (!/SPSite\s*\.\s*flow\s*\(/.test(page) || /<script\b[^>]*\ssrc\s*=/i.test(page)) return [];
  const roots = [];
  for (const script of ownScripts(page)) {
    try {
      roots.push(parse(script.code, { ecmaVersion: 'latest', sourceType: script.module ? 'module' : 'script', allowHashBang: true }));
    } catch {
      return []; // the syntax check reports this page
    }
  }

  // Pass 1: the SPSite.flow call, the name its result is kept under, and every named function.
  const calls = [];
  const named = new Map(); // name -> function nodes
  const addNamed = (name, fn) => { if (!named.has(name)) named.set(name, []); named.get(name).push(fn); };
  const first = (node, parent) => {
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && node.callee.object.type === 'Identifier'
      && node.callee.object.name === 'SPSite' && propertyName(node.callee) === 'flow') calls.push({ node, parent });
    if (node.type === 'FunctionDeclaration' && node.id) addNamed(node.id.name, node);
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init && FUNCTION_TYPES.has(node.init.type)) addNamed(node.id.name, node.init);
    if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier' && FUNCTION_TYPES.has(node.right.type)) addNamed(node.left.name, node.right);
    children(node).forEach(([child]) => first(child, node));
  };
  roots.forEach((root) => first(root, null));
  if (calls.length !== 1) return [];
  const { node: call, parent: holder } = calls[0];
  const list = call.arguments[0];
  if (!list || list.type !== 'ArrayExpression' || !list.elements.length) return [];

  const flowNames = new Set();
  if (holder?.type === 'VariableDeclarator' && holder.id.type === 'Identifier') flowNames.add(holder.id.name);
  else if (holder?.type === 'AssignmentExpression' && holder.left.type === 'Identifier') flowNames.add(holder.left.name);
  else return [];

  const screens = [];
  for (const element of list.elements) {
    if (!element || element.type !== 'ObjectExpression' || element.properties.some((p) => p.type !== 'Property' || p.computed)) return [];
    const id = entryValue(element, 'id');
    const draw = entryValue(element, 'draw');
    const end = entryValue(element, 'end');
    const steps = entryValue(element, 'steps');
    if (!id || id.type !== 'Literal' || (!draw && !steps)) return [];
    const mayEnd = Boolean(end) && !(end.type === 'Literal' && !end.value);
    const add = (drawNode, label) => {
      let fns = null;
      if (FUNCTION_TYPES.has(drawNode.type)) fns = [drawNode];
      else if (drawNode.type === 'Identifier') fns = named.get(drawNode.name) || null;
      else return false;
      // The flow object is also handed to draw as its second argument.
      (fns || []).forEach((fn) => { if (fn.params[1]?.type === 'Identifier') flowNames.add(fn.params[1].name); });
      screens.push({ id: label, fns, drawName: drawNode.type === 'Identifier' ? drawNode.name : '', mayEnd });
      return true;
    };
    if (!steps) {
      if (!add(draw, String(id.value))) return [];
      continue;
    }
    // The pages inside one round: every step is a screen of its own here (a step without a draw uses the entry's).
    if (steps.type !== 'ArrayExpression' || steps.elements.some((step) => !step || step.type !== 'ObjectExpression' || step.properties.some((p) => p.type !== 'Property' || p.computed))) return [];
    for (let k = 0; k < steps.elements.length; k += 1) {
      const stepDraw = entryValue(steps.elements[k], 'draw') || draw;
      if (!stepDraw || !add(stepDraw, `${id.value}, step ${k + 1}`)) return [];
    }
  }

  // Pass 2: where the moves are, which named functions each function mentions, and whether the flow object escapes.
  const info = new Map(); // function node -> { moves, mentions }
  const known = new Set([...named.values()].flat());
  screens.forEach((screen) => (screen.fns || []).forEach((fn) => known.add(fn)));
  let escapes = false;
  let looseMove = false;
  let started = false;
  const mentionIn = (text, into) => {
    for (const match of String(text).matchAll(/[A-Za-z_$][\w$]*/g)) if (named.has(match[0])) into.forEach((set) => set.add(match[0]));
  };
  const second = (node, parent, key, stack) => {
    let inside = stack;
    if (FUNCTION_TYPES.has(node.type)) {
      info.set(node, { moves: false, mentions: new Set() });
      inside = [...stack, node];
    }
    const mentionSets = inside.map((fn) => info.get(fn).mentions);
    if (node.type === 'MemberExpression') {
      const name = propertyName(node);
      const onFlow = (node.object.type === 'Identifier' && flowNames.has(node.object.name))
        || (node.object.type === 'MemberExpression' && flowNames.has(propertyName(node.object) || ''));
      const submits = node.object.type === 'Identifier' && node.object.name === 'SPSite' && name === 'complete';
      if (onFlow && name === 'start') started = true;
      if ((onFlow && (name == null || MOVES.has(name))) || submits) {
        // A move in no named function (a handler set up once for the whole page) may serve every screen.
        if (inside.some((fn) => known.has(fn))) inside.forEach((fn) => { info.get(fn).moves = true; });
        else looseMove = true;
      }
    } else if (node.type === 'Identifier') {
      const isProperty = (parent?.type === 'MemberExpression' && key === 'property' && !parent.computed)
        || (parent?.type === 'Property' && key === 'key' && !parent.computed);
      if (!isProperty) {
        if (named.has(node.name)) mentionSets.forEach((set) => set.add(node.name));
        const declares = (parent?.type === 'VariableDeclarator' && key === 'id') || (parent?.type === 'AssignmentExpression' && key === 'left')
          || (FUNCTION_TYPES.has(parent?.type) && key === 'params');
        const asObject = parent?.type === 'MemberExpression' && key === 'object';
        if (flowNames.has(node.name) && !declares && !asObject) escapes = true;
      }
    } else if (node.type === 'Literal' && typeof node.value === 'string') mentionIn(node.value, mentionSets);
    else if (node.type === 'TemplateElement') mentionIn(node.value?.raw || '', mentionSets);
    children(node).forEach(([child, childKey]) => second(child, node, childKey, inside));
  };
  roots.forEach((root) => second(root, null, null, []));
  if (escapes || looseMove) return [];

  const problems = [];
  if (!started) {
    problems.push({
      path: 'index.html',
      message: 'The page calls SPSite.flow(...) but never flow.start(), so no screen is ever shown and participants see only the loading text. Call flow.start() once, right after the list.',
    });
  }
  const leadsOn = (fns) => {
    const seen = new Set();
    const queue = [...fns];
    while (queue.length) {
      const fn = queue.shift();
      if (seen.has(fn)) continue;
      seen.add(fn);
      const entry = info.get(fn);
      if (!entry) continue;
      if (entry.moves) return true;
      entry.mentions.forEach((name) => (named.get(name) || []).forEach((next) => queue.push(next)));
    }
    return false;
  };
  for (const screen of screens) {
    if (problems.length >= MAX_PROBLEMS) break;
    if (screen.mayEnd || !screen.fns || !screen.fns.length) continue;
    if (leadsOn(screen.fns)) continue;
    problems.push({
      path: 'index.html',
      deadEnd: screen.id,
      message: `Screen "${screen.id}" has no way forward: its draw function${screen.drawName ? ` (${screen.drawName})` : ''} never leads to flow.next(), flow.to() or flow.finish(), so a participant who reaches it can neither go on nor submit, and nothing is saved. If it is a closing screen (a thank-you, a goodbye, a "you do not qualify"), remove it: after the last screen flow.next() submits and the platform shows its own completion page (to end early: flow.finish({ screenedOut: true })); or, to keep it for the preview, mark its entry end: true (and screenedOut: true for someone who does not qualify), so going to it submits first. Otherwise give it a button that calls flow.next().`,
    });
  }
  return problems;
}
