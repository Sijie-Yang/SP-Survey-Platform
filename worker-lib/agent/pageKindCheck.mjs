/**
 * A question's `kind` is its answer family ("text", "choice", "rating", …), not its declared type.
 * A page that asks `q.kind === 'comment'` never gets true: a comment question has kind "text". The
 * branch meant for it is skipped, the question falls into the one for choices, and the screen stops
 * with a script error (bench 2026-12-24: `q.choices.forEach` on a comment question, the "about you"
 * screen never drew). Nothing here runs the page: the comparison is read from its own scripts.
 *
 * Only a value that is a question TYPE with another kind is named ("comment", "radiogroup",
 * "checkbox", "html", …). Any other word is left alone: the page may keep a `kind` on its own things.
 */
import { answerKindOf, ANSWER_SHAPES } from '../../src/lib/spSiteCore.js';
import { inlineScripts } from './pageScriptSyntax.mjs';

const KINDS = new Set([...Object.keys(ANSWER_SHAPES), 'display', 'custom', 'unsupported']);
const AFTER = /\.kind\s*[!=]==?\s*(['"])([\w-]+)\1/g;
const BEFORE = /(['"])([\w-]+)\1\s*[!=]==?\s*[\w$.[\]]*\.kind\b/g;

/** Values a page compares a `kind` with that are question types of another kind: [{ value, kind }]. */
export function mistakenKinds(html) {
  const found = new Map();
  inlineScripts(html).forEach((script) => {
    const code = String(script.code || '');
    // The platform's stand-in for SPSite, when the page carries it.
    if (/version:\s*'preview'/.test(code)) return;
    [AFTER, BEFORE].forEach((re) => {
      re.lastIndex = 0;
      let match;
      while ((match = re.exec(code))) {
        const value = match[2];
        if (KINDS.has(value)) continue;
        const kind = answerKindOf({ type: value });
        if (kind !== 'unsupported' && kind !== value) found.set(value, kind);
      }
    });
  });
  return [...found].map(([value, kind]) => ({ value, kind }));
}

/** The same as problems for the page writer's repair round: [{ path, message }] (one, naming every such value). */
export function kindProblems(html) {
  const wrong = mistakenKinds(html);
  if (!wrong.length) return [];
  const each = wrong.map(({ value, kind }) => `a "${value}" question has kind "${kind}"`).join('; ');
  return [{
    path: 'index.html',
    message: `The page compares a question's kind with ${wrong.map(({ value }) => `"${value}"`).join(', ')}, which is never true: kind is the answer family (${[...KINDS].filter((k) => k !== 'unsupported').join(', ')}), and ${each}. That branch is skipped and the question is drawn by the wrong one. Compare q.type with the declared type (q.type === "${wrong[0].value}"), or q.kind with "${wrong[0].kind}".`,
  }];
}
