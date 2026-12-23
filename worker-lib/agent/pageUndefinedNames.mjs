/**
 * A page whose script uses a name it never defines (2026-12-24 self test: the
 * page called `screens[n]()` in show() but never wrote `var screens = [...]`)
 * stops with a ReferenceError on its first screen: participants see only the
 * loading text. Its syntax is fine, so the syntax check let it through and the
 * page writer saved it as passed; only Studio's walk-through, a round later,
 * found it. This module reads a page's inline scripts (no code is run) and
 * lists names that are read but never defined anywhere in the page, so the
 * writer's own repair round can add the missing definition.
 *
 * It is deliberately cautious, because a wrong report would make the writer
 * change a page that works:
 * - every name defined anywhere in any inline script counts (scopes are not
 *   followed), and so does any name the page assigns (`x = …` makes a global);
 * - names a browser defines are known (the runtime's own globals, a list of
 *   browser-only ones, element ids, which browsers expose as globals, and the
 *   DOM interface families such as HTML…Element);
 * - a name the page ever checks with `typeof` is never a problem, nor is one
 *   it sets on window (`window.x = …`);
 * - a page that loads any outside script (which may define globals) is not checked.
 */
import { parse } from 'acorn';
import { inlineScripts } from './pageScriptSyntax.mjs';

const MAX_NAMES = 3;

// Globals a browser page has that a worker or Node runtime may not.
const BROWSER_GLOBALS = new Set(`window self top parent frames opener document location history navigator screen
localStorage sessionStorage indexedDB caches alert confirm prompt print open close focus blur stop
requestAnimationFrame cancelAnimationFrame requestIdleCallback cancelIdleCallback getComputedStyle getSelection matchMedia
scrollTo scrollBy scroll scrollX scrollY pageXOffset pageYOffset innerWidth innerHeight outerWidth outerHeight
devicePixelRatio visualViewport screenX screenY screenLeft screenTop name status closed length origin isSecureContext
customElements frameElement external speechSynthesis onload onerror onresize onscroll onbeforeunload onunload onmessage
onpopstate onhashchange onkeydown onkeyup onclick ontouchstart ontouchend ondevicemotion ondeviceorientation
Image Audio Option Event CustomEvent MouseEvent KeyboardEvent TouchEvent PointerEvent FocusEvent InputEvent WheelEvent
DragEvent ErrorEvent ProgressEvent PopStateEvent HashChangeEvent DeviceOrientationEvent DeviceMotionEvent
MutationObserver IntersectionObserver ResizeObserver PerformanceObserver Node NodeList Element Document DocumentFragment
Text Comment Range Selection ShadowRoot Window Navigator Location History Screen Storage DOMParser XMLSerializer XMLHttpRequest
FormData File FileList FileReader Blob URL URLSearchParams MediaRecorder MediaStream MediaDevices AudioContext webkitAudioContext
OfflineAudioContext AnalyserNode SpeechSynthesisUtterance SpeechRecognition webkitSpeechRecognition Notification Worker
SharedWorker BroadcastChannel MessageChannel WebSocket EventSource Path2D ImageData ImageBitmap createImageBitmap OffscreenCanvas
CanvasRenderingContext2D WebGLRenderingContext WebGL2RenderingContext DOMRect DOMPoint DOMMatrix Geolocation GeolocationPosition
VRFrameData XRSession structuredClone queueMicrotask reportError SPSite arguments event`.split(/\s+/).filter(Boolean));

// DOM interface families (HTMLInputElement, SVGElement, CSSStyleSheet, …) and vendor-prefixed names.
const GLOBAL_FAMILY = /^(HTML|SVG|CSS|DOM|RTC|WebGL|WebKit|webkit|moz|ms|Media|Audio|Video|Speech|Gamepad|Pointer|Touch|Text|Intl)[A-Za-z0-9]*$|^on[a-z]+$/;

function runtimeGlobals() {
  const names = new Set();
  for (let o = globalThis; o; o = Object.getPrototypeOf(o)) {
    for (const key of Object.getOwnPropertyNames(o)) names.add(key);
  }
  return names;
}
const RUNTIME_GLOBALS = runtimeGlobals();

function isKnownGlobal(name) {
  return BROWSER_GLOBALS.has(name) || RUNTIME_GLOBALS.has(name) || GLOBAL_FAMILY.test(name);
}

function addPatternNames(pattern, into) {
  if (!pattern) return;
  switch (pattern.type) {
    case 'Identifier': into.add(pattern.name); break;
    case 'ObjectPattern': pattern.properties.forEach((p) => addPatternNames(p.type === 'RestElement' ? p.argument : p.value, into)); break;
    case 'ArrayPattern': pattern.elements.forEach((e) => addPatternNames(e, into)); break;
    case 'RestElement': addPatternNames(pattern.argument, into); break;
    case 'AssignmentPattern': addPatternNames(pattern.left, into); break;
    default: break;
  }
}

