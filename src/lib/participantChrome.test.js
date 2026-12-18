import { UI_LANGUAGES } from './uiLanguages';
import { browserLanguage, participantChrome, recallPageLanguage, refusedNotice, rememberPageLanguage, siteLanguageFor } from './participantChrome';

test('every site language has every string', () => {
  const keys = Object.keys(participantChrome('en')).sort();
  const own = new Set(UI_LANGUAGES.map(({ id }) => participantChrome(id)));
  expect(own.size).toBe(UI_LANGUAGES.length);
  UI_LANGUAGES.forEach(({ id }) => {
    const t = participantChrome(id);
    expect(Object.keys(t).sort()).toEqual(keys);
    keys.forEach((key) => expect(String(t[key]).trim()).not.toBe(''));
    expect(t.refused).toContain('{list}');
    expect(t.refusedMore).toContain('{n}');
  });
});

test('the refused notice names up to three questions and counts the rest', () => {
  expect(refusedNotice('en', ['Age', 'City'])).toContain('(Age; City)');
  expect(refusedNotice('zh', ['年龄', '城市', '性别', '职业'])).toContain('（年龄；城市；性别 等 4 题）');
});

test('language tags map onto the site languages', () => {
  expect(siteLanguageFor('ja-JP')).toBe('ja');
  expect(siteLanguageFor('zh-HK')).toBe('zh-TW');
  expect(siteLanguageFor('zh_CN')).toBe('zh');
  expect(siteLanguageFor('pt-BR')).toBe('pt');
  expect(siteLanguageFor('th')).toBe('');
  expect(browserLanguage()).toBe('en');
});

test('the language a participant read is kept per study', () => {
  localStorage.clear();
  rememberPageLanguage('p1', 'ko');
  rememberPageLanguage('p1', 'xx');
  rememberPageLanguage('', 'ja');
  expect(recallPageLanguage('p1')).toBe('ko');
  expect(recallPageLanguage('p2')).toBe('');
});
