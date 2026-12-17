/**
 * Large pages for the page writer (spSchemeGenerate.mjs).
 *
 * A page a researcher made elsewhere can be far larger than a model can write
 * again: a table of distances, a list of listings, a picture written into the
 * page. Two things make such a page editable, and both are plain code:
 *
 * 1. The page's data is set aside before the model sees it. Every piece of
 *    JSON data of some size and every long run of base64 is cut out and a
 *    short marker ([[SP-DATA-1]]) stands in its place. After the change the
 *    platform puts each piece back, character for character. A page that lost
 *    a marker, or holds one twice, is refused.
 * 2. The model does not write the page again. It answers with SEARCH/REPLACE
 *    blocks; the platform applies them. A block whose SEARCH text is not in
 *    the page exactly once is refused, and then no block of that answer is
 *    applied.
 *
 * The survey JSON (<script id="sp-scheme">) is never set aside: the model has
 * to read the questions.
 */

export const MIN_JSON_CHARS = 4000;
export const MIN_BASE64_CHARS = 2000;
const MAX_JSON_PARSES = 60;
const PREVIEW_HEAD = 300;
const PREVIEW_TAIL = 120;
const MAX_SHAPE_KEYS = 30;

const marker = (n) => `[[SP-DATA-${n}]]`;
const MARKER_START = '[[SP-DATA-';

function schemeBlockRange(html) {
  const m = /<script\b[^>]*\bid=["']sp-scheme["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!m) return null;
  const start = m.index + m[0].indexOf('>') + 1;
  return [start, start + m[1].length];
}

/**
 * Every stretch of the text that could be one JSON object or array of at
 * least MIN_JSON_CHARS, found in one pass: [start, end) pairs, inner ones
 * before the ones that hold them. Whether a stretch really is JSON is decided
 * by JSON.parse afterwards.
 */
function jsonCandidates(text, skip) {
  const out = [];
  const open = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    if (skip && i >= skip[0] && i < skip[1]) { open.length = 0; i = skip[1]; continue; }
    const c = text.charCodeAt(i);
    // space, tab, line ends, comma, colon
    if (c === 32 || c === 9 || c === 10 || c === 13 || c === 44 || c === 58) { i += 1; continue; }
    if (c === 123 || c === 91) { open.push(i); i += 1; continue; }
    if (c === 125 || c === 93) {
      const start = open.pop();
      i += 1;
      if (start !== undefined && i - start >= MIN_JSON_CHARS) out.push([start, i]);
      continue;
    }
    if (c === 34) {
      let j = i + 1;
      while (j < n) {
        const d = text.charCodeAt(j);
        if (d === 92) { j += 2; continue; }
        if (d === 34 || d === 10 || d === 13) break;
        j += 1;
      }
      if (j < n && text.charCodeAt(j) === 34) { i = j + 1; continue; }
      open.length = 0;
      i = j + 1;
      continue;
    }
    // a number, loosely
    if ((c >= 48 && c <= 57) || c === 45) {
      i += 1;
      while (i < n) {
        const d = text.charCodeAt(i);
        if ((d >= 48 && d <= 57) || d === 46 || d === 101 || d === 69 || d === 43 || d === 45) i += 1; else break;
      }
      continue;
    }
    if (c === 116 && text.startsWith('true', i)) { i += 4; continue; }
    if (c === 102 && text.startsWith('false', i)) { i += 5; continue; }
    if (c === 110 && text.startsWith('null', i)) { i += 4; continue; }
    open.length = 0;
    i += 1;
  }
  return out;
}

const kindOf = (value) => {
  if (Array.isArray(value)) return `list of ${value.length}`;
  if (value && typeof value === 'object') return `object with ${Object.keys(value).length} keys`;
  return typeof value === 'string' ? 'text' : String(typeof value);
};

