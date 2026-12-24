/**
 * "Point it out to the AI": the researcher clicked something in Studio's
 * preview (src/lib/spSitePick.js) and Studio sent what was clicked along with
 * their message. This module, plain code and no model, does the part that
 * must be right:
 *   - finds the lines of the page's code that the clicked thing comes from
 *     (by its words, its id, its field name, its classes);
 *   - writes that down for the page writer, so the model is told where to
 *     change instead of guessing from "the button under the picture";
 *   - says afterwards, for each thing pointed at, whether those lines are
 *     different now.
 */

// Twelve: a round of notes handed over in one go (Studio's 全部交给 AI) points at one thing per note.
export const MAX_POINTED = 12;
const MAX_PLACES = 4;
const MAX_SNIPPET = 200;

function clip(value, max) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max);
}
function nameList(list, max) {
  return (Array.isArray(list) ? list : []).map((item) => clip(item, 80)).filter((item) => /^[\w-]+$/.test(item)).slice(0, max);
}

const KINDS = new Set(['button', 'image', 'slider', 'choice', 'field', 'heading', 'text']);

/** What Studio sent, cut down to plain short strings; [] when there is nothing usable. */
export function cleanPointed(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item) => item && typeof item === 'object').slice(0, MAX_POINTED).map((item) => ({
    kind: KINDS.has(item.kind) ? item.kind : 'text',
    tag: /^[a-z][a-z0-9-]{0,20}$/.test(String(item.tag || '')) ? String(item.tag) : '',
    text: clip(item.text, 300),
    near: clip(item.near, 160),
    file: clip(item.file, 120),
    name: /^[\w.-]+$/.test(clip(item.name, 80)) ? clip(item.name, 80) : '',
    id: nameList([item.id], 1)[0] || '',
    classes: nameList(item.classes, 6),
    boxId: nameList([item.boxId], 1)[0] || '',
    boxClasses: nameList(item.boxClasses, 8),
    path: clip(item.path, 240),
    open: clip(item.open, 240),
    screen: clip(item.screen, 120),
    counter: /^\d{1,4} \/ \d{1,4}$/.test(String(item.counter || '')) ? String(item.counter) : '',
  })).filter((item) => item.text || item.id || item.classes.length || item.name || item.open);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'", '#34': '"', '#160': ' ' };

/**
 * A line of the page's code the way its words reach the screen: tags and
 * entities gone, quotes unescaped, white space single. `map[i]` is where
 * character i of the result stands in the line.
 */
function plainLine(line) {
  let out = '';
  const map = [];
  let space = true;
  const put = (ch, at) => {
    if (/\s/.test(ch)) {
      if (space) return;
      space = true;
      out += ' ';
    } else {
      space = false;
      out += ch;
    }
    map.push(at);
  };
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '<') {
      const end = line.indexOf('>', i);
      // A real tag (<b>, </span>, <br/>), not "a < b" in a script.
      if (end > i && /^<\/?[a-zA-Z][^<]*>$/.test(line.slice(i, end + 1))) {
        put(' ', i);
        i = end;
        continue;
      }
    }
    if (ch === '&') {
      const match = /^&(#?[a-zA-Z0-9]+);/.exec(line.slice(i, i + 10));
      if (match && ENTITIES[match[1].toLowerCase()] != null) {
        put(ENTITIES[match[1].toLowerCase()], i);
        i += match[0].length - 1;
        continue;
      }
    }
    if (ch === '\\' && i + 1 < line.length) {
      const next = line[i + 1];
      if (next === "'" || next === '"' || next === '`') { put(next, i); i += 1; continue; }
      if (next === 'n' || next === 't') { put(' ', i); i += 1; continue; }
    }
    put(ch, i);
  }
  return { text: out, map };
}

const CJK_RE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

