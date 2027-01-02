/**
 * Walk-through check for an SP-Scheme page: can a participant get from the
 * first screen to SPSite.complete()?
 *
 * The import check reads a page; it cannot tell whether its buttons lead
 * anywhere (a "Next" that records the answer and stays on the same screen
 * passes every static check). So the page is started in a hidden sandboxed
 * frame and the preview's own "next screen" helper (spSitePreviewTools)
 * presses through it: answer what is empty, press the forward button, again
 * and again. Answers are checked with the same code as a real response.
 * Nothing is saved.
 *
 * The page is walked AS A PARTICIPANT (SPSite.isPreview() is false). In the
 * researcher's preview a page lets every unanswered screen through, so a walk
 * told "this is the preview" pressed "Next" with nothing chosen, reached the
 * submit with required questions empty, and pages that work were reported as
 * "participants cannot submit" (2026-12-24, three times in one day, each
 * patched with a rule of its own in the helper). As a participant the page
 * itself says what a screen needs: its button stays off until it is answered.
 * Only the run that opens the screens of the contents is the preview: jumping
 * to a screen is what the preview does.
 *
 * Browser only (Studio). Images are plain coloured placeholders under the
 * library's own file names, so no file is downloaded.
 */
import { applySiteAnswer, buildSiteQuestions, exampleNamesFor, folderMediaKind, pageDrawCount, missingRequired, prepareSiteDocument, siteMediaFolderNames, siteMediaFolders, SITE_MEDIA_ROOT } from './spSite';
import { pagePicksFilesByName } from './spSiteCore';
import { questionsWithRepeatedRounds } from './roundSnapshots.js';
import { SP_SITE_PREVIEW_TOOLS_SOURCE } from './spSitePreviewTools';
import { defaultMediaCount, isRandomMediaQuestion } from './surveyMediaInjection';
import { mediaLibraryFiles } from './spSchemeMediaBrief';
import { createMemoryServices } from './participantServices';
import { answerServiceRequest } from './spSiteServicesHost';

const STAND_IN_FILES = 40;
const COLOURS = ['8fb3d9', 'd9a38f', '9fd98f', 'd98fc4', 'd9cf8f', '8fd9d2', 'b39fd9', 'd98f8f'];

/** A plain coloured picture with a number, so two placeholders never look the same to the page. */
export function walkPlaceholder(index) {
  const colour = COLOURS[index % COLOURS.length];
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" id="spw-${index}" width="320" height="200"><rect width="100%" height="100%" fill="#${colour}"/><text x="160" y="112" font-size="40" text-anchor="middle" fill="#333">${index + 1}</text></svg>`,
  );
}

function eachElement(pages, visit) {
  const walk = (elements) => (Array.isArray(elements) ? elements : []).forEach((el) => {
    if (!el || typeof el !== 'object') return;
    visit(el);
    walk(el.elements);
  });
  (Array.isArray(pages) ? pages : []).forEach((page) => walk(page?.elements));
}

/**
 * What the page is started with: its questions (every image question holding
 * placeholder images, one set per round) and the folders it reads itself.
 * `ready: false` when the page finds its files by name and there is no name
 * to try it with (empty library, no example names): a walk would only meet
 * the page's "not ready yet" sentence.
 * `pad: false` gives the page only as many files as the library holds (to see
 * whether it can run on them); `padded` says whether stand-ins were added.
 * @returns {{ questions: object[], media: object, ready: boolean, images: number, padded: boolean }} images = placeholder pictures handed out
 */
export function walkBoot(config, pool = [], projectPrefix = null, { pad = true } = {}) {
  const html = String(config?.spSite?.html || '');
  const files = mediaLibraryFiles(pool, projectPrefix);
  const names = files.map((file) => file.name);
  let n = 0;
  const next = () => {
    const item = { url: walkPlaceholder(n), name: names.length ? names[n % names.length] : `stimulus_${String(n + 1).padStart(2, '0')}.jpg`, type: 'image' };
    n += 1;
    return item;
  };
  const copy = JSON.parse(JSON.stringify({ ...config, spSite: undefined }));
  eachElement(copy.pages, (el) => {
    if (!isRandomMediaQuestion(el)) return;
    const perRound = Math.max(1, Number(el.imageCount) || defaultMediaCount(el));
    const rounds = Math.min(200, Math.max(1, Math.floor(Number(el.trialCount) || 1)));
    if (rounds > 1) el.trialMediaSets = Array.from({ length: rounds }, () => Array.from({ length: perRound }, next));
    else el.mediaItems = Array.from({ length: perRound }, next);
  });
  // Folders the page reads itself: the library's names, else the page's example names, else plain ones.
  const wanted = siteMediaFolderNames(config);
  const examples = (Array.isArray(config?.spSite?.exampleFiles) ? config.spSite.exampleFiles : []).filter((name) => typeof name === 'string' && name);
  let fake = files.map((file) => ({ name: file.name, folder: file.folder, type: 'image' }));
  let ready = true;
  let canPad = false;
  const byName = pagePicksFilesByName(html);
  const plain = (count) => Array.from({ length: count }, (_, i) => `stimulus_${String(i + 1).padStart(2, '0')}.jpg`);
  if (!fake.length && wanted.length) {
    if (!examples.length && byName) ready = false;
    // Per folder as the preview gives it (see sitePreviewMediaFolders): names of the page's example pattern, of the kind it plays.
    fake = wanted.flatMap((folder) => {
      const where = folder === SITE_MEDIA_ROOT ? '' : folder;
      const own = examples.length ? exampleNamesFor(examples, where, 0) : [];
      const type = folderMediaKind(html, where, own);
      // As many as the page draws at once when that is more (SPSite.draw('images', 50)), as the preview gives.
      const count = Math.max(STAND_IN_FILES, pageDrawCount(html, where));
      const stand = own.length ? exampleNamesFor(own, where, count) : plain(count);
      return stand.map((name) => ({ name, folder: where, type }));
    });
  } else if (wanted.length && !byName && fake.length < STAND_IN_FILES) {
    // A page that takes any file: enough different pictures that a long run of rounds does not look like going in circles.
    canPad = true;
    if (pad) {
      const extra = plain(STAND_IN_FILES - fake.length);
      fake = fake.concat(wanted.flatMap((folder) => extra.map((name) => ({ name, folder: folder === SITE_MEDIA_ROOT ? '' : folder, type: 'image' }))));
    }
  }
  const media = siteMediaFolders(fake.map((item, i) => ({ ...item, url: walkPlaceholder(n + i) })), config);
  const inFolders = Object.values(media || {}).reduce((sum, items) => sum + (Array.isArray(items) ? items.length : 0), 0);
  return { questions: buildSiteQuestions(copy), media, ready, images: n + inFolders, padded: canPad && pad, canPad };
}

/**
 * Judges the walk press by press; returns the kind of dead end, or null to go on.
 * A press "did something" when the screen changed or the page recorded an answer.
 * - Twice in a row nothing happened: `refused` when the platform refused what the page recorded, else `halt`.
 * - `repeatLimit` presses in a row each did something, yet each landed on a screen-and-answers state seen
 *   before (a page that shows new pictures or records new answers never counts):
 *     `loop` when the page kept recording an answer on those presses. It took the screen as answered and
 *            still did not go on: certain, whoever presses.
 *     `halt` when nothing was recorded (a message that comes and goes, a choice switched on and off): the
 *            helper may simply not manage this screen.
 * - Twice `repeatLimit` presses in a row the page recorded an answer, came back to a screen shown before
 *   (`screen`: what is shown, answers aside) and nothing in what it recorded was new (`fresh`: a question, a
 *   round, a key or a set of shown files not recorded before): `loop`. A page that sends a changing time
 *   with each answer, or adds one more record each time, never comes back to a state seen before, yet it
 *   goes nowhere (also when it goes back and forth between two screens).
 * - Four times `repeatLimit` presses in a row left the very same words on screen (`words`: the text
 *   with its numbers, so a round counter that moves on counts as progress) and the page recorded
 *   nothing: `same`. A screen that draws itself again on every press (other pictures, the choice gone)
 *   never repeats a state and never moves on; the helper cannot tell whether a person could finish
 *   it, so the walk stops there and says so instead of pressing on to its limit.
 * @returns {(press: { moved: boolean, recorded: boolean, refused: boolean, state: string, screen?: string, fresh?: boolean, words?: string }) => null|'loop'|'refused'|'halt'|'same'}
 */
