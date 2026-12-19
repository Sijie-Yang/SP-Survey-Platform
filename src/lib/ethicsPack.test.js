import { unzipSync, strFromU8 } from 'fflate';
import {
  buildEthicsPack, estimateDuration, ethicsApprovalSentence, ethicsApprovalSetting,
  ethicsPackFileName, placeholderRuns, questionInventory, readEthicsApproval, sampleStimuli,
} from './ethicsPack';
import { ethicsPackHtml } from './ethicsPackHtml';
import { ethicsPackDocx } from './ethicsPackDocx';
import { methodsFacts, renderJournalMethods } from './journalMethods';

const config = {
  title: 'Street comfort',
  locale: 'en',
  recruitment: { platform: 'prolific', completionCode: 'C1' },
  pages: [
    { name: 'intro', elements: [{ name: 'consent', type: 'boolean', title: 'I agree to take part.', isRequired: true }] },
    { name: 'you', elements: [
      { name: 'age', type: 'radiogroup', title: 'Your age', choices: [{ value: 1, text: '18-30' }, { value: 2, text: '31+' }], isRequired: true },
      { name: 'gender', type: 'radiogroup', title: 'Gender', choices: [{ value: 'f', text: 'Female' }, { value: 'm', text: 'Male' }] },
      { name: 'email', type: 'text', title: 'Your email address' },
    ] },
    { name: 'task', elements: [{ name: 'comfort', type: 'imagerating', title: 'How comfortable?', rateMin: 1, rateMax: 5, trialCount: 10, randomImageSelection: true }] },
    { name: 'end', elements: [{ name: 'notes', type: 'comment', title: 'Anything else?' }] },
  ],
};
const pool = [
  { url: 'https://media.example/a/1.jpg', name: '1.jpg', type: 'image', folder: 'a' },
  { url: 'https://media.example/a/2.jpg', name: '2.jpg', type: 'image', folder: 'a' },
  { url: 'https://media.example/b/3.jpg', name: '3.jpg', type: 'image', folder: 'b' },
];
const project = { id: 'proj_1', name: 'Street comfort', publishedVersion: 2, preloadedImages: pool };
const now = new Date('2026-11-29T00:00:00Z');
const allText = (pack) => JSON.stringify(pack);

describe('ethics pack', () => {
  test('lists every question in order with its format', () => {
    const items = questionInventory(config);
    expect(items.map((q) => q.name)).toEqual(['consent', 'age', 'gender', 'email', 'comfort', 'notes']);
    expect(items[1].format).toContain('1 = 18-30');
    expect(items[2].format).toContain('Female; Male'); // word codes are not shown
    expect(items[4].format).toContain('10 rounds');
    expect(items[3].identifying).toBe(true);
    expect(items[1].sensitive).toBe(true);
    expect(items[5].freeText).toBe(true);
  });

  test('builds all sections, never claims approval, keeps unknowns as placeholders', () => {
    const pack = buildEthicsPack({ project, config, now });
    expect(pack.sections.map((s) => s.id)).toEqual(['summary', 'procedure', 'instrument', 'stimuli', 'consent', 'data', 'checklist', 'platform']);
    expect(pack.notice).toMatch(/not an ethics approval/);
    expect(pack.footer).toMatch(/not an approval/);
    expect(allText(pack)).not.toMatch(/has been approved/);
    expect(allText(pack)).toContain('Prolific');
    expect(pack.cover.find(([k]) => k === 'Principal investigator')[1]).toMatch(/^⟦/);
    const instrument = pack.sections.find((s) => s.id === 'instrument').blocks.find((b) => b.t === 'table');
    expect(instrument.rows).toHaveLength(6);
    const images = pack.sections.find((s) => s.id === 'stimuli').blocks.find((b) => b.t === 'images');
    expect(images.items.map((i) => i.caption)).toEqual(['a/1.jpg', 'b/3.jpg', 'a/2.jpg']);
  });

  test('says the truth about deletion requests and where answers are stored', () => {
    const text = (pack) => allText(pack);
    // Prolific participants are redirected at once: they quote their Prolific ID, not a completion code.
    expect(text(buildEthicsPack({ project, config, now }))).toContain('by sending your Prolific ID');
    const plain = { ...config, recruitment: undefined };
    // Codes are off by default: the thank-you page still shows the participant ID.
    expect(text(buildEthicsPack({ project, config: plain, now }))).toContain('by sending the participant ID shown at the end');
    expect(text(buildEthicsPack({ project, config: { ...plain, completionCodeOn: true }, now }))).toContain('by sending the completion code shown at the end');
    // Researcher's own database.
    const own = { ...project, ownResponseSupabase: { enabled: true, url: 'https://abc.supabase.co' } };
    const ownText = text(buildEthicsPack({ project: own, config, now }));
    expect(ownText).toContain("directly into the researcher's own database");
    expect(ownText).not.toContain("recorded under the researcher's account on the platform");
    const platformText = text(buildEthicsPack({ project, config, now }));
    expect(platformText).toContain("recorded under the researcher's account on the platform");
    expect(platformText).toContain('The data belong to the researcher');
    // No hosting provider is named.
    expect(`${ownText}${platformText}`).not.toMatch(/supabase|cloudflare/i);
    // The pack does not state a database region or country.
    expect(ownText).not.toMatch(/region/i);
    expect(text(buildEthicsPack({ project, config, now }))).not.toMatch(/region/i);
  });

  test('the survey link is given for reviewers when known', () => {
    const pack = buildEthicsPack({ project, config, now, surveyUrl: 'https://sp-survey.org/s/comfort' });
    expect(pack.sections[0].blocks[0].rows.find(([k]) => k === 'Survey link')[1]).toContain('https://sp-survey.org/s/comfort');
    expect(buildEthicsPack({ project, config, now }).sections[0].blocks[0].rows.some(([k]) => k === 'Survey link')).toBe(false);
  });

  test('same survey gives the same document id; Chinese works', () => {
    const a = buildEthicsPack({ project, config, now });
    const b = buildEthicsPack({ project, config, now, lang: 'zh' });
    expect(a.id).toBe(b.id);
    expect(b.title).toBe('伦理审查申请材料');
    expect(b.notice).toContain('不是伦理批准');
    expect(ethicsPackFileName(a, now)).toBe('ethics-pack_street-comfort_2026-11-29');
  });

  test('duration is a sensible range', () => {
    const d = estimateDuration(config);
    expect(d.low).toBeGreaterThanOrEqual(1);
    expect(d.high).toBeGreaterThan(d.low);
    expect(d.seconds).toBeGreaterThan(60);
  });

  test('placeholders split into highlighted runs; plain brackets stay plain', () => {
    expect(placeholderRuns('a ⟦fill⟧ b [Computer software]')).toEqual([
      { text: 'a ', ph: false }, { text: '[fill]', ph: true }, { text: ' b [Computer software]', ph: false },
    ]);
  });

  test('samples are spread over folders', () => {
    expect(sampleStimuli(pool, 2).map((s) => s.name)).toEqual(['1.jpg', '3.jpg']);
  });

  test('HTML is a full printable page with the disclaimer', () => {
    const html = ethicsPackHtml(buildEthicsPack({ project, config, now }));
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain('<mark>[');
    expect(html).toContain('not an ethics approval');
    expect(html).toContain('logo-web-header.png');
    expect(html).not.toContain('class="toolbar"');
    expect(ethicsPackHtml(buildEthicsPack({ project, config, now }), { toolbar: true, title: 'file-name' })).toMatch(/<title>file-name<\/title>[\s\S]*class="toolbar"[\s\S]*window\.print\(\)/);
  });

  test('Word file is a valid package with the content, footer and images', () => {
    const pack = buildEthicsPack({ project, config, now });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const bytes = ethicsPackDocx(pack, {
      logo: { data: new Uint8Array([137, 80, 78, 71]), ext: 'png', width: 200, height: 50 },
      images: { [pool[0].url]: { data: jpeg, ext: 'jpeg', width: 400, height: 300 } },
    });
    const files = unzipSync(bytes);
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['[Content_Types].xml', 'word/document.xml', 'word/styles.xml', 'word/footer1.xml', 'word/media/image1.png', 'word/media/image2.jpeg']));
    const doc = strFromU8(files['word/document.xml']);
    expect(doc).toContain('How comfortable?');
    expect(doc).toContain('w:highlight w:val="yellow"');
    expect(doc).not.toMatch(/[⟦⟧]/);
    expect(strFromU8(files['word/footer1.xml'])).toContain('NUMPAGES');
    expect(strFromU8(files['word/_rels/document.xml.rels'])).toContain('media/image2.jpeg');
  });
});

