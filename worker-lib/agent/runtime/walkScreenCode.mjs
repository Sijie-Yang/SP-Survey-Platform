/**
 * The page's code for a request to check (Studio's walk-through button "Let AI check it").
 *
 * The assistant model must decide whether a screen works. It can only do that
 * from the code, and whether it gets the code must not hang on which view of
 * the draft it happens to ask for: the platform reads the page itself and
 * hands over the part in question. Plain code, no model.
 *
 *   - Data the page carries (long JSON, pictures written into the page) and
 *     the survey JSON are left out: the study state already lists the questions.
 *   - A page whose code is short is handed over whole.
 *   - A longer page: the lines around the screen where the walk-through
 *     stopped, the button it pressed last, and the questions it never saw
 *     recorded, found by their words.
 */
import { holdPageData } from '../spSchemeLargePage.mjs';
import { locatePointed } from '../pointedTargets.mjs';

// About what the page writer reads whole too; a typical AI-written page is 30-50 thousand characters.
export const WHOLE_PAGE_CHARS = 60000;
export const EXCERPT_CHARS = 12000;
const AROUND_LINES = [45, 30, 20, 12, 6];
const LONG_LINE = 600;

const clip = (value, max) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The page without what the model does not need here: carried data, the survey JSON. */
function codeOnly(html) {
  const { page } = holdPageData(html);
  return page
    .replace(/(<script\b[^>]*\bid=["']sp-scheme["'][^>]*>)[\s\S]*?(<\/script>)/i, '$1 (the survey JSON: its questions are listed in the study state) $2')
    .replace(/\r\n?/g, '\n');
}

/** Lines that hold the words (or the quoted name) of each thing to look for. */
function linesFor(code, facts) {
  const hits = [];
  const lines = code.split('\n');
  const add = (target) => locatePointed(code, target).places.forEach((place) => {
    hits.push(place.line);
    // Words kept in a table of texts (rateTitle: 'Please rate…'): the screen is where that key is used.
    const key = /([A-Za-z_$][\w$]*)\s*:\s*['"`]/.exec(lines[place.line - 1] || '')?.[1];
    if (!key || key.length < 3) return;
    const used = new RegExp(`\\.${key.replace(/\$/g, '\\$')}\\b`);
    let found = 0;
    for (let i = 0; i < lines.length && found < 3; i += 1) {
      if (i + 1 !== place.line && used.test(lines[i])) { hits.push(i + 1); found += 1; }
    }
  });
  const screen = clip(facts?.stoppedAt, 120);
  const button = clip(facts?.button, 60);
  if (screen) add({ kind: 'text', text: screen });
  if (button) add({ kind: 'button', text: button });
  const names = (Array.isArray(facts?.neverRecorded) ? facts.neverRecorded : [])
    .map((item) => clip(typeof item === 'object' ? item?.name : item, 60)).filter(Boolean).slice(0, 6);
  if (names.length) {
    names.forEach((name) => {
      let found = 0;
      for (let i = 0; i < lines.length && found < 2; i += 1) {
        if (lines[i].includes(`'${name}'`) || lines[i].includes(`"${name}"`)) { hits.push(i + 1); found += 1; }
      }
    });
  }
  return [...new Set(hits)].sort((a, b) => a - b);
}

/**
 * @param {string} html  the page as saved
 * @param {{ stoppedAt?: string, button?: string, neverRecorded?: any[] }} facts  what the walk-through reported
 * @returns {{ text: string, whole: boolean } | null}  null: no page, or nothing of it could be found
 */
export function walkScreenCode(html, facts = {}) {
  if (!html || typeof html !== 'string') return null;
  const code = codeOnly(html);
  if (code.length <= WHOLE_PAGE_CHARS) return { text: code.trim(), whole: true };
  const lines = code.split('\n');
  const centres = linesFor(code, facts);
  if (!centres.length) return null;
  // Windows around each place, joined where they meet; narrower windows when they do not all fit.
  const build = (around) => {
    const spans = [];
    centres.slice(0, 10).forEach((line) => {
      const from = Math.max(1, line - around);
      const to = Math.min(lines.length, line + around);
      const last = spans[spans.length - 1];
      if (last && from <= last.to + 1) last.to = Math.max(last.to, to);
      else spans.push({ from, to });
    });
    return spans.map((span) => {
      const body = lines.slice(span.from - 1, span.to)
        .map((line) => (line.length > LONG_LINE ? `${line.slice(0, LONG_LINE)} …` : line)).join('\n');
      return `--- lines ${span.from}-${span.to} of ${lines.length} ---\n${body}`;
    });
  };
  let parts = [];
  for (const around of AROUND_LINES) {
    parts = build(around);
    if (parts.join('\n').length <= EXCERPT_CHARS) return { text: parts.join('\n'), whole: false };
  }
  return { text: parts.join('\n').slice(0, EXCERPT_CHARS), whole: false };
}

/** The block for the model: the code, and how to read it. '' when there is no code to give. */
export function walkScreenCodeBlock(html, facts = {}) {
  const found = walkScreenCode(html, facts);
  if (!found) return '';
  const what = found.whole
    ? 'The page\'s code as it is saved now (read by the platform just now; data the page carries is left out)'
    : 'The parts of the page\'s code around that screen (read by the platform just now; the page is longer than this)';
  return `${what}:\n<page-code>\n${found.text}\n</page-code>\nJudge the screen from this code, not from the list of questions: what is shown there, what a participant must do, when the button that goes on can be pressed, and whether the answer is recorded. Say only what the code shows.`;
}
