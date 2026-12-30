/**
 * Writes or changes an SP-Scheme page for the in-browser Assistant's
 * SP-Scheme mode (tool sp_scheme_write_page).
 *
 * The model only writes text. Whether the page is usable is decided by the
 * same deterministic check Studio runs on a dropped file
 * (src/lib/spSchemeImport.js); when that check finds problems, the problems
 * go back to the model for a fixed number of repair rounds, and the best page
 * is returned with whatever problems remain. The tool saves it only when it
 * passes.
 *
 * When the study's media library is passed in, the model is told what it
 * holds (folders, file names, counts) and writes the page for it. A page that
 * still asks for a folder or a file the library lacks gets one more round to
 * fit; what remains comes back as mediaNotes and does not block saving (the
 * researcher may upload those files later).
 *
 * Two more things are asked of a page that passes, once each: to continue
 * after a refresh (a page that never reads the recorded answers), and, when
 * the page finds its images itself, which library files it will never show
 * (returned as unusedMedia and written into the page's survey JSON, so the
 * researcher is told).
 *
 * A page over EDIT_MODE_CHARS is not written again: its data is set aside and
 * the model answers with SEARCH/REPLACE blocks the platform applies
 * (spSchemeLargePage.mjs). Everything after that (check, repair rounds, image
 * facts) runs on the whole page, as for any other page.
 *
 * The same blocks are used, whatever the page's size, when the researcher
 * pointed at what to change in the preview (`pointed`, pointedTargets.mjs):
 * the change is at a place the platform has already found, and everything
 * outside the blocks stays as it is, character for character.
 */

import { walkBrief, walkDoubt, walkOnce, walkOutcome, walkProblem } from './pageWalkReport.mjs';
import { strToU8 } from 'fflate';
import { buildSpSchemeText, collapsePreviewShim, normalizeExampleFiles, normalizeUnusedMedia, readSpSchemeUpload, withPreviewShim } from '../../src/lib/spScheme.js';
import { prepareSpSchemeUpload, summarizeSpSchemeImport } from '../../src/lib/spSchemeImport.js';
import { mediaLibraryBrief, mediaLibraryFiles, mediaLibraryText, pageMediaGaps } from '../../src/lib/spSchemeMediaBrief.js';
import { imageDrawPlan, imageDrawPlanLines } from '../../src/lib/imageDrawPlan.js';
import { scriptSyntaxProblems, unclosedScript } from './pageScriptSyntax.mjs';
import { undefinedNameProblems } from './pageUndefinedNames.mjs';
import { flowProblems } from './pageFlowCheck.mjs';
import { pictureProblems } from './pagePictureCheck.mjs';
import { kindProblems } from './pageKindCheck.mjs';
import { listAnswerProblems } from './pageListAnswerCheck.mjs';
import { assignProblems } from './pageAssignCheck.mjs';
import { mediaTypeProblems } from './pageMediaTypeCheck.mjs';
import { rankingAnswerProblems } from './pageRankingAnswerCheck.mjs';
import { applyEditBlocks, heldDataText, holdPageData, parseEditBlocks, restorePageData } from './spSchemeLargePage.mjs';
import { cleanPointed, pointedText } from './pointedTargets.mjs';
import { extractEmbeddedScheme, pagePicksFilesByName, pageReadsAnswers, SITE_RESUME_WARNING } from '../../src/lib/spSiteCore.js';

export const MAX_REQUEST_CHARS = 20000;
export const MAX_CURRENT_HTML_CHARS = 200000;
/** A page longer than this is changed with SEARCH/REPLACE blocks instead of being written again. */
export const EDIT_MODE_CHARS = 80000;
export const MAX_REPAIR_ROUNDS = 2;
/** Extra rounds, outside the repair budget, for block answers that were cut off before they ended. */
export const MAX_CONTINUE_ROUNDS = 4;
const MAX_REPLY_CHARS = 1200;
const MAX_OUTPUT_TOKENS = 32000;
const SUPERSEDED_PENALTY = 50;

