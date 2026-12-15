import { isTextByLanguage, plainSurveyTexts, plainText } from './surveyTexts';

describe('plainText', () => {
  test('a string stays, a text per language becomes the reader\'s language', () => {
    expect(plainText('Comfort', 'zh-CN')).toBe('Comfort');
    expect(plainText({ en: 'Calm', zh: '平静' }, 'zh-CN')).toBe('平静');
    expect(plainText({ en: 'Calm', zh: '平静' }, 'en')).toBe('Calm');
    expect(plainText({ en: 'Calm', 'zh-cn': '平静' }, 'zh')).toBe('平静');
  });
  test('a language the page does not have falls back to default, then English, then the first one', () => {
    expect(plainText({ default: 'Calm', zh: '平静' }, 'fr')).toBe('Calm');
    expect(plainText({ en: 'Calm', zh: '平静' }, 'fr')).toBe('Calm');
    expect(plainText({ ja: '穏やか' }, 'en')).toBe('穏やか');
    expect(plainText({ en: '', zh: '平静' }, 'en')).toBe('平静');
    expect(plainText(null)).toBe('');
  });
});

describe('plainSurveyTexts', () => {
  const two = (en, zh) => ({ en, zh });
  const config = {
    title: two('Park study', '公园研究'),
    mediaFolders: ['designs'],
    pages: [{ name: 'p1', title: two('Part one', '第一部分'), elements: [
      { type: 'rating', name: 'calm', title: two('I feel calm', '我感到平静'), minRateDescription: two('Disagree', '不同意'), rateMin: 1, rateMax: 5 },
      { type: 'radiogroup', name: 'visits', title: 'Visits', choices: [{ value: 'none', text: two('0', '0 次') }, 'some'] },
      { type: 'custom', name: 'choice', title: two('Which design', '哪个设计'), answerExample: { en: 'not a text key' }, mediaFolder: { id: 'designs' } },
    ] }],
    spSite: { html: '<p>{"title":{"en":"x","zh":"y"}}</p>', pageQuestions: [{ name: 'choice', title: two('Which design', '哪个设计') }] },
  };

  test('every text becomes one string in the reader\'s language; everything else is left alone', () => {
    const zh = plainSurveyTexts(config, 'zh-CN');
    expect(zh.title).toBe('公园研究');
    expect(zh.pages[0].title).toBe('第一部分');
    expect(zh.pages[0].elements[0]).toMatchObject({ title: '我感到平静', minRateDescription: '不同意', rateMin: 1, rateMax: 5 });
    expect(zh.pages[0].elements[1].choices).toEqual([{ value: 'none', text: '0 次' }, 'some']);
    expect(zh.pages[0].elements[2]).toMatchObject({ title: '哪个设计', answerExample: { en: 'not a text key' }, mediaFolder: { id: 'designs' } });
    expect(zh.spSite.html).toBe(config.spSite.html);
    expect(zh.spSite.pageQuestions[0].title).toBe('哪个设计');
    expect(plainSurveyTexts(config, 'en').pages[0].elements[0].title).toBe('I feel calm');
    // The survey itself is not changed.
    expect(config.pages[0].elements[0].title).toEqual(two('I feel calm', '我感到平静'));
  });

  test('a survey with plain texts comes back as the same object', () => {
    const plain = { title: 'Study', pages: [{ name: 'p', elements: [{ type: 'rating', name: 'q', title: 'Comfort', choices: [{ value: 1, text: 'One' }] }] }], spSite: { html: '<p></p>' } };
    expect(plainSurveyTexts(plain, 'zh')).toBe(plain);
    expect(plainSurveyTexts(null, 'zh')).toBeNull();
  });

  test('isTextByLanguage', () => {
    expect(isTextByLanguage({ en: 'a', zh: 'b' })).toBe(true);
    expect(isTextByLanguage({ en: 'a', n: 1 })).toBe(false);
    expect(isTextByLanguage('a')).toBe(false);
    expect(isTextByLanguage({})).toBe(false);
  });
});
