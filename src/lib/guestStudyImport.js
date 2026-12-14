import { strToU8 } from 'fflate';
import { readSpSchemeUpload } from './spScheme';
import { finalizeSpSchemeImport, prepareSpSchemeUpload } from './spSchemeImport';
import { importIntoStudio } from './studioImport';

/**
 * The page the AI wrote on the homepage, checked like any uploaded page.
 * @returns {{ prepared: object, config: object|null }} config is null when the page does not pass
 */
export function prepareGuestPage(html) {
  const bytes = strToU8(String(html || ''));
  const prepared = prepareSpSchemeUpload(readSpSchemeUpload(bytes), { name: 'index.html' });
  const ok = Boolean(prepared.report?.ok) && !prepared.upload?.asIs;
  return { prepared, config: ok ? finalizeSpSchemeImport(prepared.report, prepared.upload, {}) : null };
}

/** After sign-in: the homepage page becomes a new study of this account (all or nothing). */
export async function importGuestPage({ html, userId, name }) {
  const { prepared, config } = prepareGuestPage(html);
  if (!config) throw new Error('the page did not pass the check');
  return importIntoStudio({ prepared, userId, fallbackName: name });
}