export const BUILT_IN_RULES = `

## How to answer here

You write the study page for SP-Survey's built-in Assistant. The request below comes from a researcher who cannot see code.
- First one or two short sentences, in the researcher's language, saying what you made or changed; then one \`\`\`html block holding the whole index.html. Nothing after the block.
- The page must work on its own: no external scripts, stylesheets, fonts or CDNs; plain HTML, CSS and JavaScript inline.
- Do not hard-code image URLs. Declare the media folders the study needs. When the message lists the study's media library, fit the page to what it holds; otherwise the researcher uploads the images afterwards.
- Follow what the researcher asks about images. When images belong together (before/after, the same place in two conditions, any fixed pair or set), the platform's own draw (imageCount / trialCount) does not keep them together: read the folder with SPSite.getMedia and pair the files by name in the page; you may still pick pairs at random and shuffle their order when asked.
- A plain choice between images (which of two looks safer, which of four you like best), where any images of the folder may meet, is the platform's own draw, never "custom": declare "imagepicker" with "imageCount" (2 for a pair) and "trialCount" (the number of rounds), show the images the platform drew for each round (SPSite.getQuestion(name).trials[i].media) and record image_0 / image_1 … with { trial: i }. Results then ranks every image (TrueSkill) by itself, and any file names do. That draw is already random, puts the images of a round in random order (random sides) and shows no image twice within one question: "drawn at random", "random pairs", "random left and right", "no repeats" in a request are exactly what "imagepicker" does, never a reason for "custom" or SPSite.getMedia. Let the page pair or pick files itself (SPSite.getMedia, "custom") only when the researcher says which images belong together or names the files.
- Unless the researcher says exactly which file is shown where, images are drawn at random (the default settings of a media question). Never write "imageSelectionMode": "huggingface_manual". When the researcher does name the files, read the folder with SPSite.getMedia and pick those files by name in the page. Only files the media library holds can be fixed: when a named file is not in the library (or the library is empty), say so in your first sentences and in the imageNote, and that it shows only after it is uploaded under exactly that name.
- Every screen must have a way forward: once it is answered, its button shows the next screen; a task that repeats (several pictures, several rounds) runs a fixed number of rounds and then goes on. The last screen calls SPSite.complete(). Before you answer, go through your page as a participant, button by button, from the first screen to SPSite.complete(): no button may leave them on the same screen for ever. The platform presses through the page the same way and reports a page that cannot be finished.
- A task whose length depends on the answers (an up-and-down staircase, "again until right", an adaptive test) has a fixed maximum number of steps and also ends when its value reaches the end of its range: a participant who gives the same answer every time must still reach the end.
- What a later screen takes from an earlier one (a picture the participant chose, stickers or marks they placed, a route, a list of picks) is read back from exactly the fields it was stored in, and is shown again where the participant is asked about it: a rating of "the street after your changes" shows the street with the changes on it. When a file cannot be found, show its name as text, never an empty picture.
- One press, one answer: switch a button off (disabled = true) the moment it is pressed when it records an answer or goes to the next screen, as the example page does, and switch it on again only when the platform refuses the answer (r.ok is false). A participant who double-clicks must never record twice or jump over a screen, also when the next screen comes a moment later (after a notice or a setTimeout).
- The end belongs to the platform: when SPSite.complete() succeeds, it puts its own thank-you page in place of yours and shows a completion code there when the researcher turned codes on (each participant's own, or the one fixed code the researcher set for the study). So your last screen needs no code. Never print a completion, payment or finish code in the page, never add a question that asks participants to type one, and never make one up. When the request asks for a completion code, change nothing in the page for it and say in your first sentences that the code is a setting of the study (Settings, \"Show a completion code\"; in Chinese 设置 →「显示完成码」), shown by the platform after the answers are saved.
- A participant may refresh the page: read ctx.answers in SPSite.onReady and continue at the first screen that has no answer yet, as the example page does. Never start at the welcome screen again when answers are recorded.
- An earlier answer read back from ctx.answers is text for a choice ("2", not 2), also right after SPSite.answer: when a later screen depends on it, compare as text (String(v) === '2'), or keep your own copy of what the participant picked.
- In a task that repeats, each SPSite.answer call holds that round only (its choice, rating, time), never the list of rounds so far. Decide a participant's files and rounds once and keep them: drawing a screen again (language switch, back, refresh) shows the same files in the same places.
- What the researcher wants in the data is a declared question answered with SPSite.answer: the group a participant was put in (its own question, answered once), the language used, an attention check; a reverse-worded statement says so in its question "name" (ending in _r). Never write in your reply that something is recorded or marked unless the page does it. When you place or count something differently from the request (a check at another point, fewer rounds), say so in your first sentences.
- A spot the participant clicks or marks on a picture is recorded as { x, y } = its share of the picture's width and height as shown (0 to 1 from the top left: (event.clientX - rect.left) / rect.width), with the file name in shown. Never pixels.
- Never show a participant a placeholder picture. When a folder has no file the page can use, show one plain sentence that the survey is not ready yet.
- Always write "imageNote" in the survey JSON when the study shows images: what the page really does, in the researcher's language. Say it for every question that shows images: drawn at random (how many each round, how many rounds, from which folder, whether an image can come twice) or fixed (which files). The researcher confirms it on the study page.
- While the media library is empty (or the folder the page reads holds no files yet), the researcher has to upload after you. End the "imageNote" with what to upload: the folder by its name, at least how many files, and, when the page pairs or picks files by name, the names it looks for now with one example (for instance street01_before.jpg and street01_after.jpg). Offer it as one way, not a demand: say the researcher may also upload files under their own names and ask you to fit the page to them. When the researcher already described their files or names, write the page for those.
- SP-Survey is a platform for visual perception studies: images come first. When you write a new study and its topic is a place, an environment or anything a picture can show (streets, districts, parks, buildings, interiors, landscapes, products), build its main tasks around images the participants look at and answer about (rating, choosing between images, ranking, marking spots), with the platform's own media questions; recall, background and open questions may follow, kept short. Write a text-only questionnaire only when the researcher asks for one (no images, a plain questionnaire) or the topic cannot be shown in pictures. An empty media library is no reason for a text-only study: follow the rules for an empty library, and say in your first sentences that the study shows images and that the researcher uploads their own photos.
- Write what participants read in the language the researcher writes in, unless they ask for another language.
- Keep it simple and tidy: a clear welcome with consent, the tasks, and a short end. Works on phones.
- Look. Unless the researcher asks for another look, every page follows this design; the example page shows it for a pair of images and for sliders, and the other kinds of screens follow the same rules:
  - Colours are CSS variables on :root, and the page uses only them: --bg #f6f5f2; --card #fff; --ink #1f2224; --muted #5c6268; --line #dedbd6; --accent. Choose ONE accent that suits the topic: streets and city #24578f, parks, nature and greenery #2f6b5a, heritage, interiors and other warm topics #8a5a2b, night, safety and risk #7a3b3b. Light background, dark text.
  - Layout: main max-width 980px on screens with images, 720px on text-only screens; padding 20px 16px 40px. A task screen, top to bottom: a small muted counter ("Pair 3 of 20"), a thin 6px progress bar in the accent colour, the question as h1 (1.4rem), the images, the answer controls, one primary button.
  - Images are the main thing: as large as the screen allows. Two images: grid 1fr 1fr, gap 12px, stacked under 640px. Every image sits in a frame with a fixed aspect-ratio (3 / 2), object-fit cover, border-radius 10px, background #ddd. An image the participant clicks is a button with a 3px transparent border that turns accent on hover and when chosen, and a small dark A / B badge in its top-left corner. Several images to choose from: a grid of 3 or 4 columns (2 on phones); a chosen image keeps the accent border and gets a tick badge. One image alone: width 100%, max-height 56vh, object-fit contain.
  - Explanations and forms sit in cards: background var(--card), border 1px solid var(--line), border-radius 12px, padding 18px, margin-top 14px.
  - Every radio or checkbox choice is a full-width row: a label with display flex, gap 10px, padding 9px 12px, border 1px solid var(--line), border-radius 10px, margin-top 6px, background #fff; the chosen row gets the accent border. Never a bare checkbox floating in a sentence. Inputs use accent-color: var(--accent).
  - A scale of 1 to 5 or 1 to 7 is a row of equal buttons (grid, gap 6px, border-radius 8px), the chosen one filled with the accent and white text, the two end labels below in muted .85rem. Sliders are full width, with the value next to the label.
  - Buttons: primary = accent fill, white text, border-radius 10px, padding 12px 22px, font-weight 600, opacity .45 when disabled. Secondary = white with an accent border.
  - Type: font 16px/1.5 system-ui; explanations in var(--muted); nothing under 13px; headings line-height 1.25.
  - Welcome screen: the title as h1, two or three short sentences (what to do, how long it takes, no right or wrong answers), then the consent row and the start button in one card. No thank-you screen of your own: after the submit the platform shows its completion page (thanks and completion code, in the participant's language), and a page that adds one gives participants two last pages.
  - The look never changes what is recorded: questions, types, scales and SPSite calls stay as the other rules say.
- Declare every answer with the platform's own question types so Results can chart it: a rating scale is "rating" with "rateMin" and "rateMax" (never "min"/"max") and the two end labels in "minRateDescription"/"maxRateDescription"; several scales about the same picture are one question per scale (same trialCount, same page of the scheme), not one question holding them all, and only ONE of them carries the picture ("imagerating" with "imageCount"): the others are plain "rating" with no "imageCount", shown under that picture and recorded with the same { trial: i } (Results then gives each of them per picture). Every question with "imageCount" gets pictures of its own from the platform: never record such a question under another question's picture. The same holds for the steps of one round (click a place on the picture, then rate that picture): the round has ONE question with pictures, the first one shown; every later step shows that same picture again (SPSite.getQuestion(first).trials[round].media) and asks plain questions ("rating", "radiogroup", "custom") with the same trialCount. Two image questions in one round are two different pictures. Use "custom" only when no type in section 3 fits.
- A slider starts with no answer: show "–" instead of a number and keep the button off until the participant has moved every slider on the screen (the starting point is not a rating). Show the two end labels under every slider.
- When the page shows images it read with SPSite.getMedia, pass the file it showed with every answer: SPSite.answer(name, value, { trial: i, shown: [file.name] }). Never write your own shuffle or random pick, and never call Math.random(): SPSite.draw(folder, n) returns n files of a folder in random order with none twice (for several rounds, draw once and cut the list into rounds), SPSite.draw(list, n, { key }) does the same for a list the page holds (pairs, scenarios), SPSite.assign(name, choices) puts the participant in a group or condition (and records it under the question name when the survey declares one), and SPSite.shuffle(list) returns one person's order. Draws and assignments are balanced across participants (every image, pair and group gets as many participants, give or take one); Math.random() is not, and with tens of participants some images get twice the views of others. When the researcher asks for another way, do what they ask: unequal shares with SPSite.assign(name, choices, { weights: [7, 3] }), an independent pick for each person with { random: true } on SPSite.draw or SPSite.assign, a fixed or rule-based assignment written as that rule. Make every random choice once (a draw, an order, which of several tied items to take) and keep the result, with whatever the page stores to go on after a reload: a screen shown again, or the page loaded again, reads the kept result and never chooses again. SPSite.getMedia returns the list at once (no .then).
- A task over several steps or visits (pick something up, go somewhere, take a photo there, record a route, book a time, come back another day) follows "Tasks over several steps or visits" in section 4: every step answered as soon as it is done, the current step kept in localStorage, the continue link shown, photos through SPSite.saveFile, positions through SPSite.location / watchLocation, shared places through SPSite.shared. Never pretend: no made-up position, no photo that is not uploaded, no booking kept only in the page.
- A study with a lab device (eye tracker, EEG, heart rate, a VR headset with its own software) follows "Lab devices" in section 4: a participant-number question, a start screen whose button calls SPSite.syncFlash() (it flashes and beeps by itself: no square or sound of your own), SPSite.mark('image_on'/'image_off', { name }) whenever a stimulus appears or goes, and, when the researcher wants the device's file, a last screen that saves it with SPSite.saveFile(file, { label: 'device' }). The page never claims to read the device itself.
- Eye tracking with the participant's own webcam (no lab device) follows "Webcam eye tracking" in section 4: a screen that explains the camera and calls SPSite.gaze.calibrate(), go on without eye tracking when it fails, SPSite.gaze.track(img, { name: file.name }) for each image and stop() when it goes, SPSite.gaze.end() at the end. Never open the camera or draw calibration dots yourself.
- 360° pictures (panoramas), VR or a headset follow "360° panoramas and VR headsets" in section 4: SPSite.vr.show(file, { name: file.name }) from a button press for each panorama, questions after it resolves. Never draw a panorama viewer yourself.
- Do not copy the preview shim of section 5 into your answer: right after the sp-scheme block write only its two marker lines, <!-- sp-site-preview:start --> and <!-- sp-site-preview:end -->, with nothing between them. The platform puts the stand-in there itself. A current page that shows only these two lines is complete: keep them as they are.
- Every page keeps its screens with the platform: var flow = SPSite.flow([{ id, title, draw }, …]) right after onReady (every screen once, in order), then flow.start() once with no argument (the platform opens the first screen, or the screen and round where a returning participant stopped), and flow.next() from the page's buttons. A task that repeats is ONE entry with rounds: N (for platform-drawn rounds, the question's trialCount) and draw(round) with round from 0; flow.next() goes round by round and then to the next screen, so keep no round counter. When one round is several pages in a row (look, then rate, then say why; "每轮两步", "先…再对同一张图…"), it is still ONE entry: give it rounds: N and steps: [{ title, draw }, …] instead of draw, so the participant does step 1 and step 2 on the same picture before the next round begins. Two entries with rounds one after the other (all the looks first, then all the ratings) is a different study and is wrong for this. With steps: each step has its own draw(round), flow.next() goes step by step and then round by round, and the researcher can open every step from the contents; keep no step counter and never swap a screen's content yourself between steps. Each step records what the participant did on it with SPSite.answer before it calls flow.next() (a refresh on step 3 comes back to step 3, and steps 1 and 2 must already be recorded, not waiting in a variable). A screen or step that must be answered keeps its forward button off until it is, for every participant; only where SPSite.isPreview() is true does it let go, with a note of what is missing. Never leave a forward button always clickable on a screen with something required. After the last screen flow.next() submits and the platform shows its own completion page: write no thank-you or goodbye screen. flow.to(id) for a branch (it opens a task with rounds at its first round, never where the participant was, so going on is always flow.next()); flow.finish({ screenedOut: true }) to end early for someone who does not qualify or declines. If the page does list a closing screen, its entry must carry end: true (plus screenedOut: true for someone who does not qualify): going to it submits first, and it is drawn in previews only. After the last screen flow.next() resolves with the platform's reply: when ok is false show its error on that screen. On any other screen flow.next() opens the next screen and nothing after it runs, so never redraw the screen yourself after flow.next(). draw draws from what is recorded (ctx.answers), never from a variable an earlier screen set, because a returning participant starts at that screen. Never write your own list of screen functions, your own show()/next(), a round counter, or the final SPSite.complete(). A page already written by hand with SPSite.screens(list, show) and SPSite.showing(id) stays that way when you change it (keep its list, its show and its SPSite.complete()): do not rewrite it with SPSite.flow unless the request asks to rebuild the whole page, and never use both in one page. A page that has neither gets SPSite.flow.
- In the researcher's preview (SPSite.isPreview() is true) nothing stops the researcher: every check (an empty required question, a place, a time slot, an on-site code, a photo) shows its message as a note and the page goes on. Participants are always checked; no skip button or test switch of your own.
- When you change an existing page, keep every question in the sp-scheme block (name, type, scale, trialCount) and the way each answer is recorded exactly as it is, unless the request asks to change them. If the request does ask, change the question in the sp-scheme block and the page code together so they record the same shape.
- Name files in "imageNote" and "exampleFiles" as the media library holds them now; never keep older example names once the library has files.
- If the researcher pasted an existing survey, keep its questions and wording and fit it to SP-Scheme.`;

