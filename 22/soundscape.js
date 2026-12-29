import { HALF, HEIGHT } from './room.js';

// Each bounce rings a small bell, heard as its light is seen: when it has
// crossed the room. After it come its echoes, the bell mirrored in each wall
// and in each pair of walls, every one as late and as faint as its way is
// long, duller by each wall it met, and from its own side.
// Browsers start audio only after a gesture: start() is called from the first
// pointer or key press.
const NOTES = [220, 246.94, 293.66, 329.63, 392, 440, 587.33];

// Where a sound at `p` seems to come from, by up to two walls.
export function images(p) {
  const low = [-HALF[0], 0, -HALF[2]], high = [HALF[0], HEIGHT, HALF[2]];
  const once = q => [0, 1, 2].flatMap(i => [low[i], high[i]].map(w => q.map((v, k) => k === i ? 2 * w - v : v)));
  const all = [{ position: p, walls: 0 }], seen = new Set();
  const add = (position, walls) => { const key = position.map(v => v.toFixed(3)).join(); if (!seen.has(key)) { seen.add(key); all.push({ position, walls }); } };
  seen.add(p.map(v => v.toFixed(3)).join());
  const first = once(p);
  for (const q of first) add(q, 1);
  for (const q of first) for (const r of once(q)) add(r, 2);
  return all;
}

export function createSoundscape() {
  let context = null, master, enabled = true;
  const bells = new Map();

  function build() {
    context = new AudioContext({ latencyHint: 'interactive' });
    master = context.createGain(); master.gain.value = 0;
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -8; limiter.ratio.value = 12; limiter.attack.value = .002; limiter.release.value = .15;
    master.connect(limiter).connect(context.destination);
  }
  // A struck glass bell: a few partials, the high ones dying first.
  function bell(note) {
    if (bells.has(note)) return bells.get(note);
    const rate = context.sampleRate, buffer = context.createBuffer(1, rate * 2.2, rate), data = buffer.getChannelData(0);
    for (const [ratio, level, life] of [[1, .6, .7], [2.003, .25, .45], [2.76, .22, .3], [5.4, .12, .12], [8.93, .06, .05]]) {
      const w = 2 * Math.PI * NOTES[note] * ratio / rate;
      for (let i = 0; i < data.length; i++) data[i] += level * Math.sin(w * i) * Math.exp(-i / rate / life) * Math.min(1, i / (rate * .002));
    }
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
    // A bounce at `position`, heard by `camera`, the sound as slow as the light.
    strike({ position, color }, camera, speed) {
      if (!context || !enabled || context.state !== 'running') return;
      const e = camera.matrixWorld.elements, buffer = bell(color), t = context.currentTime;
      for (const image of images(position)) {
        const way = image.position.map((v, i) => v - e[12 + i]), distance = Math.hypot(...way);
        const gain = .5 * .62 ** image.walls / (1 + distance * .22);
        const source = context.createBufferSource(), dull = context.createBiquadFilter(), level = context.createGain(), pan = context.createStereoPanner();
        source.buffer = buffer; dull.type = 'lowpass'; dull.frequency.value = 9000 / (1 + image.walls * 2 + distance * .08); level.gain.value = gain;
        pan.pan.value = .8 * (way[0] * e[0] + way[1] * e[1] + way[2] * e[2]) / Math.max(.5, distance);
        source.connect(dull).connect(level).connect(pan).connect(master);
        source.start(t + distance / speed);
        source.onended = () => pan.disconnect();
      }
    },
    suspend() { context?.suspend(); },
    resume() { if (context && enabled) context.resume(); }
  };
}
