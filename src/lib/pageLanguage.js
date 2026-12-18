/**
 * Which language a participant was reading on an AI-written (SP-Scheme) page.
 *
 * A page may offer several languages and switch its own text, so the study's
 * one `locale` does not say which one this participant saw. The page's runtime
 * sends the text on screen and its <html lang>; this decides the language from
 * them, with fixed rules (no model): the writing system first (Chinese,
 * Japanese, Korean or Latin letters), then common words for the languages
 * written in Latin letters, then the page's own lang attribute, then the study's
 * language. The thank-you screen and the completion code use the result.
 */

import { UI_LANGUAGES, normalizeUiLanguage } from './uiLanguages';

const KNOWN = new Set(UI_LANGUAGES.map((item) => item.id));
const LATIN_LANGUAGES = ['en', 'es', 'fr', 'de', 'pt', 'fi'];

// Characters written only one way: Traditional on the left, Simplified on the right.
const TRADITIONAL = '們這個來說時會對國學過還為與嗎點體區問題請選擇圖張樣後實驗謝參調查開始繼續頁輸應覺環聲讓';
const SIMPLIFIED = '们这个来说时会对国学过还为与吗点体区问题请选择图张样后实验谢参调查开始继续页输应觉环声让';

// Short words that are common in one of these languages and rare in the others.
const COMMON_WORDS = {
  en: ['the', 'and', 'you', 'your', 'please', 'which', 'this', 'with', 'how', 'what', 'image', 'next', 'are', 'for', 'of'],
  es: ['el', 'la', 'los', 'las', 'que', 'por', 'una', 'para', 'con', 'cuál', 'imagen', 'siguiente', 'usted', 'es', 'del'],
  fr: ['le', 'les', 'des', 'est', 'vous', 'votre', 'une', 'pour', 'avec', 'quelle', 'suivant', 'du', 'et', 'au', 'sur'],
  de: ['der', 'die', 'das', 'und', 'sie', 'ist', 'ein', 'eine', 'nicht', 'mit', 'bild', 'weiter', 'welches', 'zu', 'den'],
  pt: ['o', 'os', 'as', 'que', 'não', 'você', 'uma', 'para', 'com', 'qual', 'imagem', 'próximo', 'do', 'da', 'em'],
  fi: ['ja', 'on', 'kuva', 'seuraava', 'mikä', 'että', 'tai', 'ei', 'sinun', 'kuvaa', 'kyselyyn', 'vastaa', 'kiitos', 'valitse', 'tämä'],
};

function count(text, re) {
  const hits = text.match(re);
  return hits ? hits.length : 0;
}

function countChars(text, chars) {
  let n = 0;
  for (const ch of text) if (chars.includes(ch)) n += 1;
  return n;
}

/** The page's lang attribute as one of the site's languages, or '' when it names none of them. */
function langAttribute(raw) {
  const lower = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
  if (!lower) return '';
  if (lower.startsWith('zh')) return /tw|hk|mo|hant/.test(lower) ? 'zh-TW' : 'zh';
  const base = lower.split('-')[0];
  return KNOWN.has(base) ? base : '';
}

function latinLanguage(text) {
  const words = String(text || '').toLowerCase().match(/[a-zà-ÿäöåüßñçãõ]+/g) || [];
  const scores = {};
  LATIN_LANGUAGES.forEach((code) => { scores[code] = 0; });
  const sets = Object.fromEntries(LATIN_LANGUAGES.map((code) => [code, new Set(COMMON_WORDS[code])]));
  words.forEach((word) => LATIN_LANGUAGES.forEach((code) => { if (sets[code].has(word)) scores[code] += 1; }));
  const ranked = LATIN_LANGUAGES.slice().sort((a, b) => scores[b] - scores[a]);
  const [best, second] = ranked;
  // Clearly ahead: at least three hits and half again as many as the next language.
  if (scores[best] >= 3 && scores[best] >= scores[second] * 1.5) return best;
  return '';
}

/**
 * page: { lang, text } as the page's runtime sent it. fallback: the study's language.
 * Returns one of the site's language ids ('en', 'zh', 'zh-TW', 'ja', …), or '' when
 * the page gave nothing to go on (the caller keeps what it had).
 */
export function detectPageLanguage(page, fallback = '') {
  if (!page || typeof page !== 'object') return '';
  const text = String(page.text || '').slice(0, 6000);
  const attr = langAttribute(page.lang);
  const kana = count(text, /[\u3040-\u30ff]/g);
  const hangul = count(text, /[\uac00-\ud7af\u1100-\u11ff]/g);
  const han = count(text, /[\u4e00-\u9fff\u3400-\u4dbf]/g);
  const latin = count(text, /[A-Za-zÀ-ÿ]/g);
  // One Chinese, Japanese or Korean character carries about as much as three Latin letters.
  const cjk = (kana + hangul + han) * 3;
  if (cjk + latin < 12) return attr;
  if (cjk >= latin) {
    if (hangul > 0 && hangul >= han && hangul >= kana) return 'ko';
    if (kana >= 3 && kana * 5 >= han) return 'ja';
    if (attr === 'ja' && kana > 0) return 'ja';
    const trad = countChars(text, TRADITIONAL);
    const simp = countChars(text, SIMPLIFIED);
    if (trad > simp) return 'zh-TW';
    if (simp > trad) return 'zh';
    return attr === 'zh-TW' ? 'zh-TW' : 'zh';
  }
  const byWords = latinLanguage(text);
  if (byWords) return byWords;
  if (LATIN_LANGUAGES.includes(attr)) return attr;
  const study = normalizeUiLanguage(fallback);
  return LATIN_LANGUAGES.includes(study) ? study : 'en';
}

/** True when a page message carries enough text to decide on (a short "Submitting…" does not). */
export function pageHasText(page) {
  const text = String(page?.text || '');
  return count(text, /[A-Za-zÀ-ÿ]/g) + count(text, /[\u3040-\u30ff\uac00-\ud7af\u4e00-\u9fff]/g) * 3 >= 12;
}
