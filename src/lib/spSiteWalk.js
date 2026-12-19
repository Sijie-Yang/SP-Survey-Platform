/**
 * Walk-through check for an SP-Scheme page: can a participant get from the
 * first screen to SPSite.complete()?
 *
 * The import check reads a page; it cannot tell whether its buttons lead
 * anywhere (a "Next" that records the answer and stays on the same screen
 * passes every static check). So the page is started in a hidden sandboxed
 * frame, exactly as the preview starts it, and the preview's own "next
 * screen" helper (spSitePreviewTools) presses through it: answer what is
 * empty, press the forward button, again and again. Answers are checked with
 * the same code as a real response. Nothing is saved.
 *
 * Browser only (Studio). Images are plain coloured placeholders under the
 * library's own file names, so no file is downloaded.
 */
import { applySiteAnswer, buildSiteQuestions, exampleNamesFor, folderMediaKind, missingRequired, prepareSiteDocument, siteMediaFolderNames, siteMediaFolders, SITE_MEDIA_ROOT } from './spSite';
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
      const stand = own.length ? exampleNamesFor(own, where, STAND_IN_FILES) : plain(STAND_IN_FILES);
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
  return (kind === 'refused' || kind === 'halt' || kind === 'loop') && Boolean(reason) && CERTAIN_REFUSAL.test(String(reason));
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

const noWalk = (reason) => ({ ran: false, finished: false, steps: 0, stuck: null, problems: [], imagesSeen: 0, reason });

/**
 * Press through the page until it calls SPSite.complete() or stops moving.
 * @returns {Promise<{
 *   ran: boolean, finished: boolean, steps: number, problems: string[], imagesSeen: number,
 *   stuck: null | { kind: 'loop'|'mismatch'|'broken'|'refused'|'halt'|'long', screen: string, button: string, answered: string[], error: string },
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
 *   long    = still going after maxSteps / maxMs (not judged).
 * `onPress` is told every press (for looking into a walk).
 */
