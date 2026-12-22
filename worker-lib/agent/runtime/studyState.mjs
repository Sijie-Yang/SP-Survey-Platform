/**
 * What the study holds right now, as plain text for the Assistant: the
 * survey (one SP-Scheme page or classic questions), whether it is published,
 * how images are drawn, and the media library (folders, file names, counts).
 *
 * The platform reads it from the project at the start of every message, so
 * the Assistant knows the study and its media library at any time without
 * calling a tool and without asking the researcher to list anything.
 *
 * studyStateText is pure; loadStudyState reads the project.
 */

import { cleanCode, normalizeRecruitment, recruitmentMissing } from '../../../src/lib/recruitment.js';
import { validatePublicSlug } from '../../../src/lib/publicSlug.js';
import { describeRecruitment } from '../recruitmentActions.mjs';
import { flatElements } from '../../../src/lib/spSiteCore.js';
import {
  mediaLibraryBrief,
  mediaLibraryLines,
  pageMediaGaps,
  sampleLibraryLine,
  unusedLibraryFiles,
} from '../../../src/lib/spSchemeMediaBrief.js';
import { imageDrawPlan, imageDrawPlanLines, imageUseSignature } from '../../../src/lib/imageDrawPlan.js';
import { defaultMethodForQuestion } from '../../../src/lib/analysisMethods.js';
import { loadOwned } from '../projectLifecycle.mjs';
import { loadSampleLibrary } from '../sampleLibrary.mjs';

const MAX_QUESTIONS = 60;
const DISPLAY_ONLY = new Set(['html', 'expression', 'image']);

const clip = (text, max) => {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};

// What the Results tab shows for a question by itself (src/lib/analysisMethods.js), in plain words.
const RESULTS_WORDS = {
  scalar_distribution: 'mean, SD and a histogram (per image when it shows images)',
  slider_dimensions: 'mean and SD per dimension (per image when it shows images)',
  choice_frequency: 'counts and shares of each option',
  matrix_rows: 'counts per row',
  ranking_borda: 'mean rank and Borda score per item',
  trueskill_pairwise: 'a TrueSkill ranking of the images, with wins and losses',
  trueskill_forced_choice: 'a TrueSkill ranking of the images, with wins and losses',
  trueskill_maxdiff: 'a TrueSkill ranking with best/worst counts',
  allocation_budget: 'mean share of points per item',
  annotation_overlay: 'the marks drawn over each image',
  video_timeline: 'a timeline of the answers along the video',
  custom_record: 'only the number of answers (the page records it in its own format); statistics come from an AI analysis: the researcher presses "生成分析" on this question in Results, or asks you to make it (survey_generate_question_analysis, when you have that tool)',
  text_inventory: 'the list of answers',
};

/** What the Results tab computes for this question without anyone asking. */
export function resultsWordsFor(element) {
  try {
    return RESULTS_WORDS[defaultMethodForQuestion(element)?.id] || '';
  } catch {
    return '';
  }
}

function titleOf(element) {
  const title = element?.title;
  if (typeof title === 'string') return title;
  if (title && typeof title === 'object') return String(title.default || title.en || title.zh || Object.values(title)[0] || '');
  return '';
}

/**
 * @param {object} row the project row (name, survey_config_draft, survey_config, preloaded_images, published_version, …)
 * @param {{ samples?: object[] }} [extra] samples = the platform's sample pictures (told while the study's library is empty)
 * @returns {string} '' when there is no project
 */
