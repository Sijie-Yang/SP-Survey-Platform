import { linkSameScreenMedia, perImageBreakdown, sameScreenLinks, storedResponseRow } from './sameScreenMedia';
import { expandQuestionAnswerUnits } from './responseAnswerUnits';
import { buildQuestionLongTable, buildQuestionSummaryRows, buildResultsExportBundle } from './questionSummaryExport';

const url = (n) => `https://media.example.org/u/p/streets/street_${n}__0a1b2c3d-1111-2222-3333-44445555666${n}.jpg`;

const rate = { name: 'safe', type: 'imagerating', trialCount: 3, imageCount: 1, rateMin: 1, rateMax: 5 };
const light = {
  name: 'light', type: 'radiogroup', trialCount: 3,
  choices: [{ value: 'good', text: 'Good' }, { value: 'fair', text: 'Fair' }, { value: 'poor', text: 'Poor' }],
};
const walk = { name: 'walk', type: 'rating', trialCount: 3, rateMin: 1, rateMax: 5 };
const lit = { name: 'lit', type: 'boolean', trialCount: 3 };
const age = { name: 'age', type: 'radiogroup', choices: ['18-30', '31+'] };
const config = { pages: [{ name: 'p1', elements: [{ name: 'intro', type: 'expression' }, rate, light, walk, lit, age] }] };

const LIGHT = { 1: 'good', 2: 'fair', 3: 'poor' };

/** A participant who sees the three images in `order`; light depends on the image only. */
function row(id, order, scores) {
  const trials = (answerOf) => order.map((n, i) => ({ answer: answerOf(n, i), shown_media: [], trial_index: i, shown_images: [], shown_media_ids: [] }));
  return {
    id,
    participant_id: `p${id}`,
    created_at: `2026-11-30T00:00:0${id}Z`,
    survey_metadata: {},
    responses: {
      safe: {
        type: 'imagerating',
        answer: scores,
        trials: order.map((n, i) => ({
          answer: scores[i], trial_index: i, shown_images: [url(n)],
          shown_media: [{ url: url(n), name: `street_${n}.jpg` }], shown_media_ids: [`street_${n}.jpg`],
        })),
      },
      light: { type: 'radiogroup', answer: order.map((n) => LIGHT[n]), trials: trials((n) => LIGHT[n]) },
      walk: { type: 'rating', answer: scores, trials: trials((n, i) => scores[i]) },
      lit: { type: 'boolean', answer: order.map((n) => n === 1), trials: trials((n) => n === 1) },
      age: { type: 'radiogroup', answer: '18-30' },
    },
  };
}

const rows = [row(1, [1, 2, 3], [5, 3, 1]), row(2, [3, 1, 2], [2, 4, 3]), row(3, [2, 3, 1], [3, 1, 5])];

