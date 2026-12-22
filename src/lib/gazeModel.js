/**
 * Webcam eye tracking, the arithmetic part (no camera, no DOM): from the face landmarks
 * MediaPipe finds in one video frame to a few numbers that move with the eyes and the head,
 * and from those numbers to a place on the screen, learnt from the calibration dots.
 *
 * Landmark numbers are MediaPipe Face Mesh's (478 points with the irises):
 *   eye corners 33/133 (one eye) and 362/263 (the other), lids 159/145 and 386/374,
 *   iris centres 468 and 473, nose tip 1, face sides 234/454.
 * Positions are shares of the video's width and height, as MediaPipe gives them.
 */

const EYES = [
  { outer: 33, inner: 133, top: 159, bottom: 145, iris: 468 },
  { outer: 263, inner: 362, top: 386, bottom: 374, iris: 473 },
];

/** In the numbers of gazeFeatures, the head's start here (the four before are the eyes'). */
const HEAD_FROM = 5;

/** An eye less open than this (lid gap / eye width) is taken as a blink: the frame is not used. */
export const BLINK_RATIO = 0.12;

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a, b) => a.x * b.x + a.y * b.y;
const len = (a) => Math.hypot(a.x, a.y);

/**
 * The numbers for one frame, or null (no face, a blink, landmarks missing):
 * [1, eye1 across, eye1 up, eye2 across, eye2 up, head across, head up, head turn, head tilt, face size].
 * "across" and "up" are the iris's place in its eye, in eye widths; the head numbers are the
 * nose's place against the face, so turning the head also moves the guess.
 */
export function gazeFeatures(landmarks) {
  if (!Array.isArray(landmarks) || landmarks.length < 478) return null;
  const p = (i) => landmarks[i];
  const out = [1];
  for (const eye of EYES) {
    const outer = p(eye.outer); const inner = p(eye.inner);
    const axis = sub(inner, outer);
    const width = len(axis);
    if (!(width > 1e-4)) return null;
    const u = { x: axis.x / width, y: axis.y / width };
    const n = { x: -u.y, y: u.x };
    const gap = len(sub(p(eye.bottom), p(eye.top)));
    if (gap / width < BLINK_RATIO) return null;
    const mid = { x: (outer.x + inner.x) / 2, y: (outer.y + inner.y) / 2 };
    const rel = sub(p(eye.iris), mid);
    out.push(dot(rel, u) / width, dot(rel, n) / width);
  }
  const left = p(234); const right = p(454); const nose = p(1);
  const faceWidth = len(sub(right, left));
  if (!(faceWidth > 1e-4)) return null;
  const centre = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
  const eyesMid = { x: (p(33).x + p(263).x) / 2, y: (p(33).y + p(263).y) / 2 };
  out.push(centre.x, centre.y, (nose.x - centre.x) / faceWidth, (nose.y - eyesMid.y) / faceWidth, faceWidth);
  return out.every(Number.isFinite) ? out : null;
}

/** Solve A x = b (A square) by Gaussian elimination with pivoting; null when it cannot be solved. */
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c += 1) {
    let best = c;
    for (let r = c + 1; r < n; r += 1) if (Math.abs(M[r][c]) > Math.abs(M[best][c])) best = r;
    if (Math.abs(M[best][c]) < 1e-12) return null;
    [M[c], M[best]] = [M[best], M[c]];
    for (let r = 0; r < n; r += 1) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k += 1) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/**
 * Learn screen place from the numbers: ridge regression, one for across and one for down.
 * samples: [{ f: features, x, y }] with x, y as shares of the screen. Each feature (not the
 * constant) is scaled to unit spread first, so one lambda suits them all.
 * Returns { predict(f) → { x, y } } or null with too few samples.
 */
export function fitGaze(samples, { lambda = 0.01, headLambda = 0.5, headLimit = 2.5 } = {}) {
  const rows = (samples || []).filter((s) => Array.isArray(s?.f) && Number.isFinite(s.x) && Number.isFinite(s.y));
  if (rows.length < 12) return null;
  const k = rows[0].f.length;
  const mean = new Array(k).fill(0); const sd = new Array(k).fill(1);
  for (let j = 1; j < k; j += 1) {
    mean[j] = rows.reduce((a, s) => a + s.f[j], 0) / rows.length;
    const v = rows.reduce((a, s) => a + (s.f[j] - mean[j]) ** 2, 0) / rows.length;
    sd[j] = Math.sqrt(v) || 1;
  }
  // The head numbers (HEAD_FROM on) hardly move while the dots are looked at, so what they seem to say there
  // is mostly chance: a head that slowly sinks during the dots would be read as "looking further down", and
  // every picture after that would be pushed that way. They count for less (headLambda), and a head that has
  // moved further than it ever did during the dots counts no more than the furthest it went then (headLimit).
  const isHead = (j) => j >= HEAD_FROM;
  const z = (f) => f.map((v, j) => {
    if (j === 0) return 1;
    const one = (v - mean[j]) / sd[j];
    return isHead(j) ? Math.max(-headLimit, Math.min(headLimit, one)) : one;
  });
  const X = rows.map((s) => z(s.f));
  const XtX = Array.from({ length: k }, (_, a) => Array.from({ length: k }, (__, b) => X.reduce((acc, r) => acc + r[a] * r[b], 0) + (a === b && a > 0 ? (isHead(a) ? headLambda : lambda) * rows.length : 0)));
  const Xt = (target) => Array.from({ length: k }, (_, a) => X.reduce((acc, r, i) => acc + r[a] * target[i], 0));
  const wx = solve(XtX, Xt(rows.map((s) => s.x)));
  const wy = solve(XtX, Xt(rows.map((s) => s.y)));
  if (!wx || !wy) return null;
  return {
    predict(f) {
      if (!Array.isArray(f) || f.length !== k) return null;
      const v = z(f);
      return { x: v.reduce((a, c, j) => a + c * wx[j], 0), y: v.reduce((a, c, j) => a + c * wy[j], 0) };
    },
  };
}

/**
 * Steadies the guesses: the median of the last few, so a single wild frame does not jump.
 * push({ x, y }) → the steadied point.
 */
export function gazeSmoother(size = 5) {
  const xs = []; const ys = [];
  const median = (list) => { const s = [...list].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  return {
    push(point) {
      xs.push(point.x); ys.push(point.y);
      if (xs.length > size) { xs.shift(); ys.shift(); }
      return { x: median(xs), y: median(ys) };
    },
    reset() { xs.length = 0; ys.length = 0; },
  };
}

/** Mean distance between guesses and the true dots, as a share of the screen's width. */
export function gazeError(pairs, aspect = 16 / 9) {
  const list = (pairs || []).filter((p) => p && p.guess && Number.isFinite(p.guess.x));
  if (!list.length) return null;
  const d = list.reduce((a, p) => a + Math.hypot(p.guess.x - p.x, (p.guess.y - p.y) / aspect), 0) / list.length;
  return Math.round(d * 1000) / 1000;
}
