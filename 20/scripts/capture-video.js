import { FPS, SIZE, RENDER_SIZE, DURATION, SHOTS, shotAt, cameraPoseAt } from './capture-sequence.js';
import { breezeAt } from '../wind.js';
import { Vector2 } from 'three/webgpu';

const nextFrame = () => new Promise(requestAnimationFrame);
const LABEL = 'rgba(241, 236, 220, .72)'; // style.css --label
// Frames drawn at each cut, the clock held, before its first is kept: the
// antialiasing's history (temporal.js) is the new view's, not the last
// shot's.
const WARM = 16;
// Per frame, for the soundtrack: the camera's place and turn, the loop's
// time, the wind where the camera is, and each cocoon's glow.
const STRIDE = 9;

// Records the shots (capture-sequence.js), every frame rendered supersampled
// and copied down to 1024² with the page's labels; the loop's clock steps a
// thirtieth of a second a frame, and encoder backpressure keeps every frame
// however long a render takes. The page's own loop is held meanwhile
// (`driven`, main.js); the camera is the sequence's, the orbit's limits
// lifted (no nearer than 9 cm, no lower than level), the focus set by it.
export function createCaptureSession({ renderSize = RENDER_SIZE, size = SIZE, overlays = true } = {}) {
  const app = window.cocoon;
  if (!app?.ready) throw new Error('Wait for Cocoon to load');
  if (innerWidth !== size || innerHeight !== size || devicePixelRatio !== 1) throw new Error(`Use a ${size} × ${size} viewport at scale 1`);
  if (!Number.isInteger(renderSize) || renderSize < size / 2 || renderSize > 2048) throw new RangeError('Render size must be from half the size to 2048');
  const { renderer, camera, controls, settings, silk, drops, cocoons, levels } = app, source = renderer.domElement;
  const limits = ['minDistance', 'maxDistance', 'maxPolarAngle', 'enableDamping'];
  const previous = { paused: settings.paused, time: app.time, manual: app.manual, fov: camera.fov, aspect: camera.aspect, ratio: renderer.getPixelRatio(),
    size: renderer.getSize(new Vector2()), controls: Object.fromEntries(limits.map(k => [k, controls[k]])),
    hidden: document.body.classList.contains('ui-hidden'), canvasStyle: source.style.cssText };
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { alpha: false }); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  const input = new AbortController();
  for (const type of ['keydown', 'keyup', 'pointerdown', 'pointermove', 'pointerup', 'wheel']) window.addEventListener(type, event => {
    event.preventDefault(); event.stopImmediatePropagation();
  }, { capture: true, passive: false, signal: input.signal });
  app.driven = true; app.manual = true; settings.paused = true;
  Object.assign(controls, { minDistance: 0, maxDistance: 100, maxPolarAngle: Math.PI, enableDamping: false });
  renderer.setPixelRatio(renderSize / size); renderer.setSize(size, size, false);
  camera.aspect = 1;
  document.body.classList.add('ui-hidden'); source.style.pointerEvents = 'none';
  const drawing = new Vector2();
  let fov = null;

  function place(time) {
    const pose = cameraPoseAt(time, cocoons);
    app.time = pose.loopTime; app.advance(0);
    if (pose.fov !== fov) {
      fov = camera.fov = pose.fov; camera.updateProjectionMatrix();
      const height = renderer.getDrawingBufferSize(drawing).y;
      silk.setView(fov, height); drops?.setView(fov, height);
    }
    camera.position.fromArray(pose.position); controls.target.fromArray(pose.target);
    camera.lookAt(controls.target); camera.updateMatrixWorld();
    app.focus = pose.focus;
    return pose;
  }
  async function draw(time) {
    const pose = place(time);
    await nextFrame(); app.render(1 / FPS);
    // Copy before WebGPU's presentation texture is released by the browser.
    ctx.drawImage(source, 0, 0, size, size);
    if (overlays) label();
    return pose;
  }
  function label() {
    const scale = size / SIZE;
    ctx.save(); ctx.font = `${15 * scale}px ui-monospace, SFMono-Regular, Menlo, monospace`; ctx.letterSpacing = `${2.4 * scale}px`;
    ctx.textBaseline = 'middle'; ctx.fillStyle = LABEL;
    ctx.fillText('CODEVEMBER 2026 / 20 / COCOON', 28 * scale, 32 * scale);
    ctx.textAlign = 'right'; ctx.font = `${14 * scale}px ui-monospace, SFMono-Regular, Menlo, monospace`; ctx.letterSpacing = `${2.2 * scale}px`;
    ctx.fillText('SETTINGS', size - 28 * scale, 32 * scale); ctx.restore();
  }
  async function warm(time) {
    for (let i = 0; i < WARM; i++) { place(time); await nextFrame(); app.render(1 / FPS); }
  }

  const frames = Math.round(DURATION * FPS), path = new Float32Array(frames * (STRIDE + cocoons.length));
  let nextIndex = 0, current = null, restored = false;
  return { app, canvas, renderSize, size, overlays, frames, path, stride: STRIDE + cocoons.length,
    // A frame for review, at any time of the video: drawn after its cut's
    // warming, as the capture draws it.
    async still(time) {
      await warm(time);
      const pose = await draw(time);
      return { time, shot: pose.shot.name, position: camera.position.toArray(), focus: pose.focus, loopTime: pose.loopTime, levels: [...levels] };
    },
    async step(frame) {
      if (frame !== nextIndex) throw new Error(`Expected frame ${nextIndex}, got ${frame}`);
      if (innerWidth !== size || innerHeight !== size) throw new Error('Viewport resized during capture');
      const time = frame / FPS, shot = shotAt(time);
      if (shot !== current) { current = shot; await warm(time); }
      const pose = await draw(time), o = frame * this.stride;
      camera.position.toArray(path, o); camera.quaternion.toArray(path, o + 3);
      path[o + 7] = pose.loopTime; path[o + 8] = breezeAt(pose.loopTime, camera.position.x, camera.position.z);
      for (let i = 0; i < cocoons.length; i++) path[o + STRIDE + i] = levels[i];
      nextIndex++;
      return pose;
    },
    async restore() {
      if (restored) return; restored = true; input.abort();
      app.focus = null;
      Object.assign(controls, previous.controls);
      settings.paused = previous.paused; app.time = previous.time;
      renderer.setPixelRatio(previous.ratio); renderer.setSize(previous.size.x, previous.size.y, false);
      camera.fov = previous.fov; camera.aspect = previous.aspect; camera.updateProjectionMatrix();
      app.resize();
      source.style.cssText = previous.canvasStyle; document.body.classList.toggle('ui-hidden', previous.hidden);
      app.manual = previous.manual; app.driven = false;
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
    const { post: grade, settings } = session.app;
    await post('/start', JSON.stringify({ fps: FPS, totalFrames, width: SIZE, height: SIZE, renderSize: session.renderSize, duration: DURATION,
      shots: SHOTS, overlays: session.overlays, audio: sound ? 'soundtrack posted after the frames' : 'none', display: 'SDR video',
      grading: Object.fromEntries(Object.entries(grade.grading).map(([k, v]) => [k, v.value])), ev100: settings.ev100, fNumber: settings.fNumber,
      floss: new URLSearchParams(location.search).get('amount') ?? 1,
      method: `The loop's clock stepped 1/${FPS} s a frame through ${SHOTS.length} shots, ${WARM} frames drawn at each cut before its first is kept; supersampled render; ordered lossless PNG frames with encoder backpressure` }));
    started = true; state.status = 'capturing';
    for (let frame = 0; frame < totalFrames; frame++) {
      if (state.cancelled) throw new Error('Capture cancelled');
      const pose = await session.step(frame);
      if (frame === pose.shot.startFrame) events.push({ frame, name: pose.shot.name, loopTime: pose.loopTime, position: pose.position, focus: pose.focus });
      const receipt = await upload(frame);
      if (receipt.frame !== frame) throw new Error('Out-of-order frame receipt');
      state.frame = frame + 1;
    }
    const validation = await device.popErrorScope(); scope = false; if (validation) throw new Error(validation.message);
    state.status = 'encoding';
    state.result = await post('/finish', JSON.stringify({ elapsedSeconds: (performance.now() - state.started) / 1000, events }));
    window.capturePath = { path: session.path, frames: totalFrames, stride: session.stride };
    if (sound) {
      state.status = 'sound';
      const { renderSoundtrack } = await import('./render-audio.js');
      const { blob, report } = await renderSoundtrack({ ...window.capturePath, cocoons: session.app.cocoons.map(c => c.centre) });
      state.sound = { ...report, ...await post('/soundtrack', await blob.arrayBuffer()) };
    }
    state.status = 'complete'; return state.result;
  } catch (error) {
    // (Once the frames are in, the video stands; only the soundtrack failed.)
    const encoded = state.status === 'sound';
    state.status = state.cancelled ? 'cancelled' : 'failed'; state.error = error.message; if (started && !encoded) await post('/abort', '').catch(() => {}); throw error;
  }
  finally { worker.terminate(); try { if (scope) await device.popErrorScope(); } finally { await session.restore(); } }
}
