/**
 * The one next thing a researcher has to do on a study, read from what is
 * stored (never from what a model said). Studio shows it as one line with one
 * button above the study, on every tab.
 *
 *   { step: 'upload', folder, need, template, libraryEmpty }
 *       the survey shows images and participants would get none of the
 *       researcher's own: the library is empty, or a folder the page reads is.
 *       folder = where the page wants them ('' = anywhere), need = different
 *       images one participant needs in one question (0 when the page draws
 *       them itself), template = the study came from a template whose images
 *       can be taken in one click, libraryEmpty = the library holds no file
 *       at all (the preview and the link then show the platform's samples).
 *   { step: 'publish' }
 *       the survey is ready and nobody has answered: publish a fixed version.
 *   { step: 'share' }
 *       published and nobody has answered yet: send the link out.
 *   null
 *       nothing to say (no survey yet, responses are coming in, changes are
 *       waiting to be published, or the response count is not known yet).
 */

import { imageDrawPlan } from './imageDrawPlan';
import { missingPageFolders, projectConfig, projectKind } from './studioProject';

/**
 * @param {object} project the study as Studio holds it
 * @param {object} options
 * @param {object} [options.config] the survey config (default: the project's)
 * @param {{ state: string }} options.status projectStatus()
 * @param {number|null|undefined} options.responses real responses so far (undefined/null = not known)
 */
export function studioNextStep(project, { config = projectConfig(project), status, responses } = {}) {
  if (!project || projectKind(config) === 'empty') return null;

  const pool = project.preloadedImages || [];
  const prefix = project.userId && project.id ? `${project.userId}/${project.id}/` : null;
  const plan = imageDrawPlan(config, pool, prefix);
  const missing = missingPageFolders(project, config).filter((item) => item.reason !== 'unlinked');
  if ((plan.usesImages && pool.length === 0) || missing.length) {
    return {
      step: 'upload',
      folder: (missing.find((item) => item.folder) || {}).folder || '',
      need: plan.need,
      template: Boolean(project.templateId) && pool.length === 0,
      libraryEmpty: pool.length === 0,
    };
  }

  // The rest only speaks while nobody has answered: once responses come in, the study is in use.
  if (responses !== 0) return null;
  if (status?.state === 'live') return { step: 'publish' };
  if (status?.state === 'published') return { step: 'share' };
  return null;
}