export function walkJudge(repeatLimit = 15) {
  const seen = new Set();
  let idle = 0;
  let repeats = 0;
  let recordedRepeats = 0;
  const screens = new Set();
  let sameScreen = 0;
  let sameWords = 0;
  let lastWords = null;
  return ({ moved, recorded, refused, state, screen, fresh, words, waiting }) => {
    if (!moved && !recorded) {
      idle += 1;
      return idle >= 2 ? (refused ? 'refused' : 'halt') : null;
    }
    idle = 0;
    if (screen != null) {
      sameScreen = recorded && fresh === false && screens.has(screen) ? sameScreen + 1 : 0;
      screens.add(screen);
      if (sameScreen >= repeatLimit * 2) return refused ? 'refused' : 'loop';
    }
    if (words) {
      // Press after press the same words stay on screen and the page records nothing at all.
      // Not while the page waits on a long timer: a timed screen (a picture shown for 15 s)
      // records when its time is up, and the helper presses faster than that.
      sameWords = !recorded && !waiting && words === lastWords ? sameWords + 1 : 0;
      lastWords = words;
      if (sameWords >= repeatLimit * 4) return refused ? 'refused' : 'same';
    }
    if (seen.has(state)) {
      repeats += 1;
      if (recorded) recordedRepeats += 1;
    } else {
      repeats = 0;
      recordedRepeats = 0;
    }
    seen.add(state);
    if (repeats < repeatLimit) return null;
    if (refused) return 'refused';
    return recordedRepeats * 2 >= repeatLimit ? 'loop' : 'halt';
  };
}

// Refusals that say the page records a value its own question does not take
// (a 1–7 slider on a question declared 1–5, an object where a number is
// expected). The page wrote them itself, so they are certain, not the helper's doing.
// The same holds for ids the page writes itself: a table row, a column, a choice or a ranked
// item the declaration does not have. No press of the helper can produce those.
const CERTAIN_REFUSAL = /Expected a number|must be a number from|Expected an object|Expected true or false|Expected one of|Unknown question|Unknown dimension|Unknown row|Unknown choice|Row \S+ must be one of|Every item must be one of|Expected an array of choice values|repeats \d+ times/;

/** A refusal the helper cannot have caused: the declaration and the page disagree. */
export function certainRefusal(kind, reason) {
  // 'stays' and 'same' too: a screen of the contents where the page stays because what it sent was refused
  // (three pictures sent to a question that takes one) is the page's doing, like any other such refusal.
  return ['refused', 'halt', 'loop', 'stays', 'same'].includes(kind) && Boolean(reason) && CERTAIN_REFUSAL.test(String(reason));
}

const AUTOPLAY_REFUSED = /play\(\) failed|NotAllowedError|didn't interact|autoplay/i;

// How many records one walk stored for each question the page asks in a loop of its own (once per image
// or round it drew itself). Questions with a single answer are left out, and so are questions whose number
// of rounds is declared (trialCount): the platform already holds the page to that number. A page that
// draws 8 images and asks about 4 of them reaches the end like any other: the count is what shows it.
export function recordCountsOf(answers, questions = []) {
  const declared = new Set((questions || []).filter((q) => q && q.trialCount > 1).map((q) => q.name));
  const counts = {};
  Object.entries(answers || {}).forEach(([name, value]) => {
    if (declared.has(name) || !value || !Array.isArray(value.trials)) return;
    const n = value.trials.filter((t) => t && t.value != null).length;
    if (n > 0) counts[name] = n;
  });
  return counts;
}

// Presses on one screen of the contents with nothing new recorded before the walk says the page stays there.
const STAY_LIMIT = 8;
// The same without contents: presses under one heading that only bring back what it showed before.
const STAY_LIMIT_BARE = 20;
// Presses on screens before the furthest one reached, with nothing new recorded and no screen further on.
const WANDER_LIMIT = 16;
// What each screen the walk goes past adds to its step and time limits.
const SKIP_STEPS = 30;
const SKIP_MS = 10000;
// The step and time limits stop a walk only when it has stopped getting anywhere: while presses still
// record new answers (within the last PROGRESS_STEPS presses or PROGRESS_SHARE of the time limit), a long
// study or a slow browser (a pane that is open but not drawn runs pages at a crawl) goes on, up to
// LIMIT_STRETCH times the limits. Seen on production (2026-12-20): a page that passes in 128 steps was
// reported as "pressed 82 times and had not reached the end" in a slow pane.
const PROGRESS_STEPS = 30;
const PROGRESS_SHARE = 0.5;
const LIMIT_STRETCH = 5;

const LATE_PROBLEM_MS = 450;

const noWalk = (reason) => ({ ran: false, finished: false, steps: 0, stuck: null, problems: [], imagesSeen: 0, reason });

// Where the walk's frame sits: inside the window, see-through, behind the page and never pressed.
// Not off-screen and not `visibility: hidden`: a browser slows a frame it counts as out of view to about
// one timer a second (measured in Chrome: ten 8 ms waits took 7 s instead of 0.09 s), which made every
// press of the walk take seconds and a page of a dozen screens run into the time limit.
export const WALK_FRAME_STYLE = Object.freeze({
  position: 'fixed', left: '0', top: '0', width: '1024px', height: '768px', border: '0', opacity: '0', pointerEvents: 'none', zIndex: '-1',
});

/**
 * Press through the page until it calls SPSite.complete() or stops moving.
 * @returns {Promise<{
 *   ran: boolean, finished: boolean, steps: number, problems: string[], imagesSeen: number,
 *   stuck: null | { kind: 'loop'|'mismatch'|'broken'|'refused'|'halt'|'long'|'slow', screen: string, button: string, answered: string[], error: string },
 *   mismatch = the page recorded a value its question does not accept (certain: the declaration and the page disagree);
 *   broken  = a script error before the page recorded any answer, and the walk could not reach the end;
 * }>}
 *   loop    = press after press the page records an answer and still comes back to a screen-and-answers state
 *             seen before: it takes the screen as answered and has no way forward;
 *   refused = the platform refused what the page recorded, and the page stayed (also when the helper could not
 *             work a screen, such as a drag-to-rank task, so this is not proof of a broken page);
 *   halt    = the walk found nothing more to press, or went round without anything being recorded (the page may
 *             still be fine: a screen the helper cannot work);
 *   imagesSeen = how many of the placeholder pictures were on screen after some press.
 *   long    = past maxSteps / maxMs and nothing new recorded for a while (not judged).
 *   slow    = still recording new answers at LIMIT_STRETCH times the limits: nothing wrong was seen, the end
 *             was not reached in time (a very long study or a slow browser).
 *   goes_back = a button of the page sent the walk back to a screen it had already gone past (`from` → `to`),
 *             and the answers given there again replaced the earlier ones (`questions`); the page goes round
 *             and never gets further (seen 2026-12-25: three rest screens each going back to the 12-round task).
 *   unrecorded = the page reached its submit three times and SPSite.complete() was refused each time for the
 *             same required questions, which the page never recorded at all (`missing`): no participant who
 *             goes the same way can hand in (a value the participant keeps as it is, never recorded).
 * `onPress` is told every press (for looking into a walk).
 */
