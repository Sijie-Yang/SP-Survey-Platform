/**
 * Uploading media into a Studio study's image library: the same steps for the
 * image library card and for the new-study box (images chosen before the AI
 * writes the first page).
 */

import { IMAGE_COMPRESS_TARGET_BYTES } from './mediaUtils';
import { uploadMediaBatch, UPLOAD_CONCURRENCY } from './mediaUploadBatch';
import { uploadImageToR2 } from './r2';
import { recordUserStep } from './userSteps';
import { compressImage } from './templateRequest';
import { appendUploadedMedia, linkUploadFolder } from './studioProject';
import { writeStudioProject } from './studioData';

export function newUploadId() {
  return typeof window.crypto?.randomUUID === 'function'
    ? window.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Photos are made smaller before upload, like the classic media library does by default. */
export function prepareUpload(raw, type) {
  return type === 'image' && !/\.(gif|svg)$/i.test(raw.name) ? compressImage(raw, IMAGE_COMPRESS_TARGET_BYTES) : raw;
}

/** The change of a study that adds uploaded files to its library and links the folder to its page. */
export function uploadedMediaChange(uploaded, folder) {
  return (fresh, current) => ({
    fields: {
      preloadedImages: appendUploadedMedia(fresh.preloadedImages, uploaded),
      preloadedAt: new Date().toISOString(),
      preloadedSource: 'r2',
    },
    config: linkUploadFolder(current, folder),
  });
}

/**
 * Upload files into a study that nothing else is writing (a study just
 * created). The list is saved as it goes.
 * @returns {Promise<{ uploaded: object[], failures: { file, name, error }[], saveError: string|null, project: object|null }>}
 */
export async function uploadIntoNewStudy({ projectId, userId, files, folder = 'images', onProgress = () => {} }) {
  let project = null;
  const result = await uploadMediaBatch({
    files,
    prefix: `${userId}/${projectId}/`,
    folder,
    prepare: prepareUpload,
    upload: uploadImageToR2,
    makeId: newUploadId,
    onProgress,
    concurrency: UPLOAD_CONCURRENCY,
    persist: async (uploaded) => {
      const saved = await writeStudioProject(projectId, uploadedMediaChange(uploaded, folder));
      if (!saved.success) throw new Error(saved.error || 'Save failed');
      project = saved.project || project;
    },
  });
  if (result.uploaded.length) recordUserStep('upload');
  return { ...result, project };
}
