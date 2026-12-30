import { pairwiseMatches, roundCompanions } from './pairwiseRecords';
import { buildAnalysisRecords, companionPairwiseBlock, platformSummaryBlocks, computeAnalysisBlocks, sampleRecords } from './aiQuestionAnalysis';

const trial = (i, answer, shown, at) => ({ trial_index: i, answer, shown_media_ids: shown, shown_images: shown.map((n) => `https://m/x/${n}`), answered_at: at });
const plain = (i, answer, at) => ({ trial_index: i, answer, shown_images: [], shown_media_ids: [], answered_at: at });
const T = (s) => `2026-01-01T00:00:${String(s).padStart(2, '0')}.000Z`;

describe('record says which file won', () => {
  const row = (id, picks) => ({ participant_id: id, responses: { pair: { type: null, trials: picks.map(([l, r, won], i) => trial(i, { left: l, right: r, chosen: won, position: won === l ? 'left' : 'right' }, [l, r], T(i))) } } });
  const rows = [
    row('p1', [['a.jpg', 'b.jpg', 'a.jpg'], ['c.jpg', 'a.jpg', 'a.jpg'], ['b.jpg', 'c.jpg', 'c.jpg']]),
    row('p2', [['b.jpg', 'a.jpg', 'a.jpg'], ['c.jpg', 'b.jpg', 'c.jpg']]),
  ];
  const records = buildAnalysisRecords(rows, { name: 'pair', type: 'custom' });

  test('known answers: a wins 3 of 3, c 2 of 3, b 0 of 4', () => {
    const found = pairwiseMatches(records);
    expect(found).toMatchObject({ rounds: 5, ties: 0, participants: 2, source: 'record' });
    const wins = {};
    const games = {};
    found.matches.forEach((m) => { wins[m.winner] = (wins[m.winner] || 0) + 1; [m.winner, m.loser].forEach((n) => { games[n] = (games[n] || 0) + 1; }); });
    expect(wins).toEqual({ 'a.jpg': 3, 'c.jpg': 2 });
    expect(games).toEqual({ 'a.jpg': 3, 'b.jpg': 4, 'c.jpg': 3 });
  });

  test('the platform summary is one pairwise block with wins and losses per picture', () => {
    const [block] = computeAnalysisBlocks(platformSummaryBlocks(records));
    expect(block.type).toBe('pairwise');
    expect(block.matchCount).toBe(5);
    const byItem = Object.fromEntries(block.table.rows.map((r) => [r[2], { wins: r[6], losses: r[7] }]));
    expect(byItem).toEqual({ 'a.jpg': { wins: 3, losses: 0 }, 'c.jpg': { wins: 2, losses: 1 }, 'b.jpg': { wins: 0, losses: 4 } });
    expect(block.table.rows[0][2]).toBe('a.jpg');
  });

  test('a plain file name, a tie word, and a position with named sides are read', () => {
    const one = (answer) => pairwiseMatches([{ participant_id: 'p', answer: { trials: [trial(0, answer, ['a.jpg', 'b.jpg'])] } }]);
    expect(one('b.jpg').matches).toEqual([{ winner: 'b.jpg', loser: 'a.jpg' }]);
    expect(one({ left: 'a.jpg', right: 'b.jpg', position: 'right' }).matches).toEqual([{ winner: 'b.jpg', loser: 'a.jpg' }]);
    expect(one({ choice: 'tie' })).toBeNull(); // only ties: nothing to rank
    expect(one({ position: 'left' })).toBeNull(); // which file was left is not recorded
    expect(one({ left: 'a.jpg', right: 'b.jpg', chosen: 'a.jpg', position: 'right' })).toBeNull(); // contradicts itself
  });

  test('one unreadable round, or rounds with three files: no matches at all', () => {
    const good = trial(0, 'a.jpg', ['a.jpg', 'b.jpg']);
    expect(pairwiseMatches([{ participant_id: 'p', answer: { trials: [good, trial(1, 'z.jpg', ['a.jpg', 'b.jpg'])] } }])).toBeNull();
    expect(pairwiseMatches([{ participant_id: 'p', answer: { trials: [good, trial(1, 'a.jpg', ['a.jpg', 'b.jpg', 'c.jpg'])] } }])).toBeNull();
    expect(pairwiseMatches([{ participant_id: 'p', answer: { trials: [trial(0, { score: 4 }, ['a.jpg'])] } }])).toBeNull();
    expect(platformSummaryBlocks([{ participant_id: 'p', answer: 5 }])).toEqual([]);
  });
});

