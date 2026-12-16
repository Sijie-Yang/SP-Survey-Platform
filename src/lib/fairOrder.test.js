import { fairDefaultOrder, rotationDay } from './fairOrder';

const make = (year, id) => ({ id, year });
const list = [
  ...Array.from({ length: 10 }, (_, i) => make(2027, `a${i}`)),
  ...Array.from({ length: 10 }, (_, i) => make(2026, `b${i}`)),
  make(2025, 'c1'), make(2025, 'c2'), make(2024, 'd1'), make(null, 'x'),
];

test('day is the Singapore calendar date', () => {
  expect(rotationDay(new Date('2026-12-16T15:59:00Z'))).toBe('2026-12-16');
  expect(rotationDay(new Date('2026-12-16T16:00:00Z'))).toBe('2026-12-17');
});

test('latest two years on top, shuffled; older years keep their order', () => {
  const out = fairDefaultOrder(list, { now: new Date('2026-12-17T02:00:00Z') });
  expect(out).toHaveLength(list.length);
  expect(new Set(out.slice(0, 20).map((t) => t.year))).toEqual(new Set([2027, 2026]));
  expect(out.slice(20).map((t) => t.id)).toEqual(['c1', 'c2', 'd1', 'x']);
  expect(out.slice(0, 20).map((t) => t.id)).not.toEqual(list.slice(0, 20).map((t) => t.id));
});

test('same order all day, whatever order the list arrives in; changes the next day', () => {
  const morning = fairDefaultOrder(list, { now: new Date('2026-12-16T17:00:00Z') });
  const evening = fairDefaultOrder([...list].reverse().sort((a, b) => (b.year || 0) - (a.year || 0)), { now: new Date('2026-12-17T15:00:00Z') });
  expect(evening.slice(0, 20).map((t) => t.id)).toEqual(morning.slice(0, 20).map((t) => t.id));
  const nextDay = fairDefaultOrder(list, { now: new Date('2026-12-17T17:00:00Z') });
  expect(nextDay.slice(0, 20).map((t) => t.id)).not.toEqual(morning.slice(0, 20).map((t) => t.id));
});

test('years are read from strings; the window follows the newest year', () => {
  const out = fairDefaultOrder([make('2025', 'p'), make('2024', 'q'), make('2023', 'r')]);
  expect(out[2].id).toBe('r');
  expect(new Set(out.slice(0, 2).map((t) => t.id))).toEqual(new Set(['p', 'q']));
});
