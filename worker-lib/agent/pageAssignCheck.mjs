/**
 * A group or condition given with SPSite.assign(name, choices) that the survey does not declare.
 *
 * SPSite.assign records the participant's group only under a declared question of that name. Without
 * one the group is shown to the participant (different wording per group) but kept nowhere: the
 * download has no column for it and the groups cannot be told apart in the analysis (self test
 * 2026-12-28: "4 groups, different rating instructions", SPSite.assign('park_group', […]) with no
 * question park_group; 3 fills saved, no group in the data). Read from the page's own scripts, nothing is run.
 */
import { extractEmbeddedScheme, flatElements } from '../../src/lib/spSiteCore.js';
import { inlineScripts } from './pageScriptSyntax.mjs';

const CALL = /SPSite\s*\.\s*assign\(\s*(['"])([\w-]+)\1/g;

/** Names given to SPSite.assign that no question of the survey has: ['park_group']. */
export function undeclaredAssignments(html) {
  const scheme = extractEmbeddedScheme(html);
  if (!scheme || scheme.__invalid) return [];
  const declared = new Set();
  flatElements(scheme.survey?.pages || scheme.pages || []).forEach(({ element }) => {
    if (element?.name) declared.add(element.name);
  });
  const code = inlineScripts(html).map((script) => String(script.code || '')).filter((text) => !/version:\s*'preview'/.test(text)).join('\n');
  const found = new Set();
  CALL.lastIndex = 0;
  let match;
  while ((match = CALL.exec(code))) if (!declared.has(match[2])) found.add(match[2]);
  return [...found];
}

/** The same as problems for the page writer's repair round: [{ path, message }]. */
export function assignProblems(html) {
  return undeclaredAssignments(html).map((name) => ({
    path: 'index.html',
    message: `The page puts each participant in a group with SPSite.assign("${name}", …), but the survey declares no question "${name}", so the group is recorded nowhere and the data cannot tell the groups apart. Declare it in the survey JSON: { "type": "radiogroup", "name": "${name}", "title": "Group (given by the platform)", "choices": [the same choices as in SPSite.assign] }. Do not show it as a question: SPSite.assign records the answer itself.`,
  }));
}
