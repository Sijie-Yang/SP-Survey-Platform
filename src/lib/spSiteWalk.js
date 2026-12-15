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
 * @returns {(press: { moved: boolean, recorded: boolean, refused: boolean, state: string }) => null|'loop'|'refused'|'halt'}
 */
export function walkJudge(repeatLimit = 15) {
  const seen = new Set();
  let idle = 0;
  let repeats = 0;
  let recordedRepeats = 0;
  return ({ moved, recorded, refused, state }) => {
    if (!moved && !recorded) {
      idle += 1;
      return idle >= 2 ? (refused ? 'refused' : 'halt') : null;
    }
    idle = 0;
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
const CERTAIN_REFUSAL = /Expected a number|must be a number from|Expected an object|Expected true or false|Expected one of|Unknown question|Unknown dimension|repeats \d+ times/;

/** A refusal the helper cannot have caused: the declaration and the page disagree. */
export function certainRefusal(kind, reason) {
  return (kind === 'refused' || kind === 'halt' || kind === 'loop') && Boolean(reason) && CERTAIN_REFUSAL.test(String(reason));
}

const AUTOPLAY_REFUSED = /play\(\) failed|NotAllowedError|didn't interact|autoplay/i;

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
  questions = [], media = {}, survey = {}, allowedHosts = [], maxSteps = 150, maxMs = 60000, repeatLimit = 15, onPress = null, alt = false, edge = false,
} = {}) {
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
    const order = new Map(questions.map((q, i) => [q.name, i]));
    const seenPics = new Set();
    const post = (message) => frame.contentWindow?.postMessage({ source: 'sp-site-host', ...message }, '*');
    const onMessage = (event) => {
      const data = event.data;
      if (event.source !== frame.contentWindow || !data || data.source !== 'sp-site') return;
      heard = true;
      if (data.type === 'hello') {
        post({ type: 'init', questions, survey: { ...survey, preview: true }, answers, media });
      } else if (data.type === 'problem' && data.kind !== 'resource') {
        const text = String(data.message || '');
        if (text && !problems.includes(text)) problems.push(text);
        // Autoplay refused in the hidden frame (no user gesture) is the walk's doing, not the page's.
        if (text && data.kind === 'script' && !AUTOPLAY_REFUSED.test(text) && !scriptErrors.includes(text)) scriptErrors.push(text);
      } else if (data.type === 'preview-skip-done') {
        const done = pending[data.requestId];
        delete pending[data.requestId];
        done?.({ moved: Boolean(data.moved), screen: String(data.screen || ''), button: String(data.button || ''), state: String(data.state || ''), pics: Array.isArray(data.pics) ? data.pics : [], bare: data.bare === true });
      } else if (data.type === 'answer') {
        const question = byName.get(data.name);
        const result = question
          ? applySiteAnswer(question, answers[data.name], data.value, { trial: data.trial, shown: data.shown, key: data.key, screen: data.screen }, media)
          : { ok: false, reason: `Unknown question "${data.name}"` };
        if (result.ok) {
          accepted += 1;
          if (result.stored == null) delete answers[data.name]; else answers[data.name] = result.stored;
        } else refusal = String(result.reason || 'answer refused');
        post({ type: 'result', requestId: data.requestId, name: data.name, stored: result.ok ? result.stored : undefined, result: result.ok ? { ok: true } : { ok: false, error: result.reason } });
      } else if (data.type === 'complete') {
        completeCalls += 1;
        // The page ends the survey early on purpose (a participant who does not qualify).
        if (data.screenedOut === true) screenedOut = true;
        const missing = screenedOut ? [] : missingRequired(questions, answers);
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
      const started = Date.now();
      for (let i = 0; i < 40 && !heard; i += 1) await wait(100);
      if (!heard) { close(noWalk('the page did not start')); return; }
      await wait(300);
      let steps = 0;
      let stuck = null;
      const judge = walkJudge(repeatLimit);
      const at = (kind, error = '') => ({ kind, screen: last.screen, button: last.button, answered: Object.keys(answers), error });
      while (!finished) {
        if (steps >= maxSteps || Date.now() - started > maxMs) { stuck = at('long'); break; }
        const acceptedBefore = accepted;
        refusal = '';
        // eslint-disable-next-line no-await-in-loop
        const result = await skip();
        steps += 1;
        if (finished) break;
        (result.pics || []).forEach((pic) => seenPics.add(pic));
        if (result.screen || result.button) last = { screen: result.screen || last.screen, button: result.button || last.button };
        const press = { moved: result.moved, recorded: accepted > acceptedBefore, refused: Boolean(refusal), state: `${result.state}|${JSON.stringify(answers)}` };
        const kind = judge(press);
        onPress?.({ ...press, screen: result.screen, button: result.button, kind });
        if (kind) {
          // The page ended the survey here and stays: required questions have no answer on this path.
          // (Also a page that ends by itself, once, on an end screen with nothing to press: nothing was recorded since.)
          if (earlyMissing && (/^SPSite\.complete\(\) was refused/.test(refusal) || acceptedAtRefusal === accepted)) stuck = { ...at('early_end', completeRefusal), missing: earlyMissing };
          else stuck = at(certainRefusal(kind, refusal) ? 'mismatch' : kind, refusal);
          // A last screen (nothing to press, nothing pending) after answers were recorded, and the page
          // never called SPSite.complete(): what this participant answered is not submitted.
          if (stuck.kind === 'halt' && result.bare && accepted > 0 && completeCalls === 0) stuck.bare = true;
          break;
        }
      }
      // A page whose script failed before it recorded anything did not really start ("Loading…"):
      // broken, whatever the helper saw. Later errors can come from the helper's own fast presses.
      if (!finished && stuck && stuck.kind !== 'long' && stuck.kind !== 'mismatch' && stuck.kind !== 'early_end' && scriptErrors.length && accepted === 0) stuck = { ...stuck, kind: 'broken', error: scriptErrors[0] };
      close({ ran: true, finished, steps, stuck: finished ? null : stuck, imagesSeen: seenPics.size, screenedOut: finished && screenedOut, skippedRequired: finished && !screenedOut ? skippedRequired : null, repeatedRounds: questionsWithRepeatedRounds(answers) });
    };
    window.addEventListener('message', onMessage);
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
  // The page can be finished, and what it stores would be counted wrongly: said only when nothing else is wrong.
  const storedTwice = (result) => (result.ran && result.finished && repeated.size
    ? { ...result, finished: false, stuck: { kind: 'repeats', questions: [...repeated], screen: '', button: '', answered: [], error: '' } }
    : result);
  const run = (boot, extra = {}) => walker(html, {
    questions: boot.questions,
    media: boot.media,
    survey: { title: config.title || '', description: config.description || '', language: config.locale || '' },
    allowedHosts: config.spSite.allowedHosts || [],
    ...options,
    ...extra,
  }).then((result) => {
    (result.repeatedRounds || []).forEach((name) => repeated.add(name));
    return { ...result, imagesGiven: boot.images };
  });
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
    const first = sentBack(await run(boot));
    // Simply stuck (or nothing to walk): reported as it is.
    if (!first.ran || (!first.finished && !early(first))) return first;
    const other = (result) => (done(first) ? silentEnd(result) : result);
    const second = other(sentBack(await run(boot, { alt: true, maxMs: shortMs })));
    if (!second.ran) return first;
    const pass = [first, second].find(done);
    const ended = [first, second].find(early);
    if (pass && !ended) {
      // Both fine so far: one more walk with the first choices, only to meet an early end or a skipped part.
      const third = other(sentBack(await run(boot, { edge: true, maxMs: shortMs })));
      return early(third) ? { ...pass, finished: false, stuck: third.stuck } : pass;
    }
    if (pass) return ended ? { ...pass, finished: false, stuck: ended.stuck } : pass;
    // Neither walk saw the main part to its end.
    if (!second.finished && !early(second)) return second;
    if (ended) return ended;
    return { ...first, finished: false, stuck: { kind: 'screened', screen: '', button: '', answered: [], error: '' } };
  };
  if (!padded.padded) return storedTwice(await both(padded));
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
  return storedTwice(onPadded);
}