/** The pieces of the words that are surely fixed text: what stands between the numbers. */
function fixedPieces(text) {
  return text.split(/[0-9]+(?:[.,][0-9]+)*/).map((piece) => piece.trim()).filter((piece) => piece.length >= (CJK_RE.test(piece) ? 1 : 2));
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The ways to look for some words, surest first: each returns the index of the match in a plain line, or -1. */
function wordSearches(text) {
  const searches = [];
  const whole = text.length <= 160 ? text : '';
  if (whole) {
    searches.push({ how: 'words', find: (plain) => plain.indexOf(whole) });
    const lower = whole.toLowerCase();
    // text-transform: uppercase shows other letters than the code holds.
    searches.push({ how: 'words', find: (plain) => plain.toLowerCase().indexOf(lower) });
  }
  const pieces = fixedPieces(text);
  if (pieces.length > 1 && pieces.some((piece) => piece.length >= 3 || CJK_RE.test(piece))) {
    // "Pair 3 of 20" in the code is 'Pair ' + n + ' of ' + total: the fixed pieces in order on one line,
    // with only code between them (a quote, a plus, a number), never other words.
    const inOrder = new RegExp(pieces.map(escapeRegExp).join('([^\\n]{0,60}?)'), 'i');
    searches.push({
      how: 'pieces',
      find: (plain) => {
        const m = inOrder.exec(plain);
        if (!m) return -1;
        return m.slice(1).every((gap) => /[0-9'"`+$]/.test(gap)) ? m.index : -1;
      },
    });
  }
  // Words that run over several lines of code: their beginning.
  const head = text.slice(0, CJK_RE.test(text) ? 12 : 28).trim();
  if (text.length > head.length && head.length >= (CJK_RE.test(head) ? 6 : 12)) {
    searches.push({ how: 'start', find: (plain) => plain.indexOf(head) });
  }
  const longest = [...pieces].sort((a, b) => b.length - a.length)[0] || '';
  if (longest && longest !== text && longest.length >= (CJK_RE.test(longest) ? 4 : 8)) {
    searches.push({ how: 'part', find: (plain) => plain.indexOf(longest) });
  }
  return searches;
}

/** A line as it is shown to the model: whole when short, else the part around the match. */
function snippetOf(line, at) {
  const trimmed = line.trim();
  if (trimmed.length <= MAX_SNIPPET) return trimmed;
  const lead = line.length - line.trimStart().length;
  const centre = Math.max(0, (at ?? lead) - lead);
  const from = Math.max(0, Math.min(trimmed.length - MAX_SNIPPET, centre - 60));
  return trimmed.slice(from, from + MAX_SNIPPET);
}

function linesWhere(lines, test, why, limit = 200) {
  const hits = [];
  for (let i = 0; i < lines.length && hits.length < limit; i += 1) {
    const at = test(lines[i]);
    if (at >= 0) hits.push({ line: i + 1, at, why });
  }
  return hits;
}

function regexAt(re) {
  return (line) => { const m = re.exec(line); return m ? m.index : -1; };
}

/** Words too short or too plain to look for: "4", "A", "OK" stand on too many lines to say anything. */
function searchable(text) {
  if (!text) return false;
  if (CJK_RE.test(text)) return text.replace(/[\s0-9]/g, '').length >= 2;
  return text.replace(/[^A-Za-z\u00c0-\u024f\u0370-\u04ff]/g, '').length >= 3;
}

function idRegex(id) {
  const name = escapeRegExp(id);
  return new RegExp(`\\bid\\s*=\\s*["']${name}["']|getElementById\\(\\s*["'\`]${name}["'\`]|["'\`(\\s,]#${name}(?![\\w-])|\\.id\\s*=\\s*["'\`]${name}["'\`]`);
}
function classRegex(cls) {
  const name = escapeRegExp(cls);
  return new RegExp(`class(?:Name)?\\s*=\\s*["'\`][^"'\`]*(?<![\\w-])${name}(?![\\w-])|classList\\.(?:add|toggle)\\([^)]*["'\`]${name}["'\`]`);
}
function styleRegex(cls) {
  return new RegExp(`(?<![\\w-])\\.${escapeRegExp(cls)}(?![\\w-])[^;{}()]*\\{`);
}
/** The lines that make things of a class (up to three) and the first line that styles them. */
function classLines(lines, cls, why) {
  const made = linesWhere(lines, regexAt(classRegex(cls)), why, 40);
  const styled = linesWhere(lines, regexAt(styleRegex(cls)), why, 40).filter((hit) => !made.some((m) => m.line === hit.line));
  return { hits: [...made.slice(0, MAX_PLACES - 1), ...styled.slice(0, 1), ...made.slice(MAX_PLACES - 1), ...styled.slice(1)], weight: made.length || 1000 + styled.length };
}
function rarestClass(lines, classes, why) {
  const found = (classes || []).map((cls) => classLines(lines, cls, why)).filter((entry) => entry.hits.length).sort((a, b) => a.weight - b.weight)[0];
  return found ? found.hits : [];
}

/**
 * Where in the page's code the clicked thing comes from. Tried in this
 * order, and the first that finds something decides `how`:
 *   its own id; its words; its field name; its rarest class; the rarest class of the boxes around it.
 * @returns {{ places: { line: number, why: string, code: string }[], total: number, how: string, sure: boolean }}
 *   places: at most four; sure: found by its own words, id or name (not only by a class); total: how many lines matched in all;
 *   how: 'id' | 'words' | 'pieces' | 'start' | 'part' | 'name' | 'class' | 'around' | '' (not found).
 */
export function locatePointed(html, target) {
  const lines = String(html || '').replace(/\r\n?/g, '\n').split('\n');
  let how = '';
  let found = [];
  const take = (hits, tag) => {
    if (!hits.length) return;
    if (!how) how = tag;
    hits.forEach((hit) => { if (!found.some((f) => f.line === hit.line)) found.push(hit); });
  };

  // Its words, where they are long enough to mean something.
  let wordHits = [];
  let wordHow = '';
  const text = clip(target?.text, 300);
  if (searchable(text)) {
    const plain = lines.map((line) => plainLine(line));
    for (const search of wordSearches(text)) {
      plain.forEach((entry, i) => {
        if (wordHits.length >= 200) return;
        const at = search.find(entry.text);
        if (at >= 0) { wordHits.push({ line: i + 1, at: entry.map[at] ?? 0, why: 'words' }); return; }
        // Words inside a tag (alt="…", placeholder="…") are not in the plain line: the line as written.
        const raw = search.find(lines[i]);
        if (raw >= 0) wordHits.push({ line: i + 1, at: raw, why: 'words' });
      });
      if (wordHits.length) { wordHow = search.how; break; }
    }
  }
  // A picture's words are its alt text: only lines that write a picture count ("Street" is in the title too).
  if (target?.kind === 'image') wordHits = wordHits.filter((hit) => /alt\b|<img\b|\.alt\b/i.test(lines[hit.line - 1]));
  const classHits = rarestClass(lines, target?.classes, 'class');

  if (target?.id) take(linesWhere(lines, regexAt(idRegex(target.id)), 'id', MAX_PLACES), 'id');
  if (wordHits.length > MAX_PLACES && !found.length) {
    // The same words on many lines ("Next" on every screen): the lines that also carry one of its classes, if any.
    const withClass = wordHits.filter((hit) => classHits.some((c) => c.line === hit.line));
    take(withClass.length ? withClass : wordHits, wordHow);
  } else if (wordHits.length <= MAX_PLACES) {
    take(wordHits, wordHow);
  }
  if (!found.length && target?.name) {
    const name = escapeRegExp(target.name);
    take(linesWhere(lines, regexAt(new RegExp(`\\bname\\s*=\\s*["']${name}["']|\\.name\\s*=\\s*["'\`]${name}["'\`]`)), 'name', 6), 'name');
  }
  if (!found.length) take(classHits, 'class');
  // Nothing of its own to go by (a bare button in a row of buttons): the rarest class of the boxes around it.
  if (!found.length) take(rarestClass(lines, target?.boxClasses, 'around'), 'around');
  const total = found.length;
  found = found.slice(0, MAX_PLACES).sort((a, b) => a.line - b.line);
  // Its own words, id or field name: the platform found the thing itself. A class only says what kind of thing it is.
  const sure = Boolean(how) && how !== 'class' && how !== 'around';
  return {
    places: found.map((hit) => ({ line: hit.line, why: hit.why, code: snippetOf(lines[hit.line - 1], hit.at) })),
    total,
    how,
    sure,
  };
}

const KIND_WORDS = {
  button: 'A button',
  image: 'A picture',
  slider: 'A slider',
  choice: 'A choice',
  field: 'An input field',
  heading: 'A heading',
  text: 'A piece of text',
};

/** One clicked thing in words, for the model. */
export function describePointed(target) {
  const what = KIND_WORDS[target.kind] || KIND_WORDS.text;
  const words = target.text ? ` with the words "${clip(target.text, 160)}"` : '';
  const file = target.file ? ` (the preview showed the file "${target.file}" there)` : '';
  const nearby = target.near ? `, under "${clip(target.near, 120)}"` : '';
  const screen = target.screen || target.counter
    ? `, on the screen ${target.screen ? `"${target.screen}"` : ''}${target.counter ? `${target.screen ? ' ' : ''}(${target.counter})` : ''}`
    : '';
  return `${what}${words}${file}${nearby}${screen}`;
}

/**
 * What the researcher pointed at, with the code the platform found for each,
 * as text for the page writer (and for the assistant model, which passes the
 * request on). '' when nothing was pointed at.
 */
export function pointedText(html, targets) {
  const list = cleanPointed(targets);
  if (!list.length) return '';
  const lines = [
    list.length === 1
      ? 'The researcher pointed at this one thing in the preview of the page ("this", "here", "这个", "这里" in their words mean it):'
      : `The researcher pointed at these ${list.length} things in the preview of the page (their words may call them 1, 2, … or ①, ②, … in this order):`,
  ];
  list.forEach((target, index) => {
    lines.push(`${index + 1}. ${describePointed(target)}.`);
    if (!html) return;
    const where = locatePointed(html, target);
    if (where.places.length && where.sure) {
      lines.push(`   The platform found it in the page's code${where.total > where.places.length ? ` (${where.total} lines match; the first ${where.places.length})` : ''}:`);
      where.places.forEach((place) => lines.push(`   - line ${place.line}: \`${place.code}\``));
    } else if (where.places.length) {
      lines.push(`   Its own words are not in the page's code as they stand on screen (the script puts them together). Its element is \`${target.path || target.tag}\`; these lines make or style things of that kind:`);
      where.places.forEach((place) => lines.push(`   - line ${place.line}: \`${place.code}\``));
    } else {
      lines.push(`   The platform did not find it in the page's code: the script probably puts it together. Its element is \`${target.path || target.tag}\`${target.open ? `, opening tag \`${target.open}\`` : ''}; find where the code makes it.`);
    }
  });
  if (html) lines.push('Change what they ask for at these places. Leave everything they did not point at or name exactly as it is.');
  return lines.join('\n');
}

function countOf(text, piece) {
  if (!piece) return 0;
  let n = 0;
  for (let at = text.indexOf(piece); at >= 0; at = text.indexOf(piece, at + piece.length)) n += 1;
  return n;
}

/**
 * For each thing pointed at: were the lines the platform found for it changed?
 * `located: false` when the platform had found no line (nothing can be said);
 * `changed: true` when at least one of its lines is no longer in the page as it was.
 * @returns {{ n: number, located: boolean, changed: boolean|null }[]}
 */
/**
 * A clicked box holds several things ("点击图片任意位置即可标记。 下一步": a hint and the button under it)
 * and the platform found it by one of them. The lines that write its other words, next to the found
 * line (a box is written in one place): a change to any of them is a change to the box. Seen on
 * production 2026-12-24: the button was renamed as the comment asked, the hint line was as before,
 * and the comment stayed open as "not changed".
 */
const NEAR_LINES = 12;
function linesOfTheRest(html, target, places) {
  const words = String(target?.text || '').split(/\s+/).map((word) => word.trim()).filter((word) => word.length >= (CJK_RE.test(word) ? 2 : 4));
  if (words.length < 2) return [];
  const lines = String(html || '').split('\n');
  const out = [];
  places.forEach((place) => {
    const from = Math.max(0, place.line - 1 - NEAR_LINES);
    const to = Math.min(lines.length - 1, place.line - 1 + NEAR_LINES);
    for (let i = from; i <= to; i += 1) {
      if (i === place.line - 1) continue;
      const plain = plainLine(lines[i]).text;
      const word = words.find((entry) => plain.includes(entry));
      if (word) out.push(snippetOf(lines[i], Math.max(0, lines[i].indexOf(word))));
    }
  });
  return [...new Set(out)];
}

export function pointedOutcome(before, after, targets) {
  const list = cleanPointed(targets);
  const was = String(before || '').replace(/\r\n?/g, '\n');
  const now = String(after || '').replace(/\r\n?/g, '\n');
  return list.map((target, index) => {
    const where = locatePointed(was, target);
    if (!where.places.length || !where.sure) return { n: index + 1, located: false, changed: null };
    const changed = where.places.some((place) => countOf(now, place.code) < countOf(was, place.code))
      // A box of several things (a hint and its button), found by one of them only: the others count too.
      || ((where.how === 'start' || where.how === 'part') && linesOfTheRest(was, target, where.places).some((code) => countOf(now, code) < countOf(was, code)));
    return { n: index + 1, located: true, changed };
  });
}