/** What a piece of JSON holds, one level deep: "an object with 3 keys: qs (object with 60 keys), ...". Null when it is not JSON. */
function jsonShape(text) {
  let value;
  try { value = JSON.parse(text); } catch { return null; }
  if (Array.isArray(value)) return `a list of ${value.length} items${value.length ? ` (the first is ${/^[aeiou]/.test(kindOf(value[0])) ? 'an' : 'a'} ${kindOf(value[0])})` : ''}`;
  const keys = Object.keys(value);
  const shown = keys.slice(0, MAX_SHAPE_KEYS).map((key) => `${key} (${kindOf(value[key])})`);
  return `an object with ${keys.length} keys: ${shown.join(', ')}${keys.length > shown.length ? ', …' : ''}`;
}

/** The JSON data of the page: the largest stretches that parse, none inside another. */
function jsonRanges(html, skip) {
  const candidates = jsonCandidates(html, skip).sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]));
  const taken = [];
  let parses = 0;
  for (const [start, end] of candidates) {
    if (taken.some(([s, e]) => start < e && end > s)) continue;
    if (parses >= MAX_JSON_PARSES) break;
    parses += 1;
    const shape = jsonShape(html.slice(start, end));
    if (shape) taken.push([start, end, shape]);
  }
  return taken.sort((a, b) => a[0] - b[0]);
}

function base64Ranges(html, from, to) {
  const out = [];
  const re = new RegExp(`[A-Za-z0-9+/]{${MIN_BASE64_CHARS},}={0,2}`, 'g');
  re.lastIndex = from;
  for (let m = re.exec(html); m && m.index < to; m = re.exec(html)) {
    out.push([m.index, Math.min(m.index + m[0].length, to)]);
  }
  return out;
}

/**
 * Set the page's data aside.
 * @returns {{ page: string, held: { marker: string, kind: 'json' | 'base64', text: string, shape?: string }[] }}
 *   page = the page with a marker in place of each piece; held = the pieces, in page order.
 */
export function holdPageData(html) {
  const source = String(html || '');
  // A page that already writes such markers is left whole (it cannot be told apart afterwards).
  if (source.includes(MARKER_START)) return { page: source, held: [] };
  const skip = schemeBlockRange(source);
  const json = jsonRanges(source, skip).map(([start, end, shape]) => ({ start, end, kind: 'json', shape }));
  const ranges = [...json];
  let from = 0;
  for (const piece of [...json, { start: source.length, end: source.length }]) {
    for (const [start, end] of base64Ranges(source, from, piece.start)) ranges.push({ start, end, kind: 'base64' });
    from = piece.end;
  }
  ranges.sort((a, b) => a.start - b.start);
  const held = [];
  let page = '';
  let at = 0;
  for (const range of ranges) {
    const name = marker(held.length + 1);
    held.push({ marker: name, kind: range.kind, text: source.slice(range.start, range.end), ...(range.shape ? { shape: range.shape } : {}) });
    page += source.slice(at, range.start) + name;
    at = range.end;
  }
  return { page: page + source.slice(at), held };
}

function countOf(text, piece) {
  let count = 0;
  for (let i = text.indexOf(piece); i >= 0; i = text.indexOf(piece, i + piece.length)) count += 1;
  return count;
}

/**
 * Put the data back. Every marker must stand in the page exactly once.
 * @returns {{ html: string } | { problems: { path: string, message: string }[] }}
 */
export function restorePageData(page, held) {
  const text = String(page || '');
  const problems = [];
  for (const piece of held) {
    const count = countOf(text, piece.marker);
    if (count === 0) problems.push({ path: '', message: `The marker ${piece.marker} is gone from the page. It stands for data the platform keeps; put it back exactly where it was.` });
    if (count > 1) problems.push({ path: '', message: `The marker ${piece.marker} is in the page ${count} times. It must stand there exactly once, where it was.` });
  }
  if (problems.length) return { problems };
  let html = text;
  for (const piece of held) {
    const i = html.indexOf(piece.marker);
    html = html.slice(0, i) + piece.text + html.slice(i + piece.marker.length);
  }
  return { html };
}

const oneLine = (text) => text.replace(/\s+/g, ' ');

