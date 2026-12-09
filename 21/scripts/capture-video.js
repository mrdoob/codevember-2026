import { Vector2, Vector3 } from 'three/webgpu';
import { MM } from '../fastener.js';
import { FPS, SIZE, RENDER_SIZE, DURATION, SHOTS, shotAt, cameraPose } from './capture-sequence.js';

const nextFrame = () => new Promise(requestAnimationFrame);
const smooth = x => { const f = Math.min(1, Math.max(0, x)); return f * f * (3 - 2 * f); };
const LABEL = 'rgba(232, 232, 230, .72)'; // style.css --label
// Frames drawn at each cut, the pair held, before its first is kept: the
// antialiasing's history (TRAA) is the new view's, not the last shot's.
const WARM = 16;
// The thread's steps a frame (the page's own run 60 or more a second: at
// 30, the hand's pull came in jerks, and the flick's speed with them).
const STEPS = 4, STEP = 1 / (FPS * STEPS);
// (The nut's middle, m from its face.)
const NUT_MIDDLE = .0065;
// A small seeded random (mulberry32): each shot's chances the same, take
// after take, so a still for review is the frame the recording has.
const seeded = seed => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// The cursor: a white hand, open, or closed on what it holds, outlined
// dark, as a system's grab cursor; drawn in a box 24 units square, `hot`
// its point.
const hand = (() => {
  const capsule = (path, [x0, y0], [x1, y1], w) => {
    const a = Math.atan2(y1 - y0, x1 - x0), r = w / 2, s = Math.sin(a) * r, c = Math.cos(a) * r;
    path.moveTo(x0 + s, y0 - c); path.lineTo(x1 + s, y1 - c);
    path.arc(x1, y1, r, a - Math.PI / 2, a + Math.PI / 2);
    path.lineTo(x0 - s, y0 + c);
    path.arc(x0, y0, r, a + Math.PI / 2, a + Math.PI * 1.5);
    path.closePath();
  };
  const shape = (fingers, thumb) => {
    const path = new Path2D();
    path.roundRect(5.6, 10.6, 12.6, 11, [3, 3, 4.5, 4.5]);
    for (const [base, tip] of fingers) capsule(path, base, tip, 2.75);
    capsule(path, thumb[0], thumb[1], 3.1);
    return path;
  };
  return {
    hot: [11.5, 13],
    open: shape([[[7.3, 12], [6.8, 3.4]], [[10.5, 12], [10.4, 2.2]], [[13.7, 12], [14.1, 3.2]], [[16.6, 13], [17.7, 6]]], [[7.4, 17.4], [2.6, 12.4]]),
    closed: shape([[[7.4, 12], [7.3, 8.9]], [[10.5, 12], [10.5, 8.2]], [[13.6, 12], [13.6, 8.6]], [[16.4, 12.6], [16.6, 9.8]]], [[7.6, 17.2], [4.3, 13.9]])
  };
})();
function drawHand(ctx, x, y, closed, scale) {
  ctx.save();
  ctx.translate(x - hand.hot[0] * scale, y - hand.hot[1] * scale); ctx.scale(scale, scale);
  const path = closed ? hand.closed : hand.open;
  ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(0, 0, 0, .35)'; ctx.shadowBlur = 2.5 * scale; ctx.shadowOffsetY = .8 * scale;
  ctx.strokeStyle = '#0d0d0d'; ctx.lineWidth = 2.1; ctx.stroke(path);
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = '#fff'; ctx.fill(path);
  ctx.restore();
}

