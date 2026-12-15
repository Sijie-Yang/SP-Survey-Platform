/**
 * A scale: several statements answered on the same number range that are put
 * together into one score per person (restoration, place attachment, …).
 *
 * A statement worded the other way round ("I feel tense") is reverse-scored
 * first: lowest + highest − answer, so on 1–5 a 2 becomes a 4. The score of a
 * person is the mean of their scored answers; only people who answered every
 * statement are counted, so every score is made of the same statements.
 *
 * Nothing here guesses which statement is reversed. It is told (a question
 * name ending "_r", a plan entry with "reverse": true, the researcher's own
 * mark) and it says when a statement runs against the others, which is the
 * usual sign of a missed or a wrong mark.
 */

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const variance = (list) => {
  if (list.length < 2) return null;
  const m = mean(list);
  return list.reduce((a, v) => a + (v - m) ** 2, 0) / (list.length - 1);
};
const correlation = (xs, ys) => {
  if (xs.length < 3) return null;
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0; let sxx = 0; let syy = 0;
  xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) ** 2; syy += (ys[i] - my) ** 2; });
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
};
const round = (v, d = 2) => (v == null || !Number.isFinite(v) ? '' : Math.round(v * 10 ** d) / 10 ** d);

/** A question name that says the statement is reverse-worded: "calm_r", "rest_4_rev". */
export const REVERSE_NAME = /_(r|rev|reverse|reversed)$/i;
export const reverseByName = (name) => REVERSE_NAME.test(String(name || ''));

/**
 * A statement runs against the others when turning it round would raise Cronbach's alpha by more than this, among
 * at least this many people, and the statements then hold together at least as well as the floor. (Its correlation with the sum of the others is not enough to name it: with one
 * opposite statement among three, the other two also correlate badly with "the rest".)
 */
export const AGAINST_ALPHA_GAIN = 0.2;
export const AGAINST_MIN_PEOPLE = 8;
export const AGAINST_ALPHA_FLOOR = 0.5;

/** Cronbach's alpha of columns (one list of scored values per statement, the same people in the same order). */
function cronbachAlpha(columns) {
  const k = columns.length;
  const n = k ? columns[0].length : 0;
  if (k < 2 || n < 3) return null;
  const totals = columns[0].map((_, i) => columns.reduce((a, col) => a + col[i], 0));
  const totalVar = variance(totals);
  const itemVars = columns.map(variance);
  if (!(totalVar > 0) || itemVars.some((v) => v == null)) return null;
  return (k / (k - 1)) * (1 - itemVars.reduce((a, b) => a + b, 0) / totalVar);
}

/**
 * items: [{ key, label, reverse, min, max, values: Map(unit -> number) }], a unit being one person (or one answer).
 * Returns { items: [{ key, label, reverse, n, mean, sd, itemRest, lo, hi }], units: [{ unit, mean, total }],
 *           k, complete, alpha, against: [keys], mixed, observedRange }.
 * `against` names the statements that run the other way (the smaller camp); `mixed` is true instead when the
 * statements split into two camps of the same size, so neither can be named.
 * `mean` and `sd` of an item are after scoring. `observedRange` is true when a reversed item had no range of
 * its own, so the lowest and highest answer seen over all items were used.
 */
export function scaleSummary(items) {
  const list = (items || []).filter((item) => item && item.values instanceof Map && item.values.size);
  const all = list.flatMap((item) => [...item.values.values()].filter(finite));
  const seenLo = all.length ? Math.min(...all) : null;
  const seenHi = all.length ? Math.max(...all) : null;
  let observedRange = false;
  const scored = list.map((item) => {
    const own = finite(item.min) && finite(item.max) && item.max > item.min;
    const lo = own ? item.min : seenLo;
    const hi = own ? item.max : seenHi;
    if (item.reverse && !own) observedRange = true;
    const values = new Map();
    item.values.forEach((v, unit) => { if (finite(v)) values.set(unit, item.reverse ? lo + hi - v : v); });
    return { key: item.key, label: item.label || item.key, reverse: Boolean(item.reverse), lo, hi, values };
  });
  const k = scored.length;
  const units = k ? [...scored[0].values.keys()].filter((unit) => scored.every((item) => item.values.has(unit))) : [];
  const perUnit = units.map((unit) => {
    const total = scored.reduce((a, item) => a + item.values.get(unit), 0);
    return { unit, total, mean: total / k };
  });
  const totals = perUnit.map((u) => u.total);
  const columns = scored.map((item) => units.map((unit) => item.values.get(unit)));
  const alpha = cronbachAlpha(columns);
  const rows = scored.map((item) => {
    const own = [...item.values.values()];
    const inScale = units.map((unit) => item.values.get(unit));
    const itemRest = k >= 2 ? correlation(inScale, totals.map((t, i) => t - inScale[i])) : null;
    const sd = variance(own);
    return { key: item.key, label: item.label, reverse: item.reverse, n: own.length, mean: mean(own), sd: sd == null ? null : Math.sqrt(sd), itemRest, lo: item.lo, hi: item.hi };
  });
  // Which statements run against the others: turn round, one at a time, the statement that raises alpha most, until
  // none raises it by the margin. The turned ones are one camp, the rest the other; the smaller camp is named.
  let against = [];
  let mixed = false;
  if (units.length >= AGAINST_MIN_PEOPLE && k >= 2) {
    const work = columns.map((col) => [...col]);
    const turnedSet = new Set();
    let current = alpha == null ? -Infinity : alpha;
    const turnOf = (at) => work[at].map((v) => scored[at].lo + scored[at].hi - v);
    const bestTurn = (from) => scored.reduce((best, _, at) => {
      if (turnedSet.has(at)) return best;
      const tried = cronbachAlpha(work.map((col, i) => (i === at ? turnOf(at) : col)));
      return tried != null && tried - from > AGAINST_ALPHA_GAIN && (!best || tried > best.alpha) ? { at, alpha: tried } : best;
    }, null);
    for (let round = 0; round < k; round += 1) {
      const best = bestTurn(current);
      if (!best) break;
      work[best.at] = turnOf(best.at);
      turnedSet.add(best.at);
      current = best.alpha;
    }
    // Turning statements round that still leaves no scale (alpha under the floor) is chance, not a missed mark.
    if (!(current >= AGAINST_ALPHA_FLOOR)) turnedSet.clear();
    // Two camps of the same size: which one is the reversed one is not for code to say.
    if (turnedSet.size && turnedSet.size * 2 === k) mixed = true;
    else if (turnedSet.size) against = scored.filter((_, at) => (turnedSet.size * 2 < k ? turnedSet.has(at) : !turnedSet.has(at))).map((item) => item.key);
  }
  return { items: rows, units: perUnit, k, complete: units.length, alpha, against, mixed, observedRange };
}

