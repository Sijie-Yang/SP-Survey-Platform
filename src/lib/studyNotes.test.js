import { groupNotes, MAX_ROUND, noteCounts, noteMarks, noteNumbers, orderNotes, partLabel, roundMessage, roundOutcome, takeRound, whereLabel } from './studyNotes';

const start = { kind: 'button', tag: 'button', text: 'Start', path: 'div.card > button.btn', id: 'go', screen: 'Welcome' };
const photo = { kind: 'image', tag: 'img', text: '', file: 'street_03.jpg', path: 'div.pair > img', screen: 'Rate the streets', counter: '3 / 20' };
const notes = [
  { id: 'c1', text: 'Say "Begin"', kind: 'thing', targets: [start], where: { screenId: 'intro', title: 'Welcome', round: 0, rounds: 1 } },
  { id: 'c2', text: 'Too many steps', kind: 'screen', targets: [], where: { screenId: 'rate', title: 'Rate the streets', round: 4, rounds: 20 } },
  { id: 'c3', text: 'Picture too small', kind: 'thing', targets: [photo], where: { screenId: 'rate', title: 'Rate the streets', round: 2, rounds: 20 } },
  { id: 'c4', text: 'Round buttons everywhere', kind: 'general', targets: [] },
  { id: 'c5', text: 'An old one', targets: [{ kind: 'text', text: 'Thanks', screen: 'Goodbye' }] },
];
const screens = [{ id: 'intro', title: 'Welcome', rounds: 1 }, { id: 'rate', title: 'Rate the streets', rounds: 20 }];

