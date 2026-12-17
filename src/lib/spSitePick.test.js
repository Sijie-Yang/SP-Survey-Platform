import { addPointed, MAX_POINTED, messageWithPointed, pointedLabel, pointedLine, pointedMark, SP_SITE_PICK_SOURCE } from './spSitePick';

const START = { kind: 'button', text: 'Start', path: 'main#app > button#go', id: 'go', screen: 'Street perception study' };
const PICTURE = { kind: 'image', text: '', file: 'IMG_4101.jpg', path: 'main#app > img.shot', counter: '3 / 20' };

describe('what was pointed at, in words', () => {
  it('names a thing by its words and what it is', () => {
    expect(pointedLabel(START, 'zh')).toBe('「Start」按钮');
    expect(pointedLabel(START, 'en')).toBe('button "Start"');
    expect(pointedLabel({ kind: 'heading', text: '这条街让你感觉有多安全？请凭第一印象回答' }, 'zh')).toBe('「这条街让你感觉有多安全？请凭…」标题');
  });

  it('names a thing without words by its file, the words above it or its place', () => {
    expect(pointedLabel(PICTURE, 'zh')).toBe('图片（IMG_4101.jpg）');
    expect(pointedLabel({ kind: 'slider', text: '', near: 'Safety' }, 'en')).toBe('slider (Safety)');
    expect(pointedLabel({ kind: 'image', text: '', counter: '3 / 20' }, 'zh')).toBe('图片（3 / 20）');
    expect(pointedLabel({ kind: 'image' }, 'zh')).toBe('图片');
    expect(pointedLabel({ kind: 'unknown', text: 'x' }, 'zh')).toBe('「x」文字');
  });

  it('one thing: the line under the message has no number', () => {
    expect(pointedLine([START], 'zh')).toBe('[指着页面上的：「Start」按钮]');
    expect(pointedLine([START], 'en')).toBe('[Pointing at: button "Start"]');
  });

  it('several things are numbered in the order they were clicked', () => {
    expect(pointedLine([START, PICTURE], 'zh')).toBe('[指着页面上的：① 「Start」按钮 ② 图片（IMG_4101.jpg）]');
    expect(pointedLine([START, PICTURE], 'en')).toBe('[Pointing at: ① button "Start", ② picture (IMG_4101.jpg)]');
    expect(pointedMark(0)).toBe('①');
    expect(pointedMark(5)).toBe('⑥');
  });

  it('the message keeps the researcher\'s words first, and is untouched when nothing is pointed at', () => {
    expect(messageWithPointed(' 改成“开始调查” ', [START], 'zh')).toBe('改成“开始调查”\n\n[指着页面上的：「Start」按钮]');
    expect(messageWithPointed('改成“开始调查”', [], 'zh')).toBe('改成“开始调查”');
    expect(pointedLine(null)).toBe('');
  });
});

describe('the list of things pointed at', () => {
  it('keeps a thing clicked twice once', () => {
    const once = addPointed([], START);
    expect(addPointed(once, { ...START })).toBe(once);
    expect(addPointed(once, PICTURE)).toEqual([START, PICTURE]);
  });

  it('holds at most six: the oldest goes', () => {
    let list = [];
    for (let i = 0; i < MAX_POINTED + 2; i += 1) list = addPointed(list, { kind: 'text', text: `line ${i}` });
    expect(list).toHaveLength(MAX_POINTED);
    expect(list[0].text).toBe('line 2');
  });

  it('ignores what is not a thing', () => {
    expect(addPointed([START], null)).toEqual([START]);
    expect(addPointed(undefined, 'x')).toEqual([]);
  });
});

describe('the script put into the preview', () => {
  it('is valid JavaScript on its own', () => {
    // eslint-disable-next-line no-new-func
    expect(() => new Function(SP_SITE_PICK_SOURCE)).not.toThrow();
  });

  it('acts only on the platform\'s own message and reports back as the page does', () => {
    expect(SP_SITE_PICK_SOURCE).toContain("data.source !== 'sp-site-host' || data.type !== 'pick-mode'");
    expect(SP_SITE_PICK_SOURCE).toContain("message.source = 'sp-site'");
  });

  it('finds what is under the pointer by position, so a disabled button can be pointed at', () => {
    // A browser sends no click to a disabled control: the click lands on the cover instead.
    expect(SP_SITE_PICK_SOURCE).toContain('document.elementsFromPoint(x, y)');
    expect(SP_SITE_PICK_SOURCE).toContain('meant(under(x, y))');
  });
});
