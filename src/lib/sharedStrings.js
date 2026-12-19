// The same text kept once. A response stores the address of every image it
// showed several times over (per round: the answer, the shown list, the media
// list, the id list), and a study shows the same few hundred images to
// everyone. Parsed from JSON, every occurrence is its own copy in memory: a
// study of 500 responses with 80 rounds each came to more than the 128 MB a
// Worker has, for about 2,000 different addresses. Pointing every occurrence
// at one copy changes no value (strings cannot be changed in place) and brings
// that study to a fraction of the size.

// Very short texts cost less than a pool entry. Texts that never repeat
// (timestamps, comments) only cost their entry while the study is being read:
// the pool is dropped when the read is done, and it stops growing at MAX_POOL.
const MIN_LENGTH = 4;
const MAX_POOL = 300000;

export function createStringPool() {
  return new Map();
}

/**
 * Replace, in place, every long string inside `value` with the pool's copy of
 * the same text. Returns the number of characters of all strings seen, a cheap
 * measure of how large the value is.
 */
export function shareStrings(value, pool) {
  let chars = 0;
  const one = (text) => {
    chars += text.length;
    if (text.length < MIN_LENGTH) return text;
    const kept = pool.get(text);
    if (kept !== undefined) return kept;
    if (pool.size < MAX_POOL) pool.set(text, text);
    return text;
  };
  const walk = (node) => {
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        const item = node[i];
        if (typeof item === 'string') node[i] = one(item);
        else if (item && typeof item === 'object') walk(item);
      }
      return;
    }
    for (const key of Object.keys(node)) {
      const item = node[key];
      if (typeof item === 'string') node[key] = one(item);
      else if (item && typeof item === 'object') walk(item);
    }
  };
  if (value && typeof value === 'object') walk(value);
  return chars;
}
