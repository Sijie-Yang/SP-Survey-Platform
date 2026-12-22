import { BLINK_RATIO, fitGaze, gazeError, gazeFeatures, gazeSmoother } from './gazeModel';

// A face whose irises move in their eyes with the place looked at (sx, sy shares of the screen).
function face(sx, sy, { blink = false, head = 0 } = {}) {
  const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const set = (i, x, y) => { lm[i] = { x: x + head, y, z: 0 }; };
  const eye = (outer, inner, top, bottom, iris, cx) => {
    set(outer, cx - 0.03, 0.45); set(inner, cx + 0.03, 0.45);
    const gap = blink ? 0.002 : 0.02;
    set(top, cx, 0.45 - gap / 2); set(bottom, cx, 0.45 + gap / 2);
    set(iris, cx + (sx - 0.5) * 0.02, 0.45 + (sy - 0.5) * 0.008);
  };
  eye(33, 133, 159, 145, 468, 0.42);
  eye(263, 362, 386, 374, 473, 0.58);
  set(234, 0.32, 0.5); set(454, 0.68, 0.5); set(1, 0.5, 0.52);
  return lm;
}

describe('gazeFeatures', () => {
  it('gives ten numbers for an open-eyed face', () => {
    const f = gazeFeatures(face(0.5, 0.5));
    expect(f).toHaveLength(10);
    expect(f[0]).toBe(1);
  });
  it('drops blinks and missing landmarks', () => {
    expect(gazeFeatures(face(0.5, 0.5, { blink: true }))).toBeNull();
    expect(gazeFeatures([])).toBeNull();
    expect(BLINK_RATIO).toBeGreaterThan(0);
  });
});

describe('fitGaze', () => {
  it('learns the screen place from the calibration dots and predicts new ones', () => {
    const dots = [];
    for (const x of [0.1, 0.5, 0.9]) for (const y of [0.1, 0.5, 0.9]) dots.push({ x, y });
    const samples = [];
    dots.forEach((d) => { for (let k = 0; k < 4; k += 1) samples.push({ f: gazeFeatures(face(d.x, d.y, { head: (k - 1.5) * 0.002 })), x: d.x, y: d.y }); });
    const model = fitGaze(samples);
    expect(model).not.toBeNull();
    const checks = [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.6 }].map((d) => ({ ...d, guess: model.predict(gazeFeatures(face(d.x, d.y))) }));
    expect(gazeError(checks)).toBeLessThan(0.05);
  });
  it('a head that slowly sinks during the dots does not push later guesses down', () => {
    // Dots row by row (the worst order), 30 frames each; the head's place in the camera picture sinks a
    // little with every frame, and goes on sinking while the pictures are looked at.
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
    const frameAt = (x, y, t) => [1,
      (x - 0.5) * 0.3 + rnd() * 0.02, (y - 0.5) * 0.12 + rnd() * 0.02,
      (x - 0.5) * 0.3 + rnd() * 0.02, (y - 0.5) * 0.12 + rnd() * 0.02,
      0.5 + rnd() * 0.001, 0.5 + t * 0.00004 + rnd() * 0.001, rnd() * 0.002, 0.05 + rnd() * 0.002, 0.36 - t * 0.00002 + rnd() * 0.001];
    const dots = [0.1, 0.5, 0.9].flatMap((y) => [0.1, 0.5, 0.9].map((x) => [x, y]));
    const samples = dots.flatMap(([x, y], d) => Array.from({ length: 30 }, (_, i) => ({ f: frameAt(x, y, d * 30 + i), x, y })));
    const later = (model) => {
      const guesses = Array.from({ length: 60 }, (_, i) => model.predict(frameAt(0.5, 0.5, 1500 + i * 10)));
      return { x: guesses.reduce((a, g) => a + g.x, 0) / 60, y: guesses.reduce((a, g) => a + g.y, 0) / 60 };
    };
    const before = later(fitGaze(samples, { headLambda: 0.01, headLimit: Infinity }));
    const now = later(fitGaze(samples));
    expect(Math.abs(before.y - 0.5)).toBeGreaterThan(0.5); // the old fit: far off the screen
    expect(Math.abs(now.y - 0.5)).toBeLessThan(0.15);
    expect(Math.abs(now.x - 0.5)).toBeLessThan(0.15);
    // and it still follows the eyes
    const model = fitGaze(samples);
    const at = (x, y) => model.predict(frameAt(x, y, 135));
    expect(at(0.9, 0.5).x - at(0.1, 0.5).x).toBeGreaterThan(0.5);
    expect(at(0.5, 0.9).y - at(0.5, 0.1).y).toBeGreaterThan(0.4);
  });
  it('needs at least 12 samples', () => {
    expect(fitGaze([{ f: gazeFeatures(face(0.5, 0.5)), x: 0.5, y: 0.5 }])).toBeNull();
  });
});

describe('gazeSmoother and gazeError', () => {
  it('ignores one wild frame', () => {
    const s = gazeSmoother(5);
    [0.5, 0.5, 0.5, 3, 0.5].forEach((x) => s.push({ x, y: 0.5 }));
    expect(s.push({ x: 0.5, y: 0.5 }).x).toBe(0.5);
  });
  it('measures in screen widths', () => {
    expect(gazeError([{ x: 0, y: 0, guess: { x: 0.1, y: 0 } }])).toBe(0.1);
    expect(gazeError([])).toBeNull();
  });
});
