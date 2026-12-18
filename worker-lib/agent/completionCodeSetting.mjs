/**
 * survey_set_completion_code: one fixed completion code for a study.
 *
 * Without it every participant gets a code of their own on the platform's
 * thank-you page. A researcher who pays through a panel that wants one code
 * from everyone sets it here; the thank-you page then shows that code, after
 * the answers are saved (src/lib/completionCode.js).
 *
 * Plain code on purpose: it changes this one setting of the draft and nothing
 * else. The page is not written again, so a working page cannot break and no
 * code ever ends up printed in it (seen on production: an assistant asked for
 * a completion code wrote one into the page, and participants saw two).
 */
import { cleanCode } from '../../src/lib/recruitment.js';

export const SET_COMPLETION_CODE_TOOL = 'survey_set_completion_code';

export const SET_COMPLETION_CODE_DESCRIPTION = 'Set, change or remove the study\'s fixed completion code: ONE code that everyone who finishes gets (a recruitment panel\'s code). The platform\'s thank-you page shows it after the answers are saved and stores it with each response. Pass code (letters, digits, "-" and "_"); pass an empty code to remove it, and each participant again gets a code of their own made by the platform. Use this whenever a researcher asks for a completion code, a payment code or a finish code: it changes this one setting and never the page. Never put such a code into the page with another tool. When no code was given, do not invent one: say that every participant already gets their own code on the thank-you page, and ask for the code only if their panel needs one fixed code.';

export const SET_COMPLETION_CODE_PARAMETERS = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['code'],
  properties: {
    code: { type: 'string', description: 'The code as the researcher gave it, or "" to remove the fixed code.' },
  },
});

function fail(message, code) {
  return Object.assign(new Error(message), { status: 400, code });
}

/**
 * @param {string} rawCode
 * @param {{ read: Function, save: Function }} io  read() → { surveyConfig, draftUpdatedAt, publishedVersion };
 *   save({ surveyConfig, expectedDraftUpdatedAt, writer }) → { draftUpdatedAt, surveyConfig }
 */
export async function setCompletionCode(rawCode, { read, save }) {
  const text = String(rawCode ?? '').trim();
  const code = cleanCode(text);
  if (text && !code) {
    throw fail('A completion code may hold letters, digits, "-" and "_" only, at most 64 characters. Nothing was changed.', 'INVALID_COMPLETION_CODE');
  }
  const draft = await read();
  const config = draft?.surveyConfig || {};
  const before = cleanCode(config.completionCode);
  // What participants open is the published version, when there is one.
  const published = Number(draft?.publishedVersion) > 0;
  const shown = code
    ? `Everyone who finishes sees the code ${code} on the thank-you page, after their answers are saved.`
    : 'There is no fixed code: each participant gets a code of their own on the thank-you page.';
  if (before === code) {
    return {
      summary: code ? `The completion code already was ${code}` : 'The study had no fixed completion code',
      saved: true,
      settingUnchanged: true,
      completionCode: code || null,
      note: `Nothing needed changing. ${shown}`,
      draftUpdatedAt: draft?.draftUpdatedAt || null,
      surveyConfig: config,
    };
  }
  const next = { ...config };
  if (code) next.completionCode = code;
  else delete next.completionCode;
  const saved = await save({
    surveyConfig: next,
    expectedDraftUpdatedAt: draft?.draftUpdatedAt,
    writer: { tool: SET_COMPLETION_CODE_TOOL },
  });
  return {
    summary: code ? `Completion code set to ${code}` : 'Fixed completion code removed',
    saved: true,
    completionCode: code || null,
    previousCompletionCode: before || null,
    pageChanged: false,
    note: `${shown} The page itself was not changed.${published ? ' The study is published: tell the researcher this takes effect for participants after they publish again.' : ''}`,
    ...(published ? { needsPublish: true } : {}),
    draftUpdatedAt: saved?.draftUpdatedAt || null,
    surveyConfig: saved?.surveyConfig || next,
  };
}
