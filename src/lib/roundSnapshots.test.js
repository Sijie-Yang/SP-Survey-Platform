import { growingLists, questionsWithRepeatedRounds } from './roundSnapshots';

const round = (i) => ({ trial: i, choice: i % 2 ? 'left' : 'right' });

describe('growingLists: every record holds all the rounds before it again', () => {
  test('a list inside each record that grows by one round', () => {
    const values = [1, 2, 3].map((n) => ({ trials: [1, 2, 3].slice(0, n).map(round), condition: 'alone' }));
    expect(growingLists(values)).toMatchObject({ key: 'trials' });
    expect(growingLists(values).lists.map((l) => l.length)).toEqual([1, 2, 3]);
  });

  test('the value itself is the growing list', () => {
    expect(growingLists([[round(1)], [round(1), round(2)]])).toMatchObject({ key: null });
  });

  test('one round per record is not it, also when each record holds a list', () => {
    expect(growingLists([{ trials: [round(1)] }, { trials: [round(2)] }])).toBeNull();
    // Three designs per round, new ones each round.
    expect(growingLists([{ shown: [round(1), round(2), round(3)] }, { shown: [round(4), round(5), round(6)] }])).toBeNull();
    // The same list every time (what was on offer) never grows.
    expect(growingLists([{ options: [round(1), round(2)] }, { options: [round(1), round(2)] }])).toBeNull();
  });

  test('plain values, a single record, two lists in a record: left alone', () => {
    expect(growingLists([3, 4, 5])).toBeNull();
    expect(growingLists([{ trials: [round(1)] }])).toBeNull();
    expect(growingLists([{ a: [round(1)], b: [round(1)] }, { a: [round(1), round(2)], b: [round(1), round(2)] }])).toBeNull();
    expect(growingLists([{ tags: ['a'] }, { tags: ['a', 'b'] }])).toBeNull();
  });
});

test('questionsWithRepeatedRounds names the questions of a stored response', () => {
  const answers = {
    consent: true,
    rating: { trials: [{ value: 3 }, { value: 4 }] },
    main: { trials: [1, 2, 3].map((n) => ({ key: `t${n}`, value: { trials: [1, 2, 3].slice(0, n).map(round) } })) },
    fine: { trials: [1, 2, 3].map((n) => ({ key: `t${n}`, value: round(n) })) },
  };
  expect(questionsWithRepeatedRounds(answers)).toEqual(['main']);
  expect(questionsWithRepeatedRounds(null)).toEqual([]);
});