// Records the shots (capture-sequence.js), every frame rendered supersampled
// and copied down to 1024² with the page's labels and the hand on top. The
// page's own loop is held (`driven`, main.js): here, each frame, the camera
// is placed, the hand moves and pulls, and the thread is stepped four times;
// the turntable is off and the view's own going round to a new side
// (`orbit`) kept from moving the camera. The sound's inputs are kept as they
// come, for the soundtrack (render-audio.js).
export function createCaptureSession({ renderSize = RENDER_SIZE, size = SIZE, overlays = true } = {}) {
  const app = window.bolt;
  if (!app?.ready) throw new Error('Wait for Bolt to load');
  if (innerWidth !== size || innerHeight !== size || devicePixelRatio !== 1) throw new Error(`Use a ${size} × ${size} viewport at scale 1`);
  if (!Number.isInteger(renderSize) || renderSize < size / 2 || renderSize > 2048) throw new RangeError('Render size must be from half the size to 2048');
  const { renderer, camera, controls, settings, screw, nut, assembly, boltGroup, orbit, soundscape } = app, source = renderer.domElement;
  const limits = ['minDistance', 'maxDistance', 'maxPolarAngle', 'enableDamping'];
  const previous = { turntable: settings.turntable, fov: camera.fov, aspect: camera.aspect, ratio: renderer.getPixelRatio(), random: Math.random,
    size: renderer.getSize(new Vector2()), controls: Object.fromEntries(limits.map(k => [k, controls[k]])),
    hidden: document.body.classList.contains('ui-hidden'), canvasStyle: source.style.cssText,
    sound: { event: soundscape.event, update: soundscape.update, setMetals: soundscape.setMetals } };
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { alpha: false }); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  const input = new AbortController();
  for (const type of ['keydown', 'keyup', 'pointerdown', 'pointermove', 'pointerup', 'wheel']) window.addEventListener(type, event => {
    event.preventDefault(); event.stopImmediatePropagation();
  }, { capture: true, passive: false, signal: input.signal });
  app.driven = true; settings.turntable = false;
  Object.assign(controls, { minDistance: 0, maxDistance: 100, maxPolarAngle: Math.PI, enableDamping: false });
  renderer.setPixelRatio(renderSize / size); renderer.setSize(size, size, false);
  camera.aspect = 1; camera.updateProjectionMatrix();
  document.body.classList.add('ui-hidden'); source.style.pointerEvents = 'none';

  // The sound's inputs, as the page gives them, at the video's time: each
  // step's turning, pull and seating, each event, each change of metals.
  const sound = { updates: [], messages: [] };
  // (Not before a shot's cut, while it is set going.)
  let soundTime = 0, recording = false, heard = false, metals = null;
  soundscape.update = (slip, load, seated) => { if (heard) sound.updates.push(soundTime, slip, load, seated ? 1 : 0); };
  soundscape.event = ({ type, strength }) => { if (heard) sound.messages.push({ time: soundTime, type, strength }); };
  soundscape.setMetals = next => {
    metals = { ...next };
    if (heard) sound.messages.push({ time: soundTime, type: 'metals', ...metals });
  };

  // ---- The shot under way ----
  let shot = null, subject = null, cursor = null, script = [], cue = 0, changed = 0;
  const point = new Vector3(), px = ([x, y]) => [(x + 1) / 2 * size, (1 - y) / 2 * size];
  function project(local) {
    assembly.updateMatrixWorld();
    point.copy(local).applyMatrix4(assembly.matrixWorld).project(camera);
    return [(point.x + 1) / 2 * size, (1 - point.y) / 2 * size];
  }
  const nutMiddle = () => project(new Vector3(0, nut.position.y + NUT_MIDDLE, 0));
  function place(t) {
    const pose = cameraPose(shot, t, subject);
    if (pose.fov !== camera.fov) { camera.fov = pose.fov; camera.updateProjectionMatrix(); }
    camera.position.fromArray(pose.position); controls.target.fromArray(pose.target);
    camera.lookAt(controls.target); camera.updateMatrixWorld();
  }
  function begin(next) {
    shot = next; heard = false;
    Math.random = seeded(7919 * (SHOTS.indexOf(shot) + 1));
    const { pair } = shot;
    app.stage({ ...pair, height: pair.height * MM, time: shot.start - shot.pre });
    app.upcoming = shot.next ? { ...shot.next, height: shot.next.height * MM } : null;
    assembly.updateMatrixWorld();
    subject = new Vector3(0, boltGroup.position.y + shot.eye.along * MM, 0).applyMatrix4(assembly.matrixWorld).toArray();
    // The hand's steps, timed from `pre` before the shot.
    let t = -shot.pre;
    script = (shot.hand ?? []).map(step => { const from = t; t += step.for ?? step.wait ?? 0; return { ...step, from, until: t }; });
    cue = 0; changed = 0;
    cursor = { x: 0, y: 0, vx: 0, vy: 0, shown: false, closed: false, hold: null };
    place(-shot.pre);
    for (let t = -shot.pre; t < -1e-9; t += STEP) step(t);
    place(0);
    // (Heard from the cut: the metals the pair is in.)
    heard = recording;
    if (heard) sound.messages.push({ time: shot.start, type: 'metals', ...metals });
  }
  // One step of the thread, `t` s into the shot: the hand, the metals, then
  // the page's own stepping (its sound heard at the step's end).
  function step(t) {
    soundTime = shot.start + t + STEP;
    moveHand(t, STEP);
    const m = shot.metals;
    if (m) {
      const k = Math.floor((t + STEP) / m.every + 1e-6);
      if (k > changed && k <= m.list.length) { changed = k; Object.assign(app.finishes, { bolt: m.list[k - 1], nut: m.list[k - 1] }); app.setFinishes(); }
    }
    app.advance(STEP);
    // (The camera is the shot's: the view's going round to a new side, as
    // the pair parts, given up.)
    orbit.by = orbit.done = 0;
  }
  const ms = t => (shot.start + t) * 1000;
  function moveHand(t, dt) {
    const c = cursor, was = [c.x, c.y];
    while (cue < script.length && script[cue].from <= t + 1e-9) {
      const s = script[cue], f = s.until > s.from ? Math.min(1, (t + dt - s.from) / (s.until - s.from)) : 1;
      if (!s.started) {
        s.started = true;
        if (s.at) { [c.x, c.y] = px(s.at); c.shown = true; c.vx = c.vy = 0; }
        if (s.to) s.start = [c.x, c.y];
        if (s.grab && app.phase !== 'falling') {
          app.hold(s.grab, nut.position.y + NUT_MIDDLE, ms(t));
          c.hold = { y: nut.position.y + NUT_MIDDLE, target: screw.held.target, pulled: 0 };
          c.closed = true;
        }
        if (s.release) { app.letGo(ms(t)); c.hold = null; c.closed = false; }
      }
      if (s.to) {
        const goal = s.to === 'nut' ? nutMiddle() : px(s.to), e = smooth(f);
        const dx = goal[0] - s.start[0], dy = goal[1] - s.start[1], bow = (s.arc ?? 0) * Math.sin(Math.PI * e);
        c.x = s.start[0] + dx * e - dy * bow; c.y = s.start[1] + dy * e + dx * bow;
      }
      if (s.pull !== undefined && c.hold) {
        // Pulled: eased in and out, or, flicked, speeding up to the end.
        const k = s.flick ? f * f * (3 - f) / 2 : smooth(f), to = s.pull * MM * k;
        // (Come apart, the hand follows through, coasting: below.)
        if (app.held) { screw.drag(to - c.hold.pulled, ms(t + dt)); c.hold.pulled = to; }
      }
      if (f < 1) break;
      // Flicked, let go at the end; come apart, the hand opens.
      if (s.pull !== undefined && (s.flick || !app.held)) { app.letGo(ms(t + dt)); c.hold = null; c.closed = false; }
      cue++;
    }
    // Holding on: the hand where it holds the nut.
    if (c.hold && app.held) [c.x, c.y] = project(new Vector3(0, c.hold.y + screw.held.target - c.hold.target, 0));
    else {
      const active = script[cue];
      if (!(active?.to && active.started)) {
        // Let go, or come apart: coasting to a stop.
        c.x += c.vx * dt; c.y += c.vy * dt;
        const slow = Math.exp(-dt / .09); c.vx *= slow; c.vy *= slow;
        return;
      }
    }
    c.vx = (c.x - was[0]) / dt; c.vy = (c.y - was[1]) / dt;
  }
  // A frame, `frame`: the shot's next, stepped there from the last (or, at a
  // cut, the new shot staged).
  function advanceTo(frame) {
    const time = frame / FPS, next = shotAt(time);
    if (next !== shot) { begin(next); return true; }
    const t0 = (frame - 1) / FPS - shot.start;
    place(time - shot.start);
    for (let i = 0; i < STEPS; i++) step(t0 + i * STEP);
    return false;
  }
  async function draw() {
    await nextFrame(); app.render(1 / FPS);
    // Copy before WebGPU's presentation texture is released by the browser.
    ctx.drawImage(source, 0, 0, size, size);
    if (overlays) label();
    if (cursor.shown) drawHand(ctx, cursor.x, cursor.y, cursor.closed, 2.2 * size / SIZE);
  }
  function label() {
    const scale = size / SIZE, finish = document.querySelector('#finish').textContent.toUpperCase();
    ctx.save(); ctx.font = `${15 * scale}px ui-monospace, SFMono-Regular, Menlo, monospace`; ctx.letterSpacing = `${2.4 * scale}px`;
    ctx.textBaseline = 'middle'; ctx.fillStyle = LABEL;
    ctx.fillText('CODEVEMBER 2026 / 21 / BOLT', 28 * scale, 32 * scale);
    ctx.textAlign = 'right'; ctx.font = `${14 * scale}px ui-monospace, SFMono-Regular, Menlo, monospace`; ctx.letterSpacing = `${2.2 * scale}px`;
    ctx.fillText('SETTINGS', size - 28 * scale, 32 * scale);
    ctx.letterSpacing = `${1.4 * scale}px`;
    ctx.fillText(finish, size - 28 * scale, size - 30 * scale);
    ctx.restore();
  }
  async function warm() {
    for (let i = 0; i < WARM; i++) { await nextFrame(); app.render(1 / FPS); }
  }

  const frames = Math.round(DURATION * FPS);
  let nextIndex = 0, restored = false;
  return { app, canvas, renderSize, size, overlays, frames, sound,
    // A frame for review, at any time of the video: its shot played from
    // the cut to there, then drawn after the cut's warming, as the capture
    // draws it.
    async still(time) {
      const at = Math.round(time * FPS), first = shotAt(at / FPS).startFrame;
      shot = null;
      for (let f = first; f <= at; f++) advanceTo(f);
      await warm(); await draw();
      return { time: at / FPS, shot: shot.name, phase: app.phase, position: screw.position / MM, finishes: { ...app.finishes }, cursor: { ...cursor, hold: !!cursor.hold } };
    },
    async step(frame) {
      if (frame !== nextIndex) throw new Error(`Expected frame ${frame}, got ${nextIndex}`);
      if (innerWidth !== size || innerHeight !== size) throw new Error('Viewport resized during capture');
      if (frame === 0) { shot = null; recording = true; }
      if (advanceTo(frame)) await warm();
      await draw();
      nextIndex++;
      return shot;
    },
    restore() {
      if (restored) return; restored = true; input.abort();
      Object.assign(soundscape, previous.sound);
      Math.random = previous.random;
      Object.assign(controls, previous.controls);
      settings.turntable = previous.turntable;
      renderer.setPixelRatio(previous.ratio); renderer.setSize(previous.size.x, previous.size.y, false);
      camera.fov = previous.fov; camera.aspect = previous.aspect; camera.updateProjectionMatrix();
      app.resize();
      source.style.cssText = previous.canvasStyle; document.body.classList.toggle('ui-hidden', previous.hidden);
      app.driven = false;
    }
  };
}

