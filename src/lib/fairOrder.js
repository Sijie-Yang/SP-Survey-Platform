/**
 * Fair default order for the template and paper libraries.
 *
 * The plain "newest first" order put the same few items on top for everyone,
 * so whoever happened to sort first got the best spot. In the default view
 * (no search, no filter) the two most recent years now form one group at the
 * top, shuffled once per day: everybody sees the same order all day (and every
 * refresh or "show more" keeps it), and the next day it changes. Older years
 * stay below, newest year first, in their usual order.
 *
 * The day is the calendar date in Singapore (UTC+8, no daylight saving), so
 * the order changes at midnight Singapore time.
 */

const DAY_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 'YYYY-MM-DD' in Singapore for the given time. */
export function rotationDay(now = new Date()) {
  return new Date(new Date(now).getTime() + DAY_OFFSET_MS).toISOString().slice(0, 10);
}

/** A 32-bit FNV-1a hash of a string. */
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const yearOf = (item) => {
  const y = Number(item && item.year);
  return Number.isFinite(y) && y > 0 ? Math.trunc(y) : 0;
};

/**
 * `list` is already newest first. Returns a new array: items from the latest
 * year in the list and the year before it, in a daily shuffled order, then
 * everything else in the order it came. `idOf` gives each item a lasting id,
 * so the order does not depend on how the list arrived.
 */
export function fairDefaultOrder(list, { now = new Date(), idOf = (item) => item.id } = {}) {
  const items = Array.isArray(list) ? list : [];
  const maxYear = items.reduce((max, item) => Math.max(max, yearOf(item)), 0);
  if (!maxYear) return [...items];
  const day = rotationDay(now);
  const recent = [];
  const older = [];
  items.forEach((item) => (yearOf(item) >= maxYear - 1 ? recent : older).push(item));
  const keyed = recent.map((item, index) => {
    const id = String(idOf(item) ?? index);
    return { item, id, key: hash(`${day}|${id}`) };
  });
  keyed.sort((a, b) => (a.key - b.key) || a.id.localeCompare(b.id));
  return [...keyed.map((k) => k.item), ...older];
}
