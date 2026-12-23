import { topNRanking } from './rankingStats';
import { validateSiteAnswer, buildSiteQuestions, rankCountOf } from './spSite';

const items = ['a', 'b', 'c', 'd', 'e'];

test('top-N ranking scores every item over everyone who answered', () => {
  const rows = topNRanking([['a', 'b'], ['b', 'c'], ['b', 'a']], items, 2);
  expect(rows.map((r) => r.val)).toEqual(['b', 'a', 'c', 'd', 'e']);
  const b = rows[0];
  expect(b.points).toBeCloseTo((1 + 2 + 2) / 3);
  expect(b.chosen).toBe(3);
  expect(rows.find((r) => r.val === 'c')).toMatchObject({ chosen: 1, avgRank: 2 });
  expect(rows.find((r) => r.val === 'e')).toMatchObject({ chosen: 0, points: 0, avgRank: null, n: 3 });
});

test('a ranking with maxSelectedChoices takes exactly the top N', () => {
  const element = { type: 'ranking', name: 'top3', maxSelectedChoices: 3, choices: items.map((v) => ({ value: v, text: v })) };
  expect(rankCountOf(element)).toBe(3);
  const [q] = buildSiteQuestions({ pages: [{ name: 'p', elements: [element] }] });
  expect(q.rankCount).toBe(3);
  expect(q.answerShape).toMatch(/rankCount/);
  expect(validateSiteAnswer(q, ['c', 'a', 'e'])).toEqual({ ok: true, value: ['c', 'a', 'e'] });
  expect(validateSiteAnswer(q, ['c', 'a']).ok).toBe(false);
  expect(validateSiteAnswer(q, items).ok).toBe(false);
  expect(validateSiteAnswer(q, ['c', 'a', 'a']).ok).toBe(false);
});

test('without maxSelectedChoices (or with one as large as the list) every item is ranked', () => {
  const choices = items.map((v) => ({ value: v, text: v }));
  expect(rankCountOf({ choices })).toBeNull();
  expect(rankCountOf({ choices, maxSelectedChoices: 5 })).toBeNull();
  const [q] = buildSiteQuestions({ pages: [{ name: 'p', elements: [{ type: 'ranking', name: 'r', choices }] }] });
  expect(q.rankCount).toBeUndefined();
  expect(validateSiteAnswer(q, ['a', 'b', 'c']).ok).toBe(false);
  expect(validateSiteAnswer(q, items).ok).toBe(true);
});
