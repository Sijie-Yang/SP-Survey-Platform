import { isContentFreeRequest, openingReply } from './openingQuestion.mjs';
import { createToolRegistry } from './tools.mjs';
import { createDesignerTools } from './designerTools.mjs';
import { createPlatformTools } from './platformTools.mjs';
import { createSpSchemePageTool, platformWriteCall, SP_SCHEME_WRITE_TOOL } from './spSchemePageTool.mjs';
import { SET_COMPLETION_CODE_TOOL } from '../completionCodeSetting.mjs';
import {
  PUBLISH_NOT_DONE_NOTE,
  PUBLISH_TOOL,
  SETTINGS_NOT_DONE_NOTE,
  STUDY_ACTIONS_RULE,
  STUDY_ACTION_TOOLS,
  STUDY_SETTINGS_TOOL,
} from '../studyActions.mjs';
import { MEDIA_ORGANIZE_NOT_DONE_NOTE, MEDIA_ORGANIZE_RULE, MEDIA_ORGANIZE_TOOL, nameMismatchNote } from '../mediaOrganize.mjs';
import { MEDIA_DELETE_RULE, MEDIA_DELETE_TOOL } from '../mediaDelete.mjs';
import { RESTORE_NOT_DONE_NOTE, RESTORE_VERSION_RULE, RESTORE_VERSION_TOOL } from '../versionRestore.mjs';
import { COPY_NOT_DONE_NOTE, COPY_STUDY_RULE, COPY_STUDY_TOOL } from '../studyCopy.mjs';
import { DATA_DOWNLOAD_NOT_DONE_NOTE, DATA_DOWNLOAD_RULE, DATA_DOWNLOAD_TOOL } from '../dataDownload.mjs';
import { TASK_PROGRESS_RULE, TASK_PROGRESS_TOOL } from '../taskProgress.mjs';
import { RECRUITMENT_NOT_DONE_NOTE, RECRUITMENT_RULE, RECRUITMENT_TOOL, RECRUITMENT_TOOLS, repairPlatformLinks } from '../recruitmentActions.mjs';
import { recordedReminder, recordedReplyNote, replyLeavesOutRecorded } from '../recordedDigest.mjs';
import { ANALYSIS_NOT_MADE_NOTE, RESULTS_ACTIONS_RULE, RESULTS_ANALYSIS_TOOLS, createResultsAnalysisTools } from '../resultsAnalysisTools.mjs';
import { loadStudyInfo } from './studyState.mjs';
import { studyIsOnePage } from '../projectLifecycle.mjs';
import { asksAboutPage, asksOnlyToCheck, claimsPageChange, quotedWords, reportsPageProblem, savedPageNote, unchangedPageNote } from './pageChangeClaims.mjs';
import { runToolLoop } from './loop.mjs';
import { activeRunOf, cleanAuthor, projectAccess } from './projectAccess.mjs';
import { createEvent, eventsToUiMessages, redactSecrets } from './events.mjs';
import {
  appendEvent,
  claimRun,
  claimAfterRunInput,
  claimSessionInput,
  expireStaleAiRuns,
  markInboxFailed,
  createRun,
  createRunCancellationCheck,
  createSession,
  dropRunProgress,
  enqueueSessionInput,
  listSessionRuns,
  finishRun,
  getRunStatus,
  findActiveProjectSession,
  getSession,
  listEvents,
  markRunRunning,
  setRunProgress,
  nextSessionSelection,
  TERMINAL_RUN_STATUSES,
  updateSessionAssistantMode,
  updateSessionSelection,
  updateRunCheckpoint,
} from './sessions.mjs';
import { createToolExecutionHooks } from './executions.mjs';
import {
  listProviderCredentials,
  listProviderProfiles,
  resolveAssistantBinding,
  loadUserAiSettings,
  saveUserAiSettings,
} from '../credentials.mjs';
import { availableModelId, resolveModel } from './registry.mjs';
import { assertRoute } from './validators.mjs';
import {
  applyAssistantModeToTools,
  getAssistantModePolicy,
  modeForStudy,
  modeSwitchNote,
  normalizeAssistantMode,
  previousMessageMode,
  requestsExplicitRedesign,
} from './modes.mjs';
import { parseGenerateGoals } from './generateGoals.mjs';
import { dispatchAgentRun } from './runDispatcher.mjs';
import { approvedPreviewOf, checkpointForJob, requestRunApproval } from './approvals.mjs';
import { verifySavedDraft } from './draftVerify.mjs';
import { runReviewRun } from './reviewRun.mjs';
import { normalizeReviewOptions, normalizeReviewSettings } from './review.mjs';
import { usageMeter } from '../usageLog.mjs';
import { pointedText } from '../pointedTargets.mjs';
import { walkScreenCodeBlock } from './walkScreenCode.mjs';
import { replyLanguageNote } from './replyLanguage.mjs';
import { ROUNDS_RULE } from '../../../src/lib/designProtocol/roundsCheck.js';
import { modelAccountProblem } from '../../../src/lib/modelAccountError.js';
import {
  annotateHistoryForModel,
  classifyUserIntent,
  currentTaskMessage,
  QUESTION_MODE_WRITE_REFUSED,
  requestsContinuePriorTask,
  summarizeWorkingCopy,
} from './taskIntent.mjs';

export {
  classifyUserIntent,
  currentTaskMessage,
  QUESTION_MODE_WRITE_REFUSED,
  requestsDraftChange,
  requestsContinuePriorTask,
} from './taskIntent.mjs';

export const DESIGNER_SYSTEM = `You are the SP-Survey in-browser Assistant (designer mode).
You design street-scene / urban visual-perception surveys using tools — never invent credentials or image URLs.

Default topic: 街景与步行环境的视觉感知（安全感、步行适宜性、绿化、热闹程度、界面品质）. If the user does not name another topic, continue the current draft's title/media when they already describe a visual/street-scene study; if the draft is empty, generic, or only a placeholder such as "Five-Page Survey", design a street-scene image survey. Mix several visual families (image rating, image slider groups, ranking/picker, checkbox tags, comparison Skills) that use project / template / preview media. Do not invent a text-only demographics or generic comfort form unless the user asks for that. slidergroup / imageslidergroup / mediaslidergroup MUST include a non-empty dimensions array of {id, label, left, right}; label is the name shown in settings. Never submit dimensions: [].

Workflow:
1. Always call survey_capabilities before designing or editing.
2. Always call survey_get_draft before any edit and retain draftUpdatedAt.
3. You must finish a design/edit request by successfully calling survey_apply_operations. For a new survey, regenerate, or complete redesign, use one replaceConfig operation: operations must be a JSON array, e.g. [{"op":"replaceConfig","surveyConfig":{title,pages}}]. For a small edit, use incremental operations. Query survey_capabilities as needed (overview, then questionType / fieldGroup / skillId). Same-version repeats are cached. Use skill_list, not survey_skill_list. Prefer preset_* skillId values. setTheme merges unless replace=true.
4. survey_apply_operations checks the survey itself and refuses one with errors: do not send the whole survey to survey_validate before saving it. survey_validate without a surveyConfig checks the saved draft.
5. Never AI-generate images to upload. Use project / template / preview media.
6. Respect the project's existing media selection (fixed urls, folders, or random) and Skill ids. Do not force huggingface_random or rewrite custom skillId values.
7. Do not put skillHtml on questions. Do not include API keys.
8. When asked to create, design, or change the survey, never stop after describing it. Never paste the questionnaire as a markdown/JSON code block and claim it is saved. If a write fails, read the fresh draft again, correct the operation, and retry.
9. survey_capabilities accepts domain plus questionType, fieldGroup, or skillId. Load exact contracts lazily. Read survey_get_draft view=catalog/page/question/workingCopy instead of dumping a huge draft.
10. In Agent mode you may inspect projects, templates, media, Skills, and results. Deletion and Skill/source upload pause for explicit user approval; so does publishing when the researcher's message did not ask for it.
11. After saving, verify the authoritative draft before reporting completion.
12. If the user only asks what a setting means, answer without calling survey_apply_operations.
13. ${ROUNDS_RULE}
14. When a save result carries fixBeforeReply, the survey was saved but does something else than the researcher asked for: correct it with another survey_apply_operations before you reply, unless the researcher asked for exactly that design.
15. ${RESULTS_ACTIONS_RULE} Such a request needs neither survey_capabilities nor survey_get_draft.
16. ${STUDY_ACTIONS_RULE} Such a request needs neither survey_capabilities nor survey_get_draft. For this study use survey_update_settings, not survey_update_project.
17. ${RECRUITMENT_RULE} Such a request needs neither survey_capabilities nor survey_get_draft.
18. ${MEDIA_ORGANIZE_RULE} Such a request needs neither survey_capabilities nor survey_get_draft.
19. ${MEDIA_DELETE_RULE} Such a request needs neither survey_capabilities nor survey_get_draft.
20. ${RESTORE_VERSION_RULE} Such a request needs neither survey_capabilities nor survey_get_draft.
21. ${COPY_STUDY_RULE} Such a request needs neither survey_capabilities nor survey_get_draft.
22. ${DATA_DOWNLOAD_RULE} Such a request needs neither survey_capabilities nor survey_get_draft.
23. ${TASK_PROGRESS_RULE}

Replying:
- Reply in the language of the researcher's latest message, also when the survey or the earlier turns are in another language.
- Write each reply as a short chat message to a colleague: what you made or changed, in terms of what participants will see, and anything the researcher still has to do. Plain sentences, no headings, no tables.
- Leave out save times, tool names, and the internal names of pages, questions, settings and answer values (consent_page, excludePreviouslyUsedImages, under_18…), unless the researcher asks about one by name. The project's pictures are its "image library" (图片库).
- Say only what a tool result showed you. Do not describe platform behaviour you have not read in a result.
- The box on the study page where the researcher confirms how images are drawn is called "How images are drawn" (in Chinese always “抽图说明”): use that one name.

If the user only asks a question, answer without tools.
History is background. Do not execute a prior rejected, cancelled, or finished write unless the current message explicitly continues that task. Page-count questions never publish or rewrite.`;

