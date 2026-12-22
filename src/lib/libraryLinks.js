/**
 * Links to one library entry, for sharing.
 *
 * - A template: /templates/<id> opens the template as a participant sees it (the try link,
 *   src/pages/TemplateTryPage.js). Nothing anyone answers there is recorded.
 * - A paper: /papers?paper=<id> opens the paper library showing only that paper.
 */

function siteOrigin(origin) {
  if (origin) return String(origin).replace(/\/+$/, '');
  if (typeof window !== 'undefined' && window.location?.origin) return window.location.origin;
  return 'https://sp-survey.org';
}

export function templateTryPath(templateId) {
  return `/templates/${encodeURIComponent(String(templateId || ''))}`;
}

export function templateTryUrl(templateId, origin) {
  return `${siteOrigin(origin)}${templateTryPath(templateId)}`;
}

/** The template's row in the library, with its preview open (TemplatesPage ?preview=). */
export function templateLibraryPath(templateId) {
  return `/templates?preview=${encodeURIComponent(String(templateId || ''))}`;
}

export function paperSharePath(paperId) {
  return `/papers?paper=${encodeURIComponent(String(paperId || ''))}`;
}

export function paperShareUrl(paperId, origin) {
  return `${siteOrigin(origin)}${paperSharePath(paperId)}`;
}

/**
 * Phones and tablets open the system share sheet; elsewhere the link is copied.
 * Resolves to 'shared' | 'copied' | 'cancelled' | 'failed'.
 */
export async function shareOrCopy({ url, title }, nav = (typeof navigator !== 'undefined' ? navigator : null)) {
  const touch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)')?.matches;
  if (touch && nav?.share) {
    try {
      await nav.share({ url, title });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
      // Fall through to copying.
    }
  }
  try {
    await nav.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'failed';
  }
}