describe('record holds left and right, plain questions say A or B', () => {
  // Round r: layout recorded at 10r, answers at 10r+5.
  const row = (id, rounds) => ({
    participant_id: id,
    responses: {
      layout: { type: null, trials: rounds.map(([l, r], i) => trial(i, { left: l, right: r }, [l, r], T(10 * i))) },
      q_green: { type: 'radiogroup', trials: rounds.map(([, , green], i) => plain(i, green, T(10 * i + 5))) },
      q_nice: { type: 'radiogroup', trials: rounds.map(([, , , nice], i) => plain(i, nice, T(10 * i + 5))) },
      age: { type: 'text', answer: 30 },
    },
  });
  const rows = [
    row('p1', [['a.jpg', 'b.jpg', 'A', 'B'], ['c.jpg', 'a.jpg', 'B', 'tie']]),
    row('p2', [['b.jpg', 'a.jpg', 'B', 'B'], ['a.jpg', 'c.jpg', 'A', 'B']]),
  ];
  const question = { name: 'layout', type: 'custom' };

  test('each A / B question gets its own pictures: q_green a 4-0, q_nice without its tie', () => {
    const green = computeAnalysisBlocks([companionPairwiseBlock(rows, { name: 'q_green' })])[0];
    expect(green.matchCount).toBe(4);
    const byItem = (block) => Object.fromEntries(block.table.rows.map((r) => [r[2], `${r[6]}-${r[7]}`]));
    expect(byItem(green)).toEqual({ 'a.jpg': '4-0', 'b.jpg': '0-2', 'c.jpg': '0-2' });
    expect(green.matches.every((m) => !m.category)).toBe(true);
    const nice = computeAnalysisBlocks([companionPairwiseBlock(rows, { name: 'q_nice' })])[0];
    expect(nice.matchCount).toBe(3);
    expect(byItem(nice)).toEqual({ 'a.jpg': '1-2', 'b.jpg': '1-1', 'c.jpg': '1-0' }); // p1: b>a, tie; p2: a>b, c>a
  });

  test('no picture board for the layout itself, a question asked once, or answers that are not sides', () => {
    expect(companionPairwiseBlock(rows, { name: 'layout' })).toBeNull();
    expect(companionPairwiseBlock(rows, { name: 'age' })).toBeNull();
    expect(companionPairwiseBlock(rows, { name: 'missing' })).toBeNull();
    const odd = JSON.parse(JSON.stringify(rows));
    odd[1].responses.q_green.trials[0].answer = 'maybe';
    expect(companionPairwiseBlock(odd, { name: 'q_green' })).toBeNull();
    expect(companionPairwiseBlock(odd, { name: 'q_nice' })).not.toBeNull();
  });

  test('known answers per question, left and right swapped between participants', () => {
    const records = buildAnalysisRecords(rows, question, { titles: { q_green: 'Greener?' } });
    const found = pairwiseMatches(records, { titles: { q_green: 'Greener?' } });
    expect(found).toMatchObject({ source: 'questions', ties: 1, participants: 2, left_out: [] });
    const of = (category) => found.matches.filter((m) => m.category === category).map((m) => `${m.winner}>${m.loser}`).sort();
    expect(of('Greener?')).toEqual(['a.jpg>b.jpg', 'a.jpg>b.jpg', 'a.jpg>c.jpg', 'a.jpg>c.jpg']);
    expect(of('q_nice')).toEqual(['a.jpg>b.jpg', 'b.jpg>a.jpg', 'c.jpg>a.jpg']);
    const [block] = computeAnalysisBlocks(platformSummaryBlocks(records));
    expect(block.boards.map((b) => b.label).sort()).toEqual(['Greener?', 'q_nice']);
  });

  test('the model never sees the companions', () => {
    const records = buildAnalysisRecords(rows, question);
    expect(records[0].companions.q_green).toHaveLength(2);
    expect(JSON.stringify(records)).not.toContain('companions');
    expect(JSON.stringify(sampleRecords(records))).not.toContain('q_green');
  });

  test('rounds that do not line up in time are not joined', () => {
    // All layouts recorded up front, in another order than the rounds were played.
    const upFront = JSON.parse(JSON.stringify(rows));
    upFront.forEach((r) => r.responses.layout.trials.forEach((t) => { t.answered_at = T(0); }));
    upFront.forEach((r) => { r.responses.q_green.trials[0].answered_at = T(50); r.responses.q_nice.trials[0].answered_at = T(50); });
    expect(pairwiseMatches(buildAnalysisRecords(upFront, question))).toBeNull();
    const noClock = rows.map((r) => ({ ...r, responses: { ...r.responses, layout: { type: null, trials: r.responses.layout.trials.map(({ answered_at: _drop, ...t }) => t) } } }));
    expect(pairwiseMatches(buildAnalysisRecords(noClock, question))).toBeNull();
  });

  test('a question with other answers is left out, the rest still counts', () => {
    const mixed = rows.map((r) => ({ ...r, responses: { ...r.responses, q_nice: { type: 'radiogroup', trials: r.responses.q_nice.trials.map((t) => ({ ...t, answer: 'very' })) } } }));
    const found = pairwiseMatches(buildAnalysisRecords(mixed, question));
    expect(found.categories).toEqual(['q_green']);
    expect(found.left_out).toEqual(['q_nice']);
  });

  test('roundCompanions: only round-by-round plain questions of the same length', () => {
    expect(Object.keys(roundCompanions(rows[0].responses, 'layout'))).toEqual(['q_green', 'q_nice']);
    expect(roundCompanions(rows[0].responses, 'age')).toBeNull();
  });
});
