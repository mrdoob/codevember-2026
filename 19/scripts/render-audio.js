import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import { createSoundscape } from '../soundscape.js';
import { BEAMS } from '../canyon.js';
import { FPS } from './capture-sequence.js';

// Renders the page's soundscape (soundscape.js) offline for the video, as its
// camera hears it: at every frame the listener and the ball where the video had
// them (`path`, one loop of them, kept by capture-video.js: per frame the camera's
// place and turn, the ball's place and its speed across the ground; the video's
// first frame is `offset` frames into it). The soundtrack loops as the video does:
// the render starts `preroll` seconds before, so the echoes ringing over the loop
// point are there at the start, and runs `overlap` seconds past the end, which are
// cross-faded into the first ones, so the last sample runs on into the first (the
// two renderings of those seconds are the same scene, but not the same gusts and
// grains). As day 18's (render-audio.js there).
export async function renderSoundtrack({ path, frames, offset = 0, sampleRate = 48000, preroll = 8, overlap = 3 }) {
  const duration = frames / FPS, total = Math.round(duration * sampleRate), lead = Math.round(preroll * sampleRate), tail = Math.round(overlap * sampleRate);
  const context = new OfflineAudioContext(2, lead + total + tail, sampleRate);
  const soundscape = createSoundscape(), camera = new PerspectiveCamera();
  const ball = { position: new Vector3(), velocity: new Vector3(), enabled: true, knock: { count: 0, speed: 0 } };
  soundscape.start(context, BEAMS); soundscape.setEnabled(true); soundscape.follow(ball);
  // The frame at video time `time` (wrapped round the loop), heard at `at`.
  const hear = (time, at) => {
    const f = ((Math.round(time * FPS) + offset) % frames + frames) % frames, o = f * 13;
    camera.position.fromArray(path, o); camera.quaternion.fromArray(path, o + 3); camera.updateMatrixWorld();
    ball.position.fromArray(path, o + 7); ball.velocity.set(path[o + 10], 0, path[o + 11]);
    soundscape.update(camera, time, at);
  };
  // Updates at every frame, the preroll's and the overlap's included.
  const steps = Math.round((preroll + duration + overlap) * FPS);
  hear(-preroll, 0);
  for (let i = 1; i < steps; i++) {
    const at = i / FPS;
    context.suspend(at).then(() => { hear(at - preroll, at); context.resume(); });
  }
  const buffer = await context.startRendering();

  const wav = new ArrayBuffer(44 + total * 8), view = new DataView(wav);
  const text = (at, value) => { for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, wav.byteLength - 8, true); text(8, 'WAVE'); text(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 3, true); view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 8, true);
  view.setUint16(32, 8, true); view.setUint16(34, 32, true); text(36, 'data'); view.setUint32(40, total * 8, true);
  const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
  let peak = 0, energy = 0;
  for (let i = 0; i < total; i++) {
    let a = left[lead + i], b = right[lead + i];
    if (i < tail) {
      // Equal power: the two renderings are about as alike as unrelated sounds.
      const w = i / tail * Math.PI / 2, now = Math.sin(w), next = Math.cos(w);
      a = a * now + left[lead + total + i] * next; b = b * now + right[lead + total + i] * next;
    }
    if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error('Non-finite soundtrack sample');
    peak = Math.max(peak, Math.abs(a), Math.abs(b)); energy += (a * a + b * b) * .5;
    view.setFloat32(44 + i * 8, a, true); view.setFloat32(48 + i * 8, b, true);
  }
  return { blob: new Blob([wav], { type: 'audio/wav' }), report: { duration, sampleRate, channels: 2, preroll, overlap, peak, rms: Math.sqrt(energy / total) } };
}