export function studyStateText(row, { samples = null } = {}) {
  if (!row || typeof row !== 'object') return '';
  const config = row.survey_config_draft ?? row.survey_config ?? {};
  const pool = Array.isArray(row.preloaded_images) ? row.preloaded_images : [];
  const prefix = row.user_id && row.id ? `${row.user_id}/${row.id}/` : null;
  const html = typeof config?.spSite?.html === 'string' ? config.spSite.html : '';
  const lines = [];

  lines.push(`Study: "${clip(row.name || config.title || 'Untitled', 120)}".`);

  const questions = flatElements(config.pages)
    .map(({ element }) => element)
    .filter((element) => element?.name && !DISPLAY_ONLY.has(element.type));
  const pageCount = Array.isArray(config.pages) ? config.pages.length : 0;
  if (html) {
    lines.push(questions.length
      ? `Survey: one SP-Scheme page (the page holds every screen) that records ${questions.length} question(s).`
      : 'Survey: one uploaded web page that declares no questions (imported as it is).');
  } else if (questions.length) {
    lines.push(`Survey: built question by question (classic), ${pageCount} page(s), ${questions.length} question(s).`);
  } else {
    lines.push('Survey: empty, nothing has been made yet.');
  }
  if (questions.length) {
    lines.push('Questions (name, type, title → what the Results tab shows for it by itself):');
    questions.slice(0, MAX_QUESTIONS).forEach((element) => {
      const title = clip(titleOf(element), 70);
      const results = resultsWordsFor(element);
      lines.push(`- ${element.name} (${element.type})${title && title !== element.name ? ` "${title}"` : ''}${results ? ` → ${results}` : ''}`);
    });
    if (questions.length > MAX_QUESTIONS) lines.push(`- … and ${questions.length - MAX_QUESTIONS} more`);
  }

  const version = Number(row.published_version) || 0;
  if (version > 0) {
    const changed = row.draft_updated_at && row.published_at && new Date(row.draft_updated_at) > new Date(row.published_at);
    lines.push(`Published: version ${version}. Participants get that version${changed ? '; the draft was changed after it, and participants see the change only after publishing again' : ''}.`);
  } else {
    // Until the first publish the link shows the latest saved survey (Studio says the same next to the link).
    lines.push('Published: not yet. The participant link already works and shows the latest saved survey, so every saved change is seen at once. Publishing makes a fixed version: from then on participants get that version, and later changes reach them only after publishing again.');
  }
  // The study's other settings (the Settings window; survey_update_settings changes them).
  const description = clip(row.description, 300);
  if (description) lines.push(`Description (the researcher's own note, only they see it): ${description}`);
  const limit = Number(config?.responseQuota);
  lines.push(Number.isFinite(limit) && limit >= 1
    ? `Response limit: ${Math.floor(limit)} (the survey closes by itself once that many responses are in).`
    : 'Response limit: none.');

  const brief = mediaLibraryBrief(pool, prefix);
  if (brief.total) {
    lines.push(`Media library: ${brief.total} file(s).`);
    lines.push(...mediaLibraryLines(brief));
  } else {
    lines.push('Media library: EMPTY. This study has no files of its own; the researcher has uploaded nothing yet.');
    const sample = sampleLibraryLine(samples);
    if (sample) lines.push(`- ${sample}`);
  }
  const emptyLibrary = !brief.total;

  const plan = imageDrawPlan(config, pool, prefix);
  if (plan.usesImages) {
    const note = clip(config?.spSite?.imageNote, 1200);
    lines.push('How images are drawn:');
    if (note) lines.push(`- Note written with the page: ${note}`);
    imageDrawPlanLines(plan).forEach((line) => lines.push(`- ${line}`));
    const signature = imageUseSignature(plan, { note: String(config?.spSite?.imageNote || '').trim(), siteId: config?.spSite?.id });
    lines.push(config?.imageUseConfirmed?.signature === signature
      ? '- The researcher has confirmed this.'
      : '- The researcher has not confirmed this yet (the "How images are drawn" box on the study page).');
  } else if (questions.length || html) {
    lines.push('How images are drawn: the survey uses no images from the media library.');
  }
  if (plan.usesImages && emptyLibrary) {
    const into = [...new Set([...plan.page.folders.map((f) => f.folder), ...plan.questions.flatMap((q) => q.folders)])];
    lines.push(`Before the survey can be published the researcher has to upload images${into.length ? ` into ${into.map((f) => `folder "${f}"`).join(', ')}` : ''}${plan.need > 0 ? ` (one participant needs ${plan.need} different images in one question)` : ''}. When they ask what to do next, or what to upload, say this, with the names the page looks for from the note above when there are any; their own file names are fine too (after uploading, the page is fitted to them).`);
    const examples = Array.isArray(config?.spSite?.exampleFiles) ? config.spSite.exampleFiles.slice(0, 12) : [];
    if (examples.length) lines.push(`File names the page looks for now (the preview shows sample pictures under these names; the researcher may use other names and have the page fitted): ${examples.join(', ')}.`);
  }

  if (html && brief.total) {
    pageMediaGaps(html, pool, prefix).forEach((gap) => lines.push(`Does not fit: ${gap.message}`));
    const unused = unusedLibraryFiles(config?.spSite?.unusedMedia, pool, prefix);
    if (unused.length) {
      lines.push(`Files the page will not show (their names do not fit the way the page finds its images): ${unused.slice(0, 40).join(', ')}${unused.length > 40 ? ', …' : ''}.`);
    }
  }

  // Asked for, never guessed: a code here is shown to every participant who finishes.
  const fixedCode = cleanCode(config?.completionCode);
  lines.push(fixedCode
    ? `Completion code: on, the researcher set one fixed code for everyone who finishes, ${fixedCode}.`
    : config?.completionCodeOn === true
      ? 'Completion code: on, no fixed code, so each participant gets a random code of their own on the thank-you page.'
      : 'Completion code: off, so the thank-you page shows no code (the researcher can turn it on in Settings, or ask you).');

  // The "Recruitment and short link" window (survey_set_recruitment, survey_set_short_link change them).
  const recruitment = normalizeRecruitment(config);
  if (recruitment) {
    const missing = recruitmentMissing(recruitment);
    lines.push(`Recruitment platform: ${describeRecruitment(recruitment)}.${missing.length ? ' Not complete yet, so participants are not sent back to the platform.' : ''}`);
  } else {
    lines.push('Recruitment platform: none set.');
  }
  const slug = validatePublicSlug(row.public_slug || '');
  lines.push(slug.ok && slug.slug
    ? `Short link: /s/${slug.slug} (the long link works too).`
    : 'Short link: none (the study has its long link only).');

  return [
    'Study state right now (read by the platform from the study when this message arrived; it is newer than anything said earlier in this conversation):',
    ...lines,
    'Use this to answer what the study and its media library hold. Never ask the researcher to list their files or questions, and never say you cannot see the media library.',
    PLATFORM_FACTS,
  ].join('\n');
}

