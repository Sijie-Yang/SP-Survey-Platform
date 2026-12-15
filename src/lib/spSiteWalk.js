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
 * @returns {{ questions: object[], media: object, ready: boolean, images: number }} images = placeholder pictures handed out
 */
export function walkBoot(config, pool = [], projectPrefix = null) {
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
    const extra = plain(STAND_IN_FILES - fake.length);
    fake = fake.concat(wanted.flatMap((folder) => extra.map((name) => ({ name, folder: folder === SITE_MEDIA_ROOT ? '' : folder, type: 'image' }))));
  }
  const media = siteMediaFolders(fake.map((item, i) => ({ ...item, url: walkPlaceholder(n + i) })), config);
  const inFolders = Object.values(media || {}).reduce((sum, items) => sum + (Array.isArray(items) ? items.length : 0), 0);
  return { questions: buildSiteQuestions(copy), media, ready, images: n + inFolders };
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
  questions = [], media = {}, survey = {}, allowedHosts = [], maxSteps = 150, maxMs = 60000, repeatLimit = 15, onPress = null,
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
        done?.({ moved: Boolean(data.moved), screen: String(data.screen || ''), button: String(data.button || ''), state: String(data.state || ''), pics: Array.isArray(data.pics) ? data.pics : [] });
      } else if (data.type === 'answer') {
        const question = byName.get(data.name);
        const result = question
          ? applySiteAnswer(question, answers[data.name], data.value, { trial: data.trial, shown: data.shown, key: data.key }, media)
          : { ok: false, reason: `Unknown question "${data.name}"` };
        if (result.ok) {
          accepted += 1;
          if (result.stored == null) delete answers[data.name]; else answers[data.name] = result.stored;
        } else refusal = String(result.reason || 'answer refused');
        post({ type: 'result', requestId: data.requestId, name: data.name, stored: result.ok ? result.stored : undefined, result: result.ok ? { ok: true } : { ok: false, error: result.reason } });
      } else if (data.type === 'complete') {
        const missing = missingRequired(questions, answers);
        if (missing.length) {
          refusal = `SPSite.complete() was refused: required questions are unanswered: ${missing.join(', ')}`;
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
      let last = { screen: '', button: '' };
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
        if (kind) { stuck = at(certainRefusal(kind, refusal) ? 'mismatch' : kind, refusal); break; }
      }
      // A page whose script failed before it recorded anything did not really start ("Loading…"):
      // broken, whatever the helper saw. Later errors can come from the helper's own fast presses.
      if (!finished && stuck && stuck.kind !== 'long' && stuck.kind !== 'mismatch' && scriptErrors.length && accepted === 0) stuck = { ...stuck, kind: 'broken', error: scriptErrors[0] };
      close({ ran: true, finished, steps, stuck: finished ? null : stuck, imagesSeen: seenPics.size });
    };
    window.addEventListener('message', onMessage);
    frame.srcdoc = prepareSiteDocument(html, {
      boot: { questions, media, survey: { ...survey, preview: true }, answers: {} },
      allowedHosts,
      randomSeed: 20261130,
      previewScript: `window.__SP_WALK_ENDS__=true;${SP_SITE_PREVIEW_TOOLS_SOURCE}`,
    });
    document.body.appendChild(frame);
    run();
  });
}

/** Walk the page of a study as it is saved. `ran: false` when there is nothing to walk. */
export function walkStudyPage(config, pool = [], projectPrefix = null, options = {}) {
  const html = config?.spSite?.html;
  if (!html) return Promise.resolve(noWalk('no page'));
  const boot = walkBoot(config, pool, projectPrefix);
  if (!boot.questions.some((q) => q.kind !== 'display')) return Promise.resolve(noWalk('no questions'));
  if (!boot.ready) return Promise.resolve(noWalk('needs files'));
  return walkSite(html, {
    questions: boot.questions,
    media: boot.media,
    survey: { title: config.title || '', description: config.description || '', language: config.locale || '' },
    allowedHosts: config.spSite.allowedHosts || [],
    ...options,
  }).then((result) => ({ ...result, imagesGiven: boot.images }));
}