/** Every Identifier node read as a value, with whether it sits under `typeof`; and every name the code defines. */
function collect(node, defined, used, parent = null, key = null) {
  if (!node || typeof node.type !== 'string') return;
  switch (node.type) {
    case 'VariableDeclarator': addPatternNames(node.id, defined); break;
    case 'FunctionDeclaration': case 'FunctionExpression': case 'ArrowFunctionExpression':
      if (node.id) defined.add(node.id.name);
      node.params.forEach((p) => addPatternNames(p, defined));
      break;
    case 'ClassDeclaration': case 'ClassExpression': if (node.id) defined.add(node.id.name); break;
    case 'CatchClause': addPatternNames(node.param, defined); break;
    case 'ImportSpecifier': case 'ImportDefaultSpecifier': case 'ImportNamespaceSpecifier': defined.add(node.local.name); break;
    case 'AssignmentExpression': {
      addPatternNames(node.left, defined);
      // window.x = … (or self., globalThis.) defines the global x.
      const { left } = node;
      if (left.type === 'MemberExpression' && left.object.type === 'Identifier' && ['window', 'self', 'globalThis'].includes(left.object.name)) {
        if (!left.computed && left.property.type === 'Identifier') defined.add(left.property.name);
        else if (left.property.type === 'Literal' && typeof left.property.value === 'string') defined.add(left.property.value);
      }
      break;
    }
    case 'ForInStatement': case 'ForOfStatement': addPatternNames(node.left, defined); break;
    case 'Identifier': {
      const notAValue = (parent?.type === 'MemberExpression' && key === 'property' && !parent.computed)
        || ((parent?.type === 'Property' || parent?.type === 'PropertyDefinition' || parent?.type === 'MethodDefinition') && key === 'key' && !parent.computed)
        || ((parent?.type === 'LabeledStatement' || parent?.type === 'BreakStatement' || parent?.type === 'ContinueStatement') && key === 'label')
        || (parent?.type === 'ExportSpecifier' && key === 'exported')
        || (parent?.type === 'MetaProperty');
      if (!notAValue) used.push({ name: node.name, typeofGuard: parent?.type === 'UnaryExpression' && parent.operator === 'typeof' });
      return;
    }
    default: break;
  }
  for (const [childKey, value] of Object.entries(node)) {
    if (childKey === 'loc' || childKey === 'range') continue;
    if (Array.isArray(value)) value.forEach((child) => collect(child, defined, used, node, childKey));
    else if (value && typeof value.type === 'string') collect(value, defined, used, node, childKey);
  }
}

/**
 * Names a page's inline scripts read but never define, in the shape of the import check's problems.
 * @returns {{ path: string, message: string, line?: number }[]}
 */
export function undefinedNameProblems(html) {
  const page = String(html || '');
  // An outside script may define any global: then nothing here can be told for sure.
  if (/<script\b[^>]*\ssrc\s*=/i.test(page)) return [];
  const defined = new Set();
  const used = [];
  for (const script of inlineScripts(page)) {
    let ast;
    try {
      ast = parse(script.code, { ecmaVersion: 'latest', sourceType: script.module ? 'module' : 'script', allowHashBang: true, locations: true });
    } catch {
      return []; // the syntax check reports this page
    }
    const before = used.length;
    collect(ast, defined, used);
    for (let i = before; i < used.length; i += 1) used[i].script = script;
  }
  // Elements with an id are globals in a browser.
  for (const match of page.matchAll(/\sid\s*=\s*["']([A-Za-z_$][\w$]*)["']/g)) defined.add(match[1]);
  // A name the page ever checks with typeof is one it knows may be missing.
  const guarded = new Set(used.filter((use) => use.typeofGuard).map((use) => use.name));
  const missing = new Map();
  for (const use of used) {
    if (guarded.has(use.name) || defined.has(use.name) || isKnownGlobal(use.name) || missing.has(use.name)) continue;
    missing.set(use.name, use);
  }
  return [...missing.keys()].slice(0, MAX_NAMES).map((name) => ({
    path: 'index.html',
    undefinedName: name,
    message: `The page's script uses \`${name}\` but never defines it (no var, let, const, function or parameter of that name anywhere in the page). In a browser this stops the script with "ReferenceError: ${name} is not defined", so participants would see only the loading text. Define \`${name}\` where the code expects it (for example the list of screen functions the page indexes), or use the name the page already defines, and leave everything else as it is.`,
  }));
}
