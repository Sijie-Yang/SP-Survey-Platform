/**
 * sp_scheme_write_page: the Assistant's SP-Scheme mode writes or changes the
 * study page through this one tool.
 *
 * The tool reads the current page, has the model write the new one
 * (spSchemeGenerate.mjs: Studio's import check plus repair rounds), and saves
 * it with the same import path as MCP sp_scheme_import only when the check
 * passes. A page that does not pass is not saved; the problems come back.
 *
 * The page writer is told what the study's media library holds, so a request
 * like "fit the page to the images I uploaded" works as it is; what the page
 * still asks for that the library lacks comes back as mediaNotes.
 */

import { writeSpSchemePage } from '../spSchemeGenerate.mjs';
import { importSpScheme } from '../spSchemeAgent.mjs';
import { updateProjectMeta } from '../projectHandlers.mjs';
import { isContentFreeRequest } from './openingQuestion.mjs';
import { loadOwned } from '../projectLifecycle.mjs';
import { loadSampleLibrary } from '../sampleLibrary.mjs';
import { getDraft } from '../projectHandlers.mjs';
import { modeToolError } from './modes.mjs';

export const SP_SCHEME_WRITE_TOOL = 'sp_scheme_write_page';

/**
 * The call the platform makes itself when the model was asked to write the
 * page and did not: the researcher's own words go to the page writer. A
 * message that only says "continue the last task" takes the message before it
 * along.
 */
export function platformWriteCall(message, { continuesPrior = false, earlier = [] } = {}) {
  const now = String(message || '').trim();
  const before = continuesPrior ? String(earlier[earlier.length - 1] || '').trim() : '';
  return {
    name: SP_SCHEME_WRITE_TOOL,
    args: {
      request: before
        ? `${now}\n\nThe researcher's message before this one, which it continues:\n${before.slice(0, 4000)}`
        : now,
    },
  };
}

/** The same page, line endings and outer blank space aside. */
export function samePage(a, b) {
  const plain = (html) => String(html || '').replace(/\r\n?/g, '\n').trim();
  return plain(a) === plain(b);
}

function draftConfig(row) {
  return row?.survey_config_draft ?? row?.survey_config ?? {};
}

/**
 * @param {object} deps
 * @param {object} deps.route model route for the page writer (apiKey, provider, baseUrl, model, modelRecord, protocol, compat, extra)
 * @param {Function} [deps.chat] chatCompletions (tests pass a fake)
 * @param {object} [deps.io] { loadOwned, importSpScheme, getDraft, loadSampleLibrary } (tests pass fakes)
 */
