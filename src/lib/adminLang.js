/**
 * Language of the admin screens (平台管理 and its dialogs). They are written
 * with both texts side by side: tr('中文', 'English'). Chinese for zh / zh-TW,
 * English for every other interface language. RegionProvider keeps this in
 * step with the site's language switch; components that call tr() re-render
 * through useRegion().
 */
let current = 'en';

export function setAdminLanguage(language) {
  current = /^zh/i.test(String(language || '')) ? 'zh' : 'en';
}

try {
  setAdminLanguage(typeof localStorage !== 'undefined' ? localStorage.getItem('sp-survey-language') : 'en');
} catch {
  current = 'en';
}

export const adminIsZh = () => current === 'zh';

export const tr = (zh, en) => (current === 'zh' ? zh : en);