export function walkSite(html, {
  questions = [], media = {}, survey = {}, allowedHosts = [], maxSteps = 150, maxMs = 60000, repeatLimit = 15, onPress = null, alt = false, edge = false, lenient = false, signal = null,
  contentsOnly = false, aiStep = null, aiTries = 2, aiMax = 6,
} = {}) {
  // A walk nobody waits for any more (its result is no longer needed): not started.
  if (signal?.aborted) return Promise.resolve(noWalk('stopped'));
  if (typeof document === 'undefined' || typeof window === 'undefined' || /jsdom/i.test(navigator?.userAgent || '')) {
    return Promise.resolve(noWalk('no browser'));
  }
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts allow-forms');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    Object.assign(frame.style, WALK_FRAME_STYLE);
    const byName = new Map(questions.map((q) => [q.name, q]));
    const answers = {};
    const problems = [];
    const scriptErrors = [];
    const blankPictures = [];
    // Choices whose box does not take a click (only their words do), as the page's helper found them.
    const deadBoxes = [];
    const pending = {};
    let seq = 0;
    let heard = false;
    // The page's own scripts have run (said by the helper in the page).
    let started = false;
    let finished = false;
    let accepted = 0;
    let refusal = '';
    let closed = false;
    let screenedOut = false;
    let earlyMissing = null;
    let completeRefusal = '';
    let acceptedAtRefusal = -1;
    let completeCalls = 0;
    // Submits refused for the same required questions, none of which the page ever recorded: the page reaches
    // its submit again and again and can never hand it in (seen on production, 2026-12-20: a language the
    // participant keeps as it is was never recorded, and the walk pressed on until its limit, "still going").
    let refusedFor = '';
    let refusedTimes = 0;
    // A submit the platform refused although the participant was already past the unanswered questions
    // (the page skipped them on this path): kept even when the page then sends the participant back.
    let skippedRequired = null;
    let last = { screen: '', button: '' };
    // The page's contents (SPSite.screens) and the screen it says is on show (SPSite.showing).
    let contents = null;
    let showing = '';
    const sawShowing = [];
    // Screens of the contents the walk could not work (a drag, a drawing, a press-and-hold) and went past
    // to check the rest: { id, title, position }.
    const skippedScreens = [];
    // The first script error a screen of the contents threw while it was on show: a screen gone past
    // that threw one is not only a screen the walk cannot work, the page went wrong there.
    const thrownOn = new Map();
    let firstStop = null;
    // The furthest screen of the contents the walk has stood on (its place in the list).
    let furthest = -1;
    // The page itself (not the walk opening a screen) went from a screen back to one it had already gone
    // past: { fromId, toId, redone }, redone = questions answered again there over their earlier answer.
    // Forgotten once the page gets further than before (a way back to look again, then on).
    let wentBack = null;
    let walkOpens = 0;
    // Screens a model was asked to work, and the time spent waiting for it (not counted against maxMs).
    const aiAsked = new Map();
    let aiUsed = 0;
    let aiFailedHere = false;
    let aiMs = 0;
    const aiHelped = [];
    // What was on screen after the last press (answers aside), and how many presses there were.
    let lastState = '';
    let presses = 0;
    // Per question: the rounds and keys recorded so far (something new among them is progress).
    const recordedMarks = new Map();
    let freshThisPress = false;
    // Per question recorded as one plain value: the screen it was last recorded on, and on how
    // many other screens it was recorded again by itself (each time the earlier answer is gone).
    // A page that sends everything answered so far again with each new question (`resent`) loses
    // nothing: the same answers travel along.
    const plainAt = new Map();
    const overwrites = new Map();
    const resent = new Set();
    // Questions answered about pictures the page never read (the page's runtime says so with the answer).
    const unseen = new Set();
    let againThisPress = [];
    // lenient: values a question refuses are let through and listed, to find every such question in one walk.
    const mismatches = [];
    const forgiven = new Set();
    const order = new Map(questions.map((q, i) => [q.name, i]));
    const seenPics = new Set();
    const sdkRefused = new Map();
    // Per question with a declared number of rounds: the rounds the page recorded, and the highest round
    // it passed beyond that number (refused by the platform): the page plays more rounds than it declares,
    // or counts them from 1.
    const roundsDone = new Map();
    const roundsPast = new Map();
    const post = (message) => frame.contentWindow?.postMessage({ source: 'sp-site-host', ...message }, '*');
    // Position, files, records and the shared table answer from memory; the position is a made-up
    // point, so the walk never asks the researcher's browser for theirs.
    const services = createMemoryServices({ fakeLocation: true });
    const onMessage = (event) => {
      const data = event.data;
      if (event.source !== frame.contentWindow || !data || data.source !== 'sp-site') return;
      heard = true;
      if (answerServiceRequest(data, { services, reply: (message) => post(JSON.parse(JSON.stringify(message))) })) return;
      if (data.type === 'screens') {
        contents = (Array.isArray(data.list) ? data.list : []).map((item) => ({ id: String(item?.id || ''), title: String(item?.title || item?.id || '') })).filter((item) => item.id);
      } else if (data.type === 'showing') {
        const before = showing;
        showing = String(data.id || '');
        const to = placeOf(showing);
        if (to > furthest) wentBack = null;
        else if (!walkOpens && before && to >= 0 && placeOf(before) > to && to < furthest) wentBack = { fromId: before, toId: showing, redone: new Set() };
        furthest = Math.max(furthest, to);
        if (sawShowing.length < 2000) sawShowing.push(showing);
      } else if (['show-screen-done', 'preview-describe-done', 'preview-act-done', 'screen-message-done'].includes(data.type)) {
        const done = pending[data.requestId];
        delete pending[data.requestId];
        done?.(data);
      } else if (data.type === 'preview-started') {
        started = true;
      } else if (data.type === 'hello') {
        post({ type: 'init', questions, survey: { ...survey, preview: contentsOnly }, answers, media });
      } else if (data.type === 'refused') {
        // An answer the page's own platform script refused before sending it (a slider that was not moved).
        const name = String(data.name || '');
        if (name && !sdkRefused.has(name)) sdkRefused.set(name, String(data.message || '').slice(0, 200));
      } else if (data.type === 'problem' && data.kind !== 'resource') {
        const text = String(data.message || '');
        if (text && !problems.includes(text)) problems.push(text);
        // Autoplay refused in the hidden frame (no user gesture) is the walk's doing, not the page's.
        if (text && data.kind === 'script' && !AUTOPLAY_REFUSED.test(text) && !scriptErrors.includes(text)) scriptErrors.push(text);
        if (text && data.kind === 'script' && !AUTOPLAY_REFUSED.test(text) && showing && !walkOpens && !thrownOn.has(showing)) thrownOn.set(showing, text);
        // A picture the page put on screen with no file address (the page's own platform script saw it).
        if (text && data.kind === 'picture' && !blankPictures.includes(text)) blankPictures.push(text);
      } else if (data.type === 'dead-box') {
        const text = String(data.message || '').slice(0, 200);
        if (text && !deadBoxes.includes(text)) deadBoxes.push(text);
      } else if (data.type === 'preview-skip-done') {
        const done = pending[data.requestId];
        delete pending[data.requestId];
        done?.({ moved: Boolean(data.moved), screen: String(data.screen || ''), button: String(data.button || ''), state: String(data.state || ''), words: String(data.words || ''), waiting: data.waiting === true, pics: Array.isArray(data.pics) ? data.pics : [], bare: data.bare === true });
      } else if (data.type === 'answer') {
        const question = byName.get(data.name);
        const result = question
          ? applySiteAnswer(question, answers[data.name], data.value, { trial: data.trial, shown: data.shown, key: data.key, screen: data.screen }, media)
          : { ok: false, reason: `Unknown question "${data.name}"` };
        const round = question?.trialCount > 1 && data.key == null && data.trial != null ? Number(data.trial) : NaN;
        if (result.ok && Number.isInteger(round)) roundsDone.set(data.name, (roundsDone.get(data.name) || new Set()).add(round));
        if (!result.ok && Number.isInteger(round) && round >= question.trialCount && /repeats \d+ times/.test(String(result.reason))) {
          roundsPast.set(data.name, Math.max(round, roundsPast.get(data.name) ?? -1));
        }
        if (result.ok) {
          accepted += 1;
          if (result.stored == null) delete answers[data.name]; else answers[data.name] = result.stored;
          if (data.unseen === true) unseen.add(data.name);
          const marks = recordedMarks.get(data.name) || new Set();
          // Files the platform made out in what the page says it showed (not times or other notes put there).
          const newest = result.stored?.trials?.[result.stored.trials.length - 1];
          const shownMark = data.shown != null && newest?.shown_images?.length ? `s:${JSON.stringify(newest.shown_images)}` : '';
          const mark = data.key != null ? `k:${data.key}` : (data.trial != null ? `t:${data.trial}` : shownMark);
          if (!recordedMarks.has(data.name) || (mark && !marks.has(mark))) freshThisPress = true;
          else if (wentBack) wentBack.redone.add(data.name);
          if (mark) marks.add(mark);
          recordedMarks.set(data.name, marks);
          // One plain value (no round, no key, no shown file) for a question that does not repeat.
          const plain = data.value != null && data.key == null && data.trial == null && data.shown == null
            && question.kind !== 'custom' && question.kind !== 'display' && !(question.trialCount > 1);
          if (plain) {
            const before = plainAt.get(data.name);
            if (before && before.press !== presses && before.state !== lastState && !againThisPress.includes(data.name)) againThisPress.push(data.name);
            plainAt.set(data.name, { press: presses, state: lastState });
          }
        } else if (lenient && certainRefusal('refused', result.reason)) {
          // Let it through so the walk goes on to the next question that disagrees.
          if (!mismatches.some((m) => m.name === data.name)) mismatches.push({ name: String(data.name || ''), error: String(result.reason) });
          forgiven.add(data.name);
          accepted += 1;
          if (!recordedMarks.has(data.name)) { freshThisPress = true; recordedMarks.set(data.name, new Set()); }
          post({ type: 'result', requestId: data.requestId, name: data.name, stored: data.value, result: { ok: true } });
          return;
        } else refusal = String(result.reason || 'answer refused');
        post({ type: 'result', requestId: data.requestId, name: data.name, stored: result.ok ? result.stored : undefined, result: result.ok ? { ok: true } : { ok: false, error: result.reason } });
      } else if (data.type === 'complete') {
        completeCalls += 1;
        // The page ends the survey early on purpose (a participant who does not qualify).
        if (data.screenedOut === true) screenedOut = true;
        const unanswered = screenedOut ? [] : missingRequired(questions, answers).filter((name) => !forgiven.has(name));
        // The walk went past screens it could not work, so questions are left without an answer: that is
        // the walk's doing, not the page's, and the submit is taken as reached. (Which screen a question
        // belongs to is not known, so after a skip the walk says nothing more about required answers.)
        const missing = skippedScreens.length ? [] : unanswered;
        earlyMissing = missing.length ? missing : null;
        if (missing.length && !skippedRequired) {
          const reached = Math.max(-1, ...Object.keys(answers).map((name) => order.get(name) ?? -1));
          const behind = missing.filter((name) => (order.get(name) ?? Infinity) < reached);
          if (behind.length) skippedRequired = { missing: behind, screen: last.screen, answered: Object.keys(answers) };
        }
        if (missing.length) {
          const neverAnswered = missing.filter((name) => !recordedMarks.has(name));
          const same = neverAnswered.length === missing.length ? missing.join('|') : '';
          refusedTimes = same && same === refusedFor ? refusedTimes + 1 : (same ? 1 : 0);
          refusedFor = same;
          refusal = `SPSite.complete() was refused: required questions are unanswered: ${missing.join(', ')}`;
          completeRefusal = refusal;
          acceptedAtRefusal = accepted;
          post({ type: 'result', requestId: data.requestId, result: { ok: false, missing, error: `Required questions are unanswered: ${missing.join(', ')}` } });
        } else {
          finished = true;
          post({ type: 'result', requestId: data.requestId, result: { ok: true } });
        }
      }
    };
    const close = (result) => {
      if (closed) return;
      closed = true;
      window.removeEventListener('message', onMessage);
      services.dispose();
      frame.remove();
      resolve({ problems, ...result });
    };
    const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
    const skip = () => new Promise((done) => {
      const requestId = ++seq;
      const timer = setTimeout(() => { delete pending[requestId]; done({ moved: false, screen: '', button: '', timeout: true }); }, 20000);
      pending[requestId] = (result) => { clearTimeout(timer); done(result); };
      post({ type: 'preview-skip', requestId });
    });
    // One question to the helper in the page; null when it does not answer in time.
    const request = (type, extra = {}, ms = 10000) => new Promise((done) => {
      const requestId = ++seq;
      const timer = setTimeout(() => { delete pending[requestId]; done(null); }, ms);
      pending[requestId] = (result) => { clearTimeout(timer); done(result); };
      post({ type, requestId, ...extra });
    });
    const titleOf = (id) => (contents || []).find((item) => item.id === id)?.title || '';
    // Where the walk is, by the page's contents: { screenId, screenTitle, position, total }.
    const place = () => {
      if (!contents || !contents.length || !showing) return {};
      const at = contents.findIndex((item) => item.id === showing);
      return { screenId: showing, screenTitle: titleOf(showing), ...(at >= 0 ? { position: at + 1 } : {}), total: contents.length };
    };
    // A screen the helper could not work: a model is told what is on it and says what a participant
    // would do; those steps are done in the page. true when that moved the page on or recorded an answer.
    // aiFailedHere: the model worked the screen where the walk now stands and the page
    // still did not go on, so a stop there is the page's, not a screen the program could not work.
    const askModel = async () => {
      aiFailedHere = false;
      if (typeof aiStep !== 'function' || aiUsed >= aiMax) return false;
      const look = await request('preview-describe', {}, 8000);
      if (!look) return false;
      const key = showing || look.screen || '';
      const tries = aiAsked.get(key) || 0;
      if (tries >= aiTries) { aiFailedHere = true; return false; }
      aiAsked.set(key, tries + 1);
      aiUsed += 1;
      const unanswered = questions
        .filter((q) => q.kind !== 'display' && !recordedMarks.has(q.name))
        .slice(0, 15)
        .map((q) => ({ name: q.name, title: String(q.title || '').slice(0, 160), kind: q.kind, required: Boolean(q.required), ...(Array.isArray(q.choices) && q.choices.length ? { choices: q.choices.slice(0, 15).map((c) => String(c?.value ?? c)) } : {}) }));
      const t0 = Date.now();
      let steps = [];
      try {
        steps = await aiStep({ screen: look.screen || titleOf(showing), screenTitle: titleOf(showing), text: look.text, message: look.message, controls: look.controls || [], unanswered });
      } catch { steps = null; }
      aiMs += Date.now() - t0;
      // null: the model could not be reached, which says nothing about the page. []: it saw nothing to do.
      if (!Array.isArray(steps)) return false;
      if (!steps.length) { aiFailedHere = true; return false; }
      const shownBefore = showing;
      freshThisPress = false;
      const acted = await request('preview-act', { steps: steps.slice(0, 30) }, 30000);
      // Helped only when the page went on: another screen, or something new recorded (a first answer,
      // a new round). A page that draws the same screen again, or records the same answer again, did not.
      const after = acted ? await request('preview-describe', {}, 8000) : null;
      const helped = Boolean(acted && (showing !== shownBefore || freshThisPress || (after && after.screen && after.screen !== look.screen)));
      if (helped) aiHelped.push(titleOf(shownBefore) || look.screen || '');
      else aiFailedHere = true;
      return helped;
    };
    // Every screen of the contents opened once, in order: each must open (its show() runs without an
    // error and the page then says it shows that screen).
    const openEveryScreen = async () => {
      for (let i = 0; i < 20 && !contents; i += 1) await wait(50);
      if (!contents || !contents.length) return { list: null, broken: [] };
      const broken = [];
      for (const item of contents.slice(0, 120)) {
        const errorsBefore = scriptErrors.length;
        const seenBefore = sawShowing.length;
        const completesBefore = completeCalls;
        showing = '';
        walkOpens += 1;
        // eslint-disable-next-line no-await-in-loop
        const reply = await request('show-screen', { id: item.id }, 8000);
        walkOpens -= 1;
        // eslint-disable-next-line no-await-in-loop
        await wait(120);
        let error = '';
        if (!reply) error = 'no answer';
        else if (!reply.ok) error = String(reply.error || 'show() failed');
        else if (scriptErrors.length > errorsBefore) error = scriptErrors[scriptErrors.length - 1];
        // The end screen: it showed itself and submitted; with nothing answered here the submit is
        // refused and the page goes back to a question. That screen opens fine.
        else if (showing !== item.id && !(completeCalls > completesBefore && sawShowing.slice(seenBefore).includes(item.id))) {
          error = showing ? `showing("${showing}")` : 'no showing()';
        }
        if (error) broken.push({ id: item.id, title: item.title, error: error.slice(0, 300) });
      }
      return { list: contents, broken };
    };
    // A screen of the contents the walk cannot work: the next screen is opened in its place, so that the
    // rest of the page is still checked. The screen gone past is the furthest one the walk has stood on
    // (it never got beyond that one, wherever its presses took it since), so every skip leads further on
    // and the walk cannot go round. Not from the last screen.
    const placeOf = (id) => (contents || []).findIndex((item) => item.id === id);
    const skipScreen = async (kind, error) => {
      // (The page may say what it shows before it gives its contents.)
      furthest = Math.max(furthest, placeOf(showing));
      if (!contents || !contents.length || furthest < 0) return false;
      const at = furthest;
      if (at >= contents.length - 1) return false;
      const from = contents[at];
      const next = contents[at + 1];
      const errorsBefore = scriptErrors.length;
      const stoodOn = showing;
      walkOpens += 1;
      const reply = await request('show-screen', { id: next.id }, 8000);
      await wait(120);
      walkOpens -= 1;
      if (!reply || !reply.ok || showing !== next.id || scriptErrors.length > errorsBefore) return false;
      // Where the walk first stopped, as it would have been reported: said after all when the walk does
      // not reach the end (the last screen cannot be worked either, or the page never submits).
      if (!firstStop) {
        const said = await request('screen-message', {}, 3000);
        firstStop = {
          kind: kind === 'halt' ? 'stays' : kind, screen: stoodOn === from.id ? last.screen : '', button: stoodOn === from.id ? last.button : '', answered: Object.keys(answers), error,
          screenId: from.id, screenTitle: from.title, position: at + 1, total: contents.length, ...(stoodOn === from.id && said?.message ? { message: String(said.message).slice(0, 300) } : {}),
        };
      }
      skippedScreens.push({ id: from.id, title: from.title, position: at + 1, ...(thrownOn.has(from.id) ? { error: thrownOn.get(from.id) } : {}) });
      return true;
    };
    const run = async () => {
      // The time limit counts only time with the tab in view: a browser slows the timers of a tab in the
      // background to about one a second, and a page that is fine was reported as "still going".
      let spent = 0;
      let lastTick = Date.now();
      const tick = () => {
        const t = Date.now();
        if (!(typeof document !== 'undefined' && document.hidden)) spent += t - lastTick;
        lastTick = t;
        return spent;
      };
      // Four seconds for the page to say hello, looked at every 20 ms.
      for (let i = 0; i < 200 && !heard; i += 1) await wait(20);
      if (!heard) { close(noWalk('the page did not start')); return; }
      // Then until its own scripts have run and the browser has given the frame its size (the helper says
      // so): a press before that finds an empty page. Four seconds at most with this tab in view (a script
      // file that never arrives), and a moment to draw the first screen. With the tab in the background the
      // browser draws nothing, so the frame never gets a size there: that time does not count, and the walk
      // goes on when the tab is looked at again.
      const inView = () => !(typeof document !== 'undefined' && document.hidden);
      for (let waited = 0; waited < 4000 && !started && !closed;) {
        await wait(20);
        if (inView()) waited += 20;
      }
      if (closed) return;
      await wait(100);
      if (contentsOnly) {
        const opened = await openEveryScreen();
        close({ ran: true, finished: false, steps: 0, stuck: null, contents: opened, scriptErrors: scriptErrors.slice(0, 5) });
        return;
      }
      let steps = 0;
      let stuck = null;
      let judge = walkJudge(repeatLimit);
      let sameShown = 0;
      let lastShown = '';
      let staysBare = false;
      let gainedAt = { furthest: -1, behind: 0 };
      const wordsSeen = new Set();
      const at = (kind, error = '') => ({ kind, screen: last.screen, button: last.button, answered: Object.keys(answers), error, ...place() });
      let freshStep = 0;
      let freshMs = 0;
      while (!finished) {
        const active = tick() - aiMs;
        // The presses and the time a screen took before the walk went past it are not the page's length.
        const stepLimit = maxSteps + skippedScreens.length * SKIP_STEPS;
        const msLimit = maxMs + skippedScreens.length * SKIP_MS;
        if (steps >= stepLimit || active > msLimit) {
          const going = steps - freshStep < PROGRESS_STEPS && active - freshMs < maxMs * PROGRESS_SHARE;
          // Still going forward at the stretched limits: nothing wrong was seen, the end was not reached in time.
          if (steps >= stepLimit * LIMIT_STRETCH || active > msLimit * LIMIT_STRETCH) { stuck = at(going ? 'slow' : 'long'); break; }
          if (!going) { stuck = at('long'); break; }
        }
        const acceptedBefore = accepted;
        refusal = '';
        freshThisPress = false;
        againThisPress = [];
        presses = steps;
        // eslint-disable-next-line no-await-in-loop
        const result = await skip();
        steps += 1;
        if (finished) break;
        if (freshThisPress) { freshStep = steps; freshMs = tick() - aiMs; }
        (result.pics || []).forEach((pic) => seenPics.add(pic));
        if (result.screen || result.button) last = { screen: result.screen || last.screen, button: result.button || last.button };
        // Recorded again on another screen: alone it replaced the earlier answer; next to a
        // question answered for the first time it is the page sending its answers along.
        againThisPress.forEach((name) => { if (freshThisPress) resent.add(name); else overwrites.set(name, (overwrites.get(name) || 0) + 1); });
        lastState = String(result.state || '');
        const press = { moved: result.moved, recorded: accepted > acceptedBefore, refused: Boolean(refusal), state: `${result.state}|${JSON.stringify(answers)}`, screen: lastState, fresh: freshThisPress, words: String(result.words || ''), waiting: Boolean(result.waiting) };
        const judged = judge(press);
        // same: stopped by itself on a screen that stays as it is; told apart from a screen with nothing to press.
        let kind = judged === 'same' ? 'halt' : judged;
        // With contents the walk knows the screen: the same one press after press, nothing new recorded
        // (a round of a repeated task is new), and the page has not gone on: it stays there. A press that
        // shows new words on that screen (a ranking of 48 states filled one tap at a time, pictures shown
        // one after another) or lands while the page waits for its own timer is not counted, and new words
        // start the count again (a timed screen that shows each picture in turn, 15 s apiece).
        if (contents && contents.length && showing) {
          const words = String(result.words || '');
          if (showing !== lastShown || freshThisPress) { sameShown = 0; wordsSeen.clear(); }
          else if (wordsSeen.has(words) && !result.waiting) sameShown += 1;
          else if (!wordsSeen.has(words)) sameShown = 0;
          wordsSeen.add(words);
          lastShown = showing;
          if (!kind && sameShown >= STAY_LIMIT) kind = 'stays';
          // Press after press on screens before the furthest one it has stood on (it took a chapter list or a
          // way back), nothing new recorded and no screen further on: the walk does not get past that one.
          // Presses on the furthest screen itself are not counted here (a long ranking, a slideshow).
          if (furthest > gainedAt.furthest || freshThisPress) gainedAt = { furthest, behind: 0 };
          else if (placeOf(showing) < furthest) gainedAt.behind += 1;
          if (!kind && gainedAt.behind >= WANDER_LIMIT) kind = 'stays';
          // Going round behind, and what is answered there again replaces answers already given: the
          // page's own button sent the participant back (a "continue" that goes to an earlier task).
          // Not a screen the walk cannot work: every participant goes the same way. (Not once the walk
          // has gone past a screen: its own presses then go back over what it answered.)
          if (kind === 'stays' && gainedAt.behind >= WANDER_LIMIT && wentBack && wentBack.redone.size && !skippedScreens.length) kind = 'goes_back';
        } else {
          // Without contents, the screen's heading: under the same heading, nothing new recorded, and the
          // page only going round screens it has already shown (no step forward within the screen either)
          // is a screen the walk cannot get past.
          const heading = String(result.screen || '');
          const words = String(result.words || '');
          if (heading !== lastShown || freshThisPress) { sameShown = 0; wordsSeen.clear(); }
          else if (wordsSeen.has(words)) sameShown += 1;
          wordsSeen.add(words);
          lastShown = heading;
          if (!kind && heading && sameShown >= STAY_LIMIT_BARE) { kind = 'halt'; staysBare = true; }
        }
        // Nothing moved on a screen of the contents: said as "stays at this screen", with what the page shows there.
        if (kind === 'halt' && contents && contents.length && showing && !result.bare) kind = 'stays';
        // The third refused submit for the same never-recorded questions: no press can change that.
        if (!finished && refusedTimes >= 3) kind = 'unrecorded';
        onPress?.({ ...press, screen: result.screen, button: result.button, kind });
        if (kind === 'unrecorded') {
          stuck = { ...at('unrecorded', completeRefusal), missing: refusedFor.split('|') };
          break;
        }
        if (kind === 'goes_back') {
          stuck = { ...at('goes_back'), from: titleOf(wentBack.fromId) || wentBack.fromId, to: titleOf(wentBack.toId) || wentBack.toId, questions: [...wentBack.redone].slice(0, 8) };
          break;
        }
        // A screen the helper cannot work (a map, a drawing, a drag board, a box it did not fill): a model
        // works it once or twice before the walk calls it a stop. Not for what the page itself refused.
        if (kind && ['halt', 'same', 'loop', 'refused', 'stays'].includes(kind) && !certainRefusal(kind, refusal) && !earlyMissing) {
          // eslint-disable-next-line no-await-in-loop
          if (await askModel()) { judge = walkJudge(repeatLimit); sameShown = 0; wordsSeen.clear(); staysBare = false; continue; }
          // Neither the program nor a model got past this screen: the walk goes on from the next one.
          // eslint-disable-next-line no-await-in-loop
          if (await skipScreen(kind, refusal)) { judge = walkJudge(repeatLimit); sameShown = 0; wordsSeen.clear(); staysBare = false; aiFailedHere = false; refusal = ''; lastShown = ''; gainedAt = { furthest, behind: 0 }; continue; }
        }
        if (kind) {
          // The page ended the survey here and stays: required questions have no answer on this path.
          // (Also a page that ends by itself, once, on an end screen with nothing to press: nothing was recorded since.)
          if (earlyMissing && (/^SPSite\.complete\(\) was refused/.test(refusal) || acceptedAtRefusal === accepted)) stuck = { ...at('early_end', completeRefusal), missing: earlyMissing, refused: earlyMissing.filter((name) => sdkRefused.has(name)).map((name) => ({ name, message: sdkRefused.get(name) })) };
          else stuck = at(certainRefusal(kind, refusal) ? 'mismatch' : kind, refusal);
          // A last screen (nothing to press, nothing pending) after answers were recorded, and the page
          // never called SPSite.complete(): what this participant answered is not submitted.
          if (stuck.kind === 'halt' && result.bare && accepted > 0 && completeCalls === 0) stuck.bare = true;
          if (stuck.kind === 'halt' && (judged === 'same' || staysBare)) stuck.same = true;
          // The program and then a model both worked this screen and pressing on still does not lead on:
          // said as "stays at this screen" (with `aiTried`). Still no proof: neither may manage the screen.
          if ((stuck.kind === 'halt' || stuck.kind === 'same') && !stuck.bare && aiFailedHere) { const { same, ...rest } = stuck; stuck = { ...rest, kind: 'stays' }; }
          break;
        }
      }
      // Went past one screen or more and still no end: reported where it first stopped, as without skipping.
      const wentPast = skippedScreens.length > 0;
      if (!finished && stuck && firstStop && ['halt', 'same', 'stays', 'loop', 'refused', 'long'].includes(stuck.kind)) { stuck = firstStop; skippedScreens.length = 0; }
      // A page whose script failed before it recorded anything did not really start ("Loading…"):
      // broken, whatever the helper saw. Later errors can come from the helper's own fast presses.
      if (!finished && stuck && stuck.kind !== 'long' && stuck.kind !== 'slow' && stuck.kind !== 'mismatch' && stuck.kind !== 'early_end' && scriptErrors.length && accepted === 0) stuck = { ...stuck, kind: 'broken', error: scriptErrors[0] };
      // What the page shows as its own message where the walk stopped ("Please upload a photo first").
      if (!finished && stuck && !stuck.message && stuck !== firstStop) {
        const said = await request('screen-message', {}, 3000);
        if (said?.message) stuck = { ...stuck, message: String(said.message).slice(0, 300) };
      }
      if (!finished && stuck && aiAsked.size) stuck = { ...stuck, aiTried: true };
      // The page's platform script says a picture has no file address a moment after it is drawn (it looks
      // twice, LATE_PROBLEM_MS apart): a last screen answered and submitted in one press is waited for.
      if (finished) await new Promise((done) => { setTimeout(done, LATE_PROBLEM_MS); });
      close({
        ran: true, finished, steps, stuck: finished ? null : stuck, skippedScreens: skippedScreens.slice(0, 60), hasContents: Boolean(contents && contents.length), aiHelped: aiHelped.slice(0, 10), imagesSeen: seenPics.size, recordedNames: Object.keys(answers), recordCounts: recordCountsOf(answers, questions), scriptErrors: scriptErrors.slice(0, 5), screenedOut: finished && screenedOut, skippedRequired: finished && !screenedOut ? skippedRequired : null, repeatedRounds: questionsWithRepeatedRounds(answers),
        // Recorded again on two or more other screens: every earlier answer of these questions was replaced.
        // (Not after a screen was gone past: the walk's own presses then go back over screens it has answered.)
        overwritten: wentPast ? [] : [...overwrites.entries()].filter(([name, times]) => times >= 2 && !resent.has(name)).map(([name]) => name),
        // Answered while the pictures the platform drew for that question (that round) were never read by the page.
        unseenMedia: [...unseen],
        // Pictures the page showed with no file address (src="" or "undefined"): an empty frame for the participant.
        blankPictures: blankPictures.slice(0, 5),
        // Choices a participant cannot tick by clicking their box (the page undoes that click).
        deadBoxes: deadBoxes.slice(0, 5),
        mismatches,
        // Rounds the page passed beyond the declared number: { name, declared, played, fromOne }.
        // fromOne: only the round right after the last one, and round 0 never came: the page counts from 1.
        extraRounds: [...roundsPast.entries()].map(([name, top]) => {
          const declared = byName.get(name).trialCount;
          return { name, declared, played: top + 1, fromOne: top === declared && !(roundsDone.get(name) || new Set()).has(0) };
        }),
      });
    };
    window.addEventListener('message', onMessage);
    // Stopped from outside: the frame goes at once (`close` does nothing after a walk that has ended).
    signal?.addEventListener?.('abort', () => close(noWalk('stopped')), { once: true });
    frame.srcdoc = prepareSiteDocument(html, {
      boot: { questions, media, survey: { ...survey, preview: contentsOnly }, answers: {} },
      allowedHosts,
      randomSeed: 20261130,
      previewScript: `window.__SP_WALK_ENDS__=true;${alt ? 'window.__SP_WALK_ALT__=true;' : ''}${edge ? 'window.__SP_WALK_EDGE__=true;' : ''}${SP_SITE_PREVIEW_TOOLS_SOURCE}`,
    });
    document.body.appendChild(frame);
    run();
  });
}