const EDIT_INTRO_LARGE = `

## This page is large: change it with SEARCH/REPLACE blocks

The page you are asked to change is too long to write again, so here you do NOT answer with the whole index.html (this replaces the first rule above). Answer like this:
`;
const EDIT_INTRO_POINTED = `

## Change this page with SEARCH/REPLACE blocks

The researcher pointed at what to change, so the rest of the page must stay exactly as it is: here you do NOT answer with the whole index.html (this replaces the first rule above). Answer like this:
`;
const EDIT_RULES = `- First one or two short sentences, in the researcher's language, saying what you changed.
- Then one block for every place you change:

<<<<<<< SEARCH
a piece of the page, copied exactly as it is there
=======
what stands there instead
>>>>>>> REPLACE

- The SEARCH part is copied from the page character for character and must be in the page exactly once: copy enough around the spot to make it so, and no more (a few lines; it may be part of a long line). The platform puts the REPLACE part in its place. To add something, copy the line next to it into SEARCH and write that line with the addition into REPLACE. To delete, leave REPLACE empty.
- Blocks are applied in order, each to the page the earlier blocks left. If one block cannot be applied, none of that answer is.
- Change only what the request needs. Everything outside your blocks stays exactly as it is.
- Markers like [[SP-DATA-1]] stand for data the platform has set aside and puts back afterwards. Keep each marker exactly as it is and where it is.
- When the platform reports problems afterwards, answer again with blocks, against the page as it is then.`;

/** In follow-up messages of a page changed with blocks: what to answer with. */
const WHOLE_PAGE_WORDS = 'the complete corrected index.html in one ```html block';
const EDIT_WORDS = 'SEARCH/REPLACE blocks that correct the page as it is now (blocks already applied stay applied)';

function fail(message, status = 400, code = 'BAD_REQUEST') {
  return Object.assign(new Error(message), { status, code });
}

