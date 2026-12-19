import { browserUiLanguage } from './uiLanguages';

test('a first visit is Chinese for a Chinese browser and English for every other', () => {
  expect(browserUiLanguage({ languages: ['zh-CN', 'en'] })).toBe('zh');
  expect(browserUiLanguage({ language: 'zh' })).toBe('zh');
  expect(browserUiLanguage({ languages: ['zh-SG'] })).toBe('zh');
  expect(browserUiLanguage({ languages: ['zh-TW'] })).toBe('zh-TW');
  expect(browserUiLanguage({ languages: ['zh-Hant-HK'] })).toBe('zh-TW');
  expect(browserUiLanguage({ languages: ['en-US', 'zh-CN'] })).toBe('en');
  expect(browserUiLanguage({ languages: ['ja-JP'] })).toBe('en');
  expect(browserUiLanguage({})).toBe('en');
  expect(browserUiLanguage(null)).toBe('en');
});
