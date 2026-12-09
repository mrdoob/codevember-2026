// The pair's sound, made sample by sample on the audio thread (an
// AudioWorklet, which soundscape.js runs; nothing recorded). Each part rings
// at its lowest modes, a resonator for each (a sine decaying, struck by
// whatever force reaches the part), the higher ones dying sooner, and above
// them, where a real part's modes are too many and too close to tell apart,
// a burst of noise as short as they ring: a clack, not a bell's ring. What
// strikes them is the contact itself:
// - the thread, as the nut turns on it: the flanks rolling and sliding over
//   each other's roughness, each crest catching on a bump a small, sharp
//   contact that rings the metal for a moment (twenty or so a turn, at
//   about even spacing, of random sizes: fast, a metallic rattle), the
//   modes damped by the thread's grip as it turns, so each rings short (a
//   rattle, not a bell); beneath it a low, grainy rumble (noise in a band
//   rising with the speed, from about 200 Hz to 1.4 kHz, the bumps in it,
//   swelling once a turn as the nut, not quite true, leans on one side),
//   the stronger the faster they go and the harder the hand pulls them
//   together; the nut knocking softly in the clearance (a few times a turn,
//   at random) and on a burr once a turn;
// - the clank on the head: a pulse of force as long as the contact lasts
//   (shorter the harder it came, and so the brighter: a short pulse strikes
//   the high modes, a long one only the low), and the nut's rebound;
// - the click as it comes off the end of the thread; the creak of the
//   flanks sticking and slipping as it is tightened; the crack as it breaks
//   free.
// And of each contact, a little of the click itself, straight to the ear.
//
// Messages: { type: 'metals', nut, bolt } (steel, brass, titanium,
// aluminium), and the events { type: 'seat' | 'off' | 'creak' | 'break',
// strength } (0 to 1). Parameters: speed (rad/s, the two turning on each
// other), load (0 to 1, how hard the hand pulls the flanks together) and
// seated (0 or 1: the nut down on the head, the joint damping the two's
// ringing).
const TAU = Math.PI * 2;

// Each part's modes, in steel: [ratio to its lowest, how long it rings (s),
// how strongly it is struck]; and its noise: how long (s) and how loud.
const PARTS = {
  // The bolt: a bar free at both ends, its head heavy at one (its bending
  // modes, as a free beam's, 1 : 2.76 : 5.40 : 8.93, and the head's own
  // among them, none close enough to another to beat), damped by the nut on
  // it, the thread's clearance and the hand.
  bolt: {
    f: 2350, modes: [[1, .06, 1], [1.62, .035, .4], [2.18, .028, .3], [2.756, .032, .5], [3.42, .024, .3], [3.9, .02, .3],
      [4.71, .018, .3], [5.404, .017, .3], [6.6, .014, .22], [7.7, .012, .2], [8.933, .011, .2]],
    noise: [.016, 1.6]
  },
  // The nut: thick, gripped by the thread: a short, dull knock.
  nut: { f: 4200, modes: [[1, .07, 1], [1.38, .055, .7], [1.92, .045, .55], [2.61, .035, .4], [3.3, .028, .3]], noise: [.008, 1.2] }
};
// How each metal changes them: its modes' pitch (the speed of sound in it,
// over its density, against steel's) and how long they ring.
const METALS = {
  steel: { pitch: 1, ring: 1 },
  brass: { pitch: .7, ring: .6 },
  titanium: { pitch: .97, ring: .8 },
  aluminium: { pitch: 1, ring: .45 }
};