describe('questions answered on the same screen as an image question', () => {
  test('the rule: no image of its own, same number of rounds, one image question on the page', () => {
    expect([...sameScreenLinks(config)]).toEqual([['light', 'safe'], ['walk', 'safe'], ['lit', 'safe']]);
  });

  test('no link when the rounds differ, the page differs, or two image questions fit', () => {
    expect(sameScreenLinks({ pages: [{ elements: [rate, { ...light, trialCount: 4 }] }] }).size).toBe(0);
    expect(sameScreenLinks({ pages: [{ elements: [rate] }, { elements: [light] }] }).size).toBe(0);
    expect(sameScreenLinks({ pages: [{ elements: [rate, { ...rate, name: 'beauty' }, light] }] }).size).toBe(0);
    expect(sameScreenLinks({ pages: [{ elements: [{ ...rate, trialCount: 1 }, { ...light, trialCount: 1 }] }] }).size).toBe(0);
  });

  test('each answer gets the image of the same round of the same participant', () => {
    const linked = linkSameScreenMedia(rows, config);
    linked.forEach((r, k) => {
      const host = expandQuestionAnswerUnits(r, 'safe');
      const units = expandQuestionAnswerUnits(r, 'light');
      expect(units.map((u) => u.shown_images)).toEqual(host.map((u) => u.shown_images));
      expect(units.every((u) => u.shown_media_from === 'safe')).toBe(true);
      // The saved row is untouched and can be had back.
      expect(storedResponseRow(r)).toBe(rows[k]);
      expect(rows[k].responses.light.trials[0].shown_images).toEqual([]);
    });
    expect(linked[0].responses.age).toBe(rows[0].responses.age);
  });

  test('rows of a survey without such a question come back as they are', () => {
    const plain = { pages: [{ elements: [rate, age] }] };
    expect(linkSameScreenMedia(rows, plain)).toBe(rows);
    expect(linkSameScreenMedia([], config)).toEqual([]);
  });

  test('a question whose page recorded its own images is left alone', () => {
    const own = JSON.parse(JSON.stringify(rows[0]));
    own.responses.light.trials[0].shown_images = ['https://media.example.org/other.jpg'];
    const [linked] = linkSameScreenMedia([own], config);
    expect(linked.responses.light).toBe(own.responses.light);
  });

  test('per image: option shares, mean and yes rate match the known answers', () => {
    const linked = linkSameScreenMedia(rows, config);
    const units = (name) => linked.flatMap((r) => expandQuestionAnswerUnits(r, name));
    const choice = perImageBreakdown(light, units('light'));
    expect(choice.from).toBe('safe');
    expect(choice.options.map((o) => o.value)).toEqual(['good', 'fair', 'poor']);
    const of = (table, n) => table.images.find((img) => img.key === url(n));
    expect(of(choice, 1)).toMatchObject({ n: 3, counts: { good: 3 } });
    expect(of(choice, 3)).toMatchObject({ n: 3, counts: { poor: 3 } });
    const scalar = perImageBreakdown(walk, units('walk'));
    expect(of(scalar, 1).values.sort()).toEqual([4, 5, 5]);
    expect(of(scalar, 2).values.sort()).toEqual([3, 3, 3]);
    const bool = perImageBreakdown(lit, units('lit'));
    expect(of(bool, 1)).toMatchObject({ n: 3, yes: 3 });
    expect(of(bool, 2)).toMatchObject({ n: 3, yes: 0 });
    // Without the link there is nothing to split by.
    expect(perImageBreakdown(light, rows.flatMap((r) => expandQuestionAnswerUnits(r, 'light')))).toBeNull();
    expect(perImageBreakdown(age, units('age'))).toBeNull();
  });

  test('exports: long rows carry the image and say where it came from; summary adds rows per image', () => {
    const linked = linkSameScreenMedia(rows, config);
    const long = buildQuestionLongTable(light, linked, config);
    expect(long.headers).toContain('media_metadata_scope');
    expect(long.rows).toHaveLength(9);
    long.rows.forEach((r) => {
      expect(r.shown_images).toMatch(/street_\d__/);
      expect(r.media_metadata_scope).toBe('same_screen:safe');
    });
    const summary = buildQuestionSummaryRows(light, linked);
    const find = (unit, attr, metric) => summary.find((r) => r.unit_key === unit && r.attribute_key === attr && r.metric === metric);
    expect(find(url(1), 'good', 'select_rate')).toMatchObject({ value: 1, n: 3, unit_label: 'street_1.jpg', attribute_label: 'Good' });
    expect(find(url(2), 'fair', 'select_count')).toMatchObject({ value: 3, n: 3 });
    expect(find(url(2), 'good', 'select_rate')).toBeUndefined();
    // The overall rows are what they were before.
    expect(find('good', '', 'count')).toMatchObject({ value: 3, n: 9 });
    expect(buildQuestionSummaryRows(light, rows).filter((r) => r.metric === 'select_rate')).toEqual([]);

    const walkRows = buildQuestionSummaryRows(walk, linked);
    expect(walkRows.find((r) => r.unit_key === url(1) && r.metric === 'mean')).toMatchObject({ n: 3 });
    expect(walkRows.find((r) => r.unit_key === url(1) && r.metric === 'mean').value).toBeCloseTo(14 / 3, 10);
    const litRows = buildQuestionSummaryRows(lit, linked);
    expect(litRows.find((r) => r.unit_key === url(1) && r.metric === 'yes_rate')).toMatchObject({ value: 1, n: 3 });
    expect(litRows.find((r) => r.unit_key === url(3) && r.metric === 'yes_rate')).toMatchObject({ value: 0, n: 3 });
  });

  test('the raw file of the export holds the rows as saved', () => {
    const linked = linkSameScreenMedia(rows, config);
    const files = buildResultsExportBundle({
      project: { id: 'proj_x', name: 'x' }, surveyConfig: config, questions: config.pages[0].elements,
      filteredResponses: linked, dateFilteredResponses: linked, filters: {}, excludeFlagged: false, wideCsv: '',
    });
    const raw = JSON.parse(files.find((f) => f.path === 'responses_raw.json').content);
    expect(raw).toEqual(rows);
    expect(files.find((f) => f.path.endsWith('light__summary.csv')).content).toMatch(/select_rate/);
  });
});
