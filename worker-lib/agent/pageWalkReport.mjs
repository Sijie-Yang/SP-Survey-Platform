/**
 * What the server's walk of a page (pageWalkServer.mjs) said, for the places that use it:
 * the page writer (one repair round for a proven fault), the model bench and the MCP import (reported).
 */
/** One walk; a walk that throws counts as not run. */
export async function walkOnce(walk, html) {
  try {
    const out = await walk(html);
    return out && typeof out === 'object' ? out : { ran: false, reason: 'browser_failed' };
  } catch (error) {
    return { ran: false, reason: 'browser_failed', error: String(error?.message || error).slice(0, 200) };
  }
}

export function walkOutcome(walked) {
  if (!walked?.ran) return 'skipped';
  return ['passed', 'broken', 'unsure', 'not_walked'].includes(walked.verdict) ? walked.verdict : 'skipped';
}

/** What a walk said, small enough for a result line. */
export function walkBrief(walked) {
  const keep = ['ran', 'verdict', 'kind', 'screen', 'position', 'total', 'error', 'questions', 'neverRecorded', 'reason', 'ms', 'browserMs', 'repairedFrom'];
  return Object.fromEntries(keep.filter((key) => walked?.[key] != null && walked[key] !== '').map((key) => [key, walked[key]]));
}

const WALK_FAULTS = {
  mismatch: 'the page recorded an answer that the platform refused, so the participant cannot go on from there',
  broken: 'the page threw a script error and stopped',
  screen_broken: 'a screen of the page\'s contents does not open',
  early_end: 'on one path the page ends the survey while required questions are still unanswered',
  repeats: 'with every round the page stores all earlier rounds again',
  overwrites: 'a question that holds one answer is answered again on screen after screen, each answer replacing the last',
  unshown: 'the page records answers for an image question whose pictures it never read, so they would be stored with pictures nobody saw',
  blank: 'the page put a picture on screen with no file address (an empty frame)',
  deadbox: 'clicking a choice\'s box does not tick it (only clicking its words does)',
  unrecorded: 'the page reaches its submit and it is refused every time: required questions are never recorded',
  goes_back: 'a button sends participants back to a screen they finished and the page goes round without reaching the end',
};

/** Where the walk stopped and what it proves, in one sentence. */
export function walkFaultText(walked) {
  const where = walked?.screen ? ` on the screen "${walked.screen}"${walked.position ? ` (screen ${walked.position} of ${walked.total})` : ''}` : '';
  const what = WALK_FAULTS[walked?.kind] || 'the page cannot be finished';
  const names = Array.isArray(walked?.questions) && walked.questions.length ? ` Questions: ${walked.questions.join(', ')}.` : '';
  const said = walked?.error ? ` What the platform got: "${String(walked.error).slice(0, 300)}".` : '';
  return `The platform opened the page in a real browser and went through it like a participant${where}: ${what}.${names}${said}`;
}

/** The walk's proven fault, worded for the model's repair round. */
export function walkProblem(walked) {
  return {
    path: 'walk',
    message: `${walkFaultText(walked).replace('opened the page', 'opened your page')} Fix the cause in the page's code. Keep every requirement for participants (never make a forward button always clickable, never drop a required question to get past this), and keep the wording, the questions and the look.`,
  };
}

/**
 * The walk reached the end, but only by going past a screen, and these questions were never recorded.
 * That proves nothing, so this is a question to the model, which may answer that the page is right.
 */
export function walkDoubt(walked) {
  const names = (walked?.neverRecorded || []).slice(0, 10).join(', ');
  return {
    path: 'walk',
    message: `The platform opened your page in a real browser and went through it like a participant. It reached the end only by going past a screen it could not finish, and these questions were never recorded: ${names}. This may be the platform's walk and not your page. Read the code of the screens that record these questions and check: after a participant does what the screen asks (for "pick 3", exactly 3 picks), is the forward button on and visible, does pressing it call SPSite.answer with a value of the declared kind, and does the page move on when that answer is accepted? If all of that holds, answer with only: OK. If you find a fault, fix it (keep every requirement for participants, the wording, the questions and the look) and answer with the complete corrected index.html in one \`\`\`html block.`,
  };
}
