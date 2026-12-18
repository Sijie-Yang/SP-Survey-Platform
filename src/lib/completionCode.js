// One completion code for everyone who finishes a study.
//
// A researcher who pays through a panel (Credamo, 回响数据, a course) often has
// one code to hand to every participant who finished. Set on the survey as
// `completionCode`, the platform shows it on its own thank-you page, after the
// answers are saved, and records it as the response's completion_code. Without
// one, each participant gets a code of their own (generateCompletionCode).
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
