import { currentMediaUrl } from './mediaHost.js';

// Analysis resolves the same few hundred media URLs once per trial, per method, per question.
const IDENTITY_CACHE_LIMIT = 20000;
const identityCache = new Map();

/** Stable source identity. Filenames are labels, not globally unique IDs. */
export function mediaIdentityKey(value) {
  // The old and the current media address are the same file (mediaHost.js).
  const source = currentMediaUrl(typeof value === 'string' ? value : value?.url || value?.name || '');
  if (/^https?:\/\//i.test(source)) {
    const cached = identityCache.get(source);
    if (cached !== undefined) return cached;
    const key = urlIdentityKey(source);
    if (identityCache.size >= IDENTITY_CACHE_LIMIT) identityCache.clear();
    identityCache.set(source, key);
    return key;
  }
  return String(source).split('#')[0];
}

function urlIdentityKey(source) {
  const url = new URL(source);
  url.hash = '';
  // Remove expiring access signatures, retain parameters that identify the resource.
  for (const key of [...url.searchParams.keys()]) {
    if (/^(x-amz-|x-goog-|signature$|expires$|token$|awsaccesskeyid$)/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.toString();
}

export function mediaDisplayName(value) {
  return mediaIdentityKey(value).split('?')[0].split('/').pop() || '';
}

// Storage keeps an upload as "<name>__<uuid>.<ext>" so two files of one name never collide.
const STORED_NAME_ID_RE = /__[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\.[^./]+$|$)/i;

/** "street_11__<uuid>.jpg" → "street_11.jpg"; any other name comes back as it is. */
export const withoutStoredId = (name) => String(name ?? '').replace(STORED_NAME_ID_RE, '');

/** The name the file was uploaded with. For showing only: identity stays `mediaIdentityKey`. */
export function mediaUploadName(value) {
  const stored = mediaDisplayName(value);
  let name = stored;
  try { name = decodeURIComponent(stored); } catch { /* keep the stored spelling */ }
  return withoutStoredId(name);
}

export function resolveMediaAnswerKey(value, shown = []) {
  const key = mediaIdentityKey(value);
  const index = key.match(/^(?:image|media)_(\d+)$/);
  if (index && shown[Number(index[1])]) return mediaIdentityKey(shown[Number(index[1])]);
  const exact = shown.find((item) => mediaIdentityKey(item) === key);
  if (exact) return mediaIdentityKey(exact);
  // Legacy filename-only answers can be recovered only when unambiguous.
  if (!key.includes('/')) {
    const matches = shown.filter((item) => mediaDisplayName(item) === key);
    if (matches.length === 1) return mediaIdentityKey(matches[0]);
    if (matches.length > 1) return '';
  }
  return key;
}

/** One answer describes this ordered stimulus group, not independent images. */
export function stimulusUnitKey(shown = []) {
  const keys = shown.map(mediaIdentityKey).filter(Boolean);
  return keys.length > 1 ? JSON.stringify(keys) : keys[0] || '(no_media)';
}

export function stimulusUnitLabel(key) {
  if (key?.startsWith?.('[')) {
    try { return JSON.parse(key).map(mediaUploadName).join(' + '); } catch { /* legacy label */ }
  }
  if (typeof key !== 'string') return key;
  return /^(https?:\/\/|\/)/.test(key) ? mediaUploadName(key) : withoutStoredId(key);
}

function folderOf(key) {
  const parts = mediaIdentityKey(key).split('?')[0].split('/').filter(Boolean);
  if (parts.length < 2) return '';
  try { return decodeURIComponent(parts[parts.length - 2]); } catch { return parts[parts.length - 2]; }
}

/**
 * Names for a list of stimuli shown side by side (a table, a chart, one export file).
 * Each is the uploaded name; two different files of one name get their folder in
 * front ("day/1.jpg", "night/1.jpg"), and the stored name if that is still not enough.
 */
export function stimulusUnitLabels(keys) {
  const distinct = [...new Set((keys || []).filter((key) => key !== null && key !== undefined))];
  const labels = new Map(distinct.map((key) => [key, stimulusUnitLabel(key)]));
  const sharing = (label) => distinct.filter((key) => labels.get(key) === label);
  for (const key of distinct) {
    if (typeof key !== 'string' || key.startsWith('[') || sharing(labels.get(key)).length < 2) continue;
    const same = sharing(labels.get(key));
    const withFolder = new Map(same.map((k) => [k, folderOf(k) ? `${folderOf(k)}/${labels.get(k)}` : labels.get(k)]));
    const distinctNow = new Set(withFolder.values()).size === same.length;
    same.forEach((k) => labels.set(k, distinctNow ? withFolder.get(k) : mediaDisplayName(k) || k));
  }
  return labels;
}
