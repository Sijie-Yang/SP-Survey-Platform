/**
 * A page whose script has a syntax error never runs: the browser drops the
 * whole script and participants see only the loading text. The import check
 * reads the embedded survey JSON, not the code, so such a page used to be
 * saved as fine. This module parses every inline script of a page (no code is
 * run) and reports each syntax error with its place in the page and the line
 * itself, in the shape of the import check's problems, so the page writer's
 * own repair round gets the exact line to fix.
 */
import { parse } from 'acorn';

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
// Types a browser runs as JavaScript; anything else (JSON, templates) is data.
const JS_TYPES = new Set(['', 'module', 'text/javascript', 'application/javascript', 'text/ecmascript', 'application/ecmascript', 'text/jscript', 'text/livescript', 'application/x-javascript', 'text/x-javascript']);
const MAX_LINE_CHARS = 200;
const MAX_PROBLEMS = 5;

function attribute(tag, name) {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag);
  return match ? String(match[1] ?? match[2] ?? match[3] ?? '') : null;
}

/** The inline scripts a browser would run: their code, the page line they start on, and whether they are modules. */
export function inlineScripts(html) {
  const page = String(html || '');
  const scripts = [];
  SCRIPT_RE.lastIndex = 0;
  let match;
  while ((match = SCRIPT_RE.exec(page))) {
    const tag = match[1] || '';
    if (/(?:^|\s)src\s*=/i.test(tag)) continue;
    const type = (attribute(tag, 'type') || '').trim().toLowerCase().split(';')[0];
    if (!JS_TYPES.has(type)) continue;
    const code = match[2] || '';
    if (!code.trim()) continue;
    const codeStart = match.index + match[0].indexOf('>') + 1;
    scripts.push({ code, module: type === 'module', startLine: page.slice(0, codeStart).split('\n').length });
  }
  return scripts;
}

function clip(line) {
  const text = String(line || '').trim();
  return text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS)}…` : text;
}

/**
 * The syntax errors of a page's inline scripts (one per script: after the
 * first error the rest of that script cannot be read).
 * @returns {{ path: string, message: string, line: number }[]}
 */
export function scriptSyntaxProblems(html) {
  const problems = [];
  for (const script of inlineScripts(html)) {
    if (problems.length >= MAX_PROBLEMS) break;
    try {
      parse(script.code, { ecmaVersion: 'latest', sourceType: script.module ? 'module' : 'script', allowHashBang: true });
    } catch (error) {
      // Anything but a located syntax error is the parser's trouble, not the page's: never a reason to refuse a page.
      if (!(error instanceof SyntaxError) || !error.loc) continue;
      const lines = script.code.split('\n');
      const at = error.loc.line;
      const line = script.startLine + at - 1;
      const reason = String(error.message || '').replace(/\s*\(\d+:\d+\)\s*$/, '');
      const before = clip(lines[at - 2]);
      problems.push({
        path: 'index.html',
        line,
        message: `The page's script has a syntax error at line ${line} of the page (${reason}). The line is: \`${clip(lines[at - 1])}\`${before ? `, after the line: \`${before}\`` : ''}. A browser does not run any of a script that has a syntax error, so participants would see only the loading text. Correct the code there and leave everything else as it is.`,
      });
    }
  }
  const cut = unclosedScript(html);
  if (cut) problems.push(cut);
  return problems;
}

/**
 * A page whose last script is never closed: the model's answer stopped before the end of the page
 * (it ran out of room), so the rest of the code is missing. The loop above only reads closed
 * scripts, so such a page used to pass (2026-12-20: a page cut off in the middle of a function was
 * saved, and its preview never got past the loading text).
 */
export function unclosedScript(html) {
  const page = String(html || '');
  const lastOpen = page.search(/<script\b[^>]*>(?![\s\S]*<script\b)/i);
  if (lastOpen < 0) return null;
  if (/<\/script\s*>/i.test(page.slice(lastOpen))) return null;
  const tail = page.trimEnd().split('\n').slice(-1)[0];
  return {
    path: 'index.html',
    cutOff: true,
    line: page.split('\n').length,
    message: `The page is cut off: its last script is never closed and the page ends in the middle of the code (last line: \`${clip(tail)}\`). The answer stopped before the end of the page, so everything after that line is missing and the page would never load.`,
  };
}
