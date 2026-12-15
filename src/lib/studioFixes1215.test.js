// Fixes from the 2026-12-15 live recording (rating range, walk-through, labels).
import { normalizeScaleAliases, validateSpSchemePackage } from './spScheme';
import { certainRefusal } from './spSiteWalk';
import { processHeadline } from '../hooks/surveyAssistantUtils';
import { ratingColors, ratingPointLabel } from '../components/admin/ResultsAnalysis';
import { noteNamesMissing } from '../components/studio/StudioImageUseCard';

const pkg = (element) => ({
  format: 'sp-scheme-package',
  spScheme: '2.0',
  survey: { title: 'T', pages: [{ name: 'p', elements: [element] }] },
});

test('a rating declared with min/max keeps its 1–7 range (rateMin/rateMax)', () => {
  const report = validateSpSchemePackage(pkg({ type: 'rating', name: 'scene_lively', title: 'Lively?', min: 1, max: 7, trialCount: 12 }));
  expect(report.ok).toBe(true);
  const q = report.survey.pages[0].elements[0];
  expect(q).toMatchObject({ rateMin: 1, rateMax: 7 });
  expect(q.min).toBeUndefined();
  expect(q.max).toBeUndefined();
  expect(report.warnings.some((w) => /min → rateMin/.test(w.message))).toBe(true);
});

test('rateMin/rateMax win over an alias, and slider groups get scaleMin/scaleMax', () => {
  const rating = { type: 'rating', rateMin: 0, rateMax: 10, max: 7 };
  expect(normalizeScaleAliases(rating)).toBe('');
  expect(rating).toEqual({ type: 'rating', rateMin: 0, rateMax: 10 });
  const sliders = { type: 'imageslidergroup', min: 1, max: 9, dimensions: [{ id: 'a' }] };
  expect(normalizeScaleAliases(sliders)).toMatch(/max → scaleMax/);
  expect(sliders).toMatchObject({ scaleMin: 1, scaleMax: 9 });
  const text = { type: 'text', inputType: 'number', min: 18, max: 99 };
  expect(normalizeScaleAliases(text)).toBe('');
  expect(text).toMatchObject({ min: 18, max: 99 });
});

test('a value the question refuses is a certain dead end; a ranking the helper could not finish is not', () => {
  expect(certainRefusal('refused', 'scene_lively trial 0: Expected a number from 1 to 5')).toBe(true);
  expect(certainRefusal('refused', 'scene_walkable trial 0: Expected an object { dimensionId: number }')).toBe(true);
  expect(certainRefusal('refused', 'rank: Rank all 5 items')).toBe(false);
  expect(certainRefusal('long', 'Expected a number from 1 to 5')).toBe(false);
});

test('the assistant step headline follows the interface language', () => {
  const tools = [{ name: 'sp_scheme_write_page', status: 'done', result: { pageCount: 2, verified: true } }];
  expect(processHeadline(tools, { language: 'en' })).toBe('Made 2 pages, saved and checked');
  expect(processHeadline(tools, { language: 'zh' })).toBe('已生成 2 页问卷，保存已核对');
  expect(processHeadline([], { running: true, language: 'en' })).toBe('Making the survey');
  expect(processHeadline([], { running: true, language: 'en' })).not.toMatch(/[一-鿿]/);
});

test('a 7-point scale gets 7 colours and number labels with its own end labels', () => {
  const colours = ratingColors(7);
  expect(colours).toHaveLength(7);
  expect(colours.every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true);
  expect(colours[0]).toBe('#f44336');
  expect(colours[6]).toBe('#4caf50');
  expect(ratingColors(5)).toEqual(['#f44336', '#ff9800', '#ffc107', '#8bc34a', '#4caf50']);
  const ends = { rateMin: 1, rateMax: 7, minLabel: 'Very unsafe', maxLabel: 'Very safe' };
  expect(ratingPointLabel(1, ends)).toBe('1 · Very unsafe');
  expect(ratingPointLabel(4, ends)).toBe('4');
  expect(ratingPointLabel(7, ends)).toBe('7 · Very safe');
});

test('the image note is flagged when it names files the library does not hold', () => {
  const pool = Array.from({ length: 12 }, (_, i) => ({ url: `https://media.sp-survey.org/u/p/streets/sg_street_${String(i + 1).padStart(2, '0')}.jpg`, name: `sg_street_${String(i + 1).padStart(2, '0')}.jpg`, folder: 'streets' }));
  expect(noteNamesMissing('Upload image_1.jpg … image_12.jpg into "streets".', pool, 'u/p/')).toEqual(['image_1.jpg', 'image_12.jpg']);
  expect(noteNamesMissing('Uses sg_street_01.jpg … sg_street_12.jpg.', pool, 'u/p/')).toEqual([]);
  expect(noteNamesMissing('Upload image_1.jpg.', [], null)).toEqual([]);
});
