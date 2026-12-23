/** Ranking statistics: Borda scores and Kendall's W. */

import { average } from './stats.js';

/**
 * Borda score from rank positions (1 = best).
 * score = (nItems - rank + 1) averaged across responses.
 */
export function computeBordaScores(rankingsByItem, nItems) {
  const scores = {};
  for (const [item, ranks] of Object.entries(rankingsByItem)) {
    const bordaVals = ranks.map((rank) => nItems - rank + 1);
    scores[item] = {
      borda: average(bordaVals),
      avgRank: average(ranks),
      n: ranks.length,
    };
  }
  return scores;
}

/**
 * Kendall's W (coefficient of concordance) for rank data.
 * rankings: array of arrays, each inner = ordered item ids (best first).
 */
export function kendallW(rankings, items) {
  const m = rankings.length; // judges
  const n = items.length; // items
  if (m < 2 || n < 2 || new Set(items).size !== n) return null;
  const itemSet = new Set(items);
  if (rankings.some((r) => !Array.isArray(r) || r.length !== n
    || new Set(r).size !== n || r.some((item) => !itemSet.has(item)))) return null;

  const rankSums = {};
  items.forEach((item) => { rankSums[item] = 0; });

  for (const ranking of rankings) {
    ranking.forEach((item, idx) => {
      if (rankSums[item] !== undefined) rankSums[item] += idx + 1;
    });
  }

  const sums = Object.values(rankSums);
  const meanSum = sums.reduce((a, b) => a + b, 0) / n;
  const ss = sums.reduce((s, ri) => s + (ri - meanSum) ** 2, 0);
  const w = (12 * ss) / (m ** 2 * (n ** 3 - n));
  return Number.isFinite(w) ? w : null;
}

export function interpretKendallW(w) {
  if (w == null) return 'Requires at least two complete rankings of the same items, without ties';
  if (w >= 0.7) return 'Strong agreement among participants (W ≥ 0.70)';
  if (w >= 0.5) return 'Moderate agreement (W ≥ 0.50)';
  if (w >= 0.3) return 'Fair agreement — interpret with caution';
  return 'Weak agreement — rankings vary substantially';
}

/**
 * "Pick the N most important and order them" (a ranking with maxSelectedChoices: N). Items nobody put
 * in their top N count too: each person gives N points to their first, N-1 to their second … and 0 to
 * an item they left out, so the order of items is the mean of those points over everyone who answered.
 * @param {string[][]} lists each answer: the top N, best first
 * @param {string[]} items every item that could be chosen
 * @param {number} n how many each person ranks
 * @returns {{ val: string, points: number, chosen: number, share: number, avgRank: number|null, n: number }[]}
 *   best first; `chosen` = how many put it in their top N, `avgRank` = its mean place among them
 */
export function topNRanking(lists, items, n) {
  const answered = lists.filter((list) => Array.isArray(list) && list.length);
  const m = answered.length;
  const all = [...new Set([...(items || []).map(String), ...answered.flat().map(String)])];
  const rows = all.map((val) => {
    const places = [];
    answered.forEach((list) => {
      const at = list.map(String).indexOf(val);
      if (at >= 0 && at < n) places.push(at + 1);
    });
    const points = m ? places.reduce((sum, place) => sum + (n - place + 1), 0) / m : 0;
    return {
      val,
      points,
      chosen: places.length,
      share: m ? places.length / m : 0,
      avgRank: places.length ? average(places) : null,
      n: m,
    };
  });
  return rows.sort((a, b) => b.points - a.points || b.chosen - a.chosen || a.val.localeCompare(b.val));
}

/**
 * A ranking where only the top N are ranked: `maxSelectedChoices: N` on the question (as in a form
 * builder's "select to rank"), N smaller than the number of items. null: every item is ranked.
 */
export function rankCountOf(element) {
  const n = Math.floor(Number(element?.maxSelectedChoices));
  const items = (element?.choices || []).length;
  return Number.isFinite(n) && n >= 1 && (!items || n < items) ? n : null;
}
