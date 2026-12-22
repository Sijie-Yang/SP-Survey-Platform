/**
 * 360° panoramas (SPSite.vr), the platform's side.
 *
 * A page asks the platform to show one equirectangular panorama (2:1, the usual 360° photo or a
 * Street View panorama). The platform shows it full screen over the page, in its own page (not the
 * sandboxed participant page), so it can use the phone's motion sensor and a VR headset (WebXR):
 *   - computer: drag with the mouse or use the arrow keys
 *   - phone: drag, or "Turn the phone" to look around by moving the phone
 *   - headset (a browser with WebXR, e.g. Quest Browser): "Enter VR", then turn the head
 * Where the participant looks (the centre of the view) is kept about 10 times a second as a place on
 * the panorama: x = share of its width (0.5 = the middle of the picture), y = share of its height
 * (0 = straight up, 0.5 = the horizon). So the platform can draw it on the picture like eye tracking.
 *
 * show({ url, name, seconds, lang, preview }) → { ok, mode, seconds, points: [[clock_ms, x, y]] } or
 * { ok: false, error: 'load_failed' | 'unsupported' }.
 * Drawing: WebGL 1, one full-screen triangle pair, the fragment shader turns each pixel into a
 * direction and the direction into a place on the panorama. No library.
 */

const TEXT = {
  zh: {
    done: '看好了',
    vr: '进入 VR',
    motion: '转动手机看',
    hint: '拖动画面或用方向键四处看看',
    loading: '正在载入全景图…',
    preview: '预览：跳过',
  },
  en: {
    done: 'Done',
    vr: 'Enter VR',
    motion: 'Turn the phone',
    hint: 'Drag the picture or use the arrow keys to look around',
    loading: 'Loading the panorama…',
    preview: 'Preview: skip',
  },
};

const VERT = 'attribute vec2 p; varying vec2 v; void main() { v = p; gl_Position = vec4(p, 0.0, 1.0); }';
// proj = (1/m0, 1/m5, m8, m9) of the projection matrix; rot turns a camera direction into the world.
const FRAG = `precision highp float;
varying vec2 v;
uniform sampler2D tex;
uniform mat3 rot;
uniform vec4 proj;
const float PI = 3.141592653589793;
void main() {
  vec3 d = normalize(rot * vec3((v.x + proj.z) * proj.x, (v.y + proj.w) * proj.y, -1.0));
  float u = 0.5 + atan(d.x, -d.z) / (2.0 * PI);
  float t = 0.5 - asin(clamp(d.y, -1.0, 1.0)) / PI;
  gl_FragColor = texture2D(tex, vec2(u, t));
}`;

/** A rotation (unit quaternion [x, y, z, w]) as a column-major 3×3 matrix. */
export function quatToMat3([x, y, z, w]) {
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w),
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w),
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y),
  ];
}

const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const axisQuat = (ax, ay, az, angle) => { const s = Math.sin(angle / 2); return [ax * s, ay * s, az * s, Math.cos(angle / 2)]; };

/** Looking around with the mouse: turn `yaw` about the vertical, then `pitch` up (radians). */
export function yawPitchQuat(yaw, pitch) {
  return qmul(axisQuat(0, 1, 0, yaw), axisQuat(1, 0, 0, pitch));
}

/**
 * The phone's motion sensor (deviceorientation alpha, beta, gamma in degrees, and the screen's turn)
 * as the camera's rotation, the way browsers define it: the phone held upright looks ahead.
 */
export function deviceQuat(alpha, beta, gamma, screenAngle = 0) {
  const r = Math.PI / 180;
  const [a, b, g] = [alpha * r, beta * r, -gamma * r];
  // Euler order YXZ: alpha about Y, beta about X, -gamma about Z.
  const c1 = Math.cos(a / 2); const s1 = Math.sin(a / 2);
  const c2 = Math.cos(b / 2); const s2 = Math.sin(b / 2);
  const c3 = Math.cos(g / 2); const s3 = Math.sin(g / 2);
  let q = [
    s2 * c1 * c3 + c2 * s1 * s3,
    c2 * s1 * c3 - s2 * c1 * s3,
    c2 * c1 * s3 - s2 * s1 * c3,
    c2 * c1 * c3 + s2 * s1 * s3,
  ];
  q = qmul(q, [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]); // the camera looks out of the back of the phone
  return qmul(q, axisQuat(0, 0, 1, -screenAngle * r));
}

