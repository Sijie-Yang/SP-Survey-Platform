/**
 * Client helpers for public "Add a Template for Your Paper".
 */

import { getR2ServerUrl } from './r2';

export const MAX_DATASET_IMAGES = 3000;
export const MAX_SUPPLEMENTARY_FILES = 20;
/** Per-file cap for supplementary files (the server refuses larger ones too). */
export const MAX_SUPPLEMENTARY_BYTES = 40 * 1024 * 1024;

const SERVER_URL = getR2ServerUrl();

export const SUPPLEMENTARY_ACCEPT =
  '.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt,.zip,.rar,.7z,.md,.json';

/** Compress image in-browser to ~≤300KB (same approach as ImageDataset). */
export function compressImage(file, maxBytes = 300 * 1024, quality = 0.85) {
  return new Promise((resolve) => {
    if (!file?.type?.startsWith('image/')) { resolve(file); return; }
    if (file.size <= maxBytes) { resolve(file); return; }
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const canvas = document.createElement('canvas');
      let { width, height } = img;
      const maxDim = 1920;
      if (width > maxDim || height > maxDim) {
        const scale = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(img, 0, 0, width, height);
      const tryQuality = (q) => {
        canvas.toBlob((blob) => {
          if (!blob) { resolve(file); return; }
          if (blob.size <= maxBytes || q <= 0.3) {
            resolve(new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' }));
          } else {
            tryQuality(Math.max(q - 0.1, 0.3));
          }
        }, 'image/jpeg', q);
      };
      tryQuality(quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
    img.src = url;
  });
}

async function api(method, body) {
  const res = await fetch(`${SERVER_URL}/api/template-request`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    const err = new Error(data.error || `Request failed (HTTP ${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/** Parallel uploads; one slow file does not hold up the rest. */
const UPLOAD_CONCURRENCY = 4;
const UPLOAD_RETRIES = 2;
const RETRY_DELAY_MS = process.env.NODE_ENV === 'test' ? 0 : 800;

/**
 * Upload one file for a guest request (no account). The server checks the editKey
 * and builds the R2 key under templates/{id}/{kind}/.
 */
async function uploadGuestFile(templateId, editKey, kind, file, index) {
  const params = new URLSearchParams({
    templateId, kind, name: file.name || 'file', index: String(index),
  });
  const res = await fetch(`${SERVER_URL}/api/template-request/upload?${params}`, {
    method: 'POST',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      'X-Edit-Key': editKey,
    },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    const err = new Error(data.error || `Upload failed (HTTP ${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function uploadWithRetry(templateId, editKey, kind, file, index) {
  let lastError;
  for (let attempt = 0; attempt <= UPLOAD_RETRIES; attempt++) {
    try {
      return await uploadGuestFile(templateId, editKey, kind, file, index);
    } catch (err) {
      lastError = err;
      // 4xx (bad key, too large, window closed) will not get better on retry.
      if (err.status && err.status >= 400 && err.status < 500 && err.status !== 429) break;
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS * (attempt + 1)));
    }
  }
  throw lastError;
}

/**
 * Run uploads with a small worker pool. Returns { uploaded, failed } in input order;
 * a file that still fails after retries is skipped and named in `failed`.
 */
async function uploadAll(list, uploadOne, onProgress) {
  const results = new Array(list.length);
  const failed = [];
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      try {
        results[i] = await uploadOne(list[i], i);
      } catch (err) {
        failed.push({ name: list[i].name, error: err.message || String(err) });
      }
      done += 1;
      onProgress?.({ current: done, total: list.length, name: list[i].name });
    }
  };
  await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, list.length) }, worker));
  return { uploaded: results.filter(Boolean), failed };
}

/**
 * Upload survey dataset images to R2 under templates/{id}/dataset/.
 */
export async function uploadDatasetImages(templateId, editKey, files, onProgress) {
  if (!files?.length) return { uploaded: [], failed: [] };
  const list = Array.from(files).slice(0, MAX_DATASET_IMAGES);
  return uploadAll(list, async (raw, i) => {
    const file = await compressImage(raw);
    const result = await uploadWithRetry(templateId, editKey, 'dataset', file, i);
    return {
      url: result.url,
      name: raw.name,
      key: result.key,
      type: 'image',
      media_id: result.key,
      folder: 'dataset',
    };
  }, onProgress);
}

/**
 * Upload supplementary docs (PDF, etc.) to R2 under templates/{id}/supplementary/.
 */
export async function uploadSupplementaryFiles(templateId, editKey, files, onProgress) {
  if (!files?.length) return { uploaded: [], failed: [] };
  const list = Array.from(files).slice(0, MAX_SUPPLEMENTARY_FILES);
  const tooLarge = list.find((f) => f.size > MAX_SUPPLEMENTARY_BYTES);
  if (tooLarge) {
    throw new Error(`"${tooLarge.name}" is too large (max ${Math.round(MAX_SUPPLEMENTARY_BYTES / (1024 * 1024))} MB).`);
  }
  return uploadAll(list, async (file, i) => {
    const result = await uploadWithRetry(templateId, editKey, 'supplementary', file, i);
    return {
      url: result.url,
      name: file.name,
      key: result.key,
      contentType: file.type || 'application/octet-stream',
      size: file.size,
    };
  }, onProgress);
}

/**
 * Full guest submit flow:
 * 1) create pending template (get id)
 * 2) upload dataset images + supplementary files to R2
 * 3) attach metadata to the template row
 */
export async function submitPaperTemplateRequest({
  name,
  author,
  year,
  paperUrl,
  notes,
  email,
  files,
  supplementaryFiles,
  onProgress,
}) {
  onProgress?.({ phase: 'create', message: 'Creating template request…' });
  const created = await api('POST', {
    name,
    author,
    year,
    paperUrl,
    notes,
    email,
    images: [],
    supplementaryFiles: [],
  });

  const templateId = created.templateId;
  const editKey = created.editKey;
  let imageCount = 0;
  let supplementaryCount = 0;

  let images = [];
  let supplements = [];
  const failed = [];

  if (files?.length) {
    onProgress?.({ phase: 'upload', message: 'Uploading survey dataset images…', current: 0, total: files.length });
    const r = await uploadDatasetImages(templateId, editKey, files, (p) => {
      onProgress?.({ phase: 'upload', message: `Uploading ${p.name}…`, current: p.current, total: p.total });
    });
    images = r.uploaded;
    failed.push(...r.failed);
  }

  if (supplementaryFiles?.length) {
    onProgress?.({
      phase: 'upload',
      message: 'Uploading supplementary files…',
      current: 0,
      total: supplementaryFiles.length,
    });
    const r = await uploadSupplementaryFiles(templateId, editKey, supplementaryFiles, (p) => {
      onProgress?.({ phase: 'upload', message: `Uploading ${p.name}…`, current: p.current, total: p.total });
    });
    supplements = r.uploaded;
    failed.push(...r.failed);
  }

  if (images.length || supplements.length) {
    onProgress?.({ phase: 'attach', message: 'Saving attachments…' });
    const attached = await api('PATCH', {
      templateId,
      editKey,
      images,
      supplementaryFiles: supplements,
    });
    imageCount = attached.imageCount || images.length;
    supplementaryCount = attached.supplementaryCount || supplements.length;
  }

  onProgress?.({ phase: 'done', message: 'Done' });
  return { templateId, editKey, imageCount, supplementaryCount, failed };
}
