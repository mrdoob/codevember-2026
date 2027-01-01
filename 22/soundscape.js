// Each touch of the water rings: a drop and a glass bell together, heard as
// its light is seen, when it has crossed the cistern. Then its echoes, one
// from each row of bays further off, left and right in turn, later, duller
// and fainter, into a long tail.
// Browsers start audio only after a gesture: start() is called from the first
// pointer or key press.
import { BAY } from './room.js';
const NOTES = [174.61, 207.65, 233.08, 261.63, 311.13, 349.23, 415.3, 466.16];

export function createSoundscape() {
  let context = null, master, dry, send, enabled = true;
  const bells = new Map();

  function tail(seconds = 6) {
    const rate = context.sampleRate, buffer = context.createBuffer(2, rate * seconds, rate);
    for (let c = 0; c < 2; c++) {
      const data = buffer.getChannelData(c);
      let y = 0;
      for (let i = 0; i < data.length; i++) {
        const t = i / rate, a = 1 - Math.exp(-2 * Math.PI * (500 + 4200 * Math.exp(-t / .7)) / rate);
        y += a * (Math.random() * 2 - 1 - y);
        data[i] = y * Math.exp(-t * 6.9 / seconds) * Math.min(1, t / .06);
      }
    }
    return buffer;
  }
  function build() {
    context = new AudioContext({ latencyHint: 'interactive' });
    master = context.createGain(); master.gain.value = 0;
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -8; limiter.ratio.value = 12; limiter.attack.value = .002; limiter.release.value = .2;
    master.connect(limiter).connect(context.destination);
    dry = context.createGain(); dry.connect(master);
    const reverb = context.createConvolver(); reverb.buffer = tail();
    send = context.createGain(); send.gain.value = .9;
    dry.connect(send).connect(reverb).connect(master);
  }
  function bell(note) {
    if (bells.has(note)) return bells.get(note);
    const rate = context.sampleRate, buffer = context.createBuffer(1, rate * 2.4, rate), data = buffer.getChannelData(0);
    for (const [ratio, level, life] of [[1, .5, .8], [2.003, .2, .5], [2.76, .12, .28], [5.4, .05, .1]]) {
      const w = 2 * Math.PI * NOTES[note] * ratio / rate;
      for (let i = 0; i < data.length; i++) data[i] += level * Math.sin(w * i) * Math.exp(-i / rate / life) * Math.min(1, i / (rate * .003));
    }
    // The drop: a bubble closing, its pitch running up.
    let phase = 0;
    for (let i = 0; i < rate * .16; i++) { const t = i / rate; phase += 2 * Math.PI * (NOTES[note] * 2.2 * (1 + t * 9)) / rate; data[i] += .5 * Math.sin(phase) * Math.exp(-t / .03) * Math.min(1, t / .002); }
    bells.set(note, buffer);
    return buffer;
  }
  return {
    start() {
      if (!context) build();
      if (context.state === 'suspended') context.resume();
      if (enabled) master.gain.setTargetAtTime(1, context.currentTime, .1);
    },
    setEnabled(on) { enabled = on; if (context) master.gain.setTargetAtTime(on ? 1 : 0, context.currentTime, .05); },
    // A touch at `position`, heard by `camera`, sound as slow as the light.
    strike({ position, hue }, camera, speed) {
      if (!context || !enabled || context.state !== 'running') return;
      const e = camera.matrixWorld.elements, way = position.map((v, i) => v - e[12 + i]), distance = Math.hypot(...way);
      const side = (way[0] * e[0] + way[1] * e[1] + way[2] * e[2]) / Math.max(1, distance), buffer = bell(Math.floor(hue * NOTES.length) % NOTES.length);
      for (let k = 0; k < 7; k++) {
        const far = distance + k * BAY * .9, source = context.createBufferSource(), dull = context.createBiquadFilter(), level = context.createGain(), pan = context.createStereoPanner();
        source.buffer = buffer; dull.type = 'lowpass'; dull.frequency.value = 6500 * .68 ** k; level.gain.value = .55 * .62 ** k / (1 + distance * .06);
        pan.pan.value = Math.max(-1, Math.min(1, k ? side * .3 + (k % 2 ? .75 : -.75) : side * .8));
        source.connect(dull).connect(level).connect(pan).connect(dry);
        source.start(context.currentTime + far / speed);
        source.onended = () => pan.disconnect();
      }
    },
    suspend() { context?.suspend(); },
    resume() { if (context && enabled) context.resume(); }
  };
}
