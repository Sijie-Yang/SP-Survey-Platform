import { deviceQuat, lookAt, quatToMat3, yawPitchQuat } from './panoViewer';

const close = (a, b) => expect(Math.abs(a - b)).toBeLessThan(0.002);

describe('where the centre of the view is on the panorama', () => {
  it('starts in the middle of the picture at the horizon', () => {
    expect(lookAt(yawPitchQuat(0, 0))).toEqual({ x: 0.5, y: 0.5 });
  });
  it('turning left moves to the left of the picture, up moves up', () => {
    close(lookAt(yawPitchQuat(Math.PI / 2, 0)).x, 0.25);
    close(lookAt(yawPitchQuat(-Math.PI / 2, 0)).x, 0.75);
    close(lookAt(yawPitchQuat(0, Math.PI / 4)).y, 0.25);
    close(lookAt(yawPitchQuat(0, -Math.PI / 4)).y, 0.75);
  });
  it('wraps behind the viewer to the picture edges', () => {
    const back = lookAt(yawPitchQuat(Math.PI - 0.01, 0)).x;
    expect(back).toBeLessThan(0.01);
  });
  it('a rotation matrix keeps lengths', () => {
    const m = quatToMat3(yawPitchQuat(0.7, -0.3));
    for (let c = 0; c < 3; c += 1) close(Math.hypot(m[c * 3], m[c * 3 + 1], m[c * 3 + 2]), 1);
  });
});

describe('the phone sensor', () => {
  it('a phone held upright facing ahead looks at the horizon', () => {
    const at = lookAt(deviceQuat(0, 90, 0, 0));
    close(at.y, 0.5);
    close(at.x, 0.5);
  });
  it('turning the phone (alpha) turns the view, tilting it back looks up', () => {
    close(lookAt(deviceQuat(90, 90, 0, 0)).x, 0.25);
    expect(lookAt(deviceQuat(0, 120, 0, 0)).y).toBeLessThan(0.5);
  });
});
