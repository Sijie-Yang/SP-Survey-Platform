/**
 * The platform's sample pictures (the shared preview media library): what a
 * preview shows in place of a study's own files while its library is empty.
 * The Assistant and the page writer are told about them, so they know the
 * study itself has no files yet and what the preview really shows.
 */

import { supabaseRest } from '../supabaseUserClient.mjs';

/** The sample library's media list; [] when it cannot be read (the run goes on without it). */
export async function loadSampleLibrary(env, { rest = supabaseRest } = {}) {
  try {
    const rows = await rest(env, {
      path: '/rest/v1/preview_media_library',
      serviceRole: true,
      query: '?id=eq.shared&select=preloaded_images',
    });
    const list = Array.isArray(rows) ? rows[0]?.preloaded_images : null;
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