// A part's resonators.
class Part {
  constructor(name) {
    this.name = name;
    const n = PARTS[name].modes.length;
    this.b1 = new Float64Array(n); this.b2 = new Float64Array(n); this.g = new Float64Array(n);
    this.y1 = new Float64Array(n); this.y2 = new Float64Array(n);
    this.left = new Float64Array(n); this.right = new Float64Array(n);
    this.w = new Float64Array(n); this.rings = new Float64Array(n);
    this.count = 0; this.rate = 48000; this.damping = 1;
    // The noise: its loudness now, and its filters (2 to 9 kHz).
    this.loud = 0; this.low = 0; this.high = 0; this.last = 0;
  }
  tune(metal, rate, random) {
    const { f, modes } = PARTS[this.name], m = METALS[metal] ?? METALS.steel;
    let i = 0;
    for (const [ratio, ring, strength] of modes) {
      const hz = f * m.pitch * ratio * (1 + (random() - .5) * .004);
      if (hz > rate * .45) continue;
      const w = TAU * hz / rate;
      this.w[i] = w; this.rings[i] = ring * m.ring;
      // (Struck by a unit impulse, it rings at `strength`.)
      this.g[i] = strength * Math.sin(w);
      // Each mode a little off the middle, as the parts' faces radiate it.
      const pan = (random() - .5) * .7;
      this.left[i] = Math.cos((pan + 1) * Math.PI / 4); this.right[i] = Math.sin((pan + 1) * Math.PI / 4);
      this.y1[i] = this.y2[i] = 0;
      i++;
    }
    this.count = i; this.rate = rate;
    const [seconds, gain] = PARTS[this.name].noise;
    this.noiseFor = seconds * m.ring; this.noiseGain = gain;
    this.aLow = 1 - Math.exp(-TAU * 9000 * m.pitch / rate); this.aHigh = Math.exp(-TAU * 2000 * m.pitch / rate);
    this.damp(this.damping);
  }
  // Its ringing shortened `damping` times (held, clamped).
  damp(damping) {
    this.damping = damping;
    for (let i = 0; i < this.count; i++) {
      const r = Math.exp(-damping / (this.rings[i] * this.rate));
      this.b1[i] = 2 * r * Math.cos(this.w[i]); this.b2[i] = -r * r;
    }
    this.fade = Math.exp(-damping / (this.noiseFor * this.rate));
  }
  // One sample, struck by `force`, into `out` ([left, right]); `knock`, the
  // part of it that is a knock (not the thread's rubbing, heard as its own
  // hiss); `white`, a sample of white noise.
  ring(force, knock, white, out) {
    let l = 0, r = 0;
    for (let i = 0; i < this.count; i++) {
      const y = this.b1[i] * this.y1[i] + this.b2[i] * this.y2[i] + this.g[i] * force;
      this.y2[i] = this.y1[i]; this.y1[i] = y;
      l += y * this.left[i]; r += y * this.right[i];
    }
    this.loud = this.loud * this.fade + Math.abs(knock) * this.noiseGain;
    this.low += this.aLow * (white * this.loud - this.low);
    this.high = this.aHigh * (this.high + this.low - this.last); this.last = this.low;
    out[0] += l + this.high; out[1] += r + this.high;
  }
  quiet() {
    for (let i = 0; i < this.count; i++) if (Math.abs(this.y1[i]) < 1e-12 && Math.abs(this.y2[i]) < 1e-12) this.y1[i] = this.y2[i] = 0;
    if (this.loud < 1e-12) this.loud = this.low = this.high = this.last = 0;
  }
}