/**
 * Walk the page of a study as it is saved. `ran: false` when there is nothing to walk.
 *
 * The page is walked up to three times: once with the usual choices and,
 * unless that walk simply got stuck, again with other choices (the last
 * option of a single-choice question and the lowest number; then the first
 * choice and the highest number), to meet a path that ends the survey early
 * or skips a part.
 * - One walk reaches the end: the main part works. When another one ends
 *   the survey with required questions unanswered, those participants could
 *   never submit: `stuck.kind = 'early_end'` (with `missing`). The same when a
 *   walk reaches the end only after a refused submit sent it back to required
 *   questions its path had skipped (`stuck.recovered = true`). Also when
 *   another walk stops on a last screen (nothing to press) and the page never
 *   called SPSite.complete(): those answers are never handed in (`stuck.silent = true`).
 * - The page can be finished, and in a task that repeats it sent all earlier
 *   rounds again with every round: `stuck.kind = 'repeats'` (with `questions`).
 *   Every count of that question would come out too high.
 * - The page can be finished, and it recorded answers for an image question
 *   whose pictures it never read (it showed another question's picture, or
 *   none): `stuck.kind = 'unshown'` (with `questions`). Those answers would be
 *   stored with pictures the participant never saw.
 * - The page can be finished, and on the way it put a picture on screen with
 *   no file address (src="" or "undefined": it looked a file up and did not
 *   find it): `stuck.kind = 'blank'` (with `pictures`, what the page's own
 *   platform script said). The participant gets an empty frame there.
 * - The page can be finished, but a choice's box does not take a click (the
 *   page undoes it; only clicking the choice's words ticks it):
 *   `stuck.kind = 'deadbox'` (with `boxes`, the choices' words). Participants
 *   who click the box itself cannot go on.
 * - A walk the page screened out (SPSite.complete({ screenedOut: true })) has
 *   not seen the main part, so the other walk decides; both screened out is
 *   `stuck.kind = 'screened'`.
 * This is done with the files the library really holds. When that gets stuck
 * and the same walks with stand-in files added do not, the page needs more
 * files than the library has: `stuck.kind = 'few_files'` (with the folders' counts).
 */