describe('Studio notes', () => {
  test('numbers go to the notes that point at something, and the preview gets what it needs to mark them', () => {
    expect([...noteNumbers(notes)]).toEqual([['c1', 1], ['c3', 2], ['c5', 3]]);
    expect(noteMarks(notes)).toEqual([
      { n: '1', id: 'go', path: 'div.card > button.btn', tag: 'button', text: 'Start', file: '', screen: 'Welcome' },
      { n: '2', id: '', path: 'div.pair > img', tag: 'img', text: '', file: 'street_03.jpg', screen: 'Rate the streets' },
      { n: '3', id: '', path: '', tag: '', text: 'Thanks', file: '', screen: 'Goodbye' },
    ]);
  });

  test('grouped by screen in the order of the contents, rounds in order, the whole study last', () => {
    const groups = groupNotes(notes, screens, 'en');
    expect(groups.map((g) => [g.title, g.notes.map((n) => n.id)])).toEqual([
      ['Screen 1: Welcome', ['c1']],
      ['Screen 2: Rate the streets', ['c3', 'c2']],
      ['Goodbye', ['c5']],
      ['The whole study', ['c4']],
    ]);
    expect(groupNotes(notes, screens, 'zh')[1].title).toBe('第 2 屏：Rate the streets');
    // The list's order is the order of the numbers too.
    expect(orderNotes(notes, screens).map((n) => n.id)).toEqual(['c1', 'c3', 'c2', 'c5', 'c4']);
    expect([...noteNumbers(orderNotes(notes, screens))]).toEqual([['c1', 1], ['c3', 2], ['c5', 3]]);
    expect(whereLabel(notes[1].where, screens, 'zh')).toBe('第 2 屏：Rate the streets · 第 5 轮');
    expect(whereLabel(notes[0].where, [], 'en')).toBe('Welcome');
    expect(whereLabel(null)).toBe('');
  });

  test('one message hands the round over: numbered notes in the order of the things pointed at, then the others', () => {
    const round = takeRound(notes);
    expect(round.withTarget.map((n) => n.id)).toEqual(['c1', 'c3', 'c5']);
    expect(round.rest.map((n) => n.id)).toEqual(['c2', 'c4']);
    expect(round.left).toBe(0);
    const message = roundMessage(round, 'en');
    const lines = message.split('\n');
    expect(lines[0]).toMatch(/these 5 notes/);
    expect(lines[1]).toMatch(/^① .*Start.*: Say "Begin"$/);
    expect(lines[2]).toMatch(/^② .*: Picture too small$/);
    expect(lines[3]).toMatch(/^③ .*Thanks.*: An old one$/);
    expect(lines[4]).toBe('· The whole screen "Rate the streets · round 5": Too many steps');
    expect(lines[5]).toBe('· The whole study: Round buttons everywhere');
    // The line the chat shows for the things pointed at comes last.
    expect(lines[lines.length - 1]).toMatch(/①.*②.*③/);
    expect(roundMessage(round, 'zh').split('\n')[0]).toBe('请按下面 5 条批注修改页面。每一条都要改到，没提到的地方保持原样。');
  });

  test('a round takes at most twelve notes about things; the rest wait', () => {
    const many = Array.from({ length: MAX_ROUND + 3 }, (_, i) => ({ id: `n${i}`, text: 'x', targets: [start] }));
    const round = takeRound([...many, { id: 'empty', text: '  ', targets: [] }]);
    expect(round.withTarget).toHaveLength(MAX_ROUND);
    expect(round.left).toBe(3);
    expect(round.rest).toHaveLength(0);
  });

  test('what became of each note comes from the platform\'s own check of the code', () => {
    const round = takeRound(notes);
    const facts = { changed: 'page_changed', unchanged: false, pointed: [{ n: 1, located: true, changed: true }, { n: 2, located: false, changed: null }, { n: 3, located: true, changed: false }] };
    expect(roundOutcome(round, facts).map((o) => [o.id, o.result, o.done])).toEqual([
      ['c1', 'changed', true],
      ['c3', 'handed', true],
      ['c5', 'unchanged', false],
      ['c2', 'handed', true],
      ['c4', 'handed', true],
    ]);
    // The page was not changed, or nothing was written: every note stays open.
    for (const none of [null, { changed: 'page_unchanged', unchanged: true, pointed: facts.pointed }, { changed: '', pointed: [] }]) {
      expect(roundOutcome(round, none).every((o) => o.result === 'unchanged' && !o.done)).toBe(true);
    }
  });

  it('knows the page inside a round: the label names the step, and every place of the contents gets its count', () => {
    const trial = { screenId: 'trial', title: 'Trial', rounds: 8, steps: 3 };
    const screens = [{ id: 'hello', title: 'Hello', rounds: 1, steps: [] }, { id: 'trial', title: 'Trial', rounds: 8, steps: ['看图', '打分', '说明理由'] }];
    const notes = [
      { id: 'a', kind: 'thing', targets: [{ text: 'x' }], where: { ...trial, round: 1, step: 2, stepTitle: 'old title' } },
      { id: 'b', kind: 'screen', targets: [], where: { ...trial, round: 1, step: 0 } },
      { id: 'c', kind: 'thing', targets: [{ text: 'y' }], where: { ...trial, round: 0, step: 1 } },
      { id: 'd', kind: 'thing', targets: [{ text: 'z' }], where: { screenId: 'hello', title: 'Hello', round: 0, rounds: 1 } },
      { id: 'e', kind: 'general', targets: [] },
    ];
    // The step's title comes from the page as it is now; the one kept with the note serves when the page lost it.
    expect(whereLabel(notes[0].where, screens, 'zh')).toBe('第 2 屏：Trial · 第 2 轮 · 第 3 步：说明理由');
    expect(partLabel(notes[0].where, null, 'en')).toBe('round 2 · step 3: old title');
    expect(partLabel(notes[3].where, screens[0], 'zh')).toBe('');
    expect(Object.fromEntries(noteCounts(notes))).toEqual({ hello: 1, 'hello#0': 1, trial: 3, 'trial#0': 1, 'trial#0#1': 1, 'trial#1': 2, 'trial#1#0': 1, 'trial#1#2': 1 });
    // Inside a screen: by round, then by step.
    expect(groupNotes(notes, screens, 'zh')[1].notes.map((n) => n.id)).toEqual(['c', 'b', 'a']);
  });
});
