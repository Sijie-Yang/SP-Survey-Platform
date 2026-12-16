import { buildShownIdUrlMap } from './skillMediaUtils';

const U = 'https://media.example.org/u1/proj_1';

test('a stored media id points at the URL shown under it, per round and for single answers', () => {
  const map = buildShownIdUrlMap([
    { responses: {
      spot: { trials: [{ value: [{ x: 0.2, y: 0.7 }], shown_images: [`${U}/day/s06__a.jpg`], shown_media_ids: ['day/s06.jpg'] }] },
      pair: { trials: [{ value: 's08.jpg', shown_images: [`${U}/night/s06__b.jpg`, `${U}/night/s08__c.jpg`], shown_media_ids: ['night/s06.jpg', 'night/s08.jpg'] }] },
      one: { type: 'imagerating', answer: 4, shown_images: [`${U}/plan__d.jpg`], shown_media_ids: ['plan.jpg'] },
      age: { type: 'text', answer: 30, shown_images: [], shown_media_ids: [] },
      note: 'plain',
    } },
    { responses: { spot: { trials: [{ value: [], shown_images: [`${U}/night/s06__b.jpg`], shown_media_ids: ['night/s06.jpg'] }] } } },
  ]);
  expect(Object.fromEntries(map)).toEqual({
    'day/s06.jpg': `${U}/day/s06__a.jpg`,
    'night/s06.jpg': `${U}/night/s06__b.jpg`,
    'night/s08.jpg': `${U}/night/s08__c.jpg`,
    'plan.jpg': `${U}/plan__d.jpg`,
  });
});

test('lists that do not line up are left out', () => {
  const map = buildShownIdUrlMap([{ responses: { q: { trials: [{ shown_images: [`${U}/a.jpg`], shown_media_ids: ['a.jpg', 'b.jpg'] }, { shown_images: ['a.jpg'], shown_media_ids: ['x/a.jpg'] }] } } }, null, {}]);
  expect(map.size).toBe(0);
});