export async function captureVideo({ receiver = 'http://127.0.0.1:8040', sound = true, ...options } = {}) {
  if (['preparing', 'capturing', 'encoding', 'sound'].includes(window.captureProgress?.status)) throw new Error('Capture already running');
  const state = window.captureProgress = { status: 'preparing', frame: 0, totalFrames: 0, started: performance.now(), cancelled: false, cancel() { this.cancelled = true; } };
  let session;
  try { session = createCaptureSession(options); state.totalFrames = session.frames; }
  catch (error) { state.status = 'failed'; state.error = error.message; throw error; }
  const totalFrames = session.frames, device = session.app.renderer.backend.device;
  const worker = new Worker(new URL('./capture-frame-worker.js', import.meta.url), { type: 'module' });
  const upload = async frame => {
    const bitmap = await createImageBitmap(session.canvas);
    return new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.receipt);
      worker.onerror = event => reject(new Error(event.message));
      worker.postMessage({ bitmap, frame, receiver }, [bitmap]);
    });
  };
  const post = async (path, body) => {
    const response = await fetch(receiver + path, { method: 'POST', body, signal: AbortSignal.timeout(300000) });
    const result = await response.json(); if (!response.ok) throw new Error(result.error || `Capture receiver ${response.status}`); return result;
  };
  let started = false, scope = false;
  const events = [];
  try {
    device.pushErrorScope('validation'); scope = true;
    const { post: picture, settings } = session.app;
    await post('/start', JSON.stringify({ fps: FPS, totalFrames, width: SIZE, height: SIZE, renderSize: session.renderSize, duration: DURATION,
      shots: SHOTS, overlays: session.overlays, audio: sound ? 'soundtrack posted after the frames' : 'none', display: 'SDR video',
      settings: { ...settings }, glare: picture.glare.strength.value,
      method: `Each shot staged afresh and played by a scripted hand, the thread stepped ${STEPS} times a frame at 1/${FPS} s, ${WARM} frames drawn at each cut before its first is kept; supersampled render; ordered lossless PNG frames with encoder backpressure` }));
    started = true; state.status = 'capturing';
    for (let frame = 0; frame < totalFrames; frame++) {
      if (state.cancelled) throw new Error('Capture cancelled');
      const shot = await session.step(frame);
      if (frame === shot.startFrame) events.push({ frame, name: shot.name, finishes: { ...session.app.finishes } });
      const receipt = await upload(frame);
      if (receipt.frame !== frame) throw new Error('Out-of-order frame receipt');
      state.frame = frame + 1;
    }
    const validation = await device.popErrorScope(); scope = false; if (validation) throw new Error(validation.message);
    state.status = 'encoding';
    state.result = await post('/finish', JSON.stringify({ elapsedSeconds: (performance.now() - state.started) / 1000, events }));
    window.captureSound = session.sound;
    if (sound) {
      state.status = 'sound';
      const { renderSoundtrack } = await import('./render-audio.js');
      const { blob, report } = await renderSoundtrack({ ...session.sound, duration: DURATION });
      state.sound = { ...report, ...await post('/soundtrack', await blob.arrayBuffer()) };
    }
    state.status = 'complete'; return state.result;
  } catch (error) {
    // (Once the frames are in, the video stands; only the soundtrack failed.)
    const encoded = state.status === 'sound';
    state.status = state.cancelled ? 'cancelled' : 'failed'; state.error = error.message; if (started && !encoded) await post('/abort', '').catch(() => {}); throw error;
  }
  finally { worker.terminate(); try { if (scope) await device.popErrorScope(); } finally { session.restore(); } }
}
