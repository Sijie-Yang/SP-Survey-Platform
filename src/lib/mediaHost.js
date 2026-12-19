// One image, one address. Media uploaded before the platform got its own media
// domain is stored with the bucket's first public address (r2.dev). Both
// addresses serve the same file, but analysis tells images apart by address,
// and r2.dev is only meant for testing. So everything the platform reads
// (projects, templates, responses) is shown and compared with the current
// address; the stored rows are not changed.
//
// Pure and shared with the Worker: no browser or build variables here.

export const CURRENT_MEDIA_BASE = 'https://media.sp-survey.org';
export const LEGACY_MEDIA_BASES = ['https://pub-6c5a1831a6254dd88b26e2dc199bfd94.r2.dev'];

const LEGACY_MARK = '.r2.dev';

/** The same text with every old media address replaced by the current one. */
export function currentMediaUrl(text) {
  if (typeof text !== 'string' || !text.includes(LEGACY_MARK)) return text;
  let out = text;
  for (const base of LEGACY_MEDIA_BASES) out = out.split(`${base}/`).join(`${CURRENT_MEDIA_BASE}/`);
  return out;
}

/**
 * A copy of any stored value (row, config, list of responses) with the current
 * media address in every string. Values without an old address come back as
 * they are (same object), so the usual case costs one pass and no copying.
 */
export function withCurrentMediaUrls(value) {
  if (typeof value === 'string') return currentMediaUrl(value);
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const out = withCurrentMediaUrls(item);
      if (out !== item) changed = true;
      return out;
    });
    return changed ? next : value;
  }
  // Dates, Maps and other class instances are left alone.
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  let next = null;
  for (const key of Object.keys(value)) {
    const out = withCurrentMediaUrls(value[key]);
    if (out !== value[key]) {
      if (!next) next = { ...value };
      next[key] = out;
    }
  }
  return next || value;
}