/** What each marker stands for, for the model: kind, size, how it starts and ends. */
export function heldDataText(held) {
  if (!held.length) return '';
  return [
    'The page holds data the platform has set aside. In the page below a marker stands in its place; the platform puts the data back, unchanged, after your change:',
    ...held.map((piece) => {
      const size = piece.text.length.toLocaleString('en-US');
      if (piece.kind === 'base64') return `- ${piece.marker}: ${size} characters of base64 (a file written into the page).`;
      const whole = piece.text.length <= PREVIEW_HEAD + PREVIEW_TAIL;
      return `- ${piece.marker}: ${size} characters of JSON data, ${piece.shape}. It starts: ${oneLine(piece.text.slice(0, PREVIEW_HEAD))}${whole ? '' : ` … and ends: ${oneLine(piece.text.slice(-PREVIEW_TAIL))}`}`;
    }),
    'Keep every marker exactly as it is and where it is. You cannot change the data itself: when the request needs a change inside it (a wording or a value kept there), change nothing for that part and say so in your first sentences, in plain words: that part sits in the page\'s own data, which cannot be changed here; the researcher changes it in their own file and uploads the page again.',
  ].join('\n');
}

/** The SEARCH/REPLACE blocks of an answer, in order. */
export function parseEditBlocks(answer) {
  const blocks = [];
  let search = null;
  let replace = null;
  for (const line of String(answer || '').split(/\r?\n/)) {
    if (/^\s*<{5,9}\s*SEARCH\s*$/.test(line)) { search = []; replace = null; continue; }
    if (search && !replace && /^\s*={5,9}\s*$/.test(line)) { replace = []; continue; }
    if (search && replace && /^\s*>{5,9}\s*REPLACE\s*$/.test(line)) {
      blocks.push({ search: search.join('\n'), replace: replace.join('\n') });
      search = null;
      replace = null;
      continue;
    }
    if (replace) replace.push(line);
    else if (search) search.push(line);
  }
  return blocks;
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Where the SEARCH text stands in the page: exactly, else with any white space between its words. */
function findOnce(page, search) {
  const exact = countOf(page, search);
  if (exact === 1) return { start: page.indexOf(search), length: search.length };
  if (exact > 1) return { count: exact };
  const words = search.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return { count: 0 };
  const re = new RegExp(words.map(escapeRegExp).join('\\s+'), 'g');
  const hits = [];
  for (let m = re.exec(page); m && hits.length < 3; m = re.exec(page)) {
    hits.push({ start: m.index, length: m[0].length });
    if (!m[0].length) re.lastIndex += 1;
  }
  return hits.length === 1 ? hits[0] : { count: hits.length };
}

/**
 * Apply the blocks in order. All of them or none: one block that cannot be
 * applied leaves the page as it was.
 * @returns {{ page: string } | { problems: { path: string, message: string }[] }}
 */
export function applyEditBlocks(page, blocks) {
  let next = String(page || '');
  const problems = [];
  blocks.forEach((block, index) => {
    const label = `SEARCH/REPLACE block ${index + 1}`;
    const starts = oneLine(block.search.trim()).slice(0, 80);
    if (!block.search.trim()) {
      problems.push({ path: '', message: `${label}: the SEARCH part is empty. Copy the piece of the page you change into it.` });
      return;
    }
    const found = findOnce(next, block.search);
    if (found.start === undefined) {
      problems.push({
        path: '',
        message: found.count
          ? `${label}: its SEARCH text ("${starts}…") is in the page more than once. Copy a longer piece, so that it is there exactly once.`
          : `${label}: its SEARCH text ("${starts}…") is not in the page. Copy it from the page exactly as it is there now, character for character.`,
      });
      return;
    }
    next = next.slice(0, found.start) + block.replace + next.slice(found.start + found.length);
  });
  if (problems.length) {
    return { problems: [{ path: '', message: 'No block of your last answer was applied, so the page is as it was before that answer. Send all of its blocks again, corrected.' }, ...problems] };
  }
  return { page: next };
}
