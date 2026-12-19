/**
 * What a copy of a study must copy in storage, and how the copy's own text is rewritten.
 * Pure, and shared by the admin copy in the browser (templateManager.js) and the Assistant's
 * "copy this study" on the server (worker-lib/agent/studyCopy.mjs).
 */

// Stored-file keys end at a quote, whitespace, ), ?, # or < (JSON strings, CSS url(), HTML attributes).
const KEY_TAIL = `[^"'\\s)?#<>\\\\]+`;

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function decoded(key) {
  try { return decodeURIComponent(key); } catch { return key; }
}

/**
 * Every file under `oldPrefix` that `parts` names anywhere (survey, AI page, image list, folder
 * settings), each with the place it is copied to under `newPrefix`.
 * `written` is the key exactly as the text holds it (it may be URL-encoded); `from` / `to` are the stored keys.
 */
export function copiesForPrefix(parts, oldPrefix, newPrefix) {
  if (!oldPrefix) return [];
  const re = new RegExp(`${escapeRegExp(oldPrefix)}${KEY_TAIL}`, 'g');
  const keys = new Map();
  (JSON.stringify(parts).match(re) || []).forEach((written) => {
    keys.set(written, newPrefix + written.slice(oldPrefix.length));
  });
  return [...keys.entries()].map(([written, to]) => ({ written, from: decoded(written), to: decoded(to) }));
}

/** Rewrite references to copied objects only; failed ones keep pointing at the original. */
export function rewriteCopiedReferences(value, oldPrefix, newPrefix, copiedWritten) {
  if (!oldPrefix || !copiedWritten?.size) return value;
  const re = new RegExp(`${escapeRegExp(oldPrefix)}${KEY_TAIL}`, 'g');
  const text = JSON.stringify(value).replace(re, (m) => (
    copiedWritten.has(m) ? newPrefix + m.slice(oldPrefix.length) : m
  ));
  return JSON.parse(text);
}
