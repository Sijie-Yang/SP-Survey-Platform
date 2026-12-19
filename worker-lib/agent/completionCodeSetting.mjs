/**
 * survey_set_completion_code: whether the study shows a completion code, and
 * which one.
 *
 * Off by default: the thank-you page shows no code. Turned on, each participant
 * gets a code of their own, or, when a fixed code is set (a panel's code that
 * everyone gets), that code (src/lib/completionCode.js). Same switch as the
 * study's Settings window.
 *
 * Plain code on purpose: it changes these settings of the draft and nothing
 * else. The page is not written again, so a working page cannot break and no
 * code ever ends up printed in it (seen on production: an assistant asked for
 * a completion code wrote one into the page, and participants saw two).
 */
import { cleanCode } from '../../src/lib/recruitment.js';

export const SET_COMPLETION_CODE_TOOL = 'survey_set_completion_code';

export const SET_COMPLETION_CODE_DESCRIPTION = 'Turn the study\'s completion code on or off, and set or remove its fixed code. Off (the default): the thank-you page shows no code. On: the platform\'s thank-you page shows a code after the answers are saved and stores it with each response: a random code of each participant\'s own, or, when a fixed code is set, that ONE code for everyone (a recruitment panel\'s code). Pass on:true with no code for a random code per participant; pass code (letters, digits, "-" and "_") for a fixed code (this turns codes on); pass on:false to turn codes off (this also removes the fixed code); pass code "" to remove the fixed code and keep random codes on. Use this whenever a researcher asks for, or asks to remove, a completion code, a payment code or a finish code: it changes these settings and never the page. Never put such a code into the page with another tool. When the researcher wants a code but gave none, turn codes on with random codes; do not invent a fixed code.';

export const SET_COMPLETION_CODE_PARAMETERS = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    on: { type: 'boolean', description: 'true: show a completion code on the thank-you page; false: show none. Leave out when only setting or removing the fixed code.' },
    code: { type: 'string', description: 'A fixed code exactly as the researcher gave it (turns codes on), or "" to remove the fixed code. Leave out to keep it as it is.' },
  },
});

function fail(message, code) {
  return Object.assign(new Error(message), { status: 400, code });
}

function shownText(on, code) {
  if (!on) return 'Completion codes are off: the thank-you page shows no code.';
  return code
    ? `Everyone who finishes sees the code ${code} on the thank-you page, after their answers are saved.`
    : 'Each participant gets a random code of their own on the thank-you page, after their answers are saved.';
}

/**
 * @param {{ on?: boolean, code?: string }|string} args  (a plain string = { code })
 * @param {{ read: Function, save: Function }} io  read() → { surveyConfig, draftUpdatedAt, publishedVersion };
 *   save({ surveyConfig, expectedDraftUpdatedAt, writer }) → { draftUpdatedAt, surveyConfig }
 */
export async function setCompletionCode(args, { read, save }) {
  const input = typeof args === 'object' && args !== null ? args : { code: args };
  const hasCode = input.code !== undefined && input.code !== null;
  const text = hasCode ? String(input.code).trim() : '';
  const code = cleanCode(text);
  if (text && !code) {
    throw fail('A completion code may hold letters, digits, "-" and "_" only, at most 64 characters. Nothing was changed.', 'INVALID_COMPLETION_CODE');
  }
  if (input.on === false && code) {
    throw fail('Codes cannot be off and have a fixed code at the same time: pass on:false alone to turn codes off, or the code alone to set it. Nothing was changed.', 'INVALID_COMPLETION_CODE');
  }
  const draft = await read();
  const config = draft?.surveyConfig || {};
  const beforeCode = cleanCode(config.completionCode);
  const beforeOn = config.completionCodeOn === true || Boolean(beforeCode);

  let nextOn = beforeOn;
  let nextCode = beforeCode;
  if (input.on === false) { nextOn = false; nextCode = ''; }
  if (input.on === true) nextOn = true;
  if (hasCode) {
    nextCode = code;
    if (code) nextOn = true;
  }
  // What participants open is the published version, when there is one.
  const published = Number(draft?.publishedVersion) > 0;
  const shown = shownText(nextOn, nextCode);
  if (nextOn === beforeOn && nextCode === beforeCode) {
    return {
      summary: !nextOn ? 'Completion codes were already off' : nextCode ? `The completion code already was ${nextCode}` : 'Random completion codes were already on',
      saved: true,
      settingUnchanged: true,
      completionCodeOn: nextOn,
      completionCode: nextCode || null,
      note: `Nothing needed changing. ${shown}`,
      draftUpdatedAt: draft?.draftUpdatedAt || null,
      surveyConfig: config,
    };
  }
  const next = { ...config };
  delete next.completionCodeOn;
  delete next.completionCode;
  if (nextOn) next.completionCodeOn = true;
  if (nextOn && nextCode) next.completionCode = nextCode;
  const saved = await save({
    surveyConfig: next,
    expectedDraftUpdatedAt: draft?.draftUpdatedAt,
    writer: { tool: SET_COMPLETION_CODE_TOOL },
  });
  const summary = !nextOn
    ? 'Completion codes turned off'
    : nextCode
      ? `Completion code set to ${nextCode}`
      : beforeCode ? 'Fixed completion code removed; random codes stay on' : 'Random completion codes turned on';
  return {
    summary,
    saved: true,
    completionCodeOn: nextOn,
    completionCode: nextCode || null,
    previousCompletionCode: beforeCode || null,
    pageChanged: false,
    note: `${shown} The page itself was not changed.${published ? ' The study is published: tell the researcher this takes effect for participants after they publish again.' : ''}`,
    ...(published ? { needsPublish: true } : {}),
    draftUpdatedAt: saved?.draftUpdatedAt || null,
    surveyConfig: saved?.surveyConfig || next,
  };
}
