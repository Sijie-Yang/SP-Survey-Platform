/**
 * A page may send, with every round, everything recorded so far: the first
 * record holds a list of one round, the second the same round and one more,
 * and so on. Counted as stored, round 1 of a ten-round task is counted ten
 * times. This file recognises that shape, for the analysis (which then counts
 * each round once) and for the walk-through check (which then asks for the
 * page to be fixed).
 */

const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const objectList = (v) => Array.isArray(v) && v.length > 0 && v.every(isPlainObject);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The one list of objects a value holds: the value itself (`key: null`) or its only such field. */
function listIn(value) {
  if (objectList(value)) return { key: null, list: value };
  if (!isPlainObject(value)) return null;
  const keys = Object.keys(value).filter((k) => objectList(value[k]));
  return keys.length === 1 ? { key: keys[0], list: value[keys[0]] } : null;
}

/**
 * `values`: what one participant's records of one question hold, in the order
 * stored. When every record holds the same single list of objects, each list
 * starts with the whole list before it, and it grows at least once, the last
 * list is the answer: returns `{ key, lists }` (`key: null` when the value is
 * the list itself). Otherwise null.
 */
export function growingLists(values) {
  if (!Array.isArray(values) || values.length < 2) return null;
  const found = values.map(listIn);
  if (!found.every(Boolean)) return null;
  const { key } = found[0];
  if (!found.every((f) => f.key === key)) return null;
  let grew = false;
  for (let i = 1; i < found.length; i += 1) {
    const before = found[i - 1].list;
    const now = found[i].list;
    if (now.length < before.length || !before.every((el, k) => same(el, now[k]))) return null;
    if (now.length > before.length) grew = true;
  }
  return grew ? { key, lists: found.map((f) => f.list) } : null;
}

/** Names of the questions whose stored answer (`{ trials: [{ value }] }`) has that shape. */
export function questionsWithRepeatedRounds(answers) {
  return Object.keys(answers || {}).filter((name) => {
    const trials = answers[name]?.trials;
    return Array.isArray(trials) && Boolean(growingLists(trials.map((t) => t?.value)));
  });
}