export function walkSite(html, {
  questions = [], media = {}, survey = {}, allowedHosts = [], maxSteps = 150, maxMs = 60000, repeatLimit = 15, onPress = null, alt = false, edge = false, lenient = false, signal = null,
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
    Object.assign(frame.style, { position: 'fixed', left: '-12000px', top: '0', width: '1024px', height: '768px', border: '0', visibility: 'hidden' });
    const byName = new Map(questions.map((q) => [q.name, q]));
    const answers = {};
    const problems = [];
    const scriptErrors = [];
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
    // A submit the platform refused although the participant was already past the unanswered questions
    // (the page skipped them on this path): kept even when the page then sends the participant back.
    let skippedRequired = null;
    let last = { screen: '', button: '' };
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
    let againThisPress = [];
    // lenient: values a question refuses are let through and listed, to find every such question in one walk.
    const mismatches = [];
    const forgiven = new Set();
    const order = new Map(questions.map((q, i) => [q.name, i]));
    const seenPics = new Set();
    const sdkRefused = new Map();
    const post = (message) => frame.contentWindow?.postMessage({ source: 'sp-site-host', ...message }, '*');
    // Position, files, records and the shared table answer from memory; the position is a made-up
    // point, so the walk never asks the researcher's browser for theirs.
    const services = createMemoryServices({ fakeLocation: true });
    const onMessage = (event) => {
      const data = event.data;
      if (event.source !== frame.contentWindow || !data || data.source !== 'sp-site') return;
      heard = true;
      if (answerServiceRequest(data, { services, reply: (message) => post(JSON.parse(JSON.stringify(message))) })) return;
      if (data.type === 'preview-started') {
        started = true;
      } else if (data.type === 'hello') {
        post({ type: 'init', questions, survey: { ...survey, preview: true }, answers, media });
      } else if (data.type === 'refused') {
        // An answer the page's own platform script refused before sending it (a slider that was not moved).
        const name = String(data.name || '');
        if (name && !sdkRefused.has(name)) sdkRefused.set(name, String(data.message || '').slice(0, 200));
      } else if (data.type === 'problem' && data.kind !== 'resource') {
        const text = String(data.message || '');
        if (text && !problems.includes(text)) problems.push(text);
        // Autoplay refused in the hidden frame (no user gesture) is the walk's doing, not the page's.
        if (text && data.kind === 'script' && !AUTOPLAY_REFUSED.test(text) && !scriptErrors.includes(text)) scriptErrors.push(text);
      } else if (data.type === 'preview-skip-done') {
        const done = pending[data.requestId];
        delete pending[data.requestId];
        done?.({ moved: Boolean(data.moved), screen: String(data.screen || ''), button: String(data.button || ''), state: String(data.state || ''), words: String(data.words || ''), waiting: data.waiting === true, pics: Array.isArray(data.pics) ? data.pics : [], bare: data.bare === true });
      } else if (data.type === 'answer') {
        const question = byName.get(data.name);
        const result = question
          ? applySiteAnswer(question, answers[data.name], data.value, { trial: data.trial, shown: data.shown, key: data.key, screen: data.screen }, media)
          : { ok: false, reason: `Unknown question "${data.name}"` };
        if (result.ok) {
          accepted += 1;
          if (result.stored == null) delete answers[data.name]; else answers[data.name] = result.stored;
          const marks = recordedMarks.get(data.name) || new Set();
          // Files the platform made out in what the page says it showed (not times or other notes put there).
          const newest = result.stored?.trials?.[result.stored.trials.length - 1];
          const shownMark = data.shown != null && newest?.shown_images?.length ? `s:${JSON.stringify(newest.shown_images)}` : '';
          const mark = data.key != null ? `k:${data.key}` : (data.trial != null ? `t:${data.trial}` : shownMark);
          if (!recordedMarks.has(data.name) || (mark && !marks.has(mark))) freshThisPress = true;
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
        const missing = screenedOut ? [] : missingRequired(questions, answers).filter((name) => !forgiven.has(name));
        earlyMissing = missing.length ? missing : null;
        if (missing.length && !skippedRequired) {
          const reached = Math.max(-1, ...Object.keys(answers).map((name) => order.get(name) ?? -1));
          const behind = missing.filter((name) => (order.get(name) ?? Infinity) < reached);
          if (behind.length) skippedRequired = { missing: behind, screen: last.screen, answered: Object.keys(answers) };
        }
        if (missing.length) {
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
      let steps = 0;
      let stuck = null;
      const judge = walkJudge(repeatLimit);
      const at = (kind, error = '') => ({ kind, screen: last.screen, button: last.button, answered: Object.keys(answers), error });
      while (!finished) {
        if (steps >= maxSteps || tick() > maxMs) { stuck = at('long'); break; }
        const acceptedBefore = accepted;
        refusal = '';
        freshThisPress = false;
        againThisPress = [];
        presses = steps;
        // eslint-disable-next-line no-await-in-loop
        const result = await skip();
        steps += 1;
        if (finished) break;
        (result.pics || []).forEach((pic) => seenPics.add(pic));
        if (result.screen || result.button) last = { screen: result.screen || last.screen, button: result.button || last.button };
        // Recorded again on another screen: alone it replaced the earlier answer; next to a
        // question answered for the first time it is the page sending its answers along.
        againThisPress.forEach((name) => { if (freshThisPress) resent.add(name); else overwrites.set(name, (overwrites.get(name) || 0) + 1); });
        lastState = String(result.state || '');
        const press = { moved: result.moved, recorded: accepted > acceptedBefore, refused: Boolean(refusal), state: `${result.state}|${JSON.stringify(answers)}`, screen: lastState, fresh: freshThisPress, words: String(result.words || ''), waiting: Boolean(result.waiting) };
        const judged = judge(press);
        // same: stopped by itself on a screen that stays as it is; told apart from a screen with nothing to press.
        const kind = judged === 'same' ? 'halt' : judged;
        onPress?.({ ...press, screen: result.screen, button: result.button, kind });
        if (kind) {
          // The page ended the survey here and stays: required questions have no answer on this path.
          // (Also a page that ends by itself, once, on an end screen with nothing to press: nothing was recorded since.)
          if (earlyMissing && (/^SPSite\.complete\(\) was refused/.test(refusal) || acceptedAtRefusal === accepted)) stuck = { ...at('early_end', completeRefusal), missing: earlyMissing, refused: earlyMissing.filter((name) => sdkRefused.has(name)).map((name) => ({ name, message: sdkRefused.get(name) })) };
          else stuck = at(certainRefusal(kind, refusal) ? 'mismatch' : kind, refusal);
          // A last screen (nothing to press, nothing pending) after answers were recorded, and the page
          // never called SPSite.complete(): what this participant answered is not submitted.
          if (stuck.kind === 'halt' && result.bare && accepted > 0 && completeCalls === 0) stuck.bare = true;
          if (stuck.kind === 'halt' && judged === 'same') stuck.same = true;
          break;
        }
      }
      // A page whose script failed before it recorded anything did not really start ("Loading…"):
      // broken, whatever the helper saw. Later errors can come from the helper's own fast presses.
      if (!finished && stuck && stuck.kind !== 'long' && stuck.kind !== 'mismatch' && stuck.kind !== 'early_end' && scriptErrors.length && accepted === 0) stuck = { ...stuck, kind: 'broken', error: scriptErrors[0] };
      close({
        ran: true, finished, steps, stuck: finished ? null : stuck, imagesSeen: seenPics.size, recordedNames: Object.keys(answers), recordCounts: recordCountsOf(answers, questions), scriptErrors: scriptErrors.slice(0, 5), screenedOut: finished && screenedOut, skippedRequired: finished && !screenedOut ? skippedRequired : null, repeatedRounds: questionsWithRepeatedRounds(answers),
        // Recorded again on two or more other screens: every earlier answer of these questions was replaced.
        overwritten: [...overwrites.entries()].filter(([name, times]) => times >= 2 && !resent.has(name)).map(([name]) => name),
        mismatches,
      });
    };
    window.addEventListener('message', onMessage);
    // Stopped from outside: the frame goes at once (`close` does nothing after a walk that has ended).
    signal?.addEventListener?.('abort', () => close(noWalk('stopped')), { once: true });
    frame.srcdoc = prepareSiteDocument(html, {
      boot: { questions, media, survey: { ...survey, preview: true }, answers: {} },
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
 * - A walk the page screened out (SPSite.complete({ screenedOut: true })) has
 *   not seen the main part, so the other walk decides; both screened out is
 *   `stuck.kind = 'screened'`.
 * This is done with the files the library really holds. When that gets stuck
 * and the same walks with stand-in files added do not, the page needs more
 * files than the library has: `stuck.kind = 'few_files'` (with the folders' counts).
 */
export async function walkStudyPage(config, pool = [], projectPrefix = null, { walker = walkSite, ...options } = {}) {
  const html = config?.spSite?.html;
  if (!html) return noWalk('no page');
  const padded = walkBoot(config, pool, projectPrefix);
  if (!padded.questions.some((q) => q.kind !== 'display')) return noWalk('no questions');
  if (!padded.ready) return noWalk('needs files');
  // Questions for which the page sent, with every round, all the rounds before it again (any of the walks).
  const repeated = new Set();
  // Questions that hold one answer and were answered again on screen after screen (any of the walks).
  const overwritten = new Set();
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
  const storedTwice = (found) => {
    const result = unmet(found);
    if (!(result.ran && result.finished)) return result;
    if (repeated.size) return { ...result, finished: false, stuck: { kind: 'repeats', questions: [...repeated], screen: '', button: '', answered: [], error: '' } };
    if (overwritten.size) return { ...result, finished: false, stuck: { kind: 'overwrites', questions: [...overwritten], screen: '', button: '', answered: [], error: '' } };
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
    const walks = [start({}), start({ alt: true, maxMs: shortMs }), start({ edge: true, maxMs: shortMs })];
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
  if (!padded.padded) return storedTwice(await allMismatches(await both(padded), padded));
  const real = walkBoot(config, pool, projectPrefix, { pad: false });
  const onReal = await both(real);
  const plainStuck = (result) => result.ran && !result.finished && !['early_end', 'screened'].includes(result.stuck?.kind);
  if (!plainStuck(onReal)) return storedTwice(onReal);
  const onPadded = await both(padded);
  if (onPadded.ran && !plainStuck(onPadded) && !['long', 'loop'].includes(onReal.stuck.kind)) {
    const folders = Object.entries(real.media || {}).filter(([folder]) => folder !== '__page_files__')
      .map(([folder, items]) => ({ folder, count: Array.isArray(items) ? items.length : 0 }));
    return { ...onReal, stuck: { ...onReal.stuck, kind: 'few_files', was: onReal.stuck.kind, folders } };
  }
  return storedTwice(await allMismatches(onPadded, padded));
}
