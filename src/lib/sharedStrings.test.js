import { createStringPool, shareStrings } from './sharedStrings';

const url = (i) => `https://media.sp-survey.org/owner/project/folder/image_${String(i).padStart(4, '0')}.jpg`;

describe('shareStrings', () => {
  test('changes no value', () => {
    const make = () => ({ id: 1, a: [url(1), url(2), { key: url(1), n: null, ok: true, at: '2026-10-14T10:27:02.178Z' }], b: { c: { d: [[url(2)], 3.5] } } });
    const row = make();
    shareStrings(row, createStringPool());
    expect(row).toEqual(make());
    expect(JSON.stringify(row)).toBe(JSON.stringify(make()));
  });

  // Whether two equal strings are one copy in memory cannot be seen from
  // JavaScript; the memory effect is measured outside (see the PR). Here: what
  // goes into the pool.
  test('each different text is in the pool once; very short texts are left out', () => {
    const text = JSON.stringify({ shown: [url(7), url(8)], answer: url(7), at: '2026-10-14T10:27:02.178Z', v: 'abc' });
    const pool = createStringPool();
    shareStrings(JSON.parse(text), pool);
    shareStrings(JSON.parse(text), pool);
    expect([...pool.keys()].sort()).toEqual(['2026-10-14T10:27:02.178Z', url(7), url(8)].sort());
  });

  test('returns the characters seen and takes anything', () => {
    expect(shareStrings({ a: 'abc', b: ['de', { c: 'f' }] }, createStringPool())).toBe(6);
    expect(shareStrings(null, createStringPool())).toBe(0);
    expect(shareStrings('text', createStringPool())).toBe(0);
    expect(shareStrings([], createStringPool())).toBe(0);
  });
});