/**
 * What the platform does around the page, so answers about it are right
 * (a model left to guess said the platform does not analyse comparisons).
 */
export const PLATFORM_FACTS = [
  'Platform facts (answer questions about the platform from these, never from guesses):',
  '- Results tab: per question, the statistics listed above, computed by the platform itself as responses come in; it can show one version or several together; "生成分析" (AI analysis) on a question whose record is the page\'s own format, and "分析面板" (analysis panel) to look at several picked questions together, for example one compared by another.',
  '- Export: the Results tab downloads the responses (CSV and JSON in a ZIP, with a README that explains every column), and a dataset package for sharing.',
  '- Preview and test fills: the study page has a preview, which records nothing. A test fill is a response made through the link on the platform\'s sample images, which happens only when the survey shows images AND its media library was still empty: it is never counted as a response or downloaded, but while there are no responses the Results tab shows the test fills as a preview of the whole analysis (question cards, AI analyses, analysis panels, eye-tracking attention maps), and the results tools read them too and say so. So a study with a test fill is not "no submissions": say it has a test fill and that its analysis is on the Results page now (eye-tracking points included), even if earlier in this chat you said otherwise; never tell the researcher to upload images before they can see the analysis. A results tool may return "recorded": what the page recorded along the way besides the answers (eye-tracking points per picture, list items, files). A picture drawn from those (an attention map, a route) is made in the researcher\'s browser by an analysis panel and is never in a tool result: say whether it can be seen from the counts in "recorded", never from the absence of a picture in the tables. A survey that uses no images has no test fills: every response through its link counts, empty media library or not. Whether the survey uses images is stated above ("How images are drawn"); never call a response a test fill from a guess.',
  '- The end of a survey: when the page calls SPSite.complete() and the answers are saved, the platform puts its own thank-you page in place of the survey page, with the completion code on it when codes are turned on (stored with the response and shown in Results and in the export). The page\'s own last words ("Submitting…") are on screen only for a moment. The preview submits nothing and shows that thank-you page too.',
  '- Publishing: once a study is published, the participant link shows the published version, and changes after publishing reach participants only after publishing again. The researcher publishes with the Publish button on the study page, or asks you to (survey_publish, when you have that tool).',
  '- Recruitment and short link: the study page has a "Recruitment and short link" window (the icon next to the participant link). It sets the recruitment platform (Prolific, CloudResearch Connect or another panel): a participant who arrives from the platform with their ID is sent back there once the answers are saved (Prolific with its completion code, the others through a return link), and each platform ID can submit once. It also gives the study a short link (/s/name); the long link keeps working. You can set both for the researcher (survey_set_recruitment, survey_set_short_link, when you have those tools).',
  '- Image library: the study page has an "Image library" tab, where the researcher uploads files, makes folders, moves files between folders and deletes files. Folders and moves you can do for them (survey_organize_media, when you have that tool), and deleting files too (survey_delete_media: they are shown the list and confirm first; a deleted file cannot be brought back); uploading they do there themselves. A file that is moved keeps its link, and the answers already collected about it stay valid.',
  '- Version history: every time a study is published, that version is kept (the study page\'s "…" menu → "Versions"). An earlier version can be restored there: it is published again as a new version, participants get it at once, and it replaces the draft and the image library\'s list; responses and the other versions stay. You can do it for the researcher (survey_restore_version, when you have that tool: they are shown the version and confirm first). Only published versions are kept; a draft that was never published is not.',
  '- A copy of a study: a new study with the same survey, settings and images, not published and with no responses; responses, published versions and the short link stay with the original. You can make it for the researcher (survey_copy_study, when you have that tool); the copy then shows in their list of studies.',
  '- Downloading the data: the study page\'s "Results" tab has a "Download data" button. It gives one ZIP with a table of the responses (one row per participant) and the raw records; test fills on the platform\'s sample images are never in it. You can put the same button with your reply (survey_download_data, when you have that tool).',
  '- Participants answer on the page: choices, ratings, sliders, clicks on images, text. For a task over several steps or visits (a field task, a booking, a diary) the page can also take photos with the phone\'s camera and keep them on the platform, read the phone\'s position and record a route (GPS), keep each participant\'s progress with a personal link to go on later on any phone, and keep a table every participant shares (one device or time slot per person, decided by the platform). So never tell the researcher a page cannot take photos or record GPS, and never replace such a step with a checkbox: pass the step on to the page writer as it is. Results shows who is part-way and who has finished, their photos, routes and places held (a place can be freed there), and an analysis panel can draw routes on a map or show the photos. You can read the same progress with survey_task_progress, when you have that tool.',
  '- Lab devices (eye tracker, EEG, heart rate, a VR headset with its own software): the platform does not control or read the device. The device records on its own computer; the page asks for the participant number used in the device software, flashes a sync square with a beep at the start, keeps a time mark each time a stimulus appears or goes (list "marks", to about one screen frame), and can take the device\'s exported file at the end (up to 50 MB). Results shows the marks and files with each participant, and the data download has progress/marks.csv to line the device data up with what was shown. So never tell the researcher such a study is impossible, and never say the platform records eye movements or EEG itself.',
  '- Webcam eye tracking (no lab device): a page can use the participant\'s own computer camera to estimate where on each image they look (SPSite.gaze). The platform shows its own camera set-up (9 dots, then 4 to check the accuracy), keeps no video, and saves points as shares of each image (list "gaze"); an analysis panel can draw them on the pictures. Accuracy is about a fist\'s width on the screen, phones are not suited. Results shows the points with each participant; the download has progress/gaze.csv.',
  '- 360° panoramas and VR headsets: a page can ask the platform to show a 360° picture full screen (SPSite.vr.show): drag on a computer, turn the phone on a phone, "Enter VR" in a headset browser with WebXR (Quest Browser and others). The platform keeps where the participant looked (list "view", shares of the panorama) so an analysis panel can draw it on the picture; the download has progress/view.csv. No app to install; a headset with its own software is a lab device instead.',
].join('\n');

