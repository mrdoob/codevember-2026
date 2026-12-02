import { FPS, SIZE, RENDER_SIZE, FOV, FRAMES, PREROLL, WARM, BLEND, SWING, dipAt, walkTimeAt, sceneTimeAt } from './capture-sequence.js';
import { BALL } from '../ball.js';
import { Quaternion, Vector2, Vector3 } from 'three/webgpu';

const nextFrame = () => new Promise(requestAnimationFrame);
const LABEL = 'rgba(240, 220, 203, .72)'; // style.css --label

// Records the whole walk as one seamless loop (capture-sequence.js) once the light
// has been traced and refined: the walk at its pace, with its own camera behind
// the ball (viewer.js, walkView), now and then lowered to look up the walls
// (capture-sequence.js, SWING), every frame rendered supersampled and copied down to 1024² with the
// page's labels; encoder backpressure keeps every frame however long a render
// takes.
//   For the loop to close: a loop is worked out first, unrecorded (PREROLL), so that
// what eases or is left behind is at the start as it will be at the end; the ball
// is given a slight turn of its own a frame (a ball rolled once round a loop does
// not come back turned as it set out), about its own axes, which is what makes it
// exact: the rolling turns it about the world's, from outside, and its own turns
// it from within, so the two pass through each other, and a loop's worth of its
// own is just what is left over from a loop of rolling, seen from within. (About
// the world's axes, as at first, a turn a frame came out averaged away by the
// rolling, and a loop did not close by 174°.) and BLEND frames past the end are
// cross-faded into the first ones. The video starts BLEND frames into the loop,
// and ends with the cross-fade.
//   The camera's and the ball's path, frame by frame, is kept for the soundtrack
// (render-audio.js).
export function createCaptureSession({ renderSize = RENDER_SIZE, overlays = true, frames = FRAMES, blend = BLEND, preroll = PREROLL, warm = WARM } = {}) {
  const app = window.canyon;
  if (!app || !document.querySelector('#status').hidden) throw new Error('Wait for Erosion to load');
  if (app.bake.state !== 'done') throw new Error('Wait for the light to be traced and refined');
  if (innerWidth !== SIZE || innerHeight !== SIZE || devicePixelRatio !== 1) throw new Error('Use a 1024 × 1024 viewport at scale 1');
  if (!Number.isInteger(renderSize) || renderSize < SIZE || renderSize > 2048) throw new RangeError('Render size must be 1024–2048');
  if (blend < 1 || blend * 2 > frames) throw new RangeError('The cross-fade must be shorter than half the loop');
  const { renderer, camera, settings, viewer, ball } = app, source = renderer.domElement;
  const previous = { paused: settings.paused, sphere: settings.sphere, manual: app.manual, time: app.time, tour: viewer.tourTime, fov: camera.fov, aspect: camera.aspect,
    ratio: renderer.getPixelRatio(), size: renderer.getSize(new Vector2()), hidden: document.body.classList.contains('ui-hidden'), canvasStyle: source.style.cssText };
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { alpha: false }); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  const input = new AbortController();
  for (const type of ['keydown', 'keyup', 'pointerdown', 'pointermove', 'pointerup', 'wheel']) window.addEventListener(type, event => {
    event.preventDefault(); event.stopImmediatePropagation();
  }, { capture: true, passive: false, signal: input.signal });
  // (The walk's own camera: not the visitor's, if they had taken over.)
  viewer.reset();
  app.manual = true; settings.paused = true; settings.sphere = true;
  renderer.setPixelRatio(renderSize / SIZE); renderer.setSize(SIZE, SIZE, false);
  document.body.classList.add('ui-hidden'); source.style.pointerEvents = 'none';

  // The frame `f`: the walk and the scene's clock there, the walk's camera lowered
  // as the sequence has it there and turned up about the ball (keeping it where it
  // was in the picture, and a little more), and the square lens.
  const elevation = () => Math.atan2(ball.position.y - camera.position.y, Math.hypot(ball.position.x - camera.position.x, ball.position.z - camera.position.z));
  function place(f) {
    viewer.tourTime = walkTimeAt(f); app.time = sceneTimeAt(f);
    viewer.update(1 / FPS, false);
    const dip = dipAt(f), before = elevation();
    camera.position.y -= SWING.down * dip;
    camera.rotateX(elevation() - before + SWING.tilt * dip);
    camera.aspect = 1; camera.fov = FOV; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  }
  function snapshot() {
    // Copy before WebGPU's presentation texture is released by the browser.
    ctx.drawImage(source, 0, 0, SIZE, SIZE);
  }
  function label() {
    if (!overlays) return;
    ctx.save(); ctx.font = '15px ui-monospace, SFMono-Regular, Menlo, monospace'; ctx.letterSpacing = '2.4px';
    ctx.textBaseline = 'middle'; ctx.fillStyle = LABEL;
    ctx.fillText('CODEVEMBER 2026 / 19 / EROSION', 28, 32);
    ctx.textAlign = 'right'; ctx.font = '14px ui-monospace, SFMono-Regular, Menlo, monospace'; ctx.letterSpacing = '2.2px';
    ctx.fillText('SETTINGS', SIZE - 28, 32); ctx.restore();
  }
  // The ball's own turn a frame: from the turns rolling gives it over a loop (from
  // where it is each frame of the last loop of the preroll), the one that, added to
  // each from within, brings it back as it was (`start`) after a loop: the nth root
  // of the loop's rolling undone, seen from within. Checked by going round.
  function spinFor(places, start) {
    const turns = [], axis = new Vector3(), n = places.length / 3;
    for (let f = 0; f < n; f++) {
      const g = (f + n - 1) % n, dx = places[f * 3] - places[g * 3], dz = places[f * 3 + 2] - places[g * 3 + 2], moved = Math.hypot(dx, dz);
      turns.push(moved > 1e-6 && moved < 2 ? new Quaternion().setFromAxisAngle(axis.set(dz / moved, 0, -dx / moved), moved / BALL.radius) : new Quaternion());
    }
    const loop = new Quaternion();
    for (const turn of turns) loop.premultiply(turn);
    const within = start.clone().invert().multiply(loop.clone().invert()).multiply(start);
    const spin = new Quaternion().slerpQuaternions(new Quaternion(), within, 1 / n), round = start.clone();
    for (const turn of turns) round.premultiply(turn).multiply(spin);
    const left = 2 * Math.acos(Math.min(1, Math.abs(round.dot(start))));
    return { spin, left, turn: 2 * Math.acos(Math.min(1, Math.abs(spin.w))), loop: 2 * Math.acos(Math.min(1, Math.abs(loop.w))) };
  }

  const head = [], path = new Float32Array(frames * 13), places = new Float32Array(frames * 3);
  let nextIndex = 0, restored = false, spun = null;
  return { app, canvas, renderSize, overlays, frames, blend, preroll, path, get spun() { return spun; },
    // The scene and the camera at frame `f`, not drawn, for measuring.
    pose(f) { place(f); ball.update(app.time); },
    // A frame for review, at any frame of the loop (after `prepare`).
    async still(f) {
      place(f); await nextFrame(); app.render(1 / FPS); snapshot(); label();
      return { frame: f, walk: viewer.tourTime, position: camera.position.toArray() };
    },
    // The unrecorded loop before the first frame, and the ball's own turn from it.
    async prepare(progress = () => {}) {
      ball.spin = null;
      for (let f = -preroll; f < 0; f++) {
        place(f);
        if (f >= -warm) { await nextFrame(); app.render(1 / FPS); } else { ball.update(app.time); if (f % 60 === 0) { progress(f + preroll); await nextFrame(); } }
        const k = ((f % frames) + frames) % frames;
        places[k * 3] = ball.position.x; places[k * 3 + 1] = ball.position.y; places[k * 3 + 2] = ball.position.z;
      }
      if (app.bake.state !== 'done') throw new Error('A bake started during the preroll');
      spun = spinFor(places, ball.mesh.quaternion);
      ball.spin = spun.spin;
      return spun;
    },
    // Frame `f` of the rendering (0 to frames + blend - 1); what to send, if
    // anything, as which frame of the video.
    async step(f) {
      if (f !== nextIndex) throw new Error(`Expected frame ${nextIndex}, got ${f}`);
      if (innerWidth !== SIZE || innerHeight !== SIZE) throw new Error('Viewport resized during capture');
      place(f);
      await nextFrame(); app.render(1 / FPS); snapshot();
      if (f < frames) {
        const o = f * 13;
        camera.position.toArray(path, o); camera.quaternion.toArray(path, o + 3); ball.position.toArray(path, o + 7);
        path[o + 10] = ball.velocity.x; path[o + 11] = ball.velocity.z; path[o + 12] = 0;
      }
      nextIndex++;
      if (f < blend) { head.push(await createImageBitmap(canvas)); return null; }
      if (f < frames) { label(); return f - blend; }
      // Cross-faded into the frame the video started from, as the loop ends.
      const j = f - frames, first = head[j];
      ctx.globalAlpha = (j + .5) / blend; ctx.drawImage(first, 0, 0); ctx.globalAlpha = 1; first.close(); head[j] = null;
      label();
      return frames - blend + j;
    },
    async restore() {
      if (restored) return; restored = true; input.abort();
      for (const bitmap of head) bitmap?.close();
      ball.spin = null;
      settings.paused = previous.paused; settings.sphere = previous.sphere; app.time = previous.time; viewer.tourTime = previous.tour;
      renderer.setPixelRatio(previous.ratio); renderer.setSize(previous.size.x, previous.size.y, false);
      camera.fov = previous.fov; camera.aspect = previous.aspect; camera.updateProjectionMatrix();
      source.style.cssText = previous.canvasStyle; document.body.classList.toggle('ui-hidden', previous.hidden);
      await nextFrame(); app.render(); app.manual = previous.manual;
    }
  };
}