export async function walkStudyPage(config, pool = [], projectPrefix = null, { walker = walkSite, contentsWalker = walkSite, ...options } = {}) {
  const html = config?.spSite?.html;
  if (!html) return noWalk('no page');
  const padded = walkBoot(config, pool, projectPrefix);
  if (!padded.questions.some((q) => q.kind !== 'display')) return noWalk('no questions');
  if (!padded.ready) return noWalk('needs files');
  // Questions for which the page sent, with every round, all the rounds before it again (any of the walks).
  const repeated = new Set();
  // Questions that hold one answer and were answered again on screen after screen (any of the walks).
  const overwritten = new Set();
  // Image questions answered without the page ever reading their pictures (any of the walks).
  const unshown = new Set();
  // Pictures some walk saw on screen with no file address (the participant gets an empty frame).
  const blank = new Set();
  // Choices some walk could not tick by clicking the box itself (only by clicking their words).
  const deadBoxes = new Set();
  // Questions for which the page passed a round beyond the declared number (any of the walks): the widest seen.
  const extraRounds = new Map();
  // The page can be finished, and what it stores would be counted wrongly or is lost: said only when nothing else is wrong.
  // Every question some walk recorded, and the script errors the page threw on a walk that reached the end.
  const recorded = new Set();
  const errors = new Set();
  let told = false;
  // A walk that reached the end says nothing about the parts it never met. Named for the researcher:
  // the questions no walk recorded (a part the page skips, or one only some choices lead to) and the
  // page's script errors (a round that threw and was passed over).
  const unmet = (result) => {
    if (!(result.ran && result.finished) || result.screenedOut || !told) return result;
    const neverRecorded = padded.questions.filter((q) => q.kind !== 'display' && !recorded.has(q.name)).map((q) => q.name);
    return { ...result, neverRecorded, scriptErrors: [...errors].slice(0, 3) };
  };
  // The page passed a round its question does not have (more rounds than declared, or counted from 1).
  // Where a walk stopped on it, or the submit was refused for it, that fault is named by its rounds; a
  // page that went on all the same reaches the end, and those rounds' answers were never stored (`silent`).
  const extraRound = (result) => {
    if (!result.ran || !extraRounds.size) return result;
    const stuck = result.stuck;
    if (!result.finished) {
      const named = stuck?.kind === 'mismatch' ? [...extraRounds.values()].find((item) => String(stuck.error || '').startsWith(`${item.name} repeats `))
        : stuck?.kind === 'early_end' ? [...extraRounds.values()].find((item) => (stuck.missing || []).includes(item.name)) : null;
      if (named) return { ...result, stuck: { ...stuck, rounds: named } };
      // The walk only did not get to the end (time ran out on a long page, a screen it could not work):
      // the refused round is proved all the same, and it outranks "may simply be long" (seen in Studio on
      // production, 2026-12-24: 20 rounds with real pictures did not fit the walk's time, and the page got
      // the grey line while rounds 6 to 11 had already been refused).
      if (stuck && !CERTAIN_KINDS.has(stuck.kind) && stuck.kind !== 'screened') {
        const [first] = extraRounds.values();
        return { ...result, stuck: { kind: 'mismatch', silent: true, rounds: first, was: stuck.kind, screen: stuck.screen || '', button: '', answered: stuck.answered || [], error: `${first.name} repeats ${first.declared} times and the page passed { trial: ${first.played - 1} }` } };
      }
      return result;
    }
    if (result.screenedOut) return result;
    const [first] = extraRounds.values();
    return { ...result, finished: false, stuck: { kind: 'mismatch', silent: true, rounds: first, screen: '', button: '', answered: [], error: `${first.name} repeats ${first.declared} times and the page passed { trial: ${first.played - 1} }` } };
  };
  const storedTwice = (found) => {
    const result = extraRound(unmet(found));
    if (!(result.ran && result.finished)) return result;
    if (repeated.size) return { ...result, finished: false, stuck: { kind: 'repeats', questions: [...repeated], screen: '', button: '', answered: [], error: '' } };
    if (overwritten.size) return { ...result, finished: false, stuck: { kind: 'overwrites', questions: [...overwritten], screen: '', button: '', answered: [], error: '' } };
    if (unshown.size) return { ...result, finished: false, stuck: { kind: 'unshown', questions: [...unshown], screen: '', button: '', answered: [], error: '' } };
    if (blank.size) return { ...result, finished: false, stuck: { kind: 'blank', pictures: [...blank].slice(0, 5), screen: '', button: '', answered: [], error: [...blank][0] } };
    if (deadBoxes.size) return { ...result, finished: false, stuck: { kind: 'deadbox', boxes: [...deadBoxes].slice(0, 5), screen: '', button: '', answered: [], error: [...deadBoxes][0] } };
    return result;
  };
  const run = (boot, extra = {}) => walker(html, {
    questions: boot.questions,
    media: boot.media,
    survey: { title: config.title || '', description: config.description || '', language: config.locale || '' },
    allowedHosts: config.spSite.allowedHosts || [],
    ...options,
    ...extra,
  }).then((result) => {
    (result.repeatedRounds || []).forEach((name) => repeated.add(name));
    (result.overwritten || []).forEach((name) => overwritten.add(name));
    (result.unseenMedia || []).forEach((name) => unshown.add(name));
    (result.blankPictures || []).forEach((text) => blank.add(text));
    (result.deadBoxes || []).forEach((text) => deadBoxes.add(text));
    (result.extraRounds || []).forEach((item) => {
      const before = extraRounds.get(item.name);
      if (!before || item.played > before.played) extraRounds.set(item.name, item);
    });
    if (Array.isArray(result.recordedNames)) told = true;
    (result.recordedNames || []).forEach((name) => recorded.add(name));
    if (result.ran && result.finished && !result.screenedOut) (result.scriptErrors || []).forEach((text) => errors.add(text));
    return { ...result, imagesGiven: boot.images };
  });
  // A value its own question refuses stops the walk at the first such question. One more walk
  // that lets those values through names every question that disagrees (`stuck.others`), so
  // they can be put right together instead of one per round of repair.
  const allMismatches = async (result, boot) => {
    if (!(result.ran && !result.finished && result.stuck?.kind === 'mismatch')) return result;
    const first = /^([^\s:]+)( trial \d+)?:/.exec(String(result.stuck.error || ''))?.[1] || '';
    let more = null;
    try { more = await run(boot, { lenient: true, maxMs: Math.min(30000, options.maxMs || 30000) }); } catch { more = null; }
    const others = (more?.mismatches || []).filter((m) => m.name && m.name !== first && m.error !== result.stuck.error);
    return others.length ? { ...result, stuck: { ...result.stuck, others } } : result;
  };
  // A walk that reached the end only because a refused submit sent it back to questions its path had skipped.
  const sentBack = (result) => (result.ran && result.finished && result.skippedRequired
    ? { ...result, finished: false, stuck: { kind: 'early_end', recovered: true, screen: result.skippedRequired.screen || '', button: '', answered: result.skippedRequired.answered, missing: result.skippedRequired.missing, error: `SPSite.complete() was refused: required questions are unanswered: ${result.skippedRequired.missing.join(', ')}` } }
    : result);
  // Another walk reached the end, and this one stopped on a last screen without the page ever submitting:
  // an early end the page forgot to hand in (`stuck.silent`). Only said next to a walk that passed, so a
  // screen the helper cannot work is never mistaken for it.
  const silentEnd = (result) => (result.ran && !result.finished && result.stuck?.kind === 'halt' && result.stuck.bare
    ? { ...result, stuck: { kind: 'early_end', silent: true, missing: [], screen: result.stuck.screen || '', button: '', answered: result.stuck.answered || [], error: 'The page stopped on a last screen and never called SPSite.complete()' } }
    : result);
  const early = (result) => result.ran && !result.finished && result.stuck?.kind === 'early_end';
  const done = (result) => result.ran && result.finished && !result.screenedOut;
  const shortMs = Math.min(30000, options.maxMs || 30000);
  const both = async (boot) => {
    // The three walks do not depend on one another and spend their time waiting (for the page's own
    // timers and its images), so they start together: the check takes as long as one walk, not three
    // (measured on a 36-step page: 4 s instead of 11 s). They are read in the old order, and a walk
    // whose result is not needed any more is stopped.
    const stop = typeof AbortController === 'function' ? new AbortController() : null;
    const signal = stop?.signal || null;
    const start = (extra) => { const walk = run(boot, { ...extra, signal }); walk.catch(() => null); return walk; };
    // Only the main walk may ask a model to work a screen; the other two are quick checks of other paths.
    const walks = [start({}), start({ alt: true, maxMs: shortMs, aiStep: null }), start({ edge: true, maxMs: shortMs, aiStep: null })];
    try {
      const first = sentBack(await walks[0]);
      // Simply stuck (or nothing to walk): reported as it is.
      if (!first.ran || (!first.finished && !early(first))) return first;
      const other = (result) => (done(first) ? silentEnd(result) : result);
      const second = other(sentBack(await walks[1]));
      if (!second.ran) return first;
      const pass = [first, second].find(done);
      const ended = [first, second].find(early);
      if (pass && !ended) {
        // Both fine so far: the walk with the first choices, only to meet an early end or a skipped part.
        const third = other(sentBack(await walks[2]));
        return early(third) ? { ...pass, finished: false, stuck: third.stuck } : pass;
      }
      if (pass) return ended ? { ...pass, finished: false, stuck: ended.stuck } : pass;
      // Neither walk saw the main part to its end.
      if (!second.finished && !early(second)) return second;
      if (ended) return ended;
      return { ...first, finished: false, stuck: { kind: 'screened', screen: '', button: '', answered: [], error: '' } };
    } finally {
      stop?.abort();
    }
  };
  // Every screen of the page's contents opened once, next to the walks.
  const contentsWalk = contentsWalker(html, {
    questions: padded.questions,
    media: padded.media,
    survey: { title: config.title || '', description: config.description || '', language: config.locale || '' },
    allowedHosts: config.spSite.allowedHosts || [],
    contentsOnly: true,
  }).catch(() => null);
  const withContents = async (found) => withScreens(found, await contentsWalk);
  if (!padded.padded) return withContents(storedTwice(await allMismatches(await both(padded), padded)));
  const real = walkBoot(config, pool, projectPrefix, { pad: false });
  const onReal = await both(real);
  const plainStuck = (result) => result.ran && !result.finished && !['early_end', 'screened', 'slow'].includes(result.stuck?.kind);
  if (!plainStuck(onReal)) return withContents(storedTwice(onReal));
  // Stopped without proof of a fault, and a round past the declared number was refused on the way: that is said now.
  if (extraRounds.size && !CERTAIN_KINDS.has(onReal.stuck.kind)) return withContents(storedTwice(onReal));
  const onPadded = await both(padded);
  if (onPadded.ran && !plainStuck(onPadded) && !['long', 'slow', 'loop'].includes(onReal.stuck.kind)) {
    const folders = Object.entries(real.media || {}).filter(([folder]) => folder !== '__page_files__')
      .map(([folder, items]) => ({ folder, count: Array.isArray(items) ? items.length : 0 }));
    return withContents({ ...onReal, stuck: { ...onReal.stuck, kind: 'few_files', was: onReal.stuck.kind, folders } });
  }
  return withContents(storedTwice(await allMismatches(onPadded, padded)));
}

