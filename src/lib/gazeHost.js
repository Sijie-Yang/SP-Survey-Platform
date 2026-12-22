/**
 * Webcam eye tracking, the platform's side (SPSite.gaze in the page's SDK, spSite.js).
 *
 * The camera is opened by the platform's own page, never by the participant page: the page
 * only gets places on the screen. The video stays in the browser; no picture is kept or sent.
 *   calibrate({ lang })  a full-screen layer over the page: the camera picture to sit right,
 *                        then 9 dots to look at, then 4 dots to check. { ok, error, accuracy }
 *   start(onPoint)       every new guess { x, y, clock_ms } (x, y in the platform page's pixels)
 *   stop()               no more guesses (the camera stays on until dispose)
 *   dispose()            camera off
 * Face landmarks: MediaPipe Face Landmarker (Apache-2.0), served by the platform itself from
 * /vendor/mediapipe/<version>/ so it also loads where Google's servers are blocked.
 */
import { fitGaze, gazeError, gazeFeatures, gazeSmoother } from './gazeModel';

export const MEDIAPIPE_BASE = '/vendor/mediapipe/1.5.0';

const TEXT = {
  zh: {
    title: '眼动校准',
    intro: '请让脸在画面中间、光线照在脸上，坐好后尽量不要移动头部。接下来屏幕上会依次出现小圆点，每出现一个就一直盯着它，直到它消失。',
    start: '开始校准',
    skip: '跳过',
    loading: '正在准备摄像头…',
    noFace: '画面里没有找到你的脸。请坐到摄像头正前方，让光线照在脸上，再按“开始校准”。',
    check: '再看 4 个点，用来检查准不准。',
    denied: '没有得到摄像头权限。',
  },
  en: {
    title: 'Eye tracking set-up',
    intro: 'Keep your face in the middle of the picture with light on it, sit comfortably and keep your head still. Dots will appear one at a time: look at each dot until it disappears.',
    start: 'Start',
    skip: 'Skip',
    loading: 'Getting the camera ready…',
    noFace: 'Your face was not found in the picture. Sit in front of the camera with light on your face, then press Start.',
    check: 'Four more dots to check how well it works.',
    denied: 'The camera was not allowed.',
  },
};

/** Calibration worse than this (mean error, share of the screen width) is refused as 'poor'. */
export const POOR_ACCURACY = 0.25;

const CAL_POINTS = [[0.1, 0.1], [0.5, 0.1], [0.9, 0.1], [0.1, 0.5], [0.5, 0.5], [0.9, 0.5], [0.1, 0.9], [0.5, 0.9], [0.9, 0.9]];
const CHECK_POINTS = [[0.3, 0.3], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7]];

async function defaultLoadLandmarker() {
  const { FilesetResolver, FaceLandmarker } = await import('@mediapipe/tasks-vision');
  const fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_BASE);
  return FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `${MEDIAPIPE_BASE}/face_landmarker.task`, delegate: 'GPU' },
    runningMode: 'VIDEO',
    numFaces: 1,
  });
}

