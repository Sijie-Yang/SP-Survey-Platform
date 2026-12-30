import {
  applySiteAnswer,
  buildSiteQuestions,
  checkSiteHtml,
  missingRequired,
  prepareSiteDocument,
  validateSiteAnswer,
  withoutSiteHtml,
} from './spSite';
import { SP_SITE_PREVIEW_TOOLS_SOURCE } from './spSitePreviewTools';

const media = (n, prefix = 'a') => Array.from({ length: n }, (_, i) => ({ url: `https://media.sp-survey.org/${prefix}${i}.jpg`, name: `${prefix}${i}.jpg`, type: 'image' }));

// Shape of a survey after the platform drew media (as SurveyApp / preview produce it).
const injected = {
  title: 'Study',
  locale: 'zh',
  pages: [
    { name: 'p0', elements: [{ type: 'boolean', name: 'consent', title: { default: 'I agree', zh: '我同意' }, isRequired: true }] },
    {
      name: 'p1',
      elements: [
        { type: 'imagepicker', name: 'duel', title: 'Safer?', trialCount: 2, isRequired: true, trialMediaSets: [media(2, 't0_'), media(2, 't1_')], choices: [] },
        {
          type: 'imageslidergroup', name: 'scales', title: 'Rate', scaleMin: 1, scaleMax: 7,
          dimensions: [{ id: 'safety', label: 'Safety', left: 'Unsafe', right: 'Safe' }],
          imageUrls: [media(1)[0].url], imageNames: ['a0.jpg'],
        },
        { type: 'text', inputType: 'number', name: 'age', min: 18, max: 99 },
        { type: 'html', name: 'p1_placeholder', html: '<div></div>' },
      ],
    },
  ],
};

describe('buildSiteQuestions', () => {
  const questions = buildSiteQuestions(injected);
  const byName = Object.fromEntries(questions.map((q) => [q.name, q]));

  test('lists answerable questions with localized wording and skips runtime placeholders', () => {
    expect(questions.map((q) => q.name)).toEqual(['consent', 'duel', 'scales', 'age']);
    expect(byName.consent).toMatchObject({ kind: 'boolean', title: '我同意', required: true });
    expect(byName.age).toMatchObject({ type: 'number', kind: 'number', min: 18, max: 99 });
  });

  test('gives each trial its own drawn media and choice values', () => {
    expect(byName.duel.trials).toHaveLength(2);
    expect(byName.duel.trials[1].media.map((m) => m.name)).toEqual(['t1_0.jpg', 't1_1.jpg']);
    expect(byName.duel.trials[1].choices).toEqual([
      { value: 'image_0', text: 'image_0', imageUrl: media(2, 't1_')[0].url, name: 't1_0.jpg' },
      { value: 'image_1', text: 'image_1', imageUrl: media(2, 't1_')[1].url, name: 't1_1.jpg' },
    ]);
  });

  test('each drawn picture of a pick question carries its answer value (pages answer with item.value)', () => {
    // Bench 2026-12-30 (qwen pick-zh): the page answered with q.media[i].value, which did not exist,
    // so every tile was undefined and no participant could pick 3 of 12.
    expect(byName.duel.trials[1].media.map((m) => m.value)).toEqual(['image_0', 'image_1']);
    const [pick] = buildSiteQuestions({ pages: [{ name: 'p', elements: [{
      type: 'imageranking', name: 'top3', maxSelectedChoices: 3,
      mediaItems: media(4, 'k'), choices: media(4, 'k').map((m, i) => ({ value: `image_${i}`, imageLink: m.url })),
    }] }] });
    expect(pick.media.map((m) => m.value)).toEqual(['image_0', 'image_1', 'image_2', 'image_3']);
    expect(byName.scales.media[0].value).toBeUndefined();
  });

  test('a question with rounds has its text options at the question too, files stay per round', () => {
    // As on production (2026-12-17): "which elements do you notice" per image, 12 rounds; the page read question.choices.
    const [elements] = buildSiteQuestions({
      pages: [{
        name: 'rating',
        elements: [{
          type: 'imagecheckbox', name: 'elements', title: 'What do you notice?', trialCount: 2,
          choices: [{ value: 'trees', text: 'Trees' }, { value: 'cars', text: 'Cars' }],
          trialMediaSets: [media(1, 't0_'), media(1, 't1_')],
        }],
      }],
    });
    expect(elements.choices).toEqual([{ value: 'trees', text: 'Trees' }, { value: 'cars', text: 'Cars' }]);
    expect(elements.trials[1].choices).toEqual(elements.choices);
    expect(elements.trials[1].media[0].name).toBe('t1_0.jpg');
    // A choice between drawn files differs from round to round: nothing at the question itself.
    expect(byName.duel.choices).toBeUndefined();
  });

  test('passes slider bounds and the drawn image', () => {
    expect(byName.scales.media[0].url).toBe(media(1)[0].url);
    expect(byName.scales.dimensions[0]).toMatchObject({ id: 'safety', min: 1, max: 7, step: 1 });
  });
});