// A small seeded random (mulberry32), so the tests hear the same each time.
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class BoltSound extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'speed', defaultValue: 0, automationRate: 'k-rate' },
      { name: 'load', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'seated', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ];
  }
  constructor(options) {
    super();
    this.rate = sampleRate;
    this.random = seeded(options?.processorOptions?.seed ?? 1);
    this.parts = { nut: new Part('nut'), bolt: new Part('bolt') };
    for (const part of Object.values(this.parts)) part.tune('steel', this.rate, this.random);
    // Forces under way: pulses of contact, each `len` samples long, after
    // `wait`, shared between the parts (and the click straight to the ear).
    this.pulses = [];
    this.untilKnock = 0; this.turn = 0;
    // The rubbing's and the rolling's loudness, and the rolling's band, as
    // they follow the speed (see process).
    this.rub = 0; this.level = 0; this.fBand = 0;
    this.hiss = { low: 0, high: 0, last: 0 }; this.click = { high: 0, last: 0 };
    // The rumble's band-pass (a state-variable filter) and its grain.
    this.roll = { low: 0, band: 0, grain: 0, untilBump: 0 };
    this.out = [0, 0];
    this.port.onmessage = e => this.message(e.data);
    // Messages given beforehand, each at its sample (`frame`): a recording's,
    // rendered offline (scripts/render-audio.js), where posting them as it
    // played would land them late or early.
    this.schedule = options?.processorOptions?.schedule ?? [];
    this.scheduled = 0;
  }
  message(m) {
    if (m.type === 'metals') {
      for (const name of ['nut', 'bolt']) if (m[name]) this.parts[name].tune(m[name], this.rate, this.random);
      return;
    }
    const s = Math.max(0, Math.min(1, m.strength ?? 1)), ms = this.rate / 1000, r = this.random;
    if (m.type === 'seat') {
      // Down on the head: a contact the shorter the harder it came, the
      // head struck most; the nut's rebound, a fifth as fast, and its
      // landing again.
      const len = 2 + Math.round(3 * (1 - s)), hit = s * .3;
      this.pulse(hit, len, 0, { bolt: 1, nut: .75, click: .8 });
      this.pulse(hit * .22, len + 1, (9 + r() * 8) * ms, { bolt: .9, nut: .7, click: .5 });
      this.pulse(hit * .05, len + 2, (16 + r() * 10) * ms, { bolt: .7, nut: .7, click: .3 });
    } else if (m.type === 'off') {
      // Off the end of the thread: the last flank slipping off the last
      // crest, and the nut's thread brushing the bolt's end as it goes.
      this.pulse(s * .1, 2, 0, { nut: 1, bolt: .6, click: .6 });
      this.pulse(s * .025, 3, (5 + r() * 3) * ms, { nut: 1, bolt: .4, click: .3 });
    } else if (m.type === 'creak') {
      // Tightened: the flanks stick and slip, a hundred and some times a
      // second, rising, for a seventh of a second.
      this.train(s * .04, .14, 170 + r() * 30, 250 + r() * 40, { nut: 1, bolt: .7, click: .25 });
    } else if (m.type === 'break') {
      // Broken free: one sharp crack, then the flanks slipping.
      this.pulse(s * .17, 1, 0, { nut: 1, bolt: 1, click: 1 });
      this.train(s * .015, .05, 320, 280, { nut: 1, bolt: .6, click: .2 }, 2 * ms);
    }
  }
  // A pulse of force (`impulse`: its momentum), half a sine `len` samples
  // long, after `wait` samples.
  pulse(impulse, len, wait, to) {
    if (impulse <= 0) return;
    len = Math.max(1, len);
    this.pulses.push({ height: impulse * Math.PI / (2 * len), len, n: 0, wait: Math.round(wait), nut: to.nut ?? 0, bolt: to.bolt ?? 0, click: to.click ?? 0, rumble: to.rumble ?? 0 });
  }
  // Pulses at a rate gliding from one to another (Hz), over `seconds`,
  // swelling and fading.
  train(impulse, seconds, from, to, parts, wait = 0) {
    let t = 0;
    while (t < seconds) {
      const k = t / seconds, rate = from + (to - from) * k;
      this.pulse(impulse * Math.sin(Math.PI * k) ** .7 * (.7 + .6 * this.random()), 3 + Math.floor(this.random() * 3), wait + t * this.rate, parts);
      t += (1 / rate) * (.85 + .3 * this.random());
    }
  }
  process(inputs, outputs, parameters) {
    const out = outputs[0], left = out[0], right = out[1] ?? out[0], n = left.length;
    const now = globalThis.currentFrame ?? 0;
    while (this.scheduled < this.schedule.length && this.schedule[this.scheduled].frame < now + n) this.message(this.schedule[this.scheduled++]);
    const speed = parameters.speed[0], load = parameters.load[0], v = Math.abs(speed);
    const { nut, bolt } = this.parts, r = this.random, rate = this.rate;
    // Seated: the joint clamps the two, the bolt ringing a third as long,
    // the nut half.
    const seated = parameters.seated?.[0] ?? 0;
    // Turning, the thread's grip damps them too: the nut ringing two-fifths
    // as long, the bolt half.
    const gripped = Math.min(1, v / 8);
    if (Math.abs(bolt.damping - (1 + 2 * seated + gripped)) > .05) { bolt.damp(1 + 2 * seated + gripped); nut.damp(1 + seated + 1.5 * gripped); }
    // The flanks rubbing: stronger the faster and the harder pulled.
    const rub = v > .05 ? .0022 * (.3 + load) * Math.min(1, v / 40) ** .5 : 0;
    // Rolling: the rumble's loudness and its band (Hz, and the filter's
    // coefficient); its grain, fourteen bumps a turn.
    const rolling = v > .05 ? .6 * (.6 + .4 * load) * Math.min(1, v / 40) ** .7 : 0;
    const band = Math.min(1400, 200 + 9 * v), fBand = 2 * Math.sin(Math.PI * band / rate), bumps = 20 * v / TAU;
    // Each bump's contact: its strike on the metal (a pulse a tenth of a
    // millisecond or so, bright).
    const tick = v > .05 ? .055 * (.5 + .5 * load) * Math.min(1, v / 30) ** .6 : 0;
    const grainFade = Math.exp(-1 / (.006 * rate));
    // (Followed sample by sample: swelling in 4 ms, dying away over 60, the
    // band gliding in 5. Through a quick reversal the speed is near nought
    // for a few milliseconds, and the sound cut off that suddenly, and back,
    // was a click.)
    const swell = 1 - Math.exp(-1 / (.004 * rate)), die = 1 - Math.exp(-1 / (.06 * rate)), glide = 1 - Math.exp(-1 / (.005 * rate));
    // The nut's knocks: about four a turn, soft, each the stronger the
    // faster it turns (pressed to one flank by the hand, less).
    const knocks = v > .5 ? 4 * v / TAU : 0, knock = .03 * Math.min(1, v / 70) ** .8 * (1 - .6 * load);
    if (!knocks) this.untilKnock = r() * rate * .02;
    // (The hiss's filters: about 1.5 to 7 kHz.)
    const aLow = 1 - Math.exp(-TAU * 7000 / rate), aHigh = Math.exp(-TAU * 1500 / rate), aClick = Math.exp(-TAU * 900 / rate);
    const ro = this.roll;
    const o = this.out;
    for (let i = 0; i < n; i++) {
      this.rub += (rub - this.rub) * (rub > this.rub ? swell : die);
      this.level += (rolling - this.level) * (rolling > this.level ? swell : die);
      this.fBand += (fBand - this.fBand) * glide;
      const rubNow = this.rub;
      let fNut = 0, fBolt = 0, fClick = 0, fRumble = 0;
      for (let j = this.pulses.length - 1; j >= 0; j--) {
        const p = this.pulses[j];
        if (p.wait > 0) { p.wait--; continue; }
        const f = p.height * Math.sin(Math.PI * (p.n + .5) / p.len);
        fNut += f * p.nut; fBolt += f * p.bolt; fClick += f * p.click; fRumble += f * p.rumble;
        if (++p.n >= p.len) this.pulses.splice(j, 1);
      }
      if (knocks && --this.untilKnock <= 0) {
        const size = knock * Math.exp(.5 * (r() + r() + r() - 1.5) * 1.4);
        this.pulse(size, 30 + Math.floor(r() * 30), 0, { nut: .5, bolt: .25 + .2 * r(), click: .04, rumble: 2 });
        this.untilKnock = rate / knocks * (.4 + 1.2 * r());
      }
      // The burr: once a turn.
      const turn = this.turn + speed / rate;
      if (Math.floor(turn / TAU) !== Math.floor(this.turn / TAU) && v > .5) this.pulse(knock * 1.6 + .006 * Math.min(1, v / 20), 36, 0, { nut: .5, bolt: .3, click: .05, rumble: 2 });
      this.turn = turn % (TAU * 1e6);
      const knockNut = fNut, knockBolt = fBolt, noise = (r() * 2 - 1) * rubNow;
      fNut += noise * .3; fBolt += noise * .04;
      // The rub heard directly: a faint hiss.
      const h = this.hiss;
      h.low += aLow * (noise - h.low);
      h.high = aHigh * (h.high + h.low - h.last); h.last = h.low;
      // The rolling: noise, its grain bumps (each a random size, 6 ms
      // long; fast, they merge into a steady roar), swelling once a turn,
      // through the band-pass; the knocks thudding in it.
      if (bumps && --ro.untilBump <= 0) {
        // (Spaced about evenly: never a gap that reads as the sound dropping
        // out.)
        ro.grain = Math.min(1.2, ro.grain + .3 + r()); ro.untilBump = rate / bumps * (.5 + r());
        const lean = 1 + .3 * Math.sin(this.turn);
        this.pulse(tick * lean * (.3 + 1.4 * r() * r()), 2 + Math.floor(r() * 4), 0, { nut: 1, bolt: .3 + .4 * r(), click: .25, rumble: 1 });
      }
      ro.grain *= grainFade;
      const lean = 1 + .3 * Math.sin(this.turn + .6 * Math.sin(2 * this.turn));
      const into = (r() * 2 - 1) * this.level * (.25 + ro.grain) * lean + fRumble * 4;
      ro.low += this.fBand * ro.band;
      ro.band += this.fBand * (into - ro.low - 1.25 * ro.band);
      // The click of each contact, the low end taken off.
      const c = this.click;
      c.high = aClick * (c.high + fClick - c.last); c.last = fClick;
      o[0] = o[1] = h.high * .15 + c.high * .35 + ro.band;
      nut.ring(fNut, knockNut, r() * 2 - 1, o); bolt.ring(fBolt, knockBolt, r() * 2 - 1, o);
      left[i] = o[0] * .5; right[i] = o[1] * .5;
    }
    nut.quiet(); bolt.quiet();
    return true;
  }
}

registerProcessor('bolt-sound', BoltSound);