/** What the model said before the page: its short note to the researcher. */
export function extractReply(text) {
  const raw = String(text || '');
  const cut = [raw.search(/```/), raw.search(/<!doctype html|<html[\s>]/i), raw.search(/^\s*<{5,9}\s*SEARCH\s*$/m)].filter((i) => i >= 0);
  const before = cut.length ? raw.slice(0, Math.min(...cut)) : raw;
  return before.trim().slice(0, MAX_REPLY_CHARS);
}

/** The page inside the model's answer: the ```html block, or the bare document. */
export function extractHtml(text) {
  const raw = String(text || '');
  const fences = [...raw.matchAll(/```(?:html|HTML)?\s*\n([\s\S]*?)```/g)].map((m) => m[1]);
  const fenced = fences.sort((a, b) => b.length - a.length)[0];
  const source = fenced && /<html[\s>]/i.test(fenced) ? fenced : raw;
  const start = source.search(/<!doctype html|<html[\s>]/i);
  if (start < 0) return '';
  const end = source.toLowerCase().lastIndexOf('</html>');
  const html = end > start ? source.slice(start, end + '</html>'.length) : source.slice(start);
  return html.trim();
}

/**
 * A page that checks where the participant is or which place they hold, and never asks whether it
 * runs in the researcher's preview: the researcher at a desk gets stuck there.
 */
export function previewProblems(html) {
  const text = String(html || '');
  if (!/SPSite\s*\.\s*(location|watchLocation|shared)\b/.test(text)) return [];
  if (/SPSite\s*\.\s*isPreview\b|\.preview\b/.test(text)) return [];
  return [{
    path: 'index.html',
    message: 'The page checks a position or a shared place but never asks SPSite.isPreview(). In the researcher\'s preview (SPSite.isPreview() is true) every check must still show what it found and then let the researcher go on with a note "Preview: not checked"; participants are always checked.',
  }];
}

/**
 * A page without its contents (SPSite.screens) or that never says which screen is on show
 * (SPSite.showing): the preview cannot list or open its screens, and the walk-through cannot
 * tell where it is.
 */
export function contentsProblems(html) {
  const text = String(html || '');
  const byHand = ['screens', 'showing'].filter((name) => new RegExp(`SPSite\\s*\\.\\s*${name}\\s*\\(`).test(text));
  // SPSite.flow keeps both for the page; a page that also keeps them by hand has two lists that can disagree.
  if (/SPSite\s*\.\s*flow\s*\(/.test(text)) {
    if (!byHand.length) return [];
    return [{
      path: 'index.html',
      message: `The page uses SPSite.flow and also calls ${byHand.map((name) => `SPSite.${name}()`).join(' and ')} itself. Keep ONE way: with SPSite.flow the platform lists the screens and says which one is on show, so remove the page's own SPSite.screens / SPSite.showing calls and its own show()/next(); a page kept by hand does not call SPSite.flow at all.`,
    }];
  }
  const missing = [];
  if (!byHand.includes('screens')) missing.push('SPSite.screens(list, show)');
  if (!byHand.includes('showing')) missing.push('SPSite.showing(id)');
  if (!missing.length) return [];
  return [{
    path: 'index.html',
    message: `The page never calls ${missing.join(' or ')}. The simplest way: right after SPSite.onReady call var flow = SPSite.flow([{ id, title, draw }, …]) with every screen once (a repeated task as one entry with rounds: N; no thank-you screen), then flow.start() and, from the buttons, flow.next() (the platform then keeps the contents, the screen and round on show, the return after a refresh and the submit). By hand instead: right after SPSite.onReady call SPSite.screens([{ id, title }, …], show) with every screen a participant can meet, in order (rounds of one task are one entry), where show(id) draws that screen with the answers so far and never waits for or records an answer; and every time a screen is drawn call SPSite.showing(id) first. The preview lists the screens and opens any of them, and the walk-through opens each one.`,
  }];
}

/** Studio's import check on a page, in the JSON-safe summary shape. */
export function checkGeneratedPage(html) {
  try {
    const prepared = prepareSpSchemeUpload(readSpSchemeUpload(strToU8(html)), { name: 'index.html' });
    const summary = summarizeSpSchemeImport(prepared);
    // A script with a syntax error never runs: the page is not fine however good its survey JSON is.
    const syntax = scriptSyntaxProblems(html);
    // A name the script uses but never defines stops it on the first screen just the same.
    const undefinedNames = syntax.length ? [] : undefinedNameProblems(html);
    // A screen of an SPSite.flow page that never moves on or submits: found by reading, as nothing here opens the page.
    const deadEnds = syntax.length ? [] : flowProblems(html);
    // A kind compared with a type name ("comment"): that branch never runs and the question is drawn by the wrong one.
    const kinds = syntax.length ? [] : kindProblems(html);
    // A single-choice question answered with a list: the platform refuses it and the participant cannot go on.
    const lists = syntax.length ? [] : listAnswerProblems(html);
    // A top-N ranking sent without maxSelectedChoices, or one place per answer: refused the same way.
    const rankings = syntax.length ? [] : rankingAnswerProblems(html);
    // A group given with SPSite.assign that no question declares: the group is kept nowhere.
    const groups = syntax.length ? [] : assignProblems(html);
    // A question of a type with no platform pictures declared with imageCount, whose pictures the page reads: empty, the screen stops.
    const pictureless = syntax.length ? [] : mediaTypeProblems(html);
    const blocking = [...syntax, ...undefinedNames, ...kinds, ...lists, ...rankings, ...groups, ...pictureless, ...deadEnds, ...previewProblems(html), ...contentsProblems(html)];
    return blocking.length ? { ...summary, ok: false, ...(syntax.length || undefinedNames.length ? { scriptErrors: syntax.length + undefinedNames.length } : {}), problems: [...blocking, ...(summary.problems || [])] } : summary;
  } catch (error) {
    return { ok: false, asIs: true, problems: [{ path: '', message: error?.message || String(error) }] };
  }
}

/** Places a page's own scripts call Math.random() (the survey JSON and the preview stand-in of SPSite left out). */
export function pageRandomCalls(html) {
  const own = String(html || '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (block) => (
    /type\s*=\s*["']application\/json["']/i.test(block.slice(0, 200)) || /version:\s*'preview'/.test(block) ? '' : block
  ));
  return (own.match(/\bMath\s*\.\s*random\s*\(/g) || []).length;
}

/**
 * A page that picks with Math.random(): which images, pairs or groups a participant gets is then not
 * balanced (seen 2026-12-23: 66 pairs, 6 each, 480 participants, shown 30 to 60 times). Asked of a new
 * page, and of a change only where it adds such calls, so a researcher's own design is not rewritten.
 */
const OWN_RANDOM = /纯随机|完全随机|独立随机|简单随机|不(?:要|用|需要)均衡|不均衡|按比例|比例(?:分|为|是)|权重|概率|固定分(?:配|组)|指定(?:分|组)|按.{0,12}分组|\bpure(?:ly)?\s+(?:at\s+)?random|simple random|independent(?:ly)?\s+(?:at\s+)?random|not balanced|unbalanced|weight(?:s|ed)?\b|probabilit|proportion|ratio\b|fixed assignment/i;

/** The researcher names their own way of randomising (pure random, shares, a fixed rule): that is kept as asked. */
export function asksOwnRandom(text) {
  return OWN_RANDOM.test(String(text || ''));
}

export function unbalancedRandomProblems(html, before = '', request = '') {
  if (asksOwnRandom(request)) return [];
  const now = pageRandomCalls(html);
  if (!now || now <= pageRandomCalls(before)) return [];
  return [{
    path: 'index.html',
    message: `The page picks with Math.random() (${now} place${now === 1 ? '' : 's'}): that is not balanced across participants. Use SPSite.draw(folder, n) or SPSite.draw(list, n, { key }) for which images or items a participant gets, SPSite.assign(name, choices) for a group or condition, and SPSite.shuffle(list) for one person's order; then remove every Math.random() call.`,
  }];
}

/** Lower is better: unusable pages first, then pages imported as-is, then the problem count. */
export function pageScore(summary) {
  if (!summary) return Infinity;
  return (summary.ok ? 0 : 1000) + (summary.asIs ? 100 : 0) + (summary.problems?.length || 0);
}

const NOT_SP_SCHEME = {
  path: 'index.html',
  message: 'The page is not SP-Scheme yet: embed the survey JSON (<script type="application/json" id="sp-scheme">) declaring every question, record every answer with SPSite.answer(...) and finish with SPSite.complete().',
};

/**
 * What still has to change: the check's problems, and for a page that would be
 * imported as-is (or declares no questions) also why, so the model can fix it.
 */
export function pageFixList(summary) {
  const list = [...(summary?.problems || [])];
  if (summary?.asIs || summary?.matchLevel === 'none') {
    list.push(NOT_SP_SCHEME);
    for (const warning of summary?.warnings || []) list.push(warning);
  }
  return list;
}

function problemsMessage(problems) {
  return [
    'The platform checked your page and found these problems:',
    ...problems.slice(0, 30).map((p) => `- ${p.message}${p.path ? ` (${p.path})` : ''}`),
    '',
    'Fix all of them and answer with the complete corrected index.html in one ```html block.',
  ].join('\n');
}

export function buildFirstMessage({ request, currentHtml, libraryText = '', heldText = '', edit = false, pointed = '' }) {
  const library = libraryText ? [libraryText, ''] : [];
  if (!currentHtml) return [...library, request].join('\n');
  // A page that already cannot run: said up front, whatever the request is about, so the error is not copied again.
  const broken = scriptSyntaxProblems(currentHtml);
  return [
    ...(heldText ? [heldText, ''] : []),
    'Here is the current index.html of this study:',
    '```html',
    currentHtml,
    '```',
    '',
    ...library,
    edit
      ? 'Change it as follows and answer with SEARCH/REPLACE blocks (not the whole page):'
      : 'Change it as follows and answer with the complete updated index.html:',
    request,
    // What the researcher pointed at in the preview, and where the platform found it in the code above.
    ...(pointed ? ['', pointed] : []),
    ...(broken.length
      ? ['', 'The platform checked the current page first and it cannot run as it is. Correct this too, whatever else is asked:', ...broken.map((p) => `- ${p.message}`)]
      : []),
  ].join('\n');
}

function mediaGapsMessage(gaps) {
  return [
    'The platform compared your page with the study\'s media library:',
    ...gaps.map((gap) => `- ${gap.message}`),
    '',
    'Fit the page to the library (keep a folder or file the researcher asked for by name) and answer with the complete corrected index.html in one ```html block.',
  ].join('\n');
}

/**
 * How a page gets its images, read from the page by the platform (imageDrawPlan),
 * with the page's own note on it. Null when the page declares no survey.
 */
export function pageImageFacts(html, mediaLibrary = [], mediaPrefix = null) {
  const scheme = extractEmbeddedScheme(html);
  const survey = scheme && !scheme.__invalid ? (scheme.survey || scheme) : null;
  if (!survey || typeof survey !== 'object') return null;
  const pool = Array.isArray(mediaLibrary) ? mediaLibrary : [];
  const plan = imageDrawPlan({ pages: survey.pages, spSite: { html } }, pool, mediaPrefix);
  // The files of the folders the page reads itself: only the page's own rule decides which of them it shows.
  const own = new Set(plan.page.folders.filter((f) => f.count > 0).map((f) => f.folder));
  const ownFiles = own.size
    ? mediaLibraryFiles(pool, mediaPrefix).filter((file) => [...own].some((f) => file.folder === f || file.folder.startsWith(`${f}/`))).map((file) => file.name)
    : [];
  const note = typeof survey.imageNote === 'string' ? survey.imageNote.trim() : '';
  // Folders the survey takes images from that hold no file yet: the researcher still has to upload there.
  const drawn = plan.questions.filter((q) => q.how !== 'manual');
  const emptyFolders = [...new Set([
    ...plan.page.folders.filter((f) => f.count === 0).map((f) => f.folder),
    ...drawn.filter((q) => q.available === 0).flatMap((q) => q.folders),
  ])];
  const awaitsUpload = plan.usesImages && (emptyFolders.length > 0 || plan.total === 0);
  const exampleFiles = normalizeExampleFiles(survey.exampleFiles) || [];
  const noteLower = note.toLowerCase();
  return {
    plan,
    lines: imageDrawPlanLines(plan),
    note,
    ownFiles,
    unusedMedia: normalizeUnusedMedia(survey.unusedMedia),
    emptyFolders,
    // The researcher has to upload before the survey can run.
    awaitsUpload,
    // ... and the note does not yet name every folder to upload into.
    uploadNoteMissing: awaitsUpload && (!note || emptyFolders.some((folder) => !noteLower.includes(folder.toLowerCase()))),
    // Names the page's own rule accepts; wanted while nothing is uploaded and the page finds files by name.
    exampleFiles,
    examplesMissing: awaitsUpload && !exampleFiles.length && pagePicksFilesByName(html),
    // Files the page fixes by name that the media library does not hold.
    namedMissing: plan.page.named.filter((file) => !file.inLibrary).map((file) => file.name),
  };
}

/** The model's "UNUSED: ..." line: a list of file names, [] for none, null when it gave no such line. */
export function extractUnusedMedia(text) {
  const line = String(text || '').match(/^\s*UNUSED\s*:\s*(.*)$/mi);
  if (!line) return null;
  const value = line[1].trim();
  if (/^(none|\[\s*\])\.?$/i.test(value)) return [];
  const list = value.match(/\[[\s\S]*?\]/);
  if (!list) return null;
  try {
    return normalizeUnusedMedia(JSON.parse(list[0]));
  } catch {
    return null;
  }
}

/** The page with `unusedMedia` written into its embedded survey JSON (unchanged when it cannot be read). */
export function withUnusedMedia(html, names) {
  const block = String(html || '').match(/(<script\b[^>]*id=["']sp-scheme["'][^>]*>)([\s\S]*?)(<\/script>)/i);
  if (!block) return html;
  let pkg;
  try { pkg = JSON.parse(block[2]); } catch { return html; }
  const survey = pkg && typeof pkg.survey === 'object' && pkg.survey ? pkg.survey : null;
  if (!survey) return html;
  survey.unusedMedia = names;
  const json = JSON.stringify(pkg, null, 2).replace(/<\//g, '<\\/');
  return html.slice(0, block.index) + block[1] + `\n${json}\n` + block[3] + html.slice(block.index + block[0].length);
}

/**
 * Whether the model should check its page against these facts: no note yet,
 * several images of a round drawn independently (the usual place a fixed pair
 * goes wrong), or more images needed than the library can give.
 */
export function imageFactsNeedCheck(facts) {
  if (!facts?.plan?.usesImages) return false;
  if (!facts.note) return true;
  // Nothing is uploaded yet and the note does not say where to upload.
  if (facts.uploadNoteMissing || facts.examplesMissing) return true;
  // The page fixes files the library does not hold.
  if (facts.namedMissing?.length) return true;
  // The page finds its images itself and the library has files: ask which of them it never shows.
  if (facts.ownFiles?.length) return true;
  if (facts.plan.questions.some((q) => q.how === 'random' && q.perRound > 1)) return true;
  return Boolean(facts.plan.short && facts.plan.total > 0);
}

const MAX_FACT_FILE_NAMES = 400;

/** Of the files a page fixes that the library lacks: those the researcher did not write themselves (request or the page they had). */
export function unaskedFixedFiles(namedMissing = [], said = '') {
  const text = String(said || '').toLowerCase();
  return namedMissing.filter((name) => !text.includes(String(name).split('/').pop().toLowerCase()));
}

function imageFactsMessage(facts, said = '') {
  const files = facts.ownFiles || [];
  const fixed = facts.namedMissing || [];
  const unasked = unaskedFixedFiles(fixed, said);
  const fixedPart = fixed.length ? [
    '',
    `Your page fixes ${fixed.length} file(s) by name that the study's media library does not hold: ${fixed.slice(0, 12).join(', ')}${fixed.length > 12 ? ', …' : ''}. A page may fix particular files only when the researcher said exactly which file goes where, and only files the media library holds can be shown.`,
    unasked.length
      ? `The researcher did not name ${unasked.length === fixed.length ? 'these files' : `${unasked.slice(0, 12).join(', ')}`}: do not fix files there. Draw from the folder instead (the platform's draw, or SPSite.getMedia without naming files) and answer with the corrected page.`
      : 'The researcher named these files themselves: keep them, and the imageNote must say that exactly these files have to be uploaded before the page can show them.',
  ] : [];
  const askUnused = files.length > 0;
  const unusedPart = askUnused ? [
    '',
    `Your page finds its images itself. The folder(s) it reads hold ${files.length} file(s) right now:`,
    files.slice(0, MAX_FACT_FILE_NAMES).join(', ') + (files.length > MAX_FACT_FILE_NAMES ? `, … and ${files.length - MAX_FACT_FILE_NAMES} more` : ''),
    'Go through these names with the rule your page uses (how it pairs or picks files by name). Which of them will your page NEVER show to any participant: a name that does not fit the rule, a file whose partner is missing? The researcher must be told about them.',
  ] : [];
  const empty = facts.emptyFolders || [];
  const uploadPart = facts.awaitsUpload ? [
    '',
    empty.length
      ? `The folder${empty.length > 1 ? 's' : ''} ${empty.map((f) => `"${f}"`).join(', ')} hold${empty.length > 1 ? '' : 's'} no files yet: the researcher still has to upload.`
      : 'The media library is empty: the researcher still has to upload.',
    `The imageNote must end by telling them what to upload: ${empty.length ? `the folder by its name (${empty.map((f) => `"${f}"`).join(', ')}), ` : ''}at least how many files, and, when your page pairs or picks files by name, the names it looks for now with one example, offered as one way (they may also upload under their own names and ask you to fit the page).`,
    ...(facts.examplesMissing ? ['Your page finds its files by name, but the survey JSON has no "exampleFiles": add a few names your rule accepts, enough to run the page once (for example ["street01_before.jpg", "street01_after.jpg", "street02_before.jpg", "street02_after.jpg"]). The preview shows sample pictures under these names.'] : []),
  ] : [];
  return [
    'The platform read your page. This is how participants will get their images:',
    ...facts.lines.map((line) => `- ${line}`),
    '',
    facts.note ? `Your "imageNote" says: ${facts.note}` : 'The survey JSON has no "imageNote" yet.',
    ...uploadPart,
    ...fixedPart,
    ...unusedPart,
    '',
    'Compare this with what the researcher asked for. The imageNote must say, for every question that shows images, whether its images are drawn at random (how many each round, how many rounds, from which folder) or fixed (which files).',
    ...(askUnused ? ['- First line of your answer: UNUSED: none   or   UNUSED: ["file1.jpg", "file2.jpg"]   (exact file names from the list above).'] : []),
    `- ${askUnused ? 'Then, if' : 'If'} the page does what they asked and the imageNote says the same in plain words${facts.awaitsUpload ? ' and says what to upload' : ''}${facts.examplesMissing ? ' (not possible here: "exampleFiles" is missing)' : ''}, answer ${askUnused ? 'on the next line with' : 'with exactly'}: OK`,
    `- Otherwise (the researcher wants images that belong together but the page draws them independently, the page needs more images than there are, the imageNote is missing${facts.uploadNoteMissing ? ' or does not name the folder to upload into' : ''}${facts.examplesMissing ? ', "exampleFiles" is missing' : ''}, or it says something the page does not do), answer with the complete corrected index.html in one \`\`\`html block.`,
  ].join('\n');
}

/** The researcher asked for a study without images (a plain questionnaire, no pictures). */
export function asksTextOnly(text) {
  return /纯文字|纯文本|文字问卷|文字版|不要图|不用图|不需要图|无需图|不放图|不加图|不配图|没有图|无图|不含图|no (?:images?|pictures?|photos?)|without (?:any )?(?:images?|pictures?|photos?)|text[- ]only|questionnaire only|plain questionnaire/i.test(String(text || ''));
}

/** Whether a page shows images (or other media) to participants. */
export function pageShowsMedia(html) {
  const facts = pageImageFacts(html);
  return Boolean(facts?.plan?.usesImages) || /SPSite\s*\.\s*(?:getMedia|draw|vr\s*\.\s*show|gaze\s*\.\s*track)\s*\(/.test(String(html || ''));
}

function imagesFirstMessage() {
  return [
    'The platform read your page: it shows participants no images. SP-Survey is a platform for visual perception studies, and the researcher did not ask for a study without images.',
    '',
    'Rewrite the study so its main tasks are about images the participants look at (rate each image, choose between images, rank images or mark spots on them) with the platform\'s own media questions and a media folder named after the topic; keep the useful questions you wrote as short recall or background parts after the image tasks. Follow the rules for an empty media library (imageNote says what to upload). Start with one or two short sentences, in the researcher\'s language, saying that the study now shows images and what they upload; then the complete index.html in one ```html block.',
  ].join('\n');
}

function resumeMessage() {
  return [
    `The platform read your page: ${SITE_RESUME_WARNING}`,
    '',
    'If the page keeps its screens with SPSite.flow: call flow.start() with no argument (the platform continues at the screen and round where the participant stopped) and let every draw function draw from ctx.answers. A page kept by hand: in SPSite.onReady, look at ctx.answers before showing anything: skip consent and every question that is recorded, continue a loop at the first round without a value (ctx.answers[name].trials), and for media your page draws itself skip the items whose key is recorded. Math.random() gives the same participant the same numbers after a refresh, so a draw made once at start comes out the same. Change nothing else and answer with the complete corrected index.html in one ```html block.',
  ].join('\n');
}

/**
 * Write (or change) a page with the given model route. Returns the best page
 * found, the model's short note on it and Studio's check; `rounds` counts the
 * model calls. A page that passes and shows images gets one more short call:
 * the platform tells the model how the page will get its images (read from the
 * page, not from the model's words) and the model answers OK or corrects it.
 * @param {{ chat: Function, route: object, request: string, currentHtml?: string, mediaLibrary?: object[], mediaPrefix?: string }} input
 *   route = { apiKey, provider, baseUrl, model, modelRecord, protocol, compat, extra }
 *   mediaLibrary = the study's media list (projects.preloaded_images); leave out when there is no study yet
 *   sampleLibrary = the platform's sample pictures (the preview shows them while the study's library is empty)
 */
/**
 * `pointed`: what the researcher pointed at in the preview (the targets Studio sent): an existing
 * page is then changed with SEARCH/REPLACE blocks whatever its size, and the model is told where
 * the platform found each of them in the code.
 */
export async function writeSpSchemePage(options) {
  const { chat, route, request, currentHtml = '', mediaLibrary = null, mediaPrefix = null, sampleLibrary = null, onProgress = null, pointed = null, walk = null } = options;
  // Changed with blocks from the start: the whole page was asked for before and the answer was cut off.
  const forceBlocks = Boolean(options.blocks);
  // How far the writer has got, for the researcher: which round and why, how much of the page is written.
  const report = (payload) => {
    if (typeof onProgress !== 'function') return;
    try { onProgress({ phase: 'writing', ...payload }); } catch { /* progress never stops the writer */ }
  };
  let why = forceBlocks ? 'blocks' : 'write';
  // How many problems the platform's check found in the round before (a repair round says so).
  let found = 0;
  const text = String(request || '').trim();
  if (!text) throw fail('Say what the page should be or what to change.');
  if (text.length > MAX_REQUEST_CHARS) throw fail(`The request is too long (over ${MAX_REQUEST_CHARS} characters).`);
  const html0 = typeof currentHtml === 'string' ? currentHtml : '';
  // A large page: its data is set aside and the model changes the rest with SEARCH/REPLACE blocks.
  const pointedList = html0 ? cleanPointed(pointed) : [];
  const tooLong = html0.length > EDIT_MODE_CHARS;
  const large = tooLong || pointedList.length || forceBlocks ? holdPageData(html0.replace(/\r\n?/g, '\n')) : null;
  // Found in the page as the model is shown it, so the line numbers are the ones it sees.
  const pointedNote = pointedList.length ? pointedText(large.page, pointedList) : '';
  // A pointed change leaves the rest of the page alone: how the page gets its images and whether it goes
  // on after a refresh are looked at again only when the change touched them.
  const factsKey = (facts) => JSON.stringify([facts?.lines || [], facts?.note || '']);
  const before = pointedList.length
    ? { facts: factsKey(pageImageFacts(html0, mediaLibrary, mediaPrefix)), resumes: pageReadsAnswers(html0) }
    : null;
  if ((large ? large.page : html0).length > MAX_CURRENT_HTML_CHARS) {
    throw fail(large?.held.length
      ? 'The current page is too large for the built-in AI to edit, even with its data set aside.'
      : 'The current page is too large for the built-in AI to edit.');
  }
  // The page the blocks apply to: the page without its data, as the earlier blocks left it.
  let working = large ? large.page : '';
  let blocksApplied = 0;
  const takePage = (answer) => {
    if (!large) return { html: extractHtml(answer) };
    const blocks = parseEditBlocks(answer);
    let next;
    if (blocks.length) {
      const applied = applyEditBlocks(working, blocks);
      if (applied.problems) return { html: '', problems: applied.problems };
      next = applied.page;
    } else {
      // The whole page after all (markers and all): taken when every marker is still in it.
      next = extractHtml(answer).replace(/\r\n?/g, '\n');
      if (!next) return { html: '' };
    }
    const restored = restorePageData(next, large.held);
    if (restored.problems) return { html: '', problems: restored.problems };
    working = next;
    blocksApplied += blocks.length;
    return { html: restored.html };
  };
  const ask = (content) => ({
    role: 'user',
    content: large ? content.split(WHOLE_PAGE_WORDS).join(EDIT_WORDS).split('answer with the corrected page.').join('answer with SEARCH/REPLACE blocks that correct the page.') : content,
  });

  const knowsLibrary = Array.isArray(mediaLibrary);
  const libraryText = knowsLibrary ? mediaLibraryText(mediaLibraryBrief(mediaLibrary, mediaPrefix), sampleLibrary) : '';
  const gapsOf = (html) => (knowsLibrary && html ? pageMediaGaps(html, mediaLibrary, mediaPrefix) : []);
  let askedToFitLibrary = false;

  const messages = [
    { role: 'system', content: buildSpSchemeText() + BUILT_IN_RULES + (large ? (tooLong || forceBlocks ? EDIT_INTRO_LARGE : EDIT_INTRO_POINTED) + EDIT_RULES : '') },
    { role: 'user', content: buildFirstMessage({ request: text, currentHtml: large ? large.page : collapsePreviewShim(html0), libraryText, heldText: large ? heldDataText(large.held) : '', edit: Boolean(large), pointed: pointedNote }) },
  ];
  let best = null;
  let reply = '';
  let rounds = 0;
  let repairs = 0;
  let factsHtml = null;
  let askedImageFacts = false;
  let awaitingFactsAnswer = false;
  let askedToResume = false;
  // A new study about something pictures can show gets images unless the researcher asked for none.
  const wantImages = !html0 && !asksTextOnly(text);
  let askedImagesFirst = false;
  let askedBalanced = false;
  let askedPictures = false;
  let unusedAnswer = null;
  let unapplied = null;
  // The last page a round produced: the walk's repair round builds on it, so it is asked only when this is the page kept.
  let latestHtml = '';
  let lastAnswer = '';
  let continued = 0;
  // The refresh round, the image-facts round and the rounds that carry on a cut-off answer are outside the repair budget.
  const lastRound = () => MAX_REPAIR_ROUNDS + (askedImageFacts ? 1 : 0) + (askedToResume ? 1 : 0) + (askedImagesFirst ? 1 : 0) + (askedBalanced ? 1 : 0) + (askedPictures ? 1 : 0) + continued;
  for (let round = 0; round <= lastRound(); round += 1) {
    rounds += 1;
    const roundWhy = why;
    const roundFound = roundWhy === 'repair' ? found : 0;
    const state = (chars) => ({ round, why: roundWhy, chars, ...(roundFound ? { problems: roundFound } : {}) });
    report(state(0));
    const result = await chat({
      ...route,
      temperature: 0.2,
      maxTokens: Math.min(Number(route.modelRecord?.maxTokens) || MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS),
      messages,
      ...(typeof onProgress === 'function'
        ? { onProgress: (live) => report(state(String(live?.text || '').length + Number(live?.toolChars || 0))) }
        : {}),
    });
    const answer = String(result?.content || '');
    lastAnswer = answer;
    // The model ran out of room before its answer ended (the provider says so, or the page stops inside a script).
    const ranOut = result?.stopReason === 'length';
    if (!large && html0 && (ranOut || unclosedScript(extractHtml(answer)))) {
      // The whole page does not fit in one answer: write the change again as SEARCH/REPLACE blocks,
      // which need room only for what changes. Seen 2026-12-20: a 56,000-character page made
      // three-language was cut off in every round, and the same repair asked for the whole page again.
      report({ round, why: 'blocks', chars: 0 });
      const again = await writeSpSchemePage({ ...options, blocks: true });
      return { ...again, rounds: rounds + again.rounds, cutOffWholePage: true };
    }
    const taken = takePage(answer);
    // The stand-in is the platform's: whatever the model wrote between its markers (a shortened copy, or nothing) is replaced.
    const html = taken.html ? withPreviewShim(taken.html) : taken.html;
    if (round === 0 || (roundWhy === 'images-first' && html)) reply = extractReply(answer);
    if (awaitingFactsAnswer) unusedAnswer = extractUnusedMedia(answer);
    // "OK" to the image facts: the page stands as it is.
    if (awaitingFactsAnswer && !html) break;
    // A corrected page after the image facts: the model itself found the earlier one wrong.
    if (awaitingFactsAnswer && best) best.score += SUPERSEDED_PENALTY;
    awaitingFactsAnswer = false;
    let summary = html
      ? checkGeneratedPage(html)
      : { ok: false, asIs: true, problems: taken.problems || [{ path: '', message: large ? 'The answer did not contain SEARCH/REPLACE blocks.' : 'The answer did not contain an HTML page.' }] };
    // Platform checks of a change, beside the import check: stored values renamed, blocks cut off.
    const more = [
      ...(html && html0 ? renamedChoiceValues(html0, html) : []),
      ...(html && html0 ? lostRandomisation(html0, html, text) : []),
      ...(large && ranOut ? [cutOffBlocksProblem()] : []),
    ];
    if (more.length) summary = { ...summary, ok: false, problems: [...(summary.problems || []), ...more] };
    // A whole new page that ran out of room: said first, so the next round writes a page that fits
    // (without it the round is only told what the missing end would have held, and writes the same length again).
    if (!large && !html0 && ranOut && !summary.ok) summary = { ...summary, problems: [cutOffPageProblem(), ...(summary.problems || [])] };
    if (large && ranOut && continued < MAX_CONTINUE_ROUNDS) continued += 1;
    const gaps = gapsOf(html);
    const resumes = Boolean(html) && pageReadsAnswers(html);
    const noMedia = wantImages && Boolean(html) && !pageShowsMedia(html);
    // Picking with Math.random: asked once to use the balanced calls. Never a reason to refuse the page
    // (Math.random also makes ids and animations), so a page that keeps it is still saved.
    const unbalanced = html ? unbalancedRandomProblems(html, html0 || (large ? large.page : ''), text) : [];
    // Pictures declared in a way the page does not use (its own draw beside the platform's, or one draw per
    // question within one round): asked once to put right, in a new page and in a change that brings it in.
    // Like Math.random never a reason to refuse the page: the page that keeps it is what was saved until now.
    const pictures = html && !pictureProblems(html0 || (large ? large.page : '')).length ? pictureProblems(html) : [];
    const score = pageScore(summary) + gaps.length + (resumes ? 0 : 0.5) + (noMedia ? 0.75 : 0) + (unbalanced.length ? 0.25 : 0) + (pictures.length ? 0.6 : 0);
    if (html && (!best || score < best.score)) best = { html, summary, gaps, score, resumes };
    if (html) latestHtml = html;
    // Blocks that could not be applied: that is all there is to fix this round.
    const fixes = large && !html ? summary.problems : pageFixList(summary);
    if (!html && taken.problems) unapplied = taken.problems;
    const pageFine = summary.ok && !fixes.length;
    // A new page with no images although the researcher did not ask for that: one round to make images the main tasks.
    const imagesFirst = pageFine && noMedia && !askedImagesFirst;
    if (imagesFirst) {
      askedImagesFirst = true;
      why = 'images-first';
      messages.push({ role: 'assistant', content: answer.slice(0, 200000) || '(empty answer)' });
      messages.push(ask(imagesFirstMessage()));
      continue;
    }
    if (pageFine && pictures.length && !askedPictures) {
      askedPictures = true;
      why = 'repair';
      found = pictures.length;
      messages.push({ role: 'assistant', content: answer.slice(0, 200000) || '(empty answer)' });
      messages.push(ask(problemsMessage(pictures)));
      continue;
    }
    if (pageFine && unbalanced.length && !askedBalanced && !large) {
      askedBalanced = true;
      why = 'repair';
      found = unbalanced.length;
      messages.push({ role: 'assistant', content: answer.slice(0, 200000) || '(empty answer)' });
      messages.push(ask(`${unbalanced[0].message} Keep Math.random() only where it picks nothing a participant sees or is assigned (an id, an animation). Answer with the complete corrected index.html in one \`\`\`html block.`));
      continue;
    }
    // A page that passes but does not fit the library gets one round to fit it.
    const fitLibrary = pageFine && gaps.length > 0 && !askedToFitLibrary;
    // A page that passes but would start over after a refresh gets one round to continue instead.
    const fixResume = pageFine && !fitLibrary && !resumes && !askedToResume && !askedImageFacts && !(before && !before.resumes);
    // A page that passes is shown how it will get its images, once, outside the repair budget.
    const facts = pageFine && !fitLibrary && !fixResume && !askedImageFacts ? pageImageFacts(html, mediaLibrary, mediaPrefix) : null;
    const checkFacts = imageFactsNeedCheck(facts) && !(before && factsKey(facts) === before.facts);
    if (pageFine && !fitLibrary && !fixResume && !checkFacts) break;
    if (!checkFacts && !fixResume && round >= lastRound()) break;
    messages.push({ role: 'assistant', content: answer.slice(0, 200000) || '(empty answer)' });
    if (fitLibrary) {
      askedToFitLibrary = true;
      repairs += 1;
      why = 'fit-library';
      messages.push(ask(mediaGapsMessage(gaps)));
    } else if (fixResume) {
      askedToResume = true;
      repairs += 1;
      why = 'resume';
      messages.push(ask(resumeMessage()));
    } else if (checkFacts) {
      askedImageFacts = true;
      awaitingFactsAnswer = true;
      factsHtml = html;
      why = 'image-facts';
      messages.push(ask(imageFactsMessage(facts, `${text}\n${large ? large.page : html0}`)));
    } else {
      repairs += 1;
      // An answer cut off before it ended: the next round writes the rest (outside the repair budget).
      why = large && ranOut ? 'continue' : 'repair';
      found = fixes.length;
      messages.push(ask(problemsMessage(fixes)));
    }
  }
  // The image-facts round: not needed, answered OK (or its correction was worse and the page stands), or the page changed.
  const imageCheck = !askedImageFacts ? 'none' : (best?.html === factsHtml ? 'ok' : 'changed');
  if (!best) return { html: '', reply, rounds, repairs, imageCheck, passed: false, check: { ok: false, asIs: true, matchLevel: 'none', problems: unapplied || [{ path: '', message: 'The AI did not return a page.' }], mediaNotes: [], imagePlan: [], imageNote: '', unusedMedia: [], resumes: false, awaitsUpload: false, emptyFolders: [], exampleFiles: [] } };
  // The page passed every check that reads it. Now it is opened: a real browser goes through it like a
  // participant (pageWalkServer.mjs). A stop that proves a fault of the page gets one round to put it right,
  // and the corrected page is kept only when it passes the reading checks and the walk no longer proves a fault.
  // Anything else (no browser, another unsure stop, a page that needs the researcher's files) changes nothing.
  let walked = null;
  let walkCheck = 'none';
  if (typeof walk === 'function' && best.summary.ok && !best.summary.asIs && !pageFixList(best.summary).length) {
    report({ round: 0, why: 'walk', chars: 0 });
    walked = await walkOnce(walk, best.html);
    walkCheck = walkOutcome(walked);
    // A new page the walk got through only by going past a screen, with questions no walk recorded: no proof
    // of a fault (the walk may not manage the screen), so the model is asked to look at those questions' own
    // screens and may answer that the page is right. Its page is kept only when fewer questions go unrecorded.
    const doubt = !html0 && walkCheck === 'unsure' && walked.kind === 'passed_over' && walked.neverRecorded?.length ? walkDoubt(walked) : null;
    const neverBefore = walked.neverRecorded?.length || 0;
    if ((walkCheck === 'broken' || doubt) && best.html === latestHtml) {
      rounds += 1;
      report({ round: rounds - 1, why: 'walk-repair', chars: 0, problems: 1 });
      // The round that ended the loop left its answer out of the conversation: it goes in before the walk's finding.
      if (messages[messages.length - 1]?.role !== 'assistant') messages.push({ role: 'assistant', content: lastAnswer.slice(0, 200000) || '(empty answer)' });
      messages.push(ask(doubt ? doubt.message : problemsMessage([walkProblem(walked)])));
      let fixed = null;
      try {
        const result = await chat({
          ...route,
          temperature: 0.2,
          maxTokens: Math.min(Number(route.modelRecord?.maxTokens) || MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS),
          messages,
          ...(typeof onProgress === 'function'
            ? { onProgress: (live) => report({ round: rounds - 1, why: 'walk-repair', problems: 1, chars: String(live?.text || '').length + Number(live?.toolChars || 0) }) }
            : {}),
        });
        const taken = takePage(String(result?.content || ''));
        const html = taken.html ? withPreviewShim(taken.html) : '';
        const summary = html ? checkGeneratedPage(html) : null;
        const more = html && html0 ? [...renamedChoiceValues(html0, html), ...lostRandomisation(html0, html, text)] : [];
        if (summary?.ok && !summary.asIs && !pageFixList(summary).length && !more.length && result?.stopReason !== 'length') fixed = { html, summary };
      } catch { /* the page that passed the reading checks stands */ }
      if (fixed) {
        report({ round: 0, why: 'walk', chars: 0 });
        const again = await walkOnce(walk, fixed.html);
        if (walkOutcome(again) !== 'broken' && (!doubt || (again?.ran && (again.neverRecorded?.length || 0) < neverBefore))) {
          best = { html: fixed.html, summary: fixed.summary, gaps: gapsOf(fixed.html), score: pageScore(fixed.summary), resumes: pageReadsAnswers(fixed.html) };
          walked = { ...again, repairedFrom: walkBrief(walked) };
          walkCheck = 'fixed';
        }
      }
    }
  }
  const problems = pageFixList(best.summary);
  let imageFacts = pageImageFacts(best.html, mediaLibrary, mediaPrefix);
  // Files the page will never show: the model's answer to the image facts (else what the page's
  // own JSON says), kept to names the folders the page reads really hold, and written into the page.
  const held = new Map((imageFacts?.ownFiles || []).map((name) => [name.toLowerCase(), name]));
  const claimed = unusedAnswer || imageFacts?.unusedMedia || [];
  const unusedMedia = [...new Set(claimed.map((name) => held.get(String(name).toLowerCase())).filter(Boolean))];
  const pageSays = (imageFacts?.unusedMedia || []).join('\n');
  if (best.summary.ok && !best.summary.asIs && unusedMedia.join('\n') !== pageSays) {
    const patched = withUnusedMedia(best.html, unusedMedia);
    if (patched !== best.html && checkGeneratedPage(patched).ok) {
      best.html = patched;
      imageFacts = pageImageFacts(best.html, mediaLibrary, mediaPrefix);
    }
  }
  return {
    html: best.html,
    reply,
    rounds,
    // repairs = rounds spent fixing problems or fitting the library; imageCheck = the image-facts round: 'none' | 'ok' | 'changed'.
    repairs,
    imageCheck,
    // pictureCheck = the one-picture-per-round question: 'none' (not asked) | 'fixed' | 'kept' (asked, the page still has it).
    pictureCheck: !askedPictures ? 'none' : (pictureProblems(best.html).length ? 'kept' : 'fixed'),
    // walkCheck = the server's walk of the page in a real browser: 'none' (not asked for) | 'passed' | 'fixed' (a proven
    // fault, put right in one round) | 'broken' (a proven fault the page still has) | 'unsure' | 'not_walked' | 'skipped' (no browser).
    walkCheck,
    ...(walked ? { walk: walkBrief(walked) } : {}),
    // A new study written without images was asked once to show images: 'added' or 'kept-text' (the model did not).
    ...(askedImagesFirst ? { imagesFirst: pageShowsMedia(best.html) ? 'added' : 'kept-text' } : {}),
    // A large page: changed with blocks (how many were applied), its data set aside meanwhile (how many pieces).
    ...(large && (tooLong || forceBlocks) ? { largePage: { blocks: blocksApplied, dataKept: large.held.length, dataChars: large.held.reduce((sum, piece) => sum + piece.text.length, 0) } } : {}),
    // Changed with blocks (a large page, or one the researcher pointed at): how many were applied (0: the model sent the whole page after all).
    ...(large ? { blockEdit: { blocks: blocksApplied } } : {}),
    passed: Boolean(best.summary.ok && !best.summary.asIs),
    check: {
      ok: best.summary.ok,
      asIs: best.summary.asIs,
      matchLevel: best.summary.matchLevel || 'none',
      title: best.summary.title || '',
      questionCount: best.summary.questionCount || 0,
      problems,
      // What the page asks of the media library that is not there (never blocks saving).
      mediaNotes: best.gaps.map((gap) => gap.message),
      // How the page gets its images, read from the page (not the model's words), and the page's own note.
      imagePlan: imageFacts?.lines || [],
      imageNote: imageFacts?.note || '',
      // Library files the page will never show (their names do not fit the page's own rule).
      unusedMedia,
      // Whether the page continues after a refresh (it reads the recorded answers).
      resumes: Boolean(best.resumes),
      // The folders the survey takes images from hold no file yet: the researcher has to upload.
      awaitsUpload: Boolean(imageFacts?.awaitsUpload),
      emptyFolders: imageFacts?.emptyFolders || [],
      exampleFiles: imageFacts?.exampleFiles || [],
    },
  };
}

/** A whole page that stopped before it ended. */
function cutOffPageProblem() {
  return {
    path: 'index.html',
    cutOff: true,
    message: 'Your answer was cut off before the page ended (it ran out of room), so the end of the page is missing. Write the whole page again so that it fits in one answer: the same screens and questions, but shorter code (one function for screens that are built alike, short style rules, no repeated markup).',
  };
}

/** A block answer that stopped before it ended: the complete blocks are applied, the rest is asked for. */
function cutOffBlocksProblem() {
  return {
    path: 'index.html',
    cutOff: true,
    message: 'Your answer was cut off before it ended (it ran out of room). The blocks that were complete are applied and stay applied; the last, unfinished one was dropped. Send the rest of the change as SEARCH/REPLACE blocks against the page as it is now, fewer at a time if needed.',
  };
}

function choiceValuesByQuestion(html) {
  const scheme = extractEmbeddedScheme(html);
  const survey = scheme && !scheme.__invalid ? (scheme.survey || scheme) : null;
  const out = new Map();
  const walk = (elements) => {
    for (const q of Array.isArray(elements) ? elements : []) {
      if (!q || typeof q !== 'object') continue;
      if (q.name && Array.isArray(q.choices) && q.choices.length) {
        out.set(String(q.name), q.choices.map((c) => String(c && typeof c === 'object' ? (c.value ?? c.text ?? '') : c)));
      }
      walk(q.elements);
      walk(q.templateElements);
    }
  };
  for (const page of Array.isArray(survey?.pages) ? survey.pages : []) walk(page?.elements);
  walk(survey?.elements);
  return out;
}

/**
 * A change that takes the page's own draw away, unasked. Seen on production 2026-12-24: a round of
 * comments about wording and the order of screens came back with `files.slice(0, 4)` where the page
 * had drawn its pictures, so every participant would have seen the same first four files, and the
 * researcher had been told the pictures were drawn at random. Only for a page that still reads its
 * folders itself (a page that hands the draw to the platform has no call of its own), and not when
 * the request speaks of order, groups or which pictures to show.
 */
const DRAW_CALLS = ['draw', 'shuffle', 'assign'];
const SPEAKS_OF_THE_DRAW = /随机|顺序|固定|打乱|乱序|抽|分组|组别|同一批|同样的图|哪几张|random|shuffl|\border\b|\bfixed\b|\bsame\b|\bdraw|\bgroup|\bassign|\bwhich (?:images|pictures|files)/i;
export function lostRandomisation(currentHtml, nextHtml, request = '') {
  if (SPEAKS_OF_THE_DRAW.test(String(request || ''))) return [];
  const calls = (html) => DRAW_CALLS.filter((name) => new RegExp(`SPSite\\s*\\.\\s*${name}\\s*\\(`).test(String(html || '')));
  const before = calls(currentHtml);
  const after = calls(nextHtml);
  if (!before.length || after.length) return [];
  if (!/SPSite\s*\.\s*getMedia\s*\(/.test(String(nextHtml || '')) && !before.includes('assign')) return [];
  const was = before.map((name) => `SPSite.${name}(…)`).join(' and ');
  return [{
    path: 'page',
    message: `Before this change the page decided what each participant gets with ${was}; now it calls none of them, so every participant would get the same pictures in the same order (or the same group). Nobody asked for that. Put ${was} back exactly as it was and change only what was asked.`,
  }];
}

/**
 * Questions of the current page whose stored choice values the changed page renames (some old
 * values are gone and new ones stand in their place). Answers already given carry the old values,
 * so they would no longer match, and a time slot someone holds would be lost. Adding or removing
 * an option is fine; only its shown text may change. Seen 2026-12-20: adding two languages turned
 * the day "12-22" into "2025-12-22" (with the wrong year), unasked.
 */
export function renamedChoiceValues(currentHtml, nextHtml) {
  const before = choiceValuesByQuestion(currentHtml);
  const after = choiceValuesByQuestion(nextHtml);
  const problems = [];
  for (const [name, oldValues] of before) {
    const newValues = after.get(name);
    if (!newValues) continue;
    const gone = oldValues.filter((v) => !newValues.includes(v));
    const added = newValues.filter((v) => !oldValues.includes(v));
    if (!gone.length || !added.length) continue;
    const show = (list) => list.slice(0, 4).map((v) => `"${v}"`).join(', ') + (list.length > 4 ? ', …' : '');
    problems.push({
      path: `questions.${name}`,
      message: `Question "${name}" stores different values now: ${show(gone)} became ${show(added)}. Answers already given (and places people hold) carry the old values and would no longer match. Keep every existing value exactly as it was and change only the text shown for it (translations go in the shown text, never in the value); the page's code must keep saving and comparing the old values too.`,
    });
  }
  return problems;
}

export { walkProblem };
