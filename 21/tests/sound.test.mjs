import test from 'node:test';
import assert from 'node:assert/strict';

// The worklet, run outside a browser: its globals stood in for.
globalThis.sampleRate = 48000;
globalThis.AudioWorkletProcessor = class { constructor() { this.port = { onmessage: null }; } };
let Processor;
globalThis.registerProcessor = (name, c) => { Processor = c; };
await import('../sound-worklet.js');

// Renders `seconds`: `script(t)` gives the parameters for each block and
// any events at its start.
function render(seconds, script = () => ({}), metals = 'steel') {
  const p = new Processor({ processorOptions: { seed: 3 } });
  p.port.onmessage({ data: { type: 'metals', nut: metals, bolt: metals } });
  const blocks = Math.ceil(seconds * sampleRate / 128), out = new Float32Array(blocks * 128);
  for (let b = 0; b < blocks; b++) {
    const { speed = 0, load = 0, seated = 0, events = [] } = script(b * 128 / sampleRate);
    for (const e of events) p.port.onmessage({ data: e });
    const left = new Float32Array(128), right = new Float32Array(128);
    p.process([], [[left, right]], { speed: [speed], load: [load], seated: [seated] });
    out.set(left, b * 128);
  }
  return out;
}
const at = (when, event, rest = {}) => t => (t <= when && t + 128 / sampleRate > when ? { ...rest, events: [event] } : rest);
const peak = (a, from = 0, to = a.length) => a.subarray(from, to).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
// The spectrum's centre of mass (Hz) over a stretch, from its power at
// every 100 Hz up to 16 kHz (Goertzel's filter at each), in frames of 10 ms
// (so each filter is 100 Hz wide, and no sharp mode falls between two).
function centroid(a, from, to) {
  let sum = 0, weighted = 0;
  for (let start = from; start + 480 <= to; start += 480) {
    for (let f = 200; f <= 16000; f += 100) {
      const w = 2 * Math.PI * f / sampleRate, k = 2 * Math.cos(w);
      let s1 = 0, s2 = 0;
      for (let i = start; i < start + 480; i++) { const s0 = a[i] + k * s1 - s2; s2 = s1; s1 = s0; }
      const power = s1 * s1 + s2 * s2 - k * s1 * s2;
      sum += power; weighted += power * f;
    }
  }
  return weighted / sum;
}

test('still, it is silent; whatever happens, the samples stay finite and below clipping', () => {
  assert.equal(peak(render(.2)), 0);
  for (const event of ['seat', 'off', 'creak', 'break']) {
    const a = render(.6, at(.01, { type: event, strength: 1 }));
    assert.ok(a.every(Number.isFinite), event);
    assert.ok(peak(a) > .05 && peak(a) < .9, `${event} ${peak(a).toFixed(2)}`);
  }
  const spun = render(1, () => ({ speed: 110, load: 1 }));
  assert.ok(spun.every(Number.isFinite) && peak(spun) < .9);
});

test('a harder clank is louder, and brass rings lower than steel', () => {
  const hard = render(.3, at(.01, { type: 'seat', strength: 1 })), soft = render(.3, at(.01, { type: 'seat', strength: .2 }));
  assert.ok(peak(hard) > 3 * peak(soft));
  const steel = render(.3, at(.01, { type: 'seat', strength: 1 })), brass = render(.3, at(.01, { type: 'seat', strength: 1 }), 'brass');
  assert.ok(centroid(brass, 1000, 6000) < .85 * centroid(steel, 1000, 6000));
});

test('seated, the joint damps the pair: it stops ringing sooner', () => {
  const free = render(1, at(.01, { type: 'seat', strength: 1 })), clamped = render(1, at(.01, { type: 'seat', strength: 1 }, { seated: 1 }));
  const tail = a => peak(a, sampleRate * .12, sampleRate * .3);
  assert.ok(tail(clamped) < .5 * tail(free));
});

test('the thread is heard more the faster it turns', () => {
  const rms = a => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);
  const levels = [3, 15, 60].map(speed => rms(render(1, () => ({ speed })).subarray(sampleRate * .3)));
  assert.ok(levels[0] > 0 && levels[1] > 2 * levels[0] && levels[2] > 1.5 * levels[1], levels.join());
});