describe('answers', () => {
  const questions = buildSiteQuestions(injected);
  const q = (name) => questions.find((x) => x.name === name);

  test('validates values per native type', () => {
    expect(validateSiteAnswer(q('consent'), 'yes').ok).toBe(false);
    expect(validateSiteAnswer(q('age'), '30')).toEqual({ ok: true, value: 30 });
    expect(validateSiteAnswer(q('age'), 12).ok).toBe(false);
    expect(validateSiteAnswer(q('scales'), { safety: 9 }).ok).toBe(false);
    expect(validateSiteAnswer(q('scales'), { safety: 5 })).toEqual({ ok: true, value: { safety: 5 } });
    expect(validateSiteAnswer(q('scales'), { other: 5 }).ok).toBe(false);
  });

  test('a round past the declared number is refused and said as such, not as a missing { trial }', () => {
    const rate = { name: 'rate', kind: 'rating', type: 'rating', rateMin: 1, rateMax: 7, trialCount: 3 };
    expect(applySiteAnswer(rate, undefined, 4, {})).toMatchObject({ ok: false, reason: 'rate repeats 3 times: pass { trial: 0…2 }' });
    expect(applySiteAnswer(rate, undefined, 4, { trial: 2 }).ok).toBe(true);
    expect(applySiteAnswer(rate, undefined, 4, { trial: 3 })).toMatchObject({ ok: false, reason: 'rate repeats 3 times and the page passed { trial: 3 }: pass { trial: 0…2 } (the first round is 0)' });
    expect(applySiteAnswer(rate, undefined, 4, { trial: -1 })).toMatchObject({ ok: false, reason: 'rate repeats 3 times: pass { trial: 0…2 }' });
  });

  test('a question asked once but answered by round keeps every round', () => {
    const rate = { name: 'rate', kind: 'rating', type: 'rating', rateMin: 1, rateMax: 7 };
    // A plain answer, or { trial: 0 } alone, stays the plain value it always was.
    expect(applySiteAnswer(rate, undefined, 3, { trial: 0 })).toEqual({ ok: true, stored: 3 });
    let stored = applySiteAnswer(rate, 3, 5, { trial: 1 }).stored;
    expect(stored.trials.map((t) => [t.key, t.value])).toEqual([['trial:0', 3], ['trial:1', 5]]);
    stored = applySiteAnswer(rate, stored, 6, { trial: 2 }).stored;
    stored = applySiteAnswer(rate, stored, 2, { trial: 1 }).stored; // the same round again replaces it
    expect(stored.trials.map((t) => [t.key, t.value])).toEqual([['trial:0', 3], ['trial:1', 2], ['trial:2', 6]]);
    expect(applySiteAnswer(rate, stored, 9, { trial: 3 }).ok).toBe(false);
    expect(missingRequired([{ ...rate, required: true }], { rate: stored })).toEqual([]);
  });

  test('records trials with what was shown and rejects URLs as choices', () => {
    const duel = q('duel');
    expect(applySiteAnswer(duel, undefined, 'image_0').ok).toBe(false);
    expect(applySiteAnswer(duel, undefined, media(2, 't0_')[0].url, { trial: 0 }).ok).toBe(false);
    const first = applySiteAnswer(duel, undefined, 'image_1', { trial: 0 });
    expect(first.ok).toBe(true);
    const second = applySiteAnswer(duel, first.stored, 'image_0', { trial: 1 });
    expect(second.stored.trials).toEqual([
      { value: 'image_1', shown_images: media(2, 't0_').map((m) => m.url), shown_media_ids: ['t0_0.jpg', 't0_1.jpg'] },
      { value: 'image_0', shown_images: media(2, 't1_').map((m) => m.url), shown_media_ids: ['t1_0.jpg', 't1_1.jpg'] },
    ]);
  });

  test('a round keeps when it was shown and answered, as in a standard survey', () => {
    const duel = q('duel');
    const first = applySiteAnswer(duel, undefined, 'image_1', { trial: 0, shownAt: '2026-12-16T10:00:00.000Z', answeredAt: '2026-12-16T10:00:02.500Z' });
    expect(first.stored.trials[0]).toMatchObject({ value: 'image_1', shown_at: '2026-12-16T10:00:00.000Z', answered_at: '2026-12-16T10:00:02.500Z' });
    // Missing or out-of-order times are left out rather than stored wrong.
    expect(applySiteAnswer(duel, undefined, 'image_1', { trial: 0, answeredAt: '2026-12-16T10:00:02.500Z' }).stored.trials[0].shown_at).toBeUndefined();
    expect(applySiteAnswer(duel, undefined, 'image_1', { trial: 0, shownAt: '2026-12-16T10:00:05.000Z', answeredAt: '2026-12-16T10:00:02.500Z' }).stored.trials[0].answered_at).toBeUndefined();
  });

  test('completion lists unanswered required questions', () => {
    const duel = q('duel');
    const one = applySiteAnswer(duel, undefined, 'image_1', { trial: 0 }).stored;
    expect(missingRequired(questions, { duel: one })).toEqual(['consent', 'duel']);
    const both = applySiteAnswer(duel, one, 'image_1', { trial: 1 }).stored;
    expect(missingRequired(questions, { consent: false, duel: both })).toEqual([]);
  });
});