/**
 * The two blocks that show a scale: the statements (which are reversed, how each goes with the rest) and
 * the score per person. `unitWord` names what one score belongs to (人 / 次作答).
 */
export function scaleBlocks(summary, { heading = '', zh = true, unitWord = zh ? '人' : 'people' } = {}) {
  if (!summary || summary.k < 2 || !summary.complete) return [];
  const { items, k, complete, alpha, against, mixed, observedRange } = summary;
  const name = heading || (zh ? '量表' : 'Scale');
  const reversed = items.filter((i) => i.reverse);
  const sameRange = items.every((i) => i.lo === items[0].lo && i.hi === items[0].hi);
  const againstText = mixed
    ? (zh ? '这些条目分成了方向相反的两拨：很可能有反着问的条目还没有标出来。' : 'The statements split into two camps that run opposite ways: some reverse-worded statements are probably not marked.')
    : against.length
    ? (zh
      ? `「${items.filter((i) => against.includes(i.key)).map((i) => i.label).join('」「')}」和其余条目方向相反：可能是反向题却没有反向计分，或者不属于这个量表。`
      : `"${items.filter((i) => against.includes(i.key)).map((i) => i.label).join('", "')}" run against the other statements: reverse-worded but not reverse-scored, or not part of this scale.`)
    : '';
  const alphaText = alpha == null ? '' : (zh
    ? `Cronbach α = ${round(alpha)}（0.7 以上通常算这几条在量同一件事）。${alpha < 0.5 ? 'α 偏低：检查有没有反着问的条目没标出来，或者这几条本来就不是一个量表。' : ''}`
    : `Cronbach's α = ${round(alpha)} (0.7 or more usually means the statements measure one thing). ${alpha < 0.5 ? 'It is low: check for reverse-worded statements that are not marked, or the statements may not be one scale. ' : ''}`);
  const rangeText = observedRange && reversed.length
    ? (zh ? `没有给出分值范围，反向计分按实际出现的最低分 ${items[0].lo} 和最高分 ${items[0].hi} 计。` : `No range was given: reverse scoring uses the lowest (${items[0].lo}) and highest (${items[0].hi}) answer seen. `)
    : '';
  const table = {
    type: 'table', platform: true,
    title: zh ? `${name}：各条目` : `${name}: statements`,
    note: zh
      ? `${reversed.length ? `反向计分的条目按“最低分 + 最高分 − 原分”计，下面的平均分是计分后的。` : '没有反向计分的条目。'}“与其余条目的相关”是这一条和其余各条合计的相关，负数说明它和别的条目方向相反。${againstText}`
      : `${reversed.length ? 'Reverse-scored statements count as lowest + highest − answer; the means below are after scoring. ' : 'No statement is reverse-scored. '}"With the rest" is the correlation of a statement with the sum of the others; a negative value means it runs the other way. ${againstText}`,
    columns: zh ? ['条目', '反向计分', '人数', '平均（计分后）', 'SD', '与其余条目的相关'] : ['Statement', 'Reverse-scored', 'n', 'Mean (scored)', 'SD', 'With the rest'],
    rows: items.map((i) => [i.label, i.reverse ? (zh ? '是' : 'yes') : '', i.n, round(i.mean), round(i.sd), round(i.itemRest)]),
  };
  const score = {
    type: 'rating', platform: true,
    title: zh ? `${name}：量表得分` : `${name}: scale score`,
    note: zh
      ? `每${unitWord}的得分 = ${k} 个条目计分后的平均；只算 ${k} 条都答了的 ${complete} ${unitWord}。${alphaText}${rangeText}要合计分，用平均分乘以 ${k}。`
      : `One score = the mean of the ${k} scored statements; only the ${complete} ${unitWord} who answered all ${k} count. ${alphaText}${rangeText}For a sum score, multiply the mean by ${k}.`,
    values: summary.units.map((u) => Math.round(u.mean * 1000) / 1000),
    items: [],
    min: sameRange ? items[0].lo : null,
    max: sameRange ? items[0].hi : null,
  };
  return [table, score];
}