// Kinds that name a certain fault of the page: kept over a screen of the contents that does not open.
const CERTAIN_KINDS = new Set(['mismatch', 'broken', 'early_end', 'repeats', 'overwrites', 'unshown', 'blank', 'deadbox', 'unrecorded', 'few_files', 'goes_back']);

/**
 * Stops that prove a fault of the page itself (a participant meets the same): a walk that ends on one
 * of these is certain. Shared by Studio's notice (StudioWalkCheck) and the server's walk (pageWalkRun).
 */
export const WALK_DEAD_KINDS = new Set(['mismatch', 'broken', 'early_end', 'repeats', 'overwrites', 'unshown', 'blank', 'deadbox', 'unrecorded', 'screen_broken', 'goes_back']);
/** Stops that only say the walk found no way forward: they prove nothing about the page. */
export const WALK_UNSURE_KINDS = new Set(['halt', 'stays', 'loop', 'refused', 'long']);

/**
 * A walk's result with what opening every screen of the page's contents found: `contents`
 * ({ total, broken }) or `noContents: true` for a page that gives none. A screen that does not
 * open is a fault of its own (`stuck.kind = 'screen_broken'`), unless the walk already found
 * a certain one.
 */
export function withScreens(found, opened) {
  if (!found?.ran) return found;
  const list = opened?.contents?.list;
  if (!Array.isArray(list) || !list.length) return { ...found, noContents: true };
  const broken = Array.isArray(opened.contents.broken) ? opened.contents.broken : [];
  const result = { ...found, contents: { total: list.length, titles: list.map((item) => item.title).slice(0, 60), broken } };
  if (!broken.length) return result;
  if (!found.finished && CERTAIN_KINDS.has(found.stuck?.kind)) return result;
  return { ...result, finished: false, stuck: { kind: 'screen_broken', broken, screen: broken[0].title, button: '', answered: found.stuck?.answered || found.recordedNames || [], error: broken[0].error } };
}