describe('site document', () => {
  test('puts the CSP and SDK first in head and drops the preview shim', () => {
    const html = '<!doctype html><html><head><!-- sp-site-preview:start --><script>shim()</script><!-- sp-site-preview:end --><title>x</title></head><body></body></html>';
    const doc = prepareSiteDocument(html);
    expect(doc.startsWith('<!doctype html><html><head><meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(doc).toContain("connect-src 'none'");
    expect(doc).toContain('window.SPSite');
    expect(doc).not.toContain('shim()');
  });

  test('only previews get the "next screen" helper', () => {
    const html = '<html><head></head><body></body></html>';
    expect(prepareSiteDocument(html)).not.toContain('__SP_PREVIEW_TOOLS__');
    const doc = prepareSiteDocument(html, { previewScript: SP_SITE_PREVIEW_TOOLS_SOURCE });
    expect(doc).toContain('__SP_PREVIEW_TOOLS__');
    // It runs after the SDK and before the page's own code.
    expect(doc.indexOf('window.SPSite')).toBeLessThan(doc.indexOf('__SP_PREVIEW_TOOLS__'));
    expect(doc.indexOf('__SP_PREVIEW_TOOLS__')).toBeLessThan(doc.indexOf('<body>'));
  });

  test('static checks catch pages that cannot record answers', () => {
    const { errors } = checkSiteHtml('<html><body><script src="https://evil.example/x.js"></script><script>fetch("/x")</script></body></html>', ['q1']);
    expect(errors.join('\n')).toMatch(/SPSite\.answer/);
    expect(errors.join('\n')).toMatch(/SPSite\.complete/);
    expect(errors.join('\n')).toMatch(/evil\.example/);
  });

  test('the assistant never receives the page', () => {
    const config = { pages: [], spSite: { html: '<html></html>', id: 'site-1' } };
    expect(withoutSiteHtml(config).spSite).toEqual(expect.objectContaining({ id: 'site-1' }));
    expect(withoutSiteHtml(config).spSite.html).toBeUndefined();
  });
});

test('imagerating labels become the answer options of a one-image rating', () => {
  const [q] = buildSiteQuestions({ pages: [{ name: 'p', elements: [
    { type: 'imagerating', name: 'state', imageCount: 1, rateMin: 0, rateMax: 2, rateLabels: ['Clean', 'Minor issues', 'Vacant'] },
  ] }] });
  expect(q.rateValues).toEqual([{ value: '0', text: 'Clean' }, { value: '1', text: 'Minor issues' }, { value: '2', text: 'Vacant' }]);
});

test('a one-round image choice gets its drawn files as choices when none were set (walk-through stand-ins)', () => {
  const [q] = buildSiteQuestions({ pages: [{ name: 'p', elements: [{
    type: 'imagepicker', name: 'prefer', imageCount: 2, choices: [],
    mediaItems: [{ url: 'https://x/a.jpg', name: 'a.jpg', type: 'image' }, { url: 'https://x/b.jpg', name: 'b.jpg', type: 'image' }],
  }] }] });
  expect(q.choices.map((c) => c.value)).toEqual(['image_0', 'image_1']);
  expect(q.choices[1].imageUrl).toBe('https://x/b.jpg');
  expect(applySiteAnswer(q, undefined, 'image_1').ok).toBe(true);
});