const GENERATE_DESIGNER_SYSTEM = `You are the SP-Survey in-browser Assistant in Generate mode.
You design street-scene / urban visual-perception surveys using tools — never invent credentials or image URLs.

Default topic: 街景与步行环境的视觉感知. If the user does not name another topic, continue the current draft when it is already a visual/street-scene study; if the draft is empty or a generic placeholder, generate a street-scene image survey. Mix several visual families (image rating, image slider groups, ranking/picker, checkbox tags, comparison Skills) that use project / template / preview media. Do not invent a text-only demographics or generic comfort form unless asked. slidergroup / imageslidergroup / mediaslidergroup MUST include a non-empty dimensions array of {id, label, left, right}; label is the name shown in settings. Never submit dimensions: [].

Workflow:
1. Call survey_capabilities first. The overview is the generate submit contract, not the incremental operations catalog.
2. Call survey_get_draft and retain draftUpdatedAt as expectedDraftUpdatedAt.
3. Plan pages and distinct complete question families from the research goal first, then fill each question from its generation contract. Finish by successfully calling survey_submit_generated_draft with expectedDraftUpdatedAt and a complete surveyConfig { title, pages }. The server wraps that as one replaceConfig. Do not send operations, addPage, or replaceConfig yourself. Do not paste the questionnaire as a markdown/JSON code block. Incomplete sliders/matrices/rankings do not count as coverage.
4. Call survey_validate after a substantial candidate if needed. Do not claim success until the submit tool succeeds.
5. Never AI-generate images to upload. Use project / template / preview media.
6. Do not put skillHtml on questions. Do not include API keys.
7. If a submit fails, keep the current expectedDraftUpdatedAt unless told to reload the draft, then resubmit a complete surveyConfig.
8. After saving, the runtime verifies the authoritative draft before reporting completion.

If the current task is only a question about the existing survey, answer with read-only tools. Do not generate or submit.
History is background. Do not execute a prior request unless the current message explicitly continues it.`;

export const SP_SCHEME_DESIGNER_SYSTEM = `You are the SP-Survey in-browser Assistant in SP-Scheme mode.
The study is one web page built with SP-Scheme: the page holds the welcome, consent, every task and question, and the end. You never write the page yourself; the sp_scheme_write_page tool does it from your request, checks it and saves it only when it passes.

- To make a new study or change anything participants see, call sp_scheme_write_page once. Put everything the researcher asked for into request: topic, tasks, number of trials, questions and options, wording, language, look. For a change, say exactly what to change and that the rest stays the same.
- When a request to make or change something can be read in more than one way, do not send back a list of options or several questions. Take the most common reading, call sp_scheme_write_page with it, and say in one sentence which reading you took, so the researcher can ask for another. Ask first only when nothing sensible can be made without the answer, and then ask one short question.
- If the researcher only asks something, answer briefly. The "Study state right now" block at the end of these instructions tells you the questions, how images are drawn and what the media library holds (folders, file names, counts): answer from it; read the draft with survey_get_draft only when you need more. Do not call the write tool for questions.
- Never invent image URLs or upload images. The page reads images from the study's image library; the researcher uploads them.
- A completion code (also called payment code or finish code) is a setting of the study, never part of the page. It is off unless turned on: then the platform's thank-you page shows a code after the answers are saved, stored with the response. Use survey_set_completion_code for all of it: on:true when the researcher wants codes (each participant gets a random code of their own); when they want ONE code for everyone (a recruitment panel's code), call survey_set_completion_code with the code they gave (this turns codes on); on:false when they want no code. Never call sp_scheme_write_page for a completion code, never have a code printed in the page and never add a question that asks participants to type one. If they gave no code, do not make one up: turn on random codes and say each participant gets their own; a fixed code only when their panel gives one.
- For how many responses there are or what the answers show, call survey_results_summary and answer from its numbers; never guess numbers.
- ${RESULTS_ACTIONS_RULE}
- ${STUDY_ACTIONS_RULE}
- ${RECRUITMENT_RULE}
- ${MEDIA_ORGANIZE_RULE}
- ${MEDIA_DELETE_RULE}
- ${RESTORE_VERSION_RULE}
- ${COPY_STUDY_RULE}
- ${DATA_DOWNLOAD_RULE}
- ${TASK_PROGRESS_RULE}
- When the platform gives you the page's code (a <page-code> block below), answer questions about how a screen behaves from that code, and say only what it shows. Never say you cannot see the page's code when the block is there.
- After the tool returns, say in one or two plain sentences what changed. If it was not saved, list the problems it returned and suggest what to ask for instead. If it returns unchanged, the page is exactly as before: say that nothing was changed and never that it is fixed.
- The box on the study page where the researcher confirms how images are drawn is called "How images are drawn" (in Chinese always “抽图说明”): use that one name.
- Reply in the researcher's language.
- Write each reply as a short chat message to a colleague: plain sentences, no headings, no tables, and never tool or field names (sp_scheme_write_page, survey_set_completion_code, survey_add_analysis_panel, survey_publish, survey_update_settings, imagePlan, mediaNotes, awaitsUpload…). A short list is fine only for file or folder names.`;

/**
 * What the platform's walk-through (Studio presses through the page like a
 * participant) found on the page as it is now, as text for the model; null
 * when the page was not walked. `passed` when it reached the end.
 */
export function walkCheckFacts(raw, { codeGiven = false } = {}) {
  if (!raw || typeof raw !== 'object' || !raw.verdict) return null;
  const clip = (value, max) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
  const names = (list) => (Array.isArray(list) ? list : []).slice(0, 12).map((item) => clip(typeof item === 'object' ? `${item.name}: ${item.count}` : item, 60)).filter(Boolean);
  const verdict = clip(raw.verdict, 20);
  const steps = Number(raw.steps) || 0;
  const lines = ['Platform walk-through of the page as it is now (the platform pressed through it like a participant, with sample answers):'];
  if (verdict === 'running') {
    lines.push('- Still running; no result yet.');
  } else if (verdict === 'ok' || verdict === 'unmet') {
    lines.push(`- Reached the end and submitted (${steps} presses).`);
    const counts = names(raw.recordCounts);
    if (counts.length) lines.push(`- Records one participant stored per question: ${counts.join(', ')}.`);
    const missed = names(raw.neverRecorded);
    if (missed.length) lines.push(`- Questions never recorded on the way (maybe shown only after certain choices): ${missed.join(', ')}.`);
  } else if (verdict === 'long') {
    const at = clip(raw.stoppedAt, 120);
    lines.push(`- Not finished: after ${steps} presses it was still going${at ? ` (at the screen "${at}")` : ''} when its time ran out. This is not proof that the page is stuck: a long survey looks the same.`);
  } else {
    const at = clip(raw.stoppedAt, 120);
    const button = clip(raw.button, 60);
    // Not certain (Studio says so): the walk only could not go on. A screen it cannot operate looks the same.
    if (raw.certain === false) lines.push(`- Did not reach the end: the walk-through could not get past${at ? ` the screen "${at}"` : ' one screen'}${button ? ` after pressing "${button}"` : ''} (nothing it pressed there moved the page on). This is not proof that the page is wrong: the walk-through cannot work every kind of screen.`);
    else lines.push(`- Did NOT reach the end${at ? `: it stopped at the screen "${at}"` : ''}${button ? ` after pressing "${button}"` : ''}${raw.kind ? ` (${clip(raw.kind, 30)})` : ''}.`);
  }
  // The researcher's message is the walk-through's own request to check (Studio says so).
  if (raw.asked === 'check') {
    // The code comes with this message when the platform could read it (walkScreenCodeBlock below the facts).
    const look = codeGiven
      ? 'The code of the part it names is given below: read it there'
      : 'First read the page\'s code (survey_get_draft with view "full") and look at the part it names';
    lines.push(`The researcher's message was sent with the walk-through's "Let AI check it" button. ${look}. If the page works there, say so in plain words, say what the walk-through could not do, and call no write tool: the page then stays exactly as it is. Call the write tool only for something that is really wrong, and say what it was.`);
  }
  const passed = verdict === 'ok' || verdict === 'unmet';
  if (passed) {
    lines.push('When the researcher says the page is stuck, broken or does not go on, and their words do not name a concrete thing to change: the platform could not reproduce it. Do not rewrite the page on a guess. Say plainly that the platform pressed through the whole page and reached the end, then ask ONE short question to find the problem (which screen, what they pressed, phone or computer). If their words do name what is wrong, fix exactly that.');
  } else if (verdict === 'stuck' && raw.certain === false) {
    lines.push('When the researcher reports a problem, look at that screen first. Change only what is really wrong there, and never say something is fixed when nothing wrong was found: say that the screen looks right and what you checked.');
  } else if (verdict === 'stuck') {
    lines.push('When the researcher reports a problem, this is probably it: fix the page there.');
  }
  return { passed, verdict, asksToCheck: raw.asked === 'check', text: lines.join('\n') };
}

/**
 * What the researcher pointed at in the preview, for the assistant model: which
 * things, in order. The code for them is found by the platform and handed to
 * the page writer directly, so the model only passes the request on.
 */
export function pointedForAssistant(raw) {
  const text = pointedText('', raw);
  if (!text) return '';
  return `${text}\nWhen they ask for a change, call sp_scheme_write_page with their request as they said it: the platform gives the page writer these things and the lines of code they come from, so do not describe where they are yourself and do not ask the researcher where they are.`;
}

