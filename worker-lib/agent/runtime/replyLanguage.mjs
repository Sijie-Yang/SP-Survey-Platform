/**
 * The language of the reply, said with the message itself when the platform can tell.
 *
 * The prompt asks for a reply in the language of the researcher's latest message, and the free models
 * do not keep to it when everything around the message is in another language: an English question in
 * a study written in Chinese was answered in Chinese (DeepSeek V4.1 Flash, production, 2026-12-18,
 * before and after the rule was added to the prompt). So the one case that is certain is said in
 * plain words next to the message: an English message from a researcher whose interface is not Chinese.
 *
 * With the Chinese interface nothing is added: an English text there is as often a questionnaire
 * pasted by a Chinese-speaking researcher as a message from an English-speaking one.
 */

const QUOTED = /“[^”]*”|"[^"]*"|「[^」]*」|『[^』]*』|`[^`]*`/g;
const OTHER_SCRIPT = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff\u0e00-\u0e7f]/;
const ENGLISH_WORDS = new Set(('the and is are was will would can could should do does did have has how what why which when where who '
  + 'please make change add remove it this that these those of to in on for with each every not yes no my me you a an').split(' '));

/** True for a message written in English (words in quotes do not count: a quoted title may be in any language). */
export function writtenInEnglish(message) {
  const text = String(message || '').replace(QUOTED, ' ');
  if (OTHER_SCRIPT.test(text)) return false;
  const words = (text.toLowerCase().match(/[a-zà-ÿ']+/g) || []);
  if (words.length < 4) return false;
  const known = words.filter((word) => ENGLISH_WORDS.has(word)).length;
  return known >= 2 && known / words.length >= 0.2;
}

/** A line to put under the researcher's message, or ''. */
export function replyLanguageNote(message, uiLanguage = '') {
  if (/^zh/i.test(String(uiLanguage || ''))) return '';
  if (!writtenInEnglish(message)) return '';
  return '\n[The researcher wrote this message in English: write your reply in English, whatever language the survey and the earlier turns are in. What participants read stays in the survey\'s language unless the researcher asks to change it.]';
}