/** The study state of a project, '' when there is none or it cannot be read (the run goes on without it). */
export async function loadStudyState(env, options = {}) {
  return (await loadStudyInfo(env, options)).text;
}

/**
 * The study state text, and whether the study has a page yet (null when it
 * could not be read). A study with no page is a new one: anything the
 * researcher writes there is a request for the first version.
 */
export async function loadStudyInfo(env, { accessToken = null, userId = null, projectId = null, load = loadOwned, loadSamples = loadSampleLibrary } = {}) {
  if (!projectId) return { text: '', hasPage: null };
  try {
    const row = await load(env, accessToken
      ? { accessToken, userId, projectId }
      : { serviceRole: true, userId, projectId });
    const empty = !(Array.isArray(row?.preloaded_images) && row.preloaded_images.length);
    const config = row?.survey_config_draft ?? row?.survey_config ?? {};
    return {
      text: studyStateText(row, { samples: empty ? await loadSamples(env) : null }),
      hasPage: Boolean(config?.spSite?.html),
      // The page as saved, for the code the platform hands over itself (a walk-through's request to check).
      html: typeof config?.spSite?.html === 'string' ? config.spSite.html : '',
      // Nothing to go on yet: no page, no question, no file in the media library.
      blank: !config?.spSite?.html && empty && !flatElements(config?.pages).length,
    };
  } catch {
    return { text: '', hasPage: null };
  }
}