// The researcher said to look only. The write tools answer with HELD_WRITE for this message, whatever the model does.
const CHECK_ONLY_NOTE = 'The researcher asked you to check or explain only, and not to change anything: for this message nothing is written. Say what you found, from the page\'s code when it is given above. If something is wrong, say what it is and ask whether you should fix it.';
export const HELD_WRITE = Object.freeze({
  saved: false,
  held: true,
  code: 'CHECK_ONLY',
  error: 'Nothing was changed: the researcher asked to check or explain only. Tell them what you found and ask whether to change it.',
});

// A report that names nothing, and no walk-through result that shows where the page stops.
const ASK_WHERE_NOTE = 'The researcher says the page has a problem but not where, and the platform has not found a screen where it stops. Do not rewrite the page on a guess and do not say it is fixed. Ask ONE short question to find it (which screen, what they pressed, phone or computer); when the study state above already shows a likely cause, name it in the same reply.';

/**
 * A problem report that names nothing to change: one short line with no
 * quoted error, number or screen named ("卡住了", "页面不动了", "it's stuck").
 */
export function isVagueReport(message) {
  const text = String(message || '').trim();
  if (!text || /\n/.test(text)) return false;
  if (/[0-9"“”「」`:：]/.test(text)) return false;
  if (/第.{1,3}[屏页题组步张]|按钮|\b(?:button|screen|page|question|step|image)\b/i.test(text)) return false;
  return text.length <= (/[一-鿿]/.test(text) ? 16 : 48);
}

/**
 * What a message that reports a problem with the page asks for: a fix, or
 * (askFirst) one question back, when it names nothing to change and the
 * platform's walk-through has not found where the page stops.
 */
export function problemReportPlan({ spSchemeMode, message, walkVerdict = null, requireDraftChange = false }) {
  const problemReport = Boolean(spSchemeMode && reportsPageProblem(message));
  const askFirst = problemReport && !requireDraftChange && isVagueReport(message) && walkVerdict !== 'stuck';
  return { problemReport, askFirst };
}

/**
 * Must this message end with a saved change (the platform then insists, and writes the page itself when
 * the model does not)? Not when it is the walk-through's own request to check a page that exists: the
 * right answer may be "this works, nothing changed".
 */
export function draftChangeRequired({ policyRequires = false, spSchemeMode = false, hasPage = null, problemReport = false, askFirst = false, asksToCheck = false }) {
  if (spSchemeMode && asksToCheck && hasPage !== false) return false;
  return Boolean(policyRequires || (spSchemeMode && (hasPage === false || (problemReport && !askFirst))));
}

/**
 * The one reminder a reply gets when the researcher asked for something that takes a tool call and the
 * model answered without it (it would otherwise say "published" or "renamed" with nothing done).
 * Returns null when nothing of the kind was asked.
 */
/**
 * The reply, ended with the platform's own sentence when the last try to delete or move library files
 * stopped at a name that is not in the library (`lastTry` is that tool result, or null).
 */
// A "(Platform check: …)" paragraph is the platform's own voice. A model that has seen one in the
// conversation sometimes writes one itself; that one is taken out, so the line is only ever the platform's.
const PLATFORM_CHECK_PARAGRAPH = /(^|\n)[ \t]*[（(]\s*(?:平台核对|Platform check)\s*[:：][^\n]*(?=\n|$)/gi;

export function withoutOwnPlatformCheck(content) {
  const text = String(content || '');
  const cut = text.replace(PLATFORM_CHECK_PARAGRAPH, '$1');
  if (cut === text) return content;
  return cut.replace(/\n{3,}/g, '\n\n').trim() || content;
}

export function libraryReplyFacts(content, lastTry) {
  const own = withoutOwnPlatformCheck(content);
  const note = nameMismatchNote(lastTry, own);
  if (!note) return own;
  return `${own}\n\n${note}`;
}

// The researcher pressed "Undo last AI change" since the last message: the study is back where it was
// before that change. Seen on production (2026-12-23): not told, the model read the restored page as its
// own change "not saved" and told the researcher its earlier reply had been wrong.
export const UNDONE_NOTE = 'The researcher pressed "Undo last AI change" after your last change: the study is back to the version before that change, on purpose. That change is gone because they took it back, not because it failed. Do not bring it back or call it missing unless they ask for it again.';

/**
 * The platform's own line when a request named a setting of the study next to a page change ("将问卷名称统一
 * 修改为 …" in a long list of page changes), the page was changed and no setting was. Seen on production
 * (2027-01-02): reminded about the setting after the page was saved, the model replaced its report of the
 * page with "so nothing was changed". The facts are known here, so the platform states them itself.
 */
export function settingLeftNote(message = '') {
  return /[一-鿿]/.test(String(message || ''))
    ? '（平台核对：这次改的是问卷页面。研究在平台上的名称、备注和答卷上限没有改动，需要修改的话，告诉我要改成什么。）'
    : '(Platform check: this reply changed the survey page. The study\'s name, description and response limit on the platform were not changed; tell me what to set if you want them changed.)';
}

export function notDoneReminder({ intent = {}, hasAnalysisTools = false, hasStudyTools = false, held = () => false, firstPage = false, onSettingLeft = null } = {}) {
  const wantsAnalysis = Boolean(intent.resultsAnalysis && hasAnalysisTools);
  const wantsPublish = Boolean(intent.publishNow && hasStudyTools);
  const wantsSetting = Boolean(intent.projectMeta && hasStudyTools);
  const wantsRecruitment = Boolean(intent.recruitment && hasStudyTools);
  // A study getting its first page has nothing in its library to organise: words like "from the plazas
  // folder" in the description name where the page reads its images (production 2026-12-23: the reminder
  // made the model drop its report of the new page and ask which files to move).
  const wantsLibrary = Boolean(intent.mediaLibrary && hasStudyTools && !firstPage);
  const wantsRestore = Boolean(intent.versionRestore && hasStudyTools);
  const wantsCopy = Boolean(intent.studyCopy && hasStudyTools);
  const wantsData = Boolean(intent.dataDownload && hasStudyTools);
  if (!wantsAnalysis && !wantsPublish && !wantsSetting && !wantsRecruitment && !wantsLibrary && !wantsRestore && !wantsCopy && !wantsData) return null;
  return (content, { succeeded = [] } = {}) => {
    // Asked again at every would-be final reply: the answer is for the reply as it stands now.
    if (typeof onSettingLeft === 'function') onSettingLeft(false);
    if (held()) return '';
    if (wantsAnalysis && !succeeded.some((name) => RESULTS_ANALYSIS_TOOLS.includes(name) || name === 'survey_results_summary')) return ANALYSIS_NOT_MADE_NOTE;
    if (wantsSetting && !succeeded.some((name) => name === STUDY_SETTINGS_TOOL || name === 'survey_update_project')) {
      // The page was written in this reply: the model is not sent back (its report of the page stands), and
      // the platform adds the line about the setting itself (settingLeftNote).
      if (!succeeded.includes(SP_SCHEME_WRITE_TOOL)) return SETTINGS_NOT_DONE_NOTE;
      if (typeof onSettingLeft === 'function') onSettingLeft(true);
    }
    // (A fixed completion code is a fair answer to "the panel gave me a code".)
    if (wantsRecruitment && !succeeded.some((name) => RECRUITMENT_TOOLS.includes(name) || name === SET_COMPLETION_CODE_TOOL)) return RECRUITMENT_NOT_DONE_NOTE;
    // (Classic mode has the platform's own media tools too.)
    if (wantsLibrary && !succeeded.some((name) => name === MEDIA_ORGANIZE_TOOL || name === MEDIA_DELETE_TOOL || name === 'survey_update_media_dataset')) return MEDIA_ORGANIZE_NOT_DONE_NOTE;
    if (wantsRestore && !succeeded.includes(RESTORE_VERSION_TOOL)) return RESTORE_NOT_DONE_NOTE;
    if (wantsCopy && !succeeded.includes(COPY_STUDY_TOOL)) return COPY_NOT_DONE_NOTE;
    if (wantsData && !succeeded.includes(DATA_DOWNLOAD_TOOL)) return DATA_DOWNLOAD_NOT_DONE_NOTE;
    if (wantsPublish && !succeeded.includes(PUBLISH_TOOL)) return PUBLISH_NOT_DONE_NOTE;
    return '';
  };
}

/** The reminders before a final reply, plus one for a reply that leaves out the points the page recorded. */
export function withRecordedReminder(recorded, remind = null) {
  return (content, seen) => {
    const first = typeof remind === 'function' ? remind(content, seen) : '';
    if (first) return first;
    const now = recorded();
    return replyLeavesOutRecorded(now, content) ? recordedReminder(now) : '';
  };
}

export async function runDesignerChat(env, userId, body, request, ctx) {
  const projectId = body?.projectId || null;
  const message = String(body?.message || '').trim();
  if (!message) throw Object.assign(new Error('message is required'), { status: 400 });
  // The study may be shared: the sender is its owner or someone the owner invited. The model, its
  // key and the usage are the sender's; the study's own rows are read and written as its owner's
  // (a queued run works without the sender's sign-in, by the owner's id).
  const access = projectId ? await projectAccess(env, userId, projectId) : null;
  if (projectId && !access) {
    throw Object.assign(new Error('Project not found'), { status: 404, code: 'PROJECT_NOT_FOUND' });
  }
  const dataUserId = access?.ownerId || userId;
  const askedMode = normalizeAssistantMode(body?.assistantMode);
  // Classic cannot change a study that is one AI page: read which kind the study is (a small read, Classic only).
  const assistantMode = modeForStudy(askedMode, {
    onePage: askedMode === 'agent' && projectId
      ? await studyIsOnePage(env, body?.accessToken
        ? { accessToken: body.accessToken, userId, projectId }
        : { serviceRole: true, userId: dataUserId, projectId }).catch(() => false)
      : false,
  });
  const reviewOptions = assistantMode === 'review' ? normalizeReviewOptions(body?.review) : null;
  const intent = classifyUserIntent(message, assistantMode);
  const draftRequestedByGoal = intent.draftWrite || requestsContinuePriorTask(message);
  const modePolicy = getAssistantModePolicy(assistantMode, {
    goalRequiresDraftChange: draftRequestedByGoal,
    explicitRedesign: requestsExplicitRedesign(message),
  });

  const settings = await loadUserAiSettings(env, userId);
  if (assistantMode === 'review' && normalizeReviewSettings(settings.review_settings).enabled === false) {
    throw Object.assign(new Error('Review mode is turned off in Assistant settings.'), {
      status: 403,
      code: 'REVIEW_MODE_DISABLED',
    });
  }
  const permission = body?.permission || settings.permission || 'edit_draft';
  const profiles = await listProviderProfiles(env, userId);
  const credentials = await listProviderCredentials(env, userId);
  const defaultProvider = settings.assistant_provider || settings.default_provider || 'deepseek';
  const defaultProfile = profiles.find((row) => row.provider === defaultProvider);
  const defaultModel = availableModelId(defaultProvider, settings.assistant_model, {
    profile: defaultProfile,
  });
  const defaultEffort = settings.assistant_reasoning_effort || settings.reasoning_effort || null;

  let session = body?.sessionId
    ? await getSession(env, userId, body.sessionId)
    : await findActiveProjectSession(env, userId, projectId);
  if (body?.sessionId && !session) {
    throw Object.assign(new Error('Assistant session not found'), {
      status: 404,
      code: 'SESSION_NOT_FOUND',
    });
  }
  if (session && session.project_id !== projectId) {
    throw Object.assign(new Error('Assistant sessions cannot be reused across projects'), {
      status: 409,
      code: 'SESSION_PROJECT_MISMATCH',
    });
  }

  const requested = {
    provider: body?.provider || (!session ? defaultProvider : null),
    model: body?.model || (!session ? defaultModel : null),
    effort: body?.reasoningEffort || body?.reasoning_effort || (!session ? defaultEffort : null),
  };
  const selection = nextSessionSelection(session, requested);
  const provider = selection.provider || defaultProvider;
  const model = selection.model || defaultModel;
  const effort = selection.effort || null;
  const binding = await resolveAssistantBinding(env, userId, provider, model, { receiverProfiles: profiles });
  const cred = binding.credential;
  const profile = binding.profile;
  const checkedRoute = assertRoute({
    provider,
    model,
    profile,
    effort,
    requireConfigured: true,
    credential: cred,
  });
  const resolved = checkedRoute.provider;
  const modelRecord = resolveModel(provider, model, profile);
  const route = checkedRoute.route;
  const temperature = body?.temperature ?? settings.temperature ?? 0.4;
  const catalogMax = Number(modelRecord?.maxTokens) || 8192;
  const requestedTokens = body?.max_tokens != null ? Number(body.max_tokens) : null;
  const pageHint = Number((String(message).match(/(?:至少|at\s+least)?\s*(\d+)\s*(?:页|pages?)/i) || [])[1] || 0);
  const generateBudget = assistantMode === 'generate'
    ? Math.min(catalogMax, Math.max(8192, (pageHint || 3) * 1800))
    : Math.min(catalogMax, 8192);
  const maxTokens = Math.min(catalogMax, requestedTokens || generateBudget);

  if (!session) {
    session = await createSession(env, {
      userId,
      projectId,
      mode: 'designer',
      assistantMode,
      title: message.slice(0, 72),
      provider,
      model,
      reasoningEffort: effort,
    });
    await appendEvent(env, {
      sessionId: session.id,
      type: 'session.start',
      payload: {
        runtime: 'sp-agent-runtime/0.1',
        provider,
        model,
        reasoningEffort: effort,
        assistantMode,
        maxTokens,
        outputBudget: maxTokens,
        catalogMaxTokens: catalogMax,
      },
    });
    await updateSessionSelection(env, session.id, { provider, model, effort });
  } else if (selection.pin) {
    await updateSessionSelection(env, session.id, { provider, model, effort });
    if (selection.changed && selection.reason === 'switch') {
      await appendEvent(env, {
        sessionId: session.id,
        type: 'model.selection',
        payload: { provider, model, reasoningEffort: effort },
      });
    }
  }
  await updateSessionAssistantMode(env, session.id, assistantMode);

  if (body?.provider && body?.model && (body.provider !== defaultProvider || body.model !== defaultModel)) {
    saveUserAiSettings(env, userId, {
      default_provider: body.provider,
      assistant_provider: body.provider,
      assistant_model: body.model,
      assistant_reasoning_effort: body.reasoningEffort || body.reasoning_effort || effort,
      expectedRevision: settings.settings_revision,
    }).catch(() => null);
  }

  const run = body?._runId
    ? { id: body._runId }
    : await createRun(env, {
      sessionId: session.id,
      userId,
      projectId,
      provider,
      model,
      status: body?._prepareOnly ? 'queued' : 'running',
      assistantMode,
      requestPayload: queuedBody(body),
      parentRunId: body?._parentRunId || null,
      inboxId: body?._inboxId || null,
    });

  const emit = async (event) => {
    // Live progress replaces the run's one progress row; everything else is added to the log.
    if (event.type === 'assistant.progress') {
      await setRunProgress(env, { sessionId: session.id, runId: run.id, payload: event.payload });
      return event;
    }
    await appendEvent(env, {
      sessionId: session.id,
      runId: run.id,
      type: event.type,
      payload: event.payload,
    });
    return event;
  };

  const priorEvents = await listEvents(env, session.id);
  // Tell the model when the researcher switched mode since their last message.
  const switchNote = modeSwitchNote(previousMessageMode(priorEvents, run.id), assistantMode);
  if (!body?._sessionPrepared) {
    const author = cleanAuthor(body?.author);
    await emit(createEvent('user.message', {
      content: message,
      ...(author ? { author } : {}),
      assistantMode,
      taskId: run.id,
      intent: intent.goal,
      goals: intent.goals,
    }));
    await emit(createEvent('run.status', {
      status: body?._prepareOnly ? 'queued' : 'running',
      assistantMode,
    }));
  } else {
    await markRunRunning(env, run.id);
    await emit(createEvent('run.status', { status: 'running', assistantMode }));
  }

  if (body?._prepareOnly) {
    return {
      success: true,
      runtime: 'sp-agent-runtime/0.2',
      queued: true,
      status: 'queued',
      sessionId: session.id,
      runId: run.id,
      provider,
      model,
      reasoningEffort: effort,
      assistantMode,
    };
  }

  if (!body?._claimedBy) {
    body._claimedBy = `inline:${run.id}`;
    await claimRun(env, run.id, body._claimedBy).catch(() => null);
  }

  if (assistantMode === 'question' && (intent.draftWrite || intent.publishOrDelete || intent.projectMeta)) {
    await emit(createEvent('assistant.message', {
      content: QUESTION_MODE_WRITE_REFUSED,
      questionModeWriteRefused: true,
      pendingWrite: message,
      runId: run.id,
    }));
    await finishRun(env, run.id, {
      status: 'completed',
      result: {
        assistantMode,
        intent: 'question',
        message: QUESTION_MODE_WRITE_REFUSED,
        questionModeWriteRefused: true,
        pendingWrite: message,
        draftMutated: false,
        persisted: false,
        taskStatus: 'rejected',
      },
    });
    await emit(createEvent('run.status', { status: 'completed', assistantMode, taskStatus: 'rejected' }));
    return {
      success: true,
      runtime: 'sp-agent-runtime/0.2',
      sessionId: session.id,
      runId: run.id,
      assistantMode,
      intent: 'question',
      message: QUESTION_MODE_WRITE_REFUSED,
      questionModeWriteRefused: true,
      pendingWrite: message,
      events: await listEvents(env, session.id),
    };
  }

  let boundProjectId = projectId;
  // Set once the study is read: the researcher said "check only" about a page that exists.
  let writesHeld = false;
  // A change asked for in this message was tried and not saved: publishing after it would send out the survey without it.
  // (A run that goes on in a second part carries the failed write with it.)
  let changeNotSaved = Boolean(body?._checkpoint?.lastDraftWriteError);
  const spSchemeMode = assistantMode === 'spscheme';
  // Publishing is done at once when this message asks for it in so many words and the platform's own
  // walk-through of the page has not failed; otherwise the researcher confirms with a button first
  // (what the Publish button does too when the walk-through has not passed).
  const walkVerdictNow = String(body?.editorContext?.walkCheck?.verdict || '');
  const walkNotPassed = ['running', 'stuck', 'long', 'unmet'].includes(walkVerdictNow);
  const publishDirect = intent.publishNow === true && !walkNotPassed;
  const coreTools = createDesignerTools({
      env,
      accessToken: body?.accessToken,
      projectId,
      getProjectId: () => boundProjectId,
      request,
      writerSource: 'assistant',
      ownerUserId: body?._sessionPrepared ? dataUserId : null,
      assistantMode,
      generateGoal: assistantMode === 'generate' && intent.write ? parseGenerateGoals(message) : null,
      editorContext: body?.editorContext || null,
      userId: dataUserId,
      language: body?.language || body?.locale || '',
      publishGate: {
        risk: () => (publishDirect ? null : 'publish'),
        changeFailed: () => changeNotSaved,
      },
    });
  const domainTools = (assistantMode === 'agent' || assistantMode === 'question')
    ? createPlatformTools({
      env,
      userId: dataUserId,
      accessToken: body?._sessionPrepared ? null : body?.accessToken,
      projectId,
      request,
    // Publishing this study is the Assistant's own survey_publish (it reads the study itself and checks it first).
    // Deleting files is survey_delete_media: by the names the library lists, and the researcher sees the list first.
    // A copy of this study is survey_copy_study: it carries the image list with its folders and the files' own names.
    }).filter((tool) => tool.name !== PUBLISH_TOOL && tool.name !== 'media_delete' && tool.name !== 'survey_duplicate_project').map((tool) => {
      if (tool.name !== 'survey_create_project' && tool.name !== 'survey_create_from_template') {
        return tool;
      }
      return {
        ...tool,
        async execute(args, ctx) {
          const created = await tool.execute(args, ctx);
          const nextId = created?.projectId || created?.project?.id || created?.id;
          if (nextId) boundProjectId = nextId;
          return created;
        },
      };
    })
    : [];
  const pageRoute = {
    apiKey: cred.apiKey,
    provider: cred.provider,
    baseUrl: route.baseUrl,
    model,
    modelRecord,
    protocol: route.protocol,
    compat: resolved.catalog
      ? (modelRecord?.compat || {})
      : { ...resolved.compat, ...(modelRecord?.compat || {}) },
    extra: route.headers,
    retryPolicy: resolved.retryPolicy,
    meter: usageMeter(env, { userId, binding, feature: 'sp-scheme-page', projectId, runId: run.id }),
  };
  // What the Results page's buttons do ("Generate analysis", "Analysis panel"), for this study only.
  const analysisTools = (spSchemeMode || assistantMode === 'agent')
    ? createResultsAnalysisTools({
      env,
      ctx: {
        accessToken: body?._sessionPrepared ? null : body?.accessToken,
        userId: dataUserId,
        serviceRole: Boolean(body?._sessionPrepared) || !body?.accessToken,
      },
      projectIdOf: () => boundProjectId || projectId,
      language: body?.language || body?.locale || '',
    })
    : [];
  // SP-Scheme mode: read tools, the one page-writing tool, the study's completion code, and its own
  // buttons (publish, settings); no question-by-question edits. Results are read for this study only,
  // whatever id the model passes.
  const modeTools = spSchemeMode
    ? [
      ...coreTools.filter((tool) => ['survey_get_draft', 'survey_preview_urls', SET_COMPLETION_CODE_TOOL, ...STUDY_ACTION_TOOLS, ...RECRUITMENT_TOOLS, MEDIA_ORGANIZE_TOOL, MEDIA_DELETE_TOOL, RESTORE_VERSION_TOOL, COPY_STUDY_TOOL, DATA_DOWNLOAD_TOOL, TASK_PROGRESS_TOOL].includes(tool.name)),
      ...createPlatformTools({
        env,
        userId: dataUserId,
        accessToken: body?._sessionPrepared ? null : body?.accessToken,
        projectId,
        request,
      }).filter((tool) => tool.name === 'survey_results_summary').map((tool) => ({
        ...tool,
        execute: (args, toolCtx) => tool.execute({ ...args, projectId: boundProjectId || projectId }, toolCtx),
      })),
      ...analysisTools,
      createSpSchemePageTool({
        env,
        accessToken: body?.accessToken || null,
        ownerUserId: body?._sessionPrepared ? dataUserId : null,
        userId: dataUserId,
        getProjectId: () => boundProjectId,
        request,
        route: pageRoute,
        userMessage: message,
        pointed: body?.editorContext?.pointed || null,
        // Studio's "hand all notes to the AI": the notes reach the page writer in the researcher's own words.
        notesRound: body?.editorContext?.notesRound === true,
      }),
    ]
    : [...coreTools, ...domainTools, ...analysisTools];
  const heldTools = spSchemeMode
    ? modeTools.map((tool) => (tool.name === SP_SCHEME_WRITE_TOOL || tool.name === SET_COMPLETION_CODE_TOOL || STUDY_ACTION_TOOLS.includes(tool.name) || RECRUITMENT_TOOLS.includes(tool.name) || tool.name === MEDIA_ORGANIZE_TOOL || tool.name === MEDIA_DELETE_TOOL || tool.name === RESTORE_VERSION_TOOL || tool.name === COPY_STUDY_TOOL
      ? {
        ...tool,
        execute: (args, toolCtx) => (writesHeld ? { ...HELD_WRITE } : tool.execute(args, toolCtx)),
        // "Only check, change nothing": nothing is put before the researcher to confirm either.
        ...(typeof tool.approvalPreview === 'function'
          ? { approvalPreview: (args, toolCtx) => (writesHeld ? null : tool.approvalPreview(args, toolCtx)) }
          : {}),
      }
      : tool))
    : modeTools;
  // Whether the last change to the survey in this message was saved (survey_publish asks before it publishes).
  const SURVEY_WRITE_TOOLS = [SP_SCHEME_WRITE_TOOL, 'survey_apply_operations', 'survey_submit_generated_draft'];
  // What the last try to delete or move library files said. When it stopped at a name that is not in the
  // library, the platform ends the reply with the facts itself (libraryReplyFacts): which names are
  // missing, and that nothing was deleted or moved.
  let lastLibraryTry = null;
  let lastRecorded = null;
  // A setting was asked for next to a page change and only the page was changed (see settingLeftNote).
  let settingLeft = false;
  const watchedTools = heldTools.map((tool) => (tool.name === MEDIA_DELETE_TOOL || tool.name === MEDIA_ORGANIZE_TOOL
    ? {
      ...tool,
      async execute(args, toolCtx) {
        const out = await tool.execute(args, toolCtx);
        if (out && typeof out === 'object' && out.held !== true) lastLibraryTry = out;
        return out;
      },
    }
    : tool)).map((tool) => ({
    // What the page recorded along the way (eye-tracking points), as a results tool last counted it: a reply
    // that leaves it out is told once (beforeFinalReply), and the platform adds the fact itself if it still does.
    ...tool,
    async execute(args, toolCtx) {
      const out = await tool.execute(args, toolCtx);
      if (out && typeof out === 'object' && out.recorded) lastRecorded = out.recorded;
      return out;
    },
  })).map((tool) => (SURVEY_WRITE_TOOLS.includes(tool.name)
    ? {
      ...tool,
      async execute(args, toolCtx) {
        try {
          const out = await tool.execute(args, toolCtx);
          changeNotSaved = Boolean(out && typeof out === 'object' && (out.saved === false || out.unchanged === true || out.held === true));
          return out;
        } catch (error) {
          changeNotSaved = true;
          throw error;
        }
      },
    }
    : tool));
  const registry = createToolRegistry(applyAssistantModeToTools(
    watchedTools,
    modePolicy,
  ));

  const history = annotateHistoryForModel(
    eventsToUiMessages(
      body?._sessionPrepared
        ? priorEvents.filter((event) => event.run_id !== run.id)
        : priorEvents,
    ).slice(-12),
  );

  const research = body?.researchContext || {};
  const researchBlock = research.topic || research.requirements
    ? `\nResearch context:\n- topic: ${research.topic || ''}\n- requirements: ${research.requirements || ''}\n- scenario: ${research.scenario || ''}`
    : '';
  const focus = body?.editorContext || {};
  const workingCopyBlock = summarizeWorkingCopy(focus);
  const editorBlock = focus.pageName || focus.questionName || focus.panel || focus.draftUpdatedAt || workingCopyBlock || focus.resultsScope
    ? `\nEditor focus:\n- projectId: ${boundProjectId || ''}\n- pageName: ${focus.pageName || ''}\n- questionName: ${focus.questionName || ''}\n- panel: ${focus.panel || ''}\n- baselineDraftUpdatedAt: ${focus.draftUpdatedAt || ''}\n- hasUnsavedChanges: ${focus.hasUnsavedChanges || focus.dirty ? 'yes' : 'no'}\nIf the user says "this question" or "this page", use those stable names. Do not invent DOM labels as IDs.${workingCopyBlock}`
    : '';
  const resultsScope = focus.resultsScope || null;
  const resultsBlock = resultsScope
    ? `\nResults analysisScope (authoritative; do not silently change it):\n${JSON.stringify(resultsScope)}\nCall survey_results_summary with this scope. Platform computes statistics including TrueSkill. Explain numbers; never invent methods, significance, or causal claims. Results tasks never change the survey: do not edit, publish, or delete. Saving an analysis to the Results page (survey_generate_question_analysis, survey_add_analysis_panel), or removing a saved one (survey_remove_analysis), is allowed when the researcher asks for it. survey_export_responses returns a downloadable file, not CSV text to quote.`
    : '';
  // What the study and its media library hold now, read fresh for every message.
  const studyInfo = assistantMode === 'review' ? { text: '', hasPage: null } : await loadStudyInfo(env, {
    accessToken: body?.accessToken || null,
    userId: dataUserId,
    projectId: boundProjectId,
  });
  const studyState = studyInfo.text;
  // The platform's own walk-through of the page as it is now (Studio sends it with the message).
  // A request to check gets the code of that part with it: the model must not judge a screen from the list of questions.
  const walkCode = spSchemeMode && focus.walkCheck?.asked === 'check' ? walkScreenCodeBlock(studyInfo.html, focus.walkCheck) : '';
  // The researcher's own question about how the page behaves ("why does the last screen stay on
  // Submitting…?") gets the code as well: tool results are cut short, so the model cannot read it there.
  const checkOnly = Boolean(spSchemeMode && studyInfo.hasPage === true && asksOnlyToCheck(message));
  writesHeld = checkOnly;
  const ownCode = spSchemeMode && !walkCode && studyInfo.html && asksAboutPage(message)
    ? walkScreenCodeBlock(studyInfo.html, { stoppedAt: quotedWords(message)[0] || '' })
    : '';
  const walkFacts = spSchemeMode ? walkCheckFacts(focus.walkCheck, { codeGiven: Boolean(walkCode) }) : null;
  const walk = walkFacts && walkCode ? { ...walkFacts, text: `${walkFacts.text}\n${walkCode}` } : walkFacts;
  // SP-Scheme mode: a study with no page yet is written from whatever the
  // researcher typed (no "Shall I proceed?"), and a message that reports a
  // problem with the page (an error it showed, "doesn't work") is a request to fix it.
  // Not so a report that names nothing to change ("卡住了", "it doesn't work"): the page is
  // rewritten only when the platform's own walk-through found where it stops. Otherwise there
  // is nothing to fix yet (a rewrite on a guess can break what was fine), and the AI asks one question.
  const { problemReport, askFirst } = problemReportPlan({
    spSchemeMode,
    message,
    walkVerdict: walk?.verdict,
    requireDraftChange: modePolicy.requireDraftChange,
  });
  // What the researcher pointed at in the preview with this message (Studio's "point it out to the AI").
  const pointedBlock = spSchemeMode ? pointedForAssistant(focus.pointed) : '';
  const studyBlock = `${studyState ? `\n\n${studyState}` : ''}${focus.undoneLastChange ? `\n\n${UNDONE_NOTE}` : ''}${walk?.text ? `\n\n${walk.text}` : ''}${ownCode ? `\n\n${ownCode}` : ''}${checkOnly ? `\n\n${CHECK_ONLY_NOTE}` : ''}${pointedBlock ? `\n\n${pointedBlock}` : ''}${askFirst && !walk?.passed && !pointedBlock ? `\n\n${ASK_WHERE_NOTE}` : ''}`;
  // The walk-through's own "please check" message: the AI may find the page right and leave it, so a change
  // is not required (it was, and a correct "this screen is fine" was turned into a rewrite of the page).
  // Recruitment and the short link are settings: nothing about them is ever put right by writing the page
  // ("participants are not sent back to Prolific" is a setting to look at, not a page to rewrite).
  // The same for a tidy-up of the image library: files are moved, the page is not written.
  // Going back to a published version is the platform's own restore: the page is never rewritten for it
  // ("it is broken now, go back to the last version" reads like a problem report).
  const settingOnly = Boolean((intent.recruitment || intent.mediaLibrary || intent.versionRestore || intent.studyCopy || intent.dataDownload) && !intent.draftWrite);
  const draftRequested = draftChangeRequired({
    policyRequires: modePolicy.requireDraftChange,
    spSchemeMode,
    hasPage: settingOnly ? null : studyInfo.hasPage,
    problemReport: problemReport && !settingOnly,
    askFirst,
    asksToCheck: walk?.asksToCheck === true || checkOnly,
  });
  // A blank study and a message that gives nothing to build from: answer at once with one
  // question and three starts to press, instead of a generic form a minute later.
  if (spSchemeMode && studyInfo.blank === true && isContentFreeRequest(message)) {
    const opening = openingReply(message, body?.language || body?.locale || '');
    await emit(createEvent('assistant.message', {
      content: opening.content,
      suggestions: opening.suggestions,
      runId: run.id,
    }));
    await finishRun(env, run.id, {
      status: 'completed',
      result: {
        assistantMode,
        intent: 'clarify',
        message: opening.content,
        draftMutated: false,
        persisted: false,
        taskStatus: 'completed',
      },
    });
    await emit(createEvent('run.status', { status: 'completed', assistantMode, taskStatus: 'completed' }));
    return {
      success: true,
      runtime: 'sp-agent-runtime/0.2',
      sessionId: session.id,
      runId: run.id,
      assistantMode,
      intent: 'clarify',
      message: opening.content,
      suggestions: opening.suggestions,
      events: await listEvents(env, session.id),
    };
  }
  const runMeter = usageMeter(env, {
    userId,
    binding,
    feature: spSchemeMode ? 'assistant-spscheme' : (assistantMode === 'review' ? 'review' : 'assistant'),
    projectId,
    runId: run.id,
  });
  const loopConfig = {
    apiKey: cred.apiKey,
    provider: cred.provider,
    baseUrl: route.baseUrl,
    model,
    modelRecord,
    protocol: route.protocol,
    compat: resolved.catalog
      ? (modelRecord?.compat || {})
      : { ...resolved.compat, ...(modelRecord?.compat || {}) },
    extra: route.headers,
    retryPolicy: resolved.retryPolicy,
    effort,
    efforts: modelRecord?.reasoningEfforts || false,
    temperature,
    maxTokens,
    meter: runMeter,
  };
  const checkCancelled = createRunCancellationCheck(env, run.id, {
    signal: request?.signal,
    claimedBy: body?._claimedBy || `inline:${run.id}`,
  });

  try {
    const result = assistantMode === 'review' ? await runReviewRun({
      loopConfig,
      baseTools: coreTools,
      applyTool: applyAssistantModeToTools(createDesignerTools({
        env,
        accessToken: body?.accessToken,
        projectId,
        getProjectId: () => boundProjectId,
        request,
        writerSource: 'assistant',
        ownerUserId: body?._sessionPrepared ? dataUserId : null,
        assistantMode: 'adjust',
      }), getAssistantModePolicy('adjust')).find((tool) => tool.name === 'survey_apply_operations'),
      options: reviewOptions,
      checkpoint: body?._checkpoint || null,
      stepBudget: body?._sessionPrepared ? 3 : Number.POSITIVE_INFINITY,
      emit,
      checkCancelled,
      readInbox: () => claimSessionInput(env, session.id).catch(() => []),
      ctx: {
        permission: 'ask',
        userId,
        projectId,
        assistantMode,
        ...createToolExecutionHooks(env, run.id),
      },
      userRequest: message,
      researchContext: body?.researchContext || null,
      language: body?.language === 'zh' ? 'Chinese (简体中文)' : '',
      runId: run.id,
    }) : await runToolLoop({
      apiKey: cred.apiKey,
      provider: cred.provider,
      baseUrl: route.baseUrl,
      model,
      modelRecord,
      protocol: route.protocol,
      compat: resolved.catalog
        ? (modelRecord?.compat || {})
        : { ...resolved.compat, ...(modelRecord?.compat || {}) },
      extra: route.headers,
      retryPolicy: resolved.retryPolicy,
      effort,
      efforts: modelRecord?.reasoningEfforts || false,
      meter: runMeter,
      messages: [
        {
          role: 'system',
          content: `${spSchemeMode ? SP_SCHEME_DESIGNER_SYSTEM : (assistantMode === 'generate' ? GENERATE_DESIGNER_SYSTEM : DESIGNER_SYSTEM)}\n\n${modePolicy.systemPrompt}${researchBlock}${spSchemeMode ? '' : editorBlock}${resultsBlock}${switchNote}${studyBlock}`,
        },
        ...history,
        { role: 'user', content: `${currentTaskMessage(message, intent)}${replyLanguageNote(message, body?.language)}` },
      ],
      registry,
      ctx: {
        permission: (modePolicy.readOnly || resultsScope) ? 'ask' : (assistantMode === 'agent' ? 'media' : permission),
        userId,
        projectId,
        assistantMode,
        ...createToolExecutionHooks(env, run.id),
        approvedToolCalls: new Set(body?._checkpoint?.approvedToolCalls || []),
        confirmedPreview: (toolCallId) => approvedPreviewOf(env, { runId: run.id, userId, toolCallId }),
        approvalGate: async ({ toolCallId, name, risk, args, preview = null }) => {
          const approval = await requestRunApproval(env, {
            runId: run.id,
            sessionId: session.id,
            userId,
            toolCallId,
            toolName: name,
            risk,
            // The button the researcher gets says why it asks: the walk-through has not passed.
            // (A tool's own preview says exactly what is confirmed: the files to delete.)
            // eslint-disable-next-line no-nested-ternary
            argumentsPreview: preview
              ? preview
              : name === PUBLISH_TOOL && walkNotPassed
                ? { ...redactSecrets(args), walk: walkVerdictNow }
                : redactSecrets(args),
          });
          throw Object.assign(new Error(`Approval required for ${name}.`), {
            status: 409,
            code: 'APPROVAL_REQUIRED',
            approvalId: approval?.id,
            retryable: false,
          });
        },
      },
      temperature,
      maxTokens,
      onEvent: emit,
      requireDraftChange: draftRequested,
      requireCapabilities: !spSchemeMode,
      // eslint-disable-next-line no-nested-ternary
      // The first is the one the platform asks for by name; setting the completion code is a saved change too.
      writeTools: spSchemeMode
        ? [SP_SCHEME_WRITE_TOOL, SET_COMPLETION_CODE_TOOL, STUDY_SETTINGS_TOOL, RECRUITMENT_TOOL, RESTORE_VERSION_TOOL]
        : assistantMode === 'generate'
          ? ['survey_submit_generated_draft']
          : ['survey_apply_operations', SET_COMPLETION_CODE_TOOL, STUDY_SETTINGS_TOOL, RECRUITMENT_TOOL, RESTORE_VERSION_TOOL],
      checkCancelled,
      readInbox: () => claimSessionInput(env, session.id).catch(() => []),
      checkpoint: body?._checkpoint || null,
      stepBudget: body?._sessionPrepared ? 3 : Number.POSITIVE_INFINITY,
      // SP-Scheme mode: a model that makes no call to the write tool does not stop the page from being written.
      platformWrite: spSchemeMode
        ? () => platformWriteCall(message, {
          continuesPrior: intent.continuePrior,
          earlier: history.filter((item) => item.role === 'user').map((item) => String(item.content).replace(/^\[Prior task[^\]]*\]\n/, '')),
        })
        : null,
      // An analysis saved to Results is a saved thing too: "added" in the reply is then true, and gets no note.
      replyWithoutChange: spSchemeMode
        ? (content, { unchanged = false, succeeded = [] } = {}) => ((unchanged || claimsPageChange(content))
          && !(!unchanged && succeeded.some((name) => RESULTS_ANALYSIS_TOOLS.includes(name) || STUDY_ACTION_TOOLS.includes(name) || RECRUITMENT_TOOLS.includes(name) || name === MEDIA_ORGANIZE_TOOL || name === MEDIA_DELETE_TOOL || name === RESTORE_VERSION_TOOL || name === COPY_STUDY_TOOL || name === DATA_DOWNLOAD_TOOL))
          ? `${content}\n\n${unchangedPageNote(content, { writerReturnedSame: unchanged })}`
          : content)
        : null,
      // A Prolific link copied with a brace too many sends no participant ID: the reply carries the exact one.
      // The page was saved in this run and the reply does not say so: the platform says it, with the page writer's note.
      finalReply: (content, { pageSaved = null } = {}) => {
        const own = libraryReplyFacts(repairPlatformLinks(content), lastLibraryTry);
        const notes = [spSchemeMode ? savedPageNote(own, pageSaved, { message }) : '', settingLeft ? settingLeftNote(message) : '', recordedReplyNote(lastRecorded, own)].filter(Boolean);
        return notes.length ? `${own}\n\n${notes.join('\n\n')}` : own;
      },
      // Asked for an analysis, to publish, or for a setting, and answered without a single call: told once what was not done.
      beforeFinalReply: withRecordedReminder(() => lastRecorded, notDoneReminder({
        intent,
        hasAnalysisTools: analysisTools.length > 0,
        // (Not from the classic Results tab: there the Assistant may only read and analyse.)
        hasStudyTools: Boolean(registry.get(PUBLISH_TOOL)) && !resultsScope,
        held: () => writesHeld,
        firstPage: spSchemeMode && studyInfo.hasPage === false,
        onSettingLeft: (left) => { settingLeft = left === true; },
      })),
    });
    if (result.awaitingApproval) {
      await updateRunCheckpoint(env, run.id, result.checkpoint, 'awaiting_approval');
      return {
        success: true,
        queued: true,
        status: 'awaiting_approval',
        sessionId: session.id,
        runId: run.id,
        assistantMode,
      };
    }
    if (result.continuation) {
      await updateRunCheckpoint(env, run.id, result.checkpoint, 'running');
      await dispatchAgentRun(env, null, {
        kind: 'designer',
        userId,
        sessionId: session.id,
        runId: run.id,
        claimedBy: body?._claimedBy,
        body: queuedBody(body),
        checkpoint: result.checkpoint,
      });
      return {
        success: true,
        queued: true,
        status: 'running',
        sessionId: session.id,
        runId: run.id,
        assistantMode,
      };
    }
    if (result.latestDraft?.surveyConfig) {
      const verificationId = `verify_${crypto.randomUUID()}`;
      await emit(createEvent('tool.call', {
        id: verificationId,
        name: 'survey_get_draft',
        args: {},
        verification: true,
      }));
      const verification = await verifySavedDraft({
        intended: result.latestDraft,
        readDraft: () => registry.execute('survey_get_draft', {}, {
          permission: 'ask',
          userId,
          projectId,
          assistantMode,
        }),
      });
      const verified = verification.draft;
      result.draftVerified = verification.ok === true;
      result.draftVerificationReason = verification.reason;
      await emit(createEvent('tool.result', {
        id: verificationId,
        name: 'survey_get_draft',
        ok: verification.ok,
        verification: true,
        summary: verification.ok
          ? 'Saved draft verified'
          : (verification.reason === 'unverified'
            ? 'Save submitted; verification did not complete'
            : 'Saved draft does not match the intended result'),
        result: {
          draftUpdatedAt: verified?.draftUpdatedAt || null,
          reason: verification.reason,
          verified: verification.ok === true,
          pageCount: result.latestDraft?.surveyConfig?.pages?.length || 0,
          questionCount: (result.latestDraft?.surveyConfig?.pages || [])
            .reduce((count, page) => count + (page.elements || []).length, 0),
          types: [...new Set((result.latestDraft?.surveyConfig?.pages || [])
            .flatMap((page) => (page.elements || []).map((element) => element.type))
            .filter(Boolean))],
          urls: verified?.urls || null,
        },
      }));
      if (verification.reason === 'mismatch' || (verification.reason !== 'unverified' && !verification.ok)) {
        throw Object.assign(new Error(
          'The saved draft could not be verified against the intended survey configuration.',
        ), {
          status: 409,
          code: 'DRAFT_VERIFICATION_FAILED',
          retryable: true,
        });
      }
      if (verification.ok) {
        result.latestDraft = {
          surveyConfig: verified?.surveyConfig || result.latestDraft.surveyConfig,
          draftUpdatedAt: verified?.draftUpdatedAt || result.latestDraft.draftUpdatedAt,
        };
      }
    }
    const succeededTools = new Set(result.successfulTools || []);
    const projectWriteDone = succeededTools.has('survey_update_project') || succeededTools.has(STUDY_SETTINGS_TOOL)
      || RECRUITMENT_TOOLS.some((name) => succeededTools.has(name)) || succeededTools.has(MEDIA_ORGANIZE_TOOL) || succeededTools.has(MEDIA_DELETE_TOOL) || succeededTools.has(RESTORE_VERSION_TOOL) || succeededTools.has(COPY_STUDY_TOOL);
    const publishDone = succeededTools.has('survey_publish');
    if (draftRequested && !result.latestDraft?.surveyConfig && !projectWriteDone && !publishDone) {
      const writeFailure = result.lastDraftWriteError
        ? String(redactSecrets(result.lastDraftWriteError)).slice(0, 500)
        : '';
      throw Object.assign(
        new Error(writeFailure
          ? `Survey save failed: ${writeFailure}`
          : 'The model did not call the survey save tool after three attempts. Please retry or choose a model with tool support.'),
        {
          status: 422,
          code: result.attemptedDraftWrite ? 'DRAFT_WRITE_FAILED' : 'DRAFT_NOT_CHANGED',
        },
      );
    }

    await finishRun(env, run.id, {
      status: 'completed',
      prompt_tokens: result.usage.prompt_tokens || 0,
      completion_tokens: result.usage.completion_tokens || 0,
      result: {
        assistantMode,
        intent: (assistantMode === 'review' ? 'review' : intent.goal) || modePolicy.responseIntent
          || (result.latestDraft?.surveyConfig ? 'adjust' : 'agent'),
        message: result.content || 'Done.',
        draftUpdatedAt: result.latestDraft?.draftUpdatedAt || null,
        draftMutated: Boolean(result.latestDraft?.surveyConfig),
        persisted: Boolean(result.latestDraft?.draftUpdatedAt),
        verified: result.draftVerified === true,
        verificationReason: result.draftVerificationReason || null,
        projectUpdated: projectWriteDone,
        published: publishDone,
        // "Generate analysis" or an analysis panel was run for the researcher (see its result for what was saved).
        resultsAnalysis: RESULTS_ANALYSIS_TOOLS.some((name) => succeededTools.has(name)),
        taskStatus: 'completed',
        ...(result.review ? { review: result.review } : {}),
      },
    });
    await emit(createEvent('run.status', {
      status: 'completed',
      taskStatus: 'completed',
      persisted: Boolean(result.latestDraft?.draftUpdatedAt),
      verified: result.draftVerified === true,
      verifyFailed: Boolean(result.latestDraft?.draftUpdatedAt) && result.draftVerified !== true,
      draftUpdatedAt: result.latestDraft?.draftUpdatedAt || null,
      draftMutated: Boolean(result.latestDraft?.surveyConfig),
    }));
    // After the end is logged (sequence numbers only grow): the live progress is no longer needed.
    await dropRunProgress(env, { sessionId: session.id, runId: run.id }).catch(() => null);

    const events = await listEvents(env, session.id);
    const latestDraft = result.latestDraft;
    await startNextQueued(env, { sessionId: session.id, fallbackUserId: userId, body, parentRunId: run.id, request, ctx });

    return {
      success: true,
      runtime: 'sp-agent-runtime/0.1',
      sessionId: session.id,
      runId: run.id,
      provider,
      model,
      reasoningEffort: effort,
      assistantMode,
      intent: modePolicy.responseIntent
        || (latestDraft?.surveyConfig ? 'adjust' : 'agent'),
      message: result.content || 'Done.',
      surveyConfig: latestDraft?.surveyConfig || null,
      draftUpdatedAt: latestDraft?.draftUpdatedAt || null,
      draftMutated: Boolean(latestDraft?.surveyConfig),
      persisted: Boolean(latestDraft?.draftUpdatedAt),
      verified: result.draftVerified === true,
      verificationReason: result.draftVerificationReason || null,
      usage: result.usage,
      events: events.slice(-40),
      messages: eventsToUiMessages(events),
    };
  } catch (error) {
    const terminalStatus = error.code === 'CANCELLED' ? 'cancelled' : 'failed';
    // The model provider refused because of the model ACCOUNT (no credit, wrong key, rate cap):
    // the chat says that in plain words and offers the way out (src/lib/modelAccountError.js).
    const account = terminalStatus === 'failed'
      ? modelAccountProblem(error, { provider: cred?.provider || provider, model, shared: binding?.source === 'subsidy' })
      : null;
    await finishRun(env, run.id, {
      status: terminalStatus,
      error_summary: `${account ? `[${account.code}${account.shared ? ' free model' : ' own key'}] ` : ''}${String(error.message || 'failed')}`.slice(0, 400),
    });
    await emit(createEvent('error', redactSecrets({
      message: error.message,
      code: account?.code || error.code,
      ...(account ? { modelAccount: account } : {}),
    })));
    await emit(createEvent('run.status', { status: terminalStatus }));
    // Messages other people queued behind this run still go on (the sender's own were dropped by Stop).
    if (!body?._prepareOnly) {
      await startNextQueued(env, { sessionId: session.id, fallbackUserId: userId, body, parentRunId: run.id, request, ctx }).catch(() => null);
    }
    throw error;
  }
}

/**
 * Start the next message that waited behind a run, as a run of the person who sent it: their
 * model and key, their name on the message. A message queued by someone with no model of their
 * own set is answered with the model the queue's payload names (theirs when they sent it).
 */
export async function startNextQueued(env, { sessionId, fallbackUserId, body = {}, parentRunId = null, request, ctx }, { start = startDesignerRun } = {}) {
  const afterRun = await claimAfterRunInput(env, sessionId).catch(() => []);
  const next = afterRun?.[0];
  if (!next?.content) return null;
  const payload = next.payload && typeof next.payload === 'object' ? next.payload : {};
  const senderId = next.user_id || fallbackUserId;
  const sameSender = senderId === fallbackUserId;
  const childMode = payload.assistantMode || body.assistantMode;
  try {
    return await start(env, senderId, {
      ...queuedBody({
        ...body,
        // Another person's message runs on the model they chose, not on the one before it.
        ...(sameSender ? {} : { provider: null, model: null, reasoningEffort: null, language: null }),
        ...(payload.provider && payload.model ? { provider: payload.provider, model: payload.model, reasoningEffort: payload.reasoningEffort || null } : {}),
        ...(payload.language ? { language: payload.language } : {}),
        assistantMode: childMode,
        projectId: payload.projectId || body.projectId,
        editorContext: payload.editorContext || (sameSender ? body.editorContext : null),
        author: payload.author || (sameSender ? body.author : null),
      }),
      sessionId,
      message: next.content,
      assistantMode: childMode,
      _parentRunId: parentRunId,
      _inboxId: next.id,
    }, request, ctx);
  } catch (error) {
    await markInboxFailed(env, next.id, error.message, payload);
    return null;
  }
}

/**
 * When a run is going on in the study's conversation (anyone's), a new message waits behind it
 * instead of starting a second run on the same study. Returns the queued item, or null to start now.
 */
export async function queueBehindActiveRun(env, userId, body, { access = projectAccess } = {}) {
  if (!body?.projectId || body?._parentRunId || body?._inboxId) return null;
  if (!await access(env, userId, body.projectId).catch(() => null)) return null;
  const session = body?.sessionId
    ? await getSession(env, userId, body.sessionId).catch(() => null)
    : await findActiveProjectSession(env, userId, body.projectId).catch(() => null);
  if (!session?.id || session.project_id !== body.projectId) return null;
  const runs = await listSessionRuns(env, userId, session.id, 5).catch(() => []);
  const active = activeRunOf(runs);
  if (!active) return null;
  const input = await enqueueSessionInput(env, {
    sessionId: session.id,
    userId,
    content: String(body.message || ''),
    kind: 'followup',
    target: 'after-run',
    payload: queuedPayload(body),
  });
  return { sessionId: session.id, input, behindRunId: active.id };
}

/** What a queued message keeps for when it runs: mode, study, editor state, model, language, sender. */
export function queuedPayload(body = {}) {
  const author = cleanAuthor(body.author);
  return {
    assistantMode: normalizeAssistantMode(body.assistantMode),
    projectId: body.projectId || null,
    parentRunId: body.parentRunId || null,
    editorContext: body.editorContext || null,
    ...(body.provider && body.model ? { provider: body.provider, model: body.model, reasoningEffort: body.reasoningEffort || body.reasoning_effort || null } : {}),
    ...(body.language ? { language: body.language } : {}),
    ...(author ? { author } : {}),
  };
}

function queuedBody(body = {}) {
  return {
    message: String(body.message || ''),
    projectId: body.projectId || null,
    provider: body.provider || null,
    model: body.model || null,
    reasoningEffort: body.reasoningEffort || body.reasoning_effort || null,
    assistantMode: body.assistantMode || 'agent',
    permission: body.permission || null,
    temperature: body.temperature,
    max_tokens: body.max_tokens,
    researchContext: body.researchContext || {},
    editorContext: body.editorContext || null,
    ...(body.review ? { review: body.review } : {}),
    ...(body.language ? { language: body.language } : {}),
    ...(cleanAuthor(body.author) ? { author: cleanAuthor(body.author) } : {}),
  };
}

/**
 * Whether this message gets the platform's own opening question (see runDesignerChat): SP-Scheme
 * mode, nothing to build from in the message, and a study with no page, no question and no file.
 * The cheap test on the words comes first, so an ordinary message costs no extra read.
 */
export async function answeredWithoutModel(env, userId, body, { loadInfo = loadStudyInfo } = {}) {
  if (normalizeAssistantMode(body?.assistantMode) !== 'spscheme') return false;
  if (!body?.projectId || body?._parentRunId || body?._inboxId) return false;
  if (!isContentFreeRequest(String(body?.message || '').trim())) return false;
  const info = await loadInfo(env, { accessToken: body?.accessToken || null, userId, projectId: body.projectId });
  return info?.blank === true;
}

export async function startDesignerRun(env, userId, body, request, ctx, options = {}) {
  await expireStaleAiRuns(env, { userId }).catch(() => null);
  // Someone on the study (this person or another) has a run going: this message waits its turn.
  const waiting = await (options.queueBehind || queueBehindActiveRun)(env, userId, body).catch(() => null);
  if (waiting) {
    return {
      success: true,
      queued: true,
      queuedBehind: true,
      status: 'queued',
      sessionId: waiting.sessionId,
      inboxId: waiting.input?.id || null,
      behindRunId: waiting.behindRunId,
    };
  }
  const prepared = await runDesignerChat(env, userId, {
    ...queuedBody(body),
    sessionId: body?.sessionId || null,
    accessToken: body?.accessToken,
    _prepareOnly: true,
    _parentRunId: body?._parentRunId || null,
    _inboxId: body?._inboxId || null,
  }, request, ctx);
  const job = {
    kind: 'designer',
    userId,
    sessionId: prepared.sessionId,
    runId: prepared.runId,
    body: queuedBody(body),
  };
  // A message that gives nothing to build from, on a blank study, is answered by the platform itself
  // (one question, three starts to press). No model is called, so it does not wait in the run queue
  // (measured 2026-12-17: 5 s there when the queue is idle, 19 s behind other runs): it is answered
  // within this request. Should that fail, the run goes to the queue like any other.
  if (await answeredWithoutModel(env, userId, body).catch(() => false)) {
    job.claimedBy = `direct:${prepared.runId}`;
    try {
      const direct = options.executeRun || executeQueuedDesignerRun;
      await direct(env, job, ctx);
      return { ...prepared, dispatch: 'direct', claimedBy: job.claimedBy };
    } catch {
      // Falls through to the queue, which skips a run that already ended.
    }
  }
  try {
    const dispatched = await (options.dispatch || dispatchAgentRun)(env, ctx, job);
    return { ...prepared, ...dispatched };
  } catch (error) {
    await finishRun(env, prepared.runId, {
      status: 'failed',
      error_summary: 'Agent run dispatch failed.',
    }).catch(() => null);
    await appendEvent(env, {
      sessionId: prepared.sessionId,
      runId: prepared.runId,
      type: 'error',
      payload: redactSecrets({
        code: 'AGENT_DISPATCH_FAILED',
        message: error.message,
      }),
    }).catch(() => null);
    throw Object.assign(new Error('The Agent run could not be queued. Please retry.'), {
      status: 503,
      code: 'AGENT_DISPATCH_FAILED',
    });
  }
}

export async function executeQueuedDesignerRun(env, job, ctx) {
  if (!job?.userId || !job?.runId || !job?.sessionId) {
    throw Object.assign(new Error('Malformed queued Agent run.'), {
      code: 'INVALID_QUEUED_RUN',
      retryable: false,
    });
  }
  const authoritative = await getRunStatus(env, job.runId);
  if (!authoritative) {
    throw Object.assign(new Error('Queued Agent run was not found.'), {
      code: 'RUN_NOT_FOUND',
      retryable: false,
    });
  }
  if (TERMINAL_RUN_STATUSES.has(authoritative.status)) {
    return {
      success: true,
      skipped: true,
      reason: 'terminal',
      sessionId: job.sessionId,
      runId: job.runId,
    };
  }
  await expireStaleAiRuns(env, { userId: job.userId }).catch(() => null);
  const claimed = await claimRun(env, job.runId, job.claimedBy || `queue:${job.runId}`);
  if (!claimed) {
    return {
      success: true,
      skipped: true,
      reason: 'not-claimable',
      sessionId: job.sessionId,
      runId: job.runId,
    };
  }
  // The stored checkpoint, with the researcher's go-ahead when this job follows a "yes".
  const checkpoint = checkpointForJob(claimed.checkpoint, job.checkpoint);
  const request = new Request(`${env.APP_URL || 'https://sp-survey.org'}/api/agent/chat`, {
    method: 'POST',
  });
  try {
    return await runDesignerChat(env, job.userId, {
      ...queuedBody(job.body),
      sessionId: job.sessionId,
      _runId: job.runId,
      _sessionPrepared: true,
      _checkpoint: checkpoint,
      _claimedBy: job.claimedBy || claimed.claimed_by || `queue:${job.runId}`,
    }, request, ctx);
  } catch (error) {
    // A part that fails before the run's own error handling is reached (a stored request with no
    // message, a session that is gone) used to leave the run "running" with no word: the chat
    // waited for ever. The failure is recorded here when the run has not recorded its end itself.
    await recordUnhandledFailure(env, job, error).catch(() => null);
    // Provider retries and self-repair happen inside the durable loop. Once it
    // records a terminal failure, Queue-level replay would duplicate events.
    error.retryable = false;
    throw error;
  }
}

async function recordUnhandledFailure(env, job, error) {
  const now = await getRunStatus(env, job.runId);
  if (!now || TERMINAL_RUN_STATUSES.has(now.status)) return;
  const status = error?.code === 'CANCELLED' ? 'cancelled' : 'failed';
  await finishRun(env, job.runId, {
    status,
    error_summary: String(error?.message || 'failed').slice(0, 400),
  });
  if (status === 'failed') {
    await appendEvent(env, {
      sessionId: job.sessionId,
      runId: job.runId,
      type: 'error',
      payload: redactSecrets({ message: String(error?.message || 'failed'), code: error?.code || null }),
    });
  }
  await appendEvent(env, { sessionId: job.sessionId, runId: job.runId, type: 'run.status', payload: { status } });
}
