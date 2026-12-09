import { createRoom } from '../soundscape.js';

// Renders the page's sound offline for the video, as the recording played
// it (capture-video.js): the worklet (sound-worklet.js) in the page's room
// (soundscape.js), fed what the page fed it, step by step: how fast the two
// turned on each other, how hard the hand pulled, whether the nut was down
// on the head (`updates`: four numbers a step, its time first), and each
// clank, click, creak and crack and each change of metals (`messages`, each
// at its time, handed to the worklet beforehand to play at its sample). The
// video starts and ends on a cut, the sound with it, but for 20 ms either
// end, against a click.
export async function renderSoundtrack({ updates, messages, duration, sampleRate = 48000, seed = 21 }) {
  const total = Math.round(duration * sampleRate);
  const context = new OfflineAudioContext(2, total, sampleRate);
  const room = createRoom(context);
  room.master.gain.value = 1;
  await context.audioWorklet.addModule(new URL('../sound-worklet.js', import.meta.url));
  const schedule = messages.map(({ time, ...message }) => ({ ...message, frame: Math.round(time * sampleRate) })).sort((a, b) => a.frame - b.frame);
  const node = new AudioWorkletNode(context, 'bolt-sound', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { seed, schedule } });
  node.connect(room.input);
  // (As soundscape.js's update, at each step.)
  const speed = node.parameters.get('speed'), load = node.parameters.get('load'), seated = node.parameters.get('seated');
  for (let i = 0; i < updates.length; i += 4) {
    const t = updates[i];
    speed.setTargetAtTime(updates[i + 1], t, .015); load.setTargetAtTime(updates[i + 2], t, .04); seated.setTargetAtTime(updates[i + 3], t, .01);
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
    const ramp = Math.min(1, i / (.02 * sampleRate), (total - 1 - i) / (.02 * sampleRate)), a = left[i] * ramp, b = right[i] * ramp;
    if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error('Non-finite soundtrack sample');
    peak = Math.max(peak, Math.abs(a), Math.abs(b)); energy += (a * a + b * b) * .5;
    view.setFloat32(44 + i * 8, a, true); view.setFloat32(48 + i * 8, b, true);
  }
  return { blob: new Blob([wav], { type: 'audio/wav' }), report: { duration, sampleRate, channels: 2, steps: updates.length / 4, events: messages.length, peak, rms: Math.sqrt(energy / total) } };
}