/** Where the centre of the view is on the panorama: { x, y } as shares (the same sums as the shader). */
export function lookAt(q) {
  const m = quatToMat3(q);
  const d = [-m[6], -m[7], -m[8]]; // rot × (0, 0, -1)
  const len = Math.hypot(d[0], d[1], d[2]) || 1;
  const x = 0.5 + Math.atan2(d[0] / len, -d[2] / len) / (2 * Math.PI);
  const y = 0.5 - Math.asin(Math.max(-1, Math.min(1, d[1] / len))) / Math.PI;
  return { x: Math.round((((x % 1) + 1) % 1) * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
}

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
  return s;
}

function loadImage(win, url) {
  return new Promise((resolve, reject) => {
    const img = new win.Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image'));
    img.src = url;
  });
}

export function createPanoHost({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
} = {}) {
  let open = null;

  async function show({ url, seconds, lang = 'en', preview = false } = {}) {
    if (!doc || !win) return { ok: false, error: 'unsupported' };
    // Only pictures from the web (the study's media) or this site.
    const where = String(url || '');
    if (!/^https:\/\//i.test(where) && !/^\/(?!\/)/.test(where) && !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(where)) return { ok: false, error: 'load_failed' };
    if (open) open.finish('replaced');
    const t = TEXT[/^zh/i.test(String(lang)) ? 'zh' : 'en'];
    const box = doc.createElement('div');
    box.setAttribute('data-sp-pano', '');
    box.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:#000;color:#fff;font:15px/1.4 system-ui,sans-serif;touch-action:none;user-select:none;';
    const canvas = doc.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;cursor:grab;outline:none;';
    canvas.tabIndex = 0;
    const hint = doc.createElement('div');
    hint.textContent = t.loading;
    hint.style.cssText = 'position:absolute;left:0;right:0;top:12px;text-align:center;text-shadow:0 1px 3px #000;pointer-events:none;';
    const bar = doc.createElement('div');
    bar.style.cssText = 'position:absolute;left:0;right:0;bottom:max(16px,env(safe-area-inset-bottom));display:flex;gap:10px;justify-content:center;flex-wrap:wrap;';
    const button = (label, main) => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.style.cssText = `padding:12px 22px;border-radius:10px;font:inherit;font-weight:600;cursor:pointer;${main ? 'border:0;background:#24578f;color:#fff;' : 'border:1px solid #fff;background:rgba(0,0,0,.45);color:#fff;'}`;
      return b;
    };
    box.append(canvas, hint, bar);
    doc.body.append(box);

    const gl = canvas.getContext('webgl', { antialias: false, xrCompatible: true }) || canvas.getContext('experimental-webgl');
    if (!gl) { box.remove(); return { ok: false, error: 'unsupported' }; }
    let img;
    try { img = await loadImage(win, url); } catch { box.remove(); return { ok: false, error: 'load_failed' }; }

    const prog = gl.createProgram();
    try {
      gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    } catch { box.remove(); return { ok: false, error: 'unsupported' }; }
    gl.linkProgram(prog);
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    // Big panoramas are drawn smaller to fit the graphics card.
    const max = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096, 8192);
    let source = img;
    if (img.naturalWidth > max || img.naturalHeight > max / 2) {
      const c = doc.createElement('canvas');
      c.width = max; c.height = max / 2;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      source = c;
    }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source); } catch { box.remove(); return { ok: false, error: 'load_failed' }; }
    const uRot = gl.getUniformLocation(prog, 'rot');
    const uProj = gl.getUniformLocation(prog, 'proj');
    hint.textContent = t.hint;

    let yaw = 0; let pitch = 0;
    let motion = null; // the phone's last rotation, when "Turn the phone" is on
    let xr = null; let xrRef = null; let xrHead = null;
    let mode = 'screen';
    const points = [];
    let lastBucket = -1;
    const started = win.performance.now();
    const now = () => Math.round((win.performance.timeOrigin + win.performance.now()) * 10) / 10;
    const keep = (q) => {
      const bucket = Math.floor(win.performance.now() / 100);
      if (bucket === lastBucket) return;
      lastBucket = bucket;
      const at = lookAt(q);
      points.push([now(), at.x, at.y]);
    };

    const draw = (q, proj, vp) => {
      gl.viewport(vp[0], vp[1], vp[2], vp[3]);
      gl.uniformMatrix3fv(uRot, false, new Float32Array(quatToMat3(q)));
      gl.uniform4f(uProj, proj[0], proj[1], proj[2], proj[3]);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };
    const screenQuat = () => (motion || yawPitchQuat(yaw, pitch));

    let raf = null;
    const frame = () => {
      raf = win.requestAnimationFrame(frame);
      const dpr = Math.min(2, win.devicePixelRatio || 1);
      const w = Math.round(canvas.clientWidth * dpr); const h = Math.round(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      const f = 1 / Math.tan((75 * Math.PI / 180) / 2);
      const q = screenQuat();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      draw(q, [(w / Math.max(1, h)) / f, 1 / f, 0, 0], [0, 0, w, h]);
      keep(q);
    };
    raf = win.requestAnimationFrame(frame);

    // Mouse, finger and keys.
    let drag = null;
    const onDown = (e) => { drag = { x: e.clientX, y: e.clientY, yaw, pitch }; canvas.setPointerCapture?.(e.pointerId); canvas.style.cursor = 'grabbing'; };
    const onMove = (e) => {
      if (!drag || motion) return;
      const k = (75 * Math.PI / 180) / Math.max(1, canvas.clientHeight);
      yaw = drag.yaw + (e.clientX - drag.x) * k;
      pitch = Math.max(-1.5, Math.min(1.5, drag.pitch + (e.clientY - drag.y) * k));
    };
    const onUp = () => { drag = null; canvas.style.cursor = 'grab'; };
    const onKey = (e) => {
      const step = 0.08;
      if (e.key === 'ArrowLeft') yaw += step;
      else if (e.key === 'ArrowRight') yaw -= step;
      else if (e.key === 'ArrowUp') pitch = Math.min(1.5, pitch + step);
      else if (e.key === 'ArrowDown') pitch = Math.max(-1.5, pitch - step);
      else return;
      e.preventDefault();
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    win.addEventListener('keydown', onKey);
    canvas.focus?.();

    const onOrient = (e) => {
      if (e.alpha == null) return;
      const angle = Number(win.screen?.orientation?.angle ?? win.orientation ?? 0) || 0;
      motion = deviceQuat(e.alpha, e.beta, e.gamma, angle);
    };

    return new Promise((resolve) => {
      let timer = null;
      const finish = (why) => {
        if (!open) return;
        open = null;
        if (timer) win.clearTimeout(timer);
        if (raf) win.cancelAnimationFrame(raf);
        if (xr) { const s = xr; xr = null; s.end().catch(() => {}); }
        win.removeEventListener('keydown', onKey);
        win.removeEventListener('deviceorientation', onOrient);
        box.remove();
        const lose = gl.getExtension('WEBGL_lose_context');
        lose?.loseContext();
        resolve({
          ok: true,
          mode,
          ...(why === 'preview' ? { preview: true } : {}),
          ...(why === 'replaced' ? { replaced: true } : {}),
          seconds: Math.round((win.performance.now() - started) / 100) / 10,
          points,
        });
      };
      open = { finish };

      if (!(Number(seconds) > 0)) {
        const done = button(t.done, true);
        done.addEventListener('click', () => finish('done'));
        bar.append(done);
      } else {
        timer = win.setTimeout(() => finish('time'), Number(seconds) * 1000);
        if (preview) {
          const skip = button(t.preview, false);
          skip.addEventListener('click', () => finish('preview'));
          bar.append(skip);
        }
      }

      // A phone: look around by moving it (iOS asks for permission on this press).
      const touch = (win.matchMedia?.('(pointer: coarse)')?.matches) && typeof win.DeviceOrientationEvent !== 'undefined';
      if (touch) {
        const turn = button(t.motion, false);
        turn.addEventListener('click', async () => {
          try {
            const ask = win.DeviceOrientationEvent.requestPermission;
            if (typeof ask === 'function' && (await ask()) !== 'granted') return;
          } catch { return; }
          win.addEventListener('deviceorientation', onOrient);
          mode = 'phone';
          turn.remove();
        });
        bar.append(turn);
      }

      // A headset: WebXR immersive-vr, the same picture drawn for each eye.
      const nav = win.navigator;
      if (nav?.xr?.isSessionSupported) {
        nav.xr.isSessionSupported('immersive-vr').then((yes) => {
          if (!yes || !open) return;
          const go = button(t.vr, false);
          go.addEventListener('click', async () => {
            try {
              const session = await nav.xr.requestSession('immersive-vr');
              await gl.makeXRCompatible?.();
              xr = session;
              mode = 'vr';
              const XRLayer = win.XRWebGLLayer;
              session.updateRenderState({ baseLayer: new XRLayer(session, gl) });
              xrRef = await session.requestReferenceSpace('local');
              if (raf) { win.cancelAnimationFrame(raf); raf = null; }
              const onXRFrame = (time, xframe) => {
                if (!xr) return;
                session.requestAnimationFrame(onXRFrame);
                const pose = xframe.getViewerPose(xrRef);
                if (!pose) return;
                const layer = session.renderState.baseLayer;
                gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
                pose.views.forEach((view) => {
                  const o = view.transform.orientation;
                  const m = view.projectionMatrix;
                  const vp = layer.getViewport(view);
                  draw([o.x, o.y, o.z, o.w], [1 / m[0], 1 / m[5], m[8], m[9]], [vp.x, vp.y, vp.width, vp.height]);
                });
                const ho = pose.transform.orientation;
                xrHead = [ho.x, ho.y, ho.z, ho.w];
                keep(xrHead);
              };
              session.requestAnimationFrame(onXRFrame);
              // Leaving the headset view (the system button): the panorama is done.
              session.addEventListener('end', () => { if (xr) { xr = null; finish('done'); } });
            } catch { /* no headset after all: stays on the screen */ }
          });
          bar.append(go);
        }).catch(() => {});
      }
    });
  }

  return {
    show,
    close() { if (open) open.finish('done'); return { ok: true }; },
    dispose() { if (open) open.finish('done'); },
  };
}
