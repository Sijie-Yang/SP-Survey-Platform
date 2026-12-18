import { detectPageLanguage, pageHasText } from './pageLanguage';

test('the writing system on screen decides Chinese, Japanese and Korean', () => {
  expect(detectPageLanguage({ lang: 'en', text: '请选择你觉得更安全的街道，然后点击下一页。' })).toBe('zh');
  expect(detectPageLanguage({ lang: 'en', text: '請選擇你覺得更安全的街道，然後點擊下一頁。' })).toBe('zh-TW');
  expect(detectPageLanguage({ lang: 'en', text: 'より安全だと思う通りを選んでください。次へ進みます。' })).toBe('ja');
  expect(detectPageLanguage({ lang: 'en', text: '더 안전하다고 생각하는 거리를 선택하세요. 다음으로 이동합니다.' })).toBe('ko');
});

test('a page that switched to Chinese but kept lang="en" still counts as Chinese', () => {
  // Language buttons ("English | 中文") are on every screen and do not tip it.
  expect(detectPageLanguage({ lang: 'en', text: 'English 中文 感谢参与！你的回答已经记录，请稍候。' }, 'en')).toBe('zh');
  expect(detectPageLanguage({ lang: 'zh', text: 'English 中文 Thank you for taking part! Your answers are recorded, please wait for the next screen.' }, 'zh')).toBe('en');
});

test('languages in Latin letters go by common words, then lang, then the study language', () => {
  expect(detectPageLanguage({ lang: 'en', text: 'Por favor, elige la imagen que te parece más segura para continuar con la encuesta.' })).toBe('es');
  expect(detectPageLanguage({ lang: 'en', text: 'Veuillez choisir la rue qui vous semble la plus sûre pour continuer avec le questionnaire.' })).toBe('fr');
  expect(detectPageLanguage({ lang: 'en', text: 'Bitte wählen Sie die Straße, die Ihnen sicherer erscheint, und klicken Sie auf weiter mit dem Bild.' })).toBe('de');
  expect(detectPageLanguage({ lang: 'fi', text: 'Helsinki Tampere Turku Oulu' })).toBe('fi');
  expect(detectPageLanguage({ lang: '', text: 'Helsinki Tampere Turku Oulu' }, 'fr')).toBe('fr');
  expect(detectPageLanguage({ lang: '', text: 'Helsinki Tampere Turku Oulu' }, 'zh')).toBe('en');
});

test('too little text: the lang attribute, or nothing', () => {
  expect(pageHasText({ text: 'Submitting…' })).toBe(false);
  expect(pageHasText({ text: '谢谢参与，正在提交' })).toBe(true);
  expect(detectPageLanguage({ lang: 'ja', text: 'OK' })).toBe('ja');
  expect(detectPageLanguage({ lang: 'xx', text: '' })).toBe('');
  expect(detectPageLanguage(null)).toBe('');
});