/** The same items in a random order (Fisher–Yates). */
export function shuffled(list, random = Math.random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export function createGazeHost({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  loadLandmarker = defaultLoadLandmarker,
  getUserMedia = (c) => win.navigator.mediaDevices.getUserMedia(c),
  random = Math.random,
} = {}) {
  let stream = null;
  let video = null;
  let landmarker = null;
  let model = null;
  let loop = null;
  let listener = null;
  let lastFeatures = null;
  let lastVideoTime = -1;
  const smoother = gazeSmoother(5);

  async function camera() {
    if (stream) return { ok: true };
    if (!win?.navigator?.mediaDevices?.getUserMedia) return { ok: false, error: 'unsupported' };
    try {
      stream = await getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    } catch (err) {
      return { ok: false, error: /NotAllowed|Permission|Security/i.test(String(err?.name || err)) ? 'denied' : 'no_camera' };
    }
    video = doc.createElement('video');
    video.muted = true; video.playsInline = true; video.autoplay = true;
    video.setAttribute('playsinline', '');
    video.srcObject = stream;
    try { await video.play(); } catch { /* starts once shown */ }
    return { ok: true };
  }

  async function ready() {
    if (landmarker) return { ok: true };
    try { landmarker = await loadLandmarker(); } catch (err) { return { ok: false, error: 'load_failed', message: String(err?.message || err).slice(0, 200) }; }
    return { ok: true };
  }

  // One frame's numbers (null: no face or a blink). Runs MediaPipe at most once per video frame.
  function frame() {
    if (!landmarker || !video || video.readyState < 2) return lastFeatures;
    if (video.currentTime === lastVideoTime) return lastFeatures;
    lastVideoTime = video.currentTime;
    try {
      const res = landmarker.detectForVideo(video, win.performance.now());
      lastFeatures = gazeFeatures(res?.faceLandmarks?.[0]);
    } catch { lastFeatures = null; }
    return lastFeatures;
  }

  function runLoop() {
    if (loop) return;
    const tick = () => {
      loop = win.requestAnimationFrame(tick);
      const f = frame();
      if (!f || !model || !listener) return;
      const guess = model.predict(f);
      if (!guess) return;
      const s = smoother.push(guess);
      listener({ x: s.x * win.innerWidth, y: s.y * win.innerHeight, clock_ms: Math.round((win.performance.timeOrigin + win.performance.now()) * 10) / 10 });
    };
    loop = win.requestAnimationFrame(tick);
  }

  // Collect numbers for `ms` while a dot is shown (or until `enough` of them).
  async function collect(ms, enough = Infinity) {
    const out = [];
    const end = win.performance.now() + ms;
    while (win.performance.now() < end && out.length < enough) {
      const f = frame();
      if (f && out[out.length - 1] !== f) out.push(f);
      // eslint-disable-next-line no-await-in-loop
      await wait(30);
    }
    return out;
  }

  function layer(t) {
    const box = doc.createElement('div');
    box.setAttribute('data-sp-gaze', '');
    box.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:#f4f4f2;color:#1f2224;font:16px/1.5 system-ui,sans-serif;';
    const panel = doc.createElement('div');
    panel.style.cssText = 'max-width:520px;margin:8vh auto 0;padding:20px;text-align:center;';
    const h = doc.createElement('h2'); h.textContent = t.title; h.style.cssText = 'margin:0 0 8px;font-size:1.3rem;';
    const p = doc.createElement('p'); p.textContent = t.intro; p.style.cssText = 'margin:0 0 12px;color:#4a4f55;';
    video.style.cssText = 'width:320px;max-width:80vw;border-radius:10px;transform:scaleX(-1);background:#000;display:block;margin:0 auto;';
    const msg = doc.createElement('p'); msg.style.cssText = 'min-height:1.5em;color:#b3261e;margin:10px 0 0;';
    const row = doc.createElement('div'); row.style.cssText = 'margin-top:14px;display:flex;gap:10px;justify-content:center;';
    const go = doc.createElement('button'); go.type = 'button'; go.textContent = t.start;
    go.style.cssText = 'padding:12px 24px;border:0;border-radius:10px;background:#24578f;color:#fff;font:inherit;font-weight:600;cursor:pointer;';
    const skip = doc.createElement('button'); skip.type = 'button'; skip.textContent = t.skip;
    skip.style.cssText = 'padding:12px 20px;border:1px solid #24578f;border-radius:10px;background:#fff;color:#24578f;font:inherit;cursor:pointer;';
    row.append(go, skip);
    panel.append(h, p, video, msg, row);
    box.append(panel);
    doc.body.append(box);
    return { box, panel, msg, go, skip };
  }

  // Keeps the camera's video in the page, invisible, so it goes on playing while the images are tracked.
  function park() {
    if (!video) return;
    video.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none;';
    if (video.parentNode !== doc.body) doc.body.append(video);
    try { const pr = video.play(); if (pr?.catch) pr.catch(() => {}); } catch { /* already playing */ }
  }

  async function dots(box, points, ms) {
    const pairs = [];
    for (const [x, y] of points) {
      const dotEl = doc.createElement('div');
      dotEl.style.cssText = `position:fixed;left:${x * 100}%;top:${y * 100}%;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:#d1242f;box-shadow:0 0 0 6px rgba(209,36,47,.25);transition:transform ${ms}ms linear;`;
      box.append(dotEl);
      win.requestAnimationFrame(() => { dotEl.style.transform = 'scale(0.45)'; });
      // eslint-disable-next-line no-await-in-loop
      await wait(Math.min(600, ms / 3));
      // eslint-disable-next-line no-await-in-loop
      const got = await collect(ms - Math.min(600, ms / 3));
      dotEl.remove();
      pairs.push({ x, y, features: got });
    }
    return pairs;
  }

  return {
    async calibrate({ lang = 'en' } = {}) {
      const t = TEXT[/^zh/i.test(String(lang)) ? 'zh' : 'en'];
      const cam = await camera();
      if (!cam.ok) return cam;
      const ui = layer(t);
      try {
        ui.msg.style.color = '#4a4f55'; ui.msg.textContent = t.loading;
        const loaded = await ready();
        if (!loaded.ok) return loaded;
        // The first look at a frame is slow (the model warms up): do it now, not during a dot.
        await collect(4000, 1);
        ui.msg.textContent = '';
        ui.msg.style.color = '#b3261e';
        // Wait for the participant: Start (face must be seen) or Skip.
        for (;;) {
          // eslint-disable-next-line no-await-in-loop
          const choice = await new Promise((resolve) => { ui.go.onclick = () => resolve('go'); ui.skip.onclick = () => resolve('skip'); });
          if (choice === 'skip') return { ok: false, error: 'skipped' };
          // eslint-disable-next-line no-await-in-loop
          const seen = (await collect(3000, 3)).length;
          if (seen >= 3) break;
          ui.msg.textContent = t.noFace;
        }
        ui.panel.style.display = 'none';
        // In a random order: shown row by row, a head that slowly moves during the dots would be learnt as
        // "looking further down", and every later guess would drift that way.
        const cal = await dots(ui.box, shuffled(CAL_POINTS, random), 1800);
        const samples = cal.flatMap((d) => d.features.map((f) => ({ f, x: d.x, y: d.y })));
        const fitted = fitGaze(samples);
        if (!fitted) return { ok: false, error: 'no_face' };
        const note = doc.createElement('p');
        note.textContent = t.check;
        note.style.cssText = 'position:fixed;top:40%;left:0;right:0;text-align:center;color:#4a4f55;margin:0;';
        ui.box.append(note);
        await wait(1200);
        note.remove();
        const check = await dots(ui.box, shuffled(CHECK_POINTS, random), 1500);
        const pairs = check.map((d) => {
          const guesses = d.features.map((f) => fitted.predict(f)).filter(Boolean);
          if (!guesses.length) return { x: d.x, y: d.y, guess: null };
          const mid = (k) => guesses.map((g) => g[k]).sort((a, b) => a - b)[Math.floor(guesses.length / 2)];
          return { x: d.x, y: d.y, guess: { x: mid('x'), y: mid('y') } };
        });
        const aspect = win.innerWidth / Math.max(1, win.innerHeight);
        const accuracy = gazeError(pairs, aspect);
        // Worse than a quarter of the screen (or not measurable) says nothing about where people look.
        if (accuracy === null || accuracy > POOR_ACCURACY) return { ok: false, error: 'poor', accuracy };
        model = fitted;
        smoother.reset();
        return { ok: true, accuracy, samples: samples.length };
      } finally {
        // A video taken out of the page stops (browsers pause it): keep it in, out of sight.
        park();
        ui.box.remove();
      }
    },
    start(onPoint) {
      if (!model) return { ok: false, error: 'not_calibrated' };
      listener = onPoint;
      smoother.reset();
      park();
      runLoop();
      return { ok: true };
    },
    stop() {
      listener = null;
      if (loop) { win.cancelAnimationFrame(loop); loop = null; }
      return { ok: true };
    },
    dispose() {
      this.stop();
      stream?.getTracks?.().forEach((tr) => tr.stop());
      video?.remove?.();
      stream = null; video = null; model = null;
    },
  };
}
