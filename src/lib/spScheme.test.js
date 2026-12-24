import { strToU8, zipSync } from 'fflate';
import {
  SP_SCHEME_EXAMPLE_PACKAGE,
  SP_SITE_PREVIEW_SHIM,
  applySpSchemePackage,
  buildExampleSite,
  buildExampleZip,
  buildSpSchemeText,
  parseSpSchemePackage,
  readSpSchemeUpload,
  validateSpSchemePackage,
} from './spScheme';
import { pagePicksFilesByName } from './spSiteCore';
import { shouldInjectMedia } from './surveyMediaInjection';

const messages = (list) => list.map((item) => item.message).join('\n');
const check = (read) => validateSpSchemePackage(read.pkg, { siteHtml: read.siteHtml });

describe('SP-Scheme text', () => {
  test('asks for one page, tried by the researcher, handed over unchanged', () => {
    const text = buildSpSchemeText();
    expect(text).toContain('ONE web page, `index.html`');
    expect(text.indexOf('let the researcher try it')).toBeLessThan(text.indexOf('Hand over the same page'));
    expect(text).toContain(SP_SITE_PREVIEW_SHIM);
    expect(text).toContain('SPSite.answer');
    expect(text).toContain('SPSite.complete()');
    expect(text).not.toMatch(/customInteractions|SPSkill|skill_save/);
  });

  test('says where the page goes: Studio for the researcher, sp_scheme_import for an agent', () => {
    const text = buildSpSchemeText();
    expect(text).toContain('SP-Survey Studio');
    expect(text).toContain('新建研究');
    expect(text).toContain('`sp_scheme_import`');
    expect(text).not.toContain('Survey Builder → SP-Scheme → Upload');
  });

  test('carries sampling rules and native answer shapes', () => {
    const text = buildSpSchemeText();
    expect(text).toContain('huggingface_random');
    expect(text).toContain('`imageslidergroup`');
    expect(text).toContain('`sliders`: an object { <dimension id>: number }');
    expect(text).not.toMatch(/expectedDraftUpdatedAt/);
  });
});

describe('parseSpSchemePackage', () => {
  test('accepts a model reply wrapped in a json fence', () => {
    const reply = `Here is your study:\n\`\`\`json\n${JSON.stringify(SP_SCHEME_EXAMPLE_PACKAGE)}\n\`\`\`\nGood luck!`;
    expect(parseSpSchemePackage(reply).format).toBe('sp-scheme-package');
  });

  test('rejects non-JSON', () => {
    expect(() => parseSpSchemePackage('not json')).toThrow('not valid JSON');
  });
});

describe('readSpSchemeUpload', () => {
  test('reads a bare index.html and its embedded survey', () => {
    const read = readSpSchemeUpload(strToU8(buildExampleSite()));
    expect(read.siteHtml).toContain('SPSite.onReady');
    expect(read.pkg.survey.pages).toHaveLength(3);
    expect(read.manifestSource).toBe('embedded');
  });

  test('reads a zip nested in a folder and inlines local assets', () => {
    const page = buildExampleSite().replace('</head>', '<link rel="stylesheet" href="css/site.css"><script src="./app.js"></script></head>');
    const zip = zipSync({
      'study/index.html': strToU8(page),
      'study/css/site.css': strToU8('body{color:red}'),
      'study/app.js': strToU8('window.x=1'),
      '__MACOSX/._index.html': strToU8('junk'),
    });
    const read = readSpSchemeUpload(zip);
    expect(read.fromZip).toBe(true);
    expect(read.siteFile).toBe('index.html');
    expect(read.siteHtml).toContain('<style>body{color:red}</style>');
    expect(read.siteHtml).toContain('<script>window.x=1</script>');
    expect(check(read).ok).toBe(true);
  });

  test('a bare sp-scheme.json imports with the standard look and says so', () => {
    const read = readSpSchemeUpload(strToU8(JSON.stringify(SP_SCHEME_EXAMPLE_PACKAGE)));
    const report = check(read);
    expect(report.ok).toBe(true);
    expect(report.site).toBeNull();
    expect(messages(report.warnings)).toContain('No index.html');
  });

  test('rejects a zip with neither page nor manifest', () => {
    expect(() => readSpSchemeUpload(zipSync({ 'a.txt': strToU8('x') }))).toThrow('neither index.html nor sp-scheme.json');
  });

  test('callers with less memory can lower the zip limits', () => {
    const zip = zipSync({ 'index.html': strToU8(`<html><body>${'x'.repeat(4000)}</body></html>`) }, { level: 9 });
    expect(readSpSchemeUpload(zip).siteHtml).toContain('xxxx');
    expect(() => readSpSchemeUpload(zip, { maxZipBytes: 10 })).toThrow('The zip is larger than 1 KB.');
    expect(() => readSpSchemeUpload(zip, { maxUnzippedBytes: 2048 })).toThrow('The zip expands to more than 2 KB.');
    expect(() => readSpSchemeUpload(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))).toThrow('The zip could not be opened.');
  });
});

