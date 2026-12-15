// A page written in several languages declares its texts as { en: '…', zh: '…' }
// (also SurveyJS's { default: '…', zh: '…' }). The participant page picks one
// by the participant's language; the researcher's screens show one too, so
// they never have to handle the object form.

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Keys that hold a text shown to people. Only values under these keys are turned into one string.
const TEXT_KEYS = new Set([
  'title', 'description', 'text', 'label', 'labelTrue', 'labelFalse', 'minRateDescription', 'maxRateDescription',
  'placeholder', 'placeHolder', 'html', 'requiredErrorText', 'completedHtml', 'completeText', 'startSurveyText',
  'pagePrevText', 'pageNextText', 'otherText', 'noneText', 'leftLabel', 'rightLabel', 'minLabel', 'maxLabel', 'prompt', 'question',
]);

/** True for { en: '…', zh: '…' }: a plain object with at least one entry, all of them strings. */
export function isTextByLanguage(value) {
  if (!isPlainObject(value)) return false;
  const values = Object.values(value);
  return values.length > 0 && values.every((v) => typeof v === 'string');
}

/** One string for a text that may be given per language. `language` is the reader's (e.g. 'zh-CN', 'en'). */
export function plainText(value, language = '') {
  if (value == null) return '';
  if (!isPlainObject(value)) return typeof value === 'string' ? value : String(value);
  const lang = String(language || '').toLowerCase();
  const short = lang.split(/[-_]/)[0];
  const byKey = Object.fromEntries(Object.entries(value).map(([k, v]) => [String(k).toLowerCase(), v]));
  const sameFamily = Object.keys(byKey).find((k) => short && k.split(/[-_]/)[0] === short);
  const hit = [byKey[lang], byKey[short], sameFamily ? byKey[sameFamily] : undefined, byKey.default, byKey.en, ...Object.values(value)]
    .find((v) => typeof v === 'string' && v.trim());
  return hit == null ? '' : String(hit);
}

function plainNode(node, language) {
  if (Array.isArray(node)) {
    let changed = false;
    const out = node.map((item) => { const next = plainNode(item, language); if (next !== item) changed = true; return next; });
    return changed ? out : node;
  }
  if (!isPlainObject(node)) return node;
  let changed = false;
  const out = {};
  Object.entries(node).forEach(([key, value]) => {
    let next = value;
    if (TEXT_KEYS.has(key) && isTextByLanguage(value)) next = plainText(value, language);
    else if (value && typeof value === 'object') next = plainNode(value, language);
    if (next !== value) changed = true;
    out[key] = next;
  });
  return changed ? out : node;
}

/**
 * The survey with every text given per language turned into one string, in the reader's language.
 * The page's own code (spSite) is left as it is. The same object comes back when nothing had to change.
 */
export function plainSurveyTexts(config, language = '') {
  if (!isPlainObject(config)) return config;
  const { spSite, ...rest } = config;
  const plain = plainNode(rest, language);
  let site = spSite;
  if (isPlainObject(spSite) && Array.isArray(spSite.pageQuestions)) {
    const pageQuestions = plainNode(spSite.pageQuestions, language);
    if (pageQuestions !== spSite.pageQuestions) site = { ...spSite, pageQuestions };
  }
  if (plain === rest && site === spSite) return config;
  return spSite === undefined ? plain : { ...plain, spSite: site };
}
