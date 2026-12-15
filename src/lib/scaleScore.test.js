import { reverseByName, scaleBlocks, scaleSummary } from './scaleScore';

const item = (key, values, extra = {}) => ({ key, label: key, min: 1, max: 5, values: new Map(values.map((v, i) => [`p${i + 1}`, v]).filter(([, v]) => v != null)), ...extra });

describe('scale score', () => {
  test('a reverse-worded statement is turned round before the mean: lowest + highest − answer', () => {
    const s = scaleSummary([item('calm', [5, 4, 2]), item('tense', [1, 2, 5], { reverse: true })]);
    // tense scored: 5, 4, 1
    expect(s.units.map((u) => u.mean)).toEqual([5, 4, 1.5]);
    expect(s.items[1]).toMatchObject({ reverse: true, mean: 10 / 3, lo: 1, hi: 5 });
    expect(s.complete).toBe(3);
  });

  test('only people who answered every statement get a score; an item still reports everyone who answered it', () => {
    const s = scaleSummary([item('a', [4, 5, 3, 2]), item('b', [4, null, 3, 1])]);
    expect(s.units.map((u) => u.unit)).toEqual(['p1', 'p3', 'p4']);
    expect(s.items[0].n).toBe(4);
    expect(s.items[1].n).toBe(3);
  });

  test("Cronbach's alpha and the item-rest correlation match a hand calculation", () => {
    // Three statements, four people. Item variances 5/3 each (1,2,3,4), all equal → totals 3,6,9,12 → var 15.
    const s = scaleSummary([item('a', [1, 2, 3, 4]), item('b', [1, 2, 3, 4]), item('c', [1, 2, 3, 4])]);
    expect(s.alpha).toBeCloseTo((3 / 2) * (1 - 5 / 15), 10); // = 1
    expect(s.items.every((i) => Math.abs(i.itemRest - 1) < 1e-9)).toBe(true);
    const mixed = scaleSummary([item('a', [1, 2, 3, 4, 5]), item('b', [2, 2, 4, 4, 5]), item('c', [1, 3, 3, 5, 4])]);
    // By hand: variances 2.5, 1.8, 2.2; totals 4, 7, 10, 13, 14 → variance 17.3; alpha = 1.5 × (1 − 6.5 / 17.3)
    expect(mixed.alpha).toBeCloseTo(1.5 * (1 - 6.5 / 17.3), 10);
  });

  test('a statement that runs against the others is named; nothing is reversed by guessing', () => {
    const s = scaleSummary([item('a', [1, 2, 3, 4, 5, 5, 2, 4]), item('b', [1, 2, 3, 4, 5, 4, 2, 5]), item('odd', [5, 4, 3, 2, 1, 1, 4, 2])]);
    expect(s.against).toEqual(['odd']);
    expect(s.items[2].reverse).toBe(false);
    expect(s.items[2].mean).toBeCloseTo(22 / 8, 10);
    const [table] = scaleBlocks(s);
    expect(table.note).toContain('「odd」和其余条目方向相反');
  });

  test('two camps of statements: no single one is named, the note says some marks are missing', () => {
    const up = [1, 2, 3, 4, 5, 5, 2, 4];
    const down = [5, 4, 3, 2, 1, 2, 4, 2];
    const b = [1, 2, 3, 5, 5, 4, 1, 4];
    const d = [5, 5, 3, 2, 1, 1, 5, 2];
    const s = scaleSummary([item('a', up), item('b', b), item('c', down), item('d', d)]);
    expect(s.against).toEqual([]);
    expect(s.mixed).toBe(true);
    expect(scaleBlocks(s)[0].note).toContain('方向相反的两拨');
    // With the two marked, the scale holds together and nothing is flagged.
    const marked = scaleSummary([item('a', up), item('b', b), item('c', down, { reverse: true }), item('d', d, { reverse: true })]);
    expect(marked.against).toEqual([]);
    expect(marked.mixed).toBe(false);
    expect(marked.alpha).toBeGreaterThan(0.9);
  });

  test('with few people nothing is called "against"', () => {
    const few = scaleSummary([item('a', [1, 5, 3, 2]), item('b', [1, 5, 3, 2]), item('c', [5, 1, 3, 4])]);
    expect(few.against).toEqual([]);
    expect(few.mixed).toBe(false);
  });

  test('no range given: a reversed item uses the lowest and highest answer seen, and the block says so', () => {
    const s = scaleSummary([{ key: 'a', label: 'a', values: new Map([['p1', 1], ['p2', 7], ['p3', 4]]) }, { key: 'b', label: 'b', reverse: true, values: new Map([['p1', 6], ['p2', 2], ['p3', 4]]) }]);
    expect(s.observedRange).toBe(true);
    expect(s.units.map((u) => u.mean)).toEqual([1.5, 6.5, 4]);
    const [, score] = scaleBlocks(s);
    expect(score.note).toContain('最低分 1 和最高分 7');
  });

  test('blocks: the statements with their marks, then one score per person on the scale range', () => {
    const s = scaleSummary([item('calm', [5, 4, 2, 4]), item('tense', [1, 2, 5, 2], { reverse: true })]);
    const [table, score] = scaleBlocks(s, { heading: '恢复感' });
    expect(table.columns).toEqual(['条目', '反向计分', '人数', '平均（计分后）', 'SD', '与其余条目的相关']);
    expect(table.rows[1].slice(0, 4)).toEqual(["tense", "是", 4, 3.5]);
    expect(score).toMatchObject({ type: 'rating', title: '恢复感：量表得分', values: [5, 4, 1.5, 4], min: 1, max: 5 });
    expect(score.note).toContain('只算 2 条都答了的 4 人');
    expect(scaleBlocks(scaleSummary([item('one', [1, 2])]))).toEqual([]);
    expect(scaleBlocks(s, { zh: false })[0].columns[1]).toBe('Reverse-scored');
  });

  test('a name ending _r marks a reverse-worded statement', () => {
    expect(['calm_r', 'rest_4_rev', 'tense_reversed', 'X_R'].map(reverseByName)).toEqual([true, true, true, true]);
    expect(['calm', 'rest_r_1', 'color', 'r'].map(reverseByName)).toEqual([false, false, false, false]);
  });
});