describe('validateSpSchemePackage', () => {
  test('the example page passes and keeps the page without the preview shim', () => {
    const report = check(readSpSchemeUpload(buildExampleZip()));
    expect(messages(report.errors)).toBe('');
    expect(report.summary).toMatchObject({ pageCount: 3, questionCount: 3, hasSite: true });
    expect(report.site.html).toContain('SPSite.flow(');
    expect(report.site.html).not.toContain('sp-site-preview');
    expect(report.site.id).toMatch(/^site-[0-9a-f]{16}$/);
  });

  test('a page without the embedded survey is rejected', () => {
    const report = validateSpSchemePackage(null, { siteHtml: '<html><body>hi</body></html>' });
    expect(messages(report.errors)).toContain('id="sp-scheme"');
  });

  test('old packages with custom interactions are told to rebuild', () => {
    const pkg = { ...SP_SCHEME_EXAMPLE_PACKAGE, spScheme: '1.0', customInteractions: [{ ref: 'x' }] };
    const text = messages(validateSpSchemePackage(pkg).errors);
    expect(text).toContain('SP-Scheme 1.0');
    expect(text).toContain('no longer uses per-question custom interactions');
  });

  test('a page cannot declare skill questions', () => {
    const pkg = JSON.parse(JSON.stringify(SP_SCHEME_EXAMPLE_PACKAGE));
    pkg.survey.pages[1].elements[0] = { type: 'skillquestion', name: 'safety_duel', skillId: 'preset_image_preference_forced', imageCount: 2 };
    const report = validateSpSchemePackage(pkg, { siteHtml: buildExampleSite() });
    expect(messages(report.errors)).toContain('declare this question with a native type');
  });

  test('rejects invented media URLs on randomly sampled questions', () => {
    const pkg = JSON.parse(JSON.stringify(SP_SCHEME_EXAMPLE_PACKAGE));
    pkg.survey.pages[1].elements[0].choices = [{ value: 'https://example.com/a.jpg' }];
    expect(messages(validateSpSchemePackage(pkg, { siteHtml: buildExampleSite() }).errors)).toContain('media URLs are not allowed');
  });

  test('rejects duplicate question names and credentials', () => {
    const pkg = JSON.parse(JSON.stringify(SP_SCHEME_EXAMPLE_PACKAGE));
    pkg.survey.pages[2].elements[0].name = 'safety_duel';
    pkg.survey.falApiKey = 'secret';
    const text = messages(validateSpSchemePackage(pkg).errors);
    expect(text).toContain('Duplicate question name');
    expect(text).toContain('credential');
  });

  test('a page that never records answers is rejected', () => {
    const html = buildExampleSite().replace(/SPSite\.answer\(/g, 'record(');
    const report = validateSpSchemePackage(SP_SCHEME_EXAMPLE_PACKAGE, { siteHtml: html });
    expect(messages(report.errors)).toContain('never calls SPSite.answer');
  });
});

describe('applySpSchemePackage', () => {
  test('stores the page on the config and keeps project settings', () => {
    const report = check(readSpSchemeUpload(buildExampleZip()));
    const config = applySpSchemePackage(report, { baseConfig: { theme: { primaryColor: '#123456' }, logo: 'x' } });
    expect(config.spSite).toMatchObject({ id: report.site.id, version: '1.0' });
    expect(config.spSite.html).toBe(report.site.html);
    expect(config.theme.primaryColor).toBe('#123456');
    expect(config.logo).toBe('x');
    expect(config.title).toBe('Street perception study');
    expect(config.pages[0].elements[0].type).toBe('boolean');
  });

  test('importing without a page removes an earlier one', () => {
    const report = check(readSpSchemeUpload(strToU8(JSON.stringify(SP_SCHEME_EXAMPLE_PACKAGE))));
    const config = applySpSchemePackage(report, { baseConfig: { spSite: { html: '<html></html>' } } });
    expect(config.spSite).toBeUndefined();
  });

  test('refuses an invalid report', () => {
    expect(() => applySpSchemePackage({ ok: false })).toThrow('Fix the package');
  });

  test('images the platform draws are balanced unless the page asks for an independent draw', () => {
    const report = check(readSpSchemeUpload(buildExampleZip()));
    const media = (config) => config.pages.flatMap((p) => p.elements).filter((e) => shouldInjectMedia(e));
    const config = applySpSchemePackage(report, {});
    expect(media(config).length).toBeGreaterThan(0);
    media(config).forEach((e) => expect(e.pairingMode).toBe('balanced'));
    config.pages.flatMap((p) => p.elements).filter((e) => !shouldInjectMedia(e)).forEach((e) => expect(e.pairingMode).toBeUndefined());
    const own = JSON.parse(JSON.stringify(report));
    own.survey.pages.forEach((p) => p.elements.forEach((e) => { if (shouldInjectMedia(e)) e.pairingMode = 'random'; }));
    media(applySpSchemePackage(own, {})).forEach((e) => expect(e.pairingMode).toBe('random'));
  });
});

test('an imagepicker that shows one image is rejected with the rating type to use', () => {
  const report = validateSpSchemePackage({ format: 'sp-scheme', spScheme: '2.0', survey: { pages: [{ name: 'p', elements: [
    { type: 'imagepicker', name: 'state', imageCount: 1 },
  ] }] } });
  expect(report.errors.map((e) => e.message).join(' ')).toMatch(/imagerating with imageCount 1/);
});

test('a page with no questions is accepted as a raw record and keeps its folders', () => {
  const pkg = { format: 'sp-scheme', spScheme: '2.0', survey: { pages: [], mediaFolders: ['sp/a', '../bad', '公园', '街道/夜间'], completeOn: 'finish$' } };
  const report = validateSpSchemePackage(pkg, { siteHtml: '<html><body><script>fetch("/api/save")</script></body></html>' });
  expect(report.ok).toBe(true);
  expect(report.summary.match).toBe('none');
  expect(report.warnings.map((w) => w.message).join(' ')).toMatch(/records the requests/);
  const config = applySpSchemePackage(report, {});
  expect(config.spSite.mediaFolders).toEqual(['sp/a', '公园', '街道/夜间']);
  expect(config.spSite.completeOn).toBe('finish$');
  expect(config.mediaFolders).toBeUndefined();
});

test('custom questions count as recorded, not analysed', () => {
  const pkg = { format: 'sp-scheme', spScheme: '2.0', survey: { pages: [{ name: 'p', elements: [
    { type: 'imagerating', name: 'a', imageCount: 1 }, { type: 'custom', name: 'b' },
  ] }] } };
  const html = '<html><body><script>SPSite.onReady(function(){}); SPSite.answer("a", 1); SPSite.complete();</script></body></html>';
  const report = validateSpSchemePackage(pkg, { siteHtml: html });
  expect(report.ok).toBe(true);
  expect(report.summary).toMatchObject({ match: 'partial', nativeCount: 1, customCount: 1 });
});

describe('a page that pairs the images itself under a platform image-choice type', () => {
  const pkg = (type) => ({ format: 'sp-scheme', spScheme: '2.0', survey: { mediaFolders: ['images'], pages: [{ name: 'p', elements: [
    type === 'custom' ? { type: 'custom', name: 'pair_choice' } : { type, name: 'pair_choice', imageCount: 2, trialCount: 8 },
  ] }] } });
  const page = (answer) => `<html><body><script>SPSite.onReady(function(){ var files = SPSite.getMedia('images'); });
    function pick(which, pair, left, right) { ${answer} }
    SPSite.complete();</script></body></html>`;
  const own = "SPSite.answer('pair_choice', which, { key: pair.id, shown: [left.name, right.name] }).then(function (r) { next(r); });";

  test('is refused with the two ways to fix it', () => {
    const report = validateSpSchemePackage(pkg('imagepicker'), { siteHtml: page(own) });
    expect(report.ok).toBe(false);
    const message = report.errors.map((e) => e.message).join(' ');
    expect(message).toMatch(/pair_choice: the page picks the images for this question itself/);
    expect(message).toMatch(/"type": "custom"/);
  });

  test('passes as a custom question, with the platform draw, or when it records image_0 / image_1', () => {
    expect(validateSpSchemePackage(pkg('custom'), { siteHtml: page(own) }).ok).toBe(true);
    expect(validateSpSchemePackage(pkg('imagepicker'), { siteHtml: page("SPSite.answer('pair_choice', which, { trial: pair.i });") }).ok).toBe(true);
    expect(validateSpSchemePackage(pkg('imagepicker'), { siteHtml: page("SPSite.answer('pair_choice', 'image_' + which, { key: pair.id, shown: [left.name, right.name] });") }).ok).toBe(true);
  });
});

describe('continuing after a refresh', () => {
  const pkg = { format: 'sp-scheme', spScheme: '2.0', survey: { pages: [{ name: 'p', elements: [{ type: 'imagerating', name: 'a', imageCount: 1 }] }] } };
  const page = (ready) => `<html><body><script>SPSite.onReady(function (ctx) { ${ready} }); SPSite.answer("a", 1); SPSite.complete();</script></body></html>`;

  test('a page that never reads the recorded answers gets a warning, not an error', () => {
    const report = validateSpSchemePackage(pkg, { siteHtml: page('show();') });
    expect(report.ok).toBe(true);
    expect(report.warnings.map((w) => w.message).join(' ')).toMatch(/starts again from the first screen/);
  });

  test('a page that reads them, and the example page, get none', () => {
    const quiet = (html, own = pkg) => validateSpSchemePackage(own, { siteHtml: html }).warnings.map((w) => w.message).join(' ');
    expect(quiet(page('if (ctx.answers.a != null) finish(); else show();'))).not.toMatch(/first screen/);
    expect(quiet(page('var done = SPSite.getAnswers(); show(done);'))).not.toMatch(/first screen/);
    expect(quiet(buildExampleSite(), SP_SCHEME_EXAMPLE_PACKAGE)).not.toMatch(/first screen/);
  });
});

test('files the page author lists as never shown are kept on the page settings, as plain names', () => {
  const pkg = { format: 'sp-scheme', spScheme: '2.0', survey: { unusedMedia: ['images/street05-before.jpg', 'street05-before.jpg', 7, ''], pages: [{ name: 'p', elements: [{ type: 'custom', name: 'a' }] }] } };
  const html = '<html><body><script>SPSite.onReady(function (ctx) { ctx.answers; }); SPSite.getMedia("images"); SPSite.answer("a", 1); SPSite.complete();</script></body></html>';
  const report = validateSpSchemePackage(pkg, { siteHtml: html });
  expect(report.ok).toBe(true);
  const config = applySpSchemePackage(report, {});
  expect(config.spSite.unusedMedia).toEqual(['street05-before.jpg']);
  expect(config.unusedMedia).toBeUndefined();
});

test('example file names of a page are kept on the page settings: plain media names only', () => {
  const pkg = { format: 'sp-scheme', spScheme: '2.0', survey: { exampleFiles: ['images/street01_before.jpg', 'street01_after.jpg', 'street01_after.jpg', 'notes.txt', 5], pages: [{ name: 'p', elements: [{ type: 'custom', name: 'a' }] }] } };
  const html = '<html><body><script>SPSite.onReady(function (ctx) { ctx.answers; }); SPSite.getMedia("images"); SPSite.answer("a", 1); SPSite.complete();</script></body></html>';
  const report = validateSpSchemePackage(pkg, { siteHtml: html });
  expect(report.ok).toBe(true);
  const config = applySpSchemePackage(report, {});
  expect(config.spSite.exampleFiles).toEqual(['street01_before.jpg', 'street01_after.jpg']);
  expect(config.exampleFiles).toBeUndefined();
  expect(buildSpSchemeText()).toMatch(/"exampleFiles"/);
});

test('a page that pairs files by name is told apart from one that takes any file', () => {
  const page = (body) => `<html><body><script>${body}</script></body></html>`;
  expect(pagePicksFilesByName(page("SPSite.getMedia('s').filter(function (f) { return f.name.endsWith('_before.jpg'); })"))).toBe(true);
  expect(pagePicksFilesByName(page("var m = /^(.*)_(before|after)\\./.exec(file.name); SPSite.getMedia('s');"))).toBe(true);
  expect(pagePicksFilesByName(page("SPSite.getMedia('s').forEach(function (f) { show(f.url, f.name); })"))).toBe(false);
  expect(pagePicksFilesByName(page("var n = item.name.split('_');"))).toBe(false);
  // Asking only whether the file is a picture is not picking by name.
  expect(pagePicksFilesByName(page("var ok = SPSite.getMedia('s').filter(function (f) { return f.type === 'image' || /\\.(jpe?g|png|webp|gif|bmp)$/i.test(f.name || ''); });"))).toBe(false);
  expect(pagePicksFilesByName(page("SPSite.getMedia('s').filter(function (f) { return /_before\\.(jpe?g|png)$/i.test(f.name); })"))).toBe(true);
});

describe('a question declared as hand-picked files with nothing picked', () => {
  const withMode = (patch) => {
    const pkg = JSON.parse(JSON.stringify(SP_SCHEME_EXAMPLE_PACKAGE));
    Object.assign(pkg.survey.pages[1].elements[0], patch);
    return validateSpSchemePackage(pkg, { siteHtml: buildExampleSite() });
  };
  const first = (report) => report.survey.pages[1].elements[0];

  test('becomes the random draw, because it would show no image, and the report says so', () => {
    ['huggingface_manual', 'manual'].forEach((mode) => {
      const report = withMode({ imageSelectionMode: mode, randomImageSelection: false, choices: [] });
      expect(report.ok).toBe(true);
      expect(first(report).imageSelectionMode).toBe('huggingface_random');
      expect(first(report).randomImageSelection).toBe(true);
      expect(shouldInjectMedia(first(report))).toBe(true);
      expect(messages(report.warnings)).toContain('would show no image');
    });
  });

  test('stays hand-picked when files are picked', () => {
    const report = withMode({ imageSelectionMode: 'huggingface_manual', selectedImageUrls: ['a.jpg', 'b.jpg'] });
    expect(first(report).imageSelectionMode).toBe('huggingface_manual');
    expect(messages(report.warnings)).not.toContain('would show no image');
  });

  test('the text for the AI no longer offers the mode', () => {
    expect(buildSpSchemeText()).toContain('Do not write `"imageSelectionMode": "huggingface_manual"`');
    expect(buildSpSchemeText()).toContain('only when the researcher says exactly which file goes where');
  });
});

test('example file names are dropped when the page never reads a folder itself', () => {
  const pkg = JSON.parse(JSON.stringify(SP_SCHEME_EXAMPLE_PACKAGE));
  pkg.survey.exampleFiles = ['street_01.jpg', 'street_02.jpg'];
  const html = buildExampleSite();
  expect(html).not.toMatch(/SPSite\.getMedia\(/);
  const report = validateSpSchemePackage(pkg, { siteHtml: html });
  expect(report.ok).toBe(true);
  expect(applySpSchemePackage(report, {}).spSite.exampleFiles).toBeUndefined();
});

describe('a page that records under a name no question declares', () => {
  const pkg = { format: 'sp-scheme', spScheme: '2.0', survey: { pages: [{ name: 'p', elements: [
    { type: 'custom', name: 'duel_1' }, { type: 'custom', name: 'group' }, { type: 'text', name: 'city' },
  ] }] } };
  const page = (code) => `<html><body><script>SPSite.onReady(function(ctx){ start(ctx); });
    ${code}
    function end(){ SPSite.complete(); }</script></body></html>`;

  test('is refused, naming the names and the two ways out', () => {
    const report = validateSpSchemePackage(pkg, { siteHtml: page(`
      SPSite.answer('intro_shown', true).then(next);
      SPSite.answer("practice_done", true);
      SPSite.answer('intro_shown', true);
      SPSite.answer('group', g); SPSite.answer('city', v);`) });
    expect(report.ok).toBe(false);
    const message = report.errors.map((e) => e.message).join(' ');
    expect(message).toMatch(/names that no question declares: "intro_shown", "practice_done"\./);
    expect(message).not.toMatch(/"group"|"city"/);
    expect(message).toMatch(/declare it as a question/);
    expect(message).toMatch(/remove the SPSite\.answer call/);
  });

  test('names built in code, names in variables and comments are left alone', () => {
    const report = validateSpSchemePackage(pkg, { siteHtml: page(`
      // SPSite.answer('old_flag', true);
      /* SPSite.answer('older_flag', true); */
      var url = 'https://example.org/a'; SPSite.answer('city', url);
      SPSite.answer('duel_' + i, pick, { key: 'k' + i, shown: [a, b] });
      SPSite.answer(name, value);
      SPSite.answer(\`duel_\${i}\`, pick);`) });
    expect(report.errors.map((e) => e.message).join(' ')).not.toMatch(/no question declares/);
    expect(report.ok).toBe(true);
  });

  test('pageUndeclaredAnswerNames lists each name once', () => {
    const { pageUndeclaredAnswerNames } = require('./spSiteCore');
    expect(pageUndeclaredAnswerNames("<script>SPSite.answer('a',1);SPSite . answer( 'b' ,2);SPSite.answer('b',3);SPSite.answer('c')</script>", ['a'])).toEqual(['b', 'c']);
  });
});

test('SPSite.getMedia() with no folder on a page that names no folder is refused: the page would be handed no files', () => {
  const pkg = (survey = {}) => ({ format: 'sp-scheme', spScheme: '2.0', survey: { ...survey, pages: [{ name: 'p', elements: [{ type: 'custom', name: 'a' }] }] } });
  const page = (call) => `<html><body><script>SPSite.onReady(function (ctx) { ctx.answers; var pool = ${call}; SPSite.answer("a", pool.length); SPSite.complete(); });</script></body></html>`;
  const errorsOf = (survey, call) => validateSpSchemePackage(pkg(survey), { siteHtml: page(call) }).errors.map((e) => e.message || String(e)).join('\n');
  expect(errorsOf({}, 'SPSite.getMedia()')).toMatch(/SPSite\.getMedia\(\) with no folder name, and no folder is declared/);
  // A folder named in the block or in the page: the page is handed that folder, nothing is said.
  expect(errorsOf({ mediaFolders: ['images'] }, 'SPSite.getMedia()')).not.toMatch(/no folder name/);
  expect(errorsOf({}, "SPSite.getMedia('images')")).not.toMatch(/no folder name/);
});
