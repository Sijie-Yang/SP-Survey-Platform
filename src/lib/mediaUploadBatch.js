import { buildProjectMediaKey, inferMediaType, MEDIA_FILE_RE, MAX_AV_MEDIA_BYTES, joinFolderPath, normalizeFolderPath } from './mediaUtils.js';

/** Resolve the original File's directory before compression creates a new File. */
export function uploadFolderForFile(file, baseFolder = '') {
  const relative = String(file.webkitRelativePath || '').replace(/\\/g, '/');
  if (!relative) return normalizeFolderPath(baseFolder);
  const parts = relative.split('/');
  if (relative.startsWith('/') || parts.some((part) => !part.trim() || part.trim() === '.' || part.trim() === '..')) {
    throw new Error('Invalid relative file path');
  }
  return joinFolderPath(baseFolder, ...parts.slice(0, -1));
}

/** Directory pickers include non-media files too (documents, OS metadata, etc.). */
export function pickUploadMedia(fileList) {
  const all = Array.from(fileList || []);
  const files = all.filter((file) => MEDIA_FILE_RE.test(file.name) && !file.name.startsWith('._'));
  return { files, skipped: all.length - files.length };
}

/** Each upload gets an immutable object name, even when original names collide. */
export function uploadObjectKey(prefix, folder, filename, id) {
  const safe = String(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  const dot = safe.lastIndexOf('.');
  const unique = dot > 0 ? `${safe.slice(0, dot)}__${id}${safe.slice(dot)}` : `${safe}__${id}`;
  return buildProjectMediaKey(prefix, folder, unique);
}

/**
 * How many files go up at once. One at a time, 200 photos took 13 minutes on
 * production (2026-12-28) and the researcher gave up; the server handles each
 * file on its own, so a few at once cut the wait to about a quarter.
 * Studio passes this; other callers keep one at a time (the default).
 */
export const UPLOAD_CONCURRENCY = 4;

/**
 * Files are independent: a failed file never discards the rest of the batch.
 * Up to `concurrency` files upload at once; the list is saved every 10 files
 * and at the end, one save at a time, always in the order the files were given.
 */
export async function uploadMediaBatch({ files, prefix, folder, prepare, upload, makeId, persist, onProgress = () => {}, shouldStop = () => false, concurrency = 1 }) {
  const list = Array.from(files || []);
  const done = new Array(list.length).fill(null);
  const failed = [];
  let processed = 0;
  let next = 0;
  let saveError = null;
  let saving = Promise.resolve();
  const uploadedNow = () => done.filter(Boolean);
  // Saves never overlap, and each one takes the whole list as it is when it runs.
  const save = () => {
    saving = saving.then(async () => {
      if (saveError) return;
      try { await persist(uploadedNow()); } catch (err) { saveError = err.message || 'Save failed'; }
    });
    return saving;
  };
  const one = async (raw, index) => {
    try {
      if (!MEDIA_FILE_RE.test(raw.name)) throw new Error('Unsupported media format');
      if (raw.size <= 0) throw new Error('File is empty');
      if (raw.size > MAX_AV_MEDIA_BYTES) throw new Error(`File exceeds ${MAX_AV_MEDIA_BYTES / 1024 / 1024} MB`);
      const fileFolder = uploadFolderForFile(raw, folder);
      const type = inferMediaType(raw.name);
      const file = await prepare(raw, type);
      const key = uploadObjectKey(prefix, fileFolder, file.name, makeId());
      const result = await upload(file, key);
      if (!result.success) throw new Error(result.error || 'Upload failed');
      done[index] = { url: result.url, name: raw.name, type, key, media_id: key, folder: fileFolder, logicalFolder: fileFolder,
        original_bytes: raw.size, uploaded_bytes: file.size, image_compressed: file !== raw };
    } catch (err) {
      failed.push({ index, failure: { file: raw, name: raw.webkitRelativePath || raw.name, error: err.message || 'Upload failed' } });
    }
  };
  const worker = async () => {
    while (next < list.length && !saveError && !shouldStop()) {
      const index = next;
      next += 1;
      await one(list[index], index);
      processed += 1;
      const count = uploadedNow().length;
      onProgress({ processed, uploaded: count, failed: failed.length });
      if (processed % 10 === 0 && count) await save();
    }
  };
  const workers = Math.max(1, Math.min(Math.floor(concurrency) || 1, list.length || 1));
  await Promise.all(Array.from({ length: workers }, worker));
  await saving;
  if (uploadedNow().length && !saveError) await save();
  const failures = failed.sort((a, b) => a.index - b.index).map((item) => item.failure);
  return { uploaded: uploadedNow(), failures, pending: list.slice(next), processed, saveError };
}
