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
