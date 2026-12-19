// One completion code for everyone who finishes a study.
//
// A researcher who pays through a panel (Credamo, 回响数据, a course) often has
// one code to hand to every participant who finished. Set on the survey as
// `completionCode`, the platform shows it on its own thank-you page, after the
// answers are saved, and records it as the response's completion_code.
//
// Codes are off unless the researcher asks for them: the switch `completionCodeOn`
// (Studio Settings) turns them on, and each participant then gets a code of their
// own (generateCompletionCode) unless a fixed code is set. A fixed code counts as
// on by itself. Off = the thank-you page shows no code and none is stored, so a
// page that prints its own code is not followed by a second, different one.
// Plain code: nothing here depends on a model.
import { cleanCode } from './recruitment.js';

/** The study's own completion code, or '' when none is set (or it is not a usable code). */
export function studyCompletionCode(config) {
  return cleanCode(config?.completionCode);
}

/** What a field for the code may hold: letters, digits, "-" and "_", at most 64. */
export function isUsableCompletionCode(value) {
  const text = String(value ?? '').trim();
  return !text || Boolean(cleanCode(text));
}

/** Whether the thank-you page shows a completion code at all. */
export function completionCodeOn(config) {
  return config?.completionCodeOn === true || Boolean(studyCompletionCode(config));
}

/**
 * The code this participant gets: the fixed code, else one of their own made by
 * `generate(participantId)` when codes are on, else '' (no code shown or stored).
 */
export function participantCompletionCode(config, participantId, generate) {
  if (!completionCodeOn(config)) return '';
  return studyCompletionCode(config) || generate(participantId);
}
