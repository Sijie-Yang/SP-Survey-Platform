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
import { serverWalk } from '../pageWalkServer.mjs';
import { getDraft } from '../projectHandlers.mjs';
import { modeToolError } from './modes.mjs';
import { cleanPointed, pointedOutcome } from '../pointedTargets.mjs';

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

/**
 * A script error quoted in the researcher's message ("ReferenceError: x is
 * not defined (line 120)"), as the walk-through's fix request and pasted
 * console lines carry it; '' when there is none.
 */
export function quotedScriptError(message) {
  const text = String(message || '');
  const start = text.search(/\b[A-Z][A-Za-z]*Error: \S/);
  if (start < 0) return '';
  let depth = 0;
  let end = start;
  for (; end < text.length && end - start < 300; end += 1) {
    const ch = text[end];
    if (ch === '\n' || ch === '）' || ch === '。' || ch === '；') break;
    if (ch === '(') depth += 1;
    if (ch === ')') { if (depth === 0) break; depth -= 1; }
  }
  return text.slice(start, end).trim();
}

/**
 * The request for the page writer: what the assistant model asked for, plus a
 * script error the researcher's message quotes when the model left it out
 * (seen on production: the model turned "SyntaxError …" into "fix the flow").
 */
export function requestWithQuotedError(request, userMessage) {
  const error = quotedScriptError(userMessage);
  if (!error || String(request).includes(error)) return request;
  return `${request}\n\nThe researcher's message quotes this script error from the current page: ${error}\nFind what causes it in the page's code and correct it. A line number in it may count platform code placed before the page, so go by the error text.`;
}

/**
 * A round of notes handed over in one go (Studio's 全部交给 AI): the page writer gets the
 * researcher's notes word for word, complete. The assistant model writes the request, and a
 * summary of twelve notes loses some of them.
 */
export function requestWithNotes(request, userMessage) {
  const notes = String(userMessage || '').trim().slice(0, 8000);
  if (!notes || String(request).includes(notes)) return request;
  return `${request}\n\nThe researcher handed over these notes on the page in one go. Their own words, complete; make the change each note asks for, and leave everything no note names as it is:\n${notes}`;
}

const STOPPED = Symbol('stopped');

/** What the tool returns when the researcher pressed stop before the page was saved. */
export const STOPPED_RESULT = Object.freeze({
  saved: false,
  stopped: true,
  code: 'CANCELLED',
  error: 'The researcher stopped the task before the page was saved: nothing was changed.',
});

/**
 * Waits for the page writer, asking every second whether the researcher has
 * pressed stop. On a stop the writer's answer is no longer waited for (and
 * never saved); a failing check never stops anything.
 */
export async function untilStopped(work, stopAsked, { everyMs = 1000 } = {}) {
  if (typeof stopAsked !== 'function') return work;
  let settled = false;
  const watch = (async () => {
    while (!settled) {
      await new Promise((resolve) => setTimeout(resolve, everyMs));
      if (settled) return STOPPED;
      if (await Promise.resolve().then(stopAsked).catch(() => false)) return STOPPED;
    }
    return STOPPED;
  })();
  try {
    const first = await Promise.race([work, watch]);
    // The writer goes on by itself after a stop: what it answers, or fails with, is dropped.
    if (first === STOPPED) Promise.resolve(work).catch(() => null);
    return first;
  } finally {
    settled = true;
  }
}

/**
 * What became of the things the researcher pointed at, for the result: `pointed` (per thing) and,
 * when the code found for one of them is exactly as before, a note the model must pass on.
 */
export function pointedResult(before, after, targets) {
  const outcome = pointedOutcome(before, after, targets);
  const same = outcome.filter((item) => item.located && item.changed === false).map((item) => item.n);
  return {
    pointed: outcome,
    ...(same.length ? {
      pointedNote: `The code the platform had found for ${outcome.length === 1 ? 'the thing the researcher pointed at' : `thing ${same.join(', ')} the researcher pointed at`} is exactly as before. If the change for it was made somewhere else in the page, say where; if it was not made, say plainly that this was not changed. Never say it is done without one of the two.`,
    } : {}),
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
  // What the researcher pointed at in the preview, sent by Studio with this message.
  pointed = null,
  // This message is a round of notes handed over in one go.
  notesRound = false,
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
      const stopAsked = typeof runCtx?.checkCancelled === 'function' ? () => runCtx.checkCancelled() : null;
      const targets = currentHtml ? cleanPointed(pointed) : [];
      const written = await untilStopped(writeSpSchemePage({
        chat: chatFn,
        route,
        request: requestWithQuotedError(notesRound ? requestWithNotes(text, userMessage) : text, userMessage),
        currentHtml,
        mediaLibrary,
        // An empty library: the writer is told so, and what the preview shows in its place.
        sampleLibrary: mediaLibrary.length ? null : await readSamples(env),
        mediaPrefix: row?.user_id ? `${row.user_id}/${projectId}/` : null,
        onProgress: typeof runCtx?.reportProgress === 'function' ? runCtx.reportProgress : null,
        pointed: targets,
        // The page is opened in a real browser before it is saved; a proven fault gets one round (no browser: as before).
        walk: io.walk !== undefined ? io.walk : serverWalk(env),
      }), stopAsked);
      if (written === STOPPED) return { ...STOPPED_RESULT };
      if (!written.passed) {
        return {
          saved: false,
          error: 'The page did not pass the platform check, so nothing was saved.',
          code: 'SP_SCHEME_PAGE_PROBLEMS',
          problems: written.check.problems.slice(0, 10),
          note: written.reply,
          // The change did not fit in the page writer's answers: the same request again would fail the same way.
          ...(written.check.problems.some((p) => p?.cutOff)
            ? { advice: 'The change is too big for the page writer to finish in one go. Do not send the same request again. Tell the researcher plainly that nothing was saved because the change was too big, and offer to do it in parts (for example one language, or one screen, at a time); then call this tool with one part.' }
            : {}),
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
          ...(targets.length ? { pointed: pointedOutcome(currentHtml, currentHtml, targets) } : {}),
          libraryFiles: mediaLibrary.length,
          draftUpdatedAt: kept?.draftUpdatedAt || row.draft_updated_at,
          surveyConfig: kept?.surveyConfig || draftConfig(row),
          spSchemePageChanged: false,
        };
      }
      // The last moment a stop leaves the page as it was: once the save starts it is carried through.
      if (stopAsked && await Promise.resolve().then(stopAsked).catch(() => false)) return { ...STOPPED_RESULT };
      const imported = await save(env, ctx, {
        projectId,
        html: written.html,
        expectedDraftUpdatedAt: row.draft_updated_at || undefined,
        writtenBy: 'assistant',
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
        // What the platform itself checked, so the reply rests on it rather than on a later read.
        pageCheck: `The platform checked the saved page: it is complete (not cut off) and its scripts parse${currentHtml ? '; the stored values of existing options are unchanged' : ''}. Report the note above as done; do not call this tool again to finish the same change.`,
        note: written.reply,
        changed: currentHtml ? 'page_changed' : 'page_created',
        // For each thing the researcher pointed at: whether the code the platform had found for it is different now.
        ...(targets.length ? pointedResult(currentHtml, written.html, targets) : {}),
        // How many files the study's own library holds now (0: the preview shows sample pictures).
        libraryFiles: mediaLibrary.length,
        ...(written.walk ? { walkCheck: written.walkCheck, walk: written.walk } : {}),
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