export function createSpSchemePageTool({
  env,
  accessToken = null,
  ownerUserId = null,
  userId = null,
  getProjectId,
  request,
  route,
  chat,
  io = {},
  userMessage = '',
}) {
  const load = io.loadOwned || loadOwned;
  const save = io.importSpScheme || importSpScheme;
  const readDraft = io.getDraft || getDraft;
  const readSamples = io.loadSampleLibrary || loadSampleLibrary;
  const rename = io.renameProject
    || ((projectId, name) => updateProjectMeta(env, accessToken, projectId, { name }, accessToken ? null : owner));
  const owner = ownerUserId || userId;
  const ctx = accessToken
    ? { accessToken, userId: owner }
    : { serviceRole: true, userId: owner };

  return {
    name: SP_SCHEME_WRITE_TOOL,
    // Long on purpose. Run with real models on 2026-11-30 (model bench, assistant runs): with this
    // text Qwen 3.6 Flash told the researcher the folder to upload into and asked them to confirm how
    // images are drawn in 3 runs of 3; with a short description and the same advice only in the mode
    // prompt, in 0 of 3. Both models called the tool in every run with either text.
    description: 'Write or change the study\'s SP-Scheme page (the whole participant page). Pass request: what the page should be (for a new study) or exactly what to change, with every detail the researcher gave (topic, tasks, number of trials, questions, wording, language). The page writer already sees the study\'s media library (folders, file names, counts), so to fit the page to the uploaded images just say so; never ask the researcher to list files. The platform writes the page, checks it and saves it only when it passes. Returns saved, a short note on what changed, any problems, mediaNotes (folders or files the page asks for that the media library does not hold: tell the researcher) and imagePlan (how the saved page gets its images, read from the page by the platform). When it returns unusedMedia (files in the media library the page will never show, because their names do not fit the way the page finds its images), name those files to the researcher and say they can rename and upload them again or ask for the page to be changed. When it returns awaitsUpload (the folders the page takes images from hold no file yet), end your reply by telling the researcher what to upload, following imageNote: the folder (uploadInto), at least how many files, and the names the page looks for now (exampleFiles), offered as one way: they may also upload files under their own names and ask you to fit the page to them; say too that the preview shows the platform\'s sample pictures until they upload. Tell the researcher in one or two plain sentences how images are drawn, following imagePlan, and ask them to confirm it in the "How images are drawn" box on the study page. When it returns unchanged: true, the page was NOT changed: tell the researcher so plainly and never say it is fixed or done. If imagePlan is not what the researcher asked for (for example they want fixed pairs and it says images are drawn independently), call this tool again and say exactly what to change.',
    minPermission: 'edit_draft',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['request'],
      properties: {
        request: { type: 'string', description: 'What to build or change, in full.' },
      },
    },
    async execute(args, runCtx = {}) {
      const projectId = getProjectId?.();
      if (!projectId) throw new Error('projectId is required');
      const text = String(args?.request || '').trim();
      if (!text) {
        throw modeToolError({
          code: 'INVALID_TOOL_ARGUMENTS',
          path: 'request',
          message: 'request is required: say what the page should be or what to change.',
          retryAction: 'repair_args',
        });
      }
      const row = await load(env, { ...ctx, projectId });
      const currentHtml = draftConfig(row)?.spSite?.html || '';
      const mediaLibrary = Array.isArray(row?.preloaded_images) ? row.preloaded_images : [];
      const chatFn = chat || (await import('./providers.mjs')).chatCompletions;
      const written = await writeSpSchemePage({
        chat: chatFn,
        route,
        request: text,
        currentHtml,
        mediaLibrary,
        // An empty library: the writer is told so, and what the preview shows in its place.
        sampleLibrary: mediaLibrary.length ? null : await readSamples(env),
        mediaPrefix: row?.user_id ? `${row.user_id}/${projectId}/` : null,
        onProgress: typeof runCtx?.reportProgress === 'function' ? runCtx.reportProgress : null,
      });
      if (!written.passed) {
        return {
          saved: false,
          error: 'The page did not pass the platform check, so nothing was saved.',
          code: 'SP_SCHEME_PAGE_PROBLEMS',
          problems: written.check.problems.slice(0, 10),
          note: written.reply,
        };
      }
      // The writer handed the page back as it was: nothing is saved again, and the reply must not claim a change.
      if (currentHtml && samePage(written.html, currentHtml)) {
        const kept = await readDraft(env, accessToken, projectId, request, accessToken ? null : owner);
        return {
          summary: 'Nothing changed: the page writer returned the page exactly as it was',
          saved: true,
          unchanged: true,
          note: 'The page was NOT changed this time. Tell the researcher plainly that nothing was changed and that what they asked for is still open; never say it is fixed, changed or done.',
          changed: 'page_unchanged',
          libraryFiles: mediaLibrary.length,
          draftUpdatedAt: kept?.draftUpdatedAt || row.draft_updated_at,
          surveyConfig: kept?.surveyConfig || draftConfig(row),
          spSchemePageChanged: false,
        };
      }
      const imported = await save(env, ctx, {
        projectId,
        html: written.html,
        expectedDraftUpdatedAt: row.draft_updated_at || undefined,
      }, request);
      if (!imported?.imported) {
        return {
          saved: false,
          error: 'The page could not be saved.',
          code: 'SP_SCHEME_PAGE_PROBLEMS',
          problems: imported?.summary?.problems || [],
        };
      }
      // A new study still named after the words typed to start it ("我想研究新加坡组屋区…"):
      // it takes the page's own title, once, on the first page.
      const title = String(written.check.title || '').trim();
      if (!currentHtml && title && isPromptName(row?.name, userMessage) && title !== row?.name) {
        await Promise.resolve(rename(projectId, title.slice(0, 80))).catch(() => null);
      }
      // The same view of the draft survey_get_draft returns, so the runtime can verify it.
      const draft = await readDraft(env, accessToken, projectId, request, accessToken ? null : owner);
      return {
        summary: written.reply || (currentHtml ? 'Changed the page and saved it' : 'Wrote the page and saved it'),
        saved: true,
        note: written.reply,
        changed: currentHtml ? 'page_changed' : 'page_created',
        // How many files the study's own library holds now (0: the preview shows sample pictures).
        libraryFiles: mediaLibrary.length,
        questionCount: written.check.questionCount,
        matchLevel: written.check.matchLevel,
        ...(written.check.mediaNotes?.length ? { mediaNotes: written.check.mediaNotes } : {}),
        ...(written.check.imagePlan?.length ? { imagePlan: written.check.imagePlan } : {}),
        ...(written.check.imageNote ? { imageNote: written.check.imageNote } : {}),
        ...(written.check.unusedMedia?.length ? { unusedMedia: written.check.unusedMedia } : {}),
        ...(written.check.awaitsUpload ? { awaitsUpload: true, uploadInto: written.check.emptyFolders || [], ...(written.check.exampleFiles?.length ? { exampleFiles: written.check.exampleFiles } : {}) } : {}),
        draftUpdatedAt: draft?.draftUpdatedAt || imported.draftUpdatedAt,
        surveyConfig: draft?.surveyConfig,
        spSchemePageChanged: true,
      };
    },
  };
}

/** The name Studio gives a new study: the first line of what was typed, cut at 40 characters. */
export function nameFromPrompt(text) {
  const first = String(text || '').split('\n').map((line) => line.trim()).find(Boolean) || '';
  return first.length > 40 ? `${first.slice(0, 40)}…` : first;
}

/** The study's name is still the words typed to start it (or the empty default), not one the researcher chose. */
export function isPromptName(name, message) {
  const current = String(name || '').trim();
  if (!current || current === '新研究' || current === 'New study') return true;
  if (isContentFreeRequest(current)) return true;
  const typed = nameFromPrompt(message);
  return Boolean(typed) && current === typed;
}