export async function captureVideo({ receiver = 'http://127.0.0.1:8039', sound = true, ...options } = {}) {
  if (['preparing', 'capturing', 'encoding', 'sound'].includes(window.captureProgress?.status)) throw new Error('Capture already running');
  const state = window.captureProgress = { status: 'preparing', frame: 0, totalFrames: 0, started: performance.now(), cancelled: false, cancel() { this.cancelled = true; } };
  let session, totalFrames;
  try {
    session = createCaptureSession(options);
    totalFrames = state.totalFrames = session.frames;
  } catch (error) { state.status = 'failed'; state.error = error.message; if (session) await session.restore(); throw error; }
  const device = session.app.renderer.backend.device;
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
  try {
    device.pushErrorScope('validation'); scope = true;
    const spun = await session.prepare(done => { state.prerolled = done; });
    const { post: grade } = session.app;
    await post('/start', JSON.stringify({ fps: FPS, totalFrames, width: SIZE, height: SIZE, renderSize: session.renderSize, duration: totalFrames / FPS, fov: FOV,
      loopBlendFrames: session.blend, prerollFrames: session.preroll, swing: SWING, ballSpin: { perFrame: spun.turn, left: spun.left },
      overlays: session.overlays, audio: sound ? 'soundtrack posted after the frames' : 'none', display: 'SDR video',
      grading: Object.fromEntries(Object.entries(grade.grading).map(([k, v]) => [k, v.value])),
      method: 'Light traced and refined before recording; one loop worked out before the first frame; supersampled render; the last frames cross-faded into the first; ordered lossless PNG frames with encoder backpressure' }));
    started = true; state.status = 'capturing';
    for (let f = 0; f < totalFrames + session.blend; f++) {
      if (state.cancelled) throw new Error('Capture cancelled');
      const out = await session.step(f);
      if (out !== null) { const receipt = await upload(out); if (receipt.frame !== out) throw new Error('Out-of-order frame receipt'); state.frame = out + 1; }
    }
    const validation = await device.popErrorScope(); scope = false; if (validation) throw new Error(validation.message);
    if (session.app.bake.state !== 'done') throw new Error('A bake started during the capture');
    state.status = 'encoding';
    state.result = await post('/finish', JSON.stringify({ elapsedSeconds: (performance.now() - state.started) / 1000 }));
    window.capturePath = { path: session.path, frames: totalFrames, offset: session.blend };
    if (sound) {
      state.status = 'sound';
      const { renderSoundtrack } = await import('./render-audio.js');
      const { blob, report } = await renderSoundtrack(window.capturePath);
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