describe('recorded approval', () => {
  test('read, save and word it', () => {
    expect(readEthicsApproval({})).toBeNull();
    expect(ethicsApprovalSetting({ committee: ' ', reference: '' })).toBeUndefined();
    const ethics = ethicsApprovalSetting({ committee: 'NUS IRB', reference: ' NUS-IRB-1 ' });
    expect(ethics).toEqual({ committee: 'NUS IRB', reference: 'NUS-IRB-1' });
    expect(ethicsApprovalSentence(ethics)).toBe('This study has been approved by NUS IRB (reference NUS-IRB-1).');
    expect(ethicsApprovalSentence(ethics, 'zh-cn')).toBe('本研究已获NUS IRB批准（批准号：NUS-IRB-1）。');
  });

  test('the cover and Methods use it', () => {
    const withEthics = { ...config, ethics: { committee: 'NUS IRB', reference: 'X1' } };
    const pack = buildEthicsPack({ project, config: withEthics, now });
    expect(pack.cover.some(([, v]) => v === 'X1')).toBe(true);
    const facts = methodsFacts({ surveyConfig: withEthics });
    expect(renderJournalMethods(facts, 'lup').markdown).toContain('The study was approved by NUS IRB (reference X1).');
    expect(renderJournalMethods(facts, 'epb').markdown).toContain('The study was approved by NUS IRB (reference X1).');
    expect(renderJournalMethods(methodsFacts({ surveyConfig: config }), 'epb').markdown).not.toContain('was approved by');
  });
});

test('a page that asks for the position, photos or keeps progress says so under what is recorded', () => {
  const html = '<script>SPSite.watchLocation(function(){}); SPSite.saveFile(f); SPSite.answer("step", 1);</script>';
  const pack = buildEthicsPack({ config: { title: 'Ride', spSite: { html }, pages: [] }, lang: 'en' });
  const text = JSON.stringify(pack);
  expect(text).toContain('Phone location (GPS), including a route while the page is open');
  expect(text).toContain('Photos or files the participant takes and sends');
  expect(text).toContain('saved while the participant works');
  const plain = JSON.stringify(buildEthicsPack({ config: { title: 'Plain', spSite: { html: '<script>SPSite.answer("q", 1)</script>' }, pages: [] }, lang: 'en' }));
  expect(plain).not.toContain('Phone location');
  expect(plain).not.toContain('saved while the participant works');
});
