import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import { createSoundscape } from '../soundscape.js';
import { FPS } from './capture-sequence.js';

// Renders the page's soundscape (soundscape.js) offline for the video, as its
// camera hears it: at every frame the listener where the camera was, the wind
// where it was and each cocoon's glow (`path`, kept by capture-video.js,
// `stride` numbers a frame: the camera's place and turn, the loop's time, the
// wind, then the glows), the cocoons' voices where they lie (`cocoons`, their
// middles, as the page has them). The first frame is heard for `preroll`
// seconds before the video starts, unrecorded, so that the night air's tail
// and the voices are up by then (the video starts and ends on a cut, the
// sound with it, but for 20 ms either end, against a click). At the cuts the
// listener jumps with the camera, a tenth of a second's glide
// (soundscape.js); the glows run on.
export async function renderSoundtrack({ path, frames, stride, cocoons, sampleRate = 48000, preroll = 4 }) {
  const duration = frames / FPS, total = Math.round(duration * sampleRate), lead = Math.round(preroll * sampleRate);
  const context = new OfflineAudioContext(2, lead + total, sampleRate);
  const soundscape = createSoundscape({ count: cocoons.length }), camera = new PerspectiveCamera();
  soundscape.start(context); soundscape.setEnabled(true);
  const voices = cocoons.map(middle => ({ position: new Vector3(...middle), level: 0 }));
  // Frame `frame` of the video (the first, before it starts), heard at `at`.
  const hear = (frame, at) => {
    const o = Math.min(frames - 1, Math.max(0, frame)) * stride;
    camera.position.fromArray(path, o); camera.quaternion.fromArray(path, o + 3); camera.updateMatrixWorld();
    voices.forEach((voice, i) => { voice.level = path[o + 9 + i]; });
    soundscape.update(camera, voices, path[o + 8], at);
  };
  // Updates at every frame, the preroll's included.
  const steps = Math.round((preroll + duration) * FPS), before = Math.round(preroll * FPS);
  hear(-before, 0);
  for (let i = 1; i < steps; i++) {
    const at = i / FPS;
    context.suspend(at).then(() => { hear(i - before, at); context.resume(); });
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
    const ramp = Math.min(1, i / (.02 * sampleRate), (total - 1 - i) / (.02 * sampleRate)), a = left[lead + i] * ramp, b = right[lead + i] * ramp;
    if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error('Non-finite soundtrack sample');
    peak = Math.max(peak, Math.abs(a), Math.abs(b)); energy += (a * a + b * b) * .5;
    view.setFloat32(44 + i * 8, a, true); view.setFloat32(48 + i * 8, b, true);
  }
  return { blob: new Blob([wav], { type: 'audio/wav' }), report: { duration, sampleRate, channels: 2, preroll, peak, rms: Math.sqrt(energy / total) } };
}
