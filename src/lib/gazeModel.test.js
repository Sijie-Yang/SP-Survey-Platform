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
