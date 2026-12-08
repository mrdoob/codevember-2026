import { Vector3 } from 'three/webgpu';

// A summer night by the cocoons, heard from where the camera is (Web Audio
// only, nothing recorded):
// - crickets: four field crickets in the grass round, 3 to 14 metres off,
//   each chirping in its own rhythm, three or four pulses to a chirp on a
//   carrier of 4 to 5 kHz; and a tree cricket farther off, a faint
//   continuous trill;
// - air: a breath of it now and then in the trees' leaves, as the gusts
//   pass (wind.js);
// - the glows: each cocoon a soft tone, at its place, of a chord (A minor
//   pentatonic over two octaves, and on past eight), swelling as it lights and fading as it
//   sinks, warmer as it dims, ringing in the night air.
// Browsers only start audio after a gesture, so start() is called from the
// first click or key press.
const LEVEL = 2.2;
// (Past eight, the rest of the scale, lower and higher.)
const NOTES = [220, 261.63, 329.63, 392, 440, 523.25, 587.33, 659.25, 293.66, 783.99, 196, 880, 1046.5, 164.81, 1174.66, 1318.51];

export function createSoundscape({ count = 5 } = {}) {
  let context = null, master, send, enabled = true;
  let breath, rustle, rustleBand;
  const crickets = [], voices = [];
  const ears = { position: new Vector3(), forward: new Vector3(), up: new Vector3() };

  // The night air: no walls, a soft tail from the trees and the ground round.
  function impulse(seconds = 2.6) {
    const rate = context.sampleRate, length = Math.round(rate * seconds), buffer = context.createBuffer(2, length, rate);
    for (let c = 0; c < 2; c++) {
      const data = buffer.getChannelData(c);
      let y = 0;
      for (let i = 0; i < length; i++) {
        const t = i / rate, cutoff = 2500 + 7000 * Math.exp(-t / .2), a = 1 - Math.exp(-2 * Math.PI * cutoff / rate);
        y += a * ((Math.random() * 2 - 1) - y);
        data[i] = y * 10 ** (-3 * t / seconds) * Math.min(1, t / .02) * .5;
      }
    }
    return buffer;
  }
  function noise(seconds = 4, brown = false) {
    const length = context.sampleRate * seconds, buffer = context.createBuffer(1, length, context.sampleRate), data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) { const white = Math.random() * 2 - 1; data[i] = brown ? (last = (last + .02 * white) / 1.02) * 3.5 : white; }
    const source = context.createBufferSource(); source.buffer = buffer; source.loop = true; source.start();
    return source;
  }
  const panner = (refDistance, rolloff) => {
    const p = context.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse';
    p.refDistance = refDistance; p.rolloffFactor = rolloff; p.maxDistance = 10000; return p;
  };
  const place = (node, x, y, z, at) => { node.positionX.setTargetAtTime(x, at, .1); node.positionY.setTargetAtTime(y, at, .1); node.positionZ.setTargetAtTime(z, at, .1); };

  function build(target) {
    context = target;
    master = context.createGain(); master.gain.value = 0;
    const floor = context.createBiquadFilter(); floor.type = 'highpass'; floor.frequency.value = 40; floor.Q.value = .5;
    const limiter = context.createDynamicsCompressor(); limiter.threshold.value = -8; limiter.knee.value = 6; limiter.ratio.value = 8; limiter.attack.value = .005; limiter.release.value = .3;
    master.connect(floor).connect(limiter).connect(context.destination);
    const reverb = context.createConvolver(); reverb.buffer = impulse();
    send = context.createGain(); send.gain.value = .6;
    send.connect(reverb).connect(master);
    // The breeze: a low breath, and the leaves' hiss with its grain.
    const low = context.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 260; low.Q.value = .4;
    breath = context.createGain(); breath.gain.value = .005;
    noise(7, true).connect(low).connect(breath).connect(master);
    rustleBand = context.createBiquadFilter(); rustleBand.type = 'bandpass'; rustleBand.frequency.value = 3200; rustleBand.Q.value = .6;
    rustle = context.createGain(); rustle.gain.value = 0;
    const grain = context.createGain(), wobble = context.createBiquadFilter(), depth = context.createGain();
    grain.gain.value = 1; wobble.type = 'lowpass'; wobble.frequency.value = 14; depth.gain.value = 16;
    noise(5).connect(wobble).connect(depth).connect(grain.gain);
    noise(6).connect(rustleBand).connect(rustle).connect(grain).connect(master);
    const rustleWet = context.createGain(); rustleWet.gain.value = .2; grain.connect(rustleWet).connect(send);
    // The tree cricket: a steady trill far off, its pulses fifty a second.
    const trill = context.createOscillator(), trillGain = context.createGain(), pulse = context.createOscillator(), pulseDepth = context.createGain();
    trill.frequency.value = 2850; pulse.frequency.value = 50; pulseDepth.gain.value = .005; trillGain.gain.value = .005;
    pulse.connect(pulseDepth).connect(trillGain.gain);
    const trillWhere = panner(8, 1);
    trillWhere.positionX.value = -22; trillWhere.positionY.value = 2; trillWhere.positionZ.value = -30;
    trill.connect(trillGain).connect(trillWhere).connect(master);
    const trillWet = context.createGain(); trillWet.gain.value = .8; trillWhere.connect(trillWet).connect(send);
    trill.start(); pulse.start();
    // The field crickets, each its own place, pitch and rhythm.
    for (let i = 0; i < 4; i++) {
      const angle = i * 1.7 + Math.random(), distance = 3 + 11 * Math.random();
      const where = panner(1, 1);
      where.positionX.value = Math.cos(angle) * distance; where.positionY.value = 0; where.positionZ.value = Math.sin(angle) * distance;
      const out = context.createGain(); out.gain.value = .5;
      const wet = context.createGain(); wet.gain.value = .45;
      out.connect(where).connect(master); where.connect(wet).connect(send);
      crickets.push({ out, pitch: 4200 + 700 * Math.random(), every: .38 + .35 * Math.random(), pulses: 3 + Math.floor(Math.random() * 2), next: 0, rest: 0 });
    }
    // The glows' voices: two oscillators a breath apart (a slow beating), an
    // octave and a fifth faintly over them, through a filter that opens as
    // the cocoon brightens.
    for (let i = 0; i < count; i++) {
      const f = NOTES[i % NOTES.length], gain = context.createGain(), tone = context.createBiquadFilter(), where = panner(.12, 1);
      gain.gain.value = 0; tone.type = 'lowpass'; tone.frequency.value = 600; tone.Q.value = .3;
      for (const [ratio, level, type] of [[1, .6, 'sine'], [1.003, .5, 'sine'], [3, .05, 'triangle']]) {
        const o = context.createOscillator(), g = context.createGain();
        o.type = type; o.frequency.value = f * ratio; g.gain.value = level;
        o.connect(g).connect(tone); o.start();
      }
      tone.connect(gain).connect(where).connect(master);
      const wet = context.createGain(); wet.gain.value = .9; where.connect(wet).connect(send);
      voices.push({ gain, tone, where });
    }
  }
  // One chirp: `pulses` pulses of the carrier, 15 ms each, 30 ms apart.
  function chirp(cricket, at) {
    const o = context.createOscillator(), g = context.createGain();
    o.frequency.value = cricket.pitch * (.99 + .02 * Math.random());
    g.gain.value = 0;
    for (let k = 0; k < cricket.pulses; k++) {
      const t = at + k * .03;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.05, t + .004); g.gain.setTargetAtTime(0, t + .012, .003);
    }
    o.connect(g).connect(cricket.out);
    o.start(at); o.stop(at + cricket.pulses * .03 + .05);
    o.onended = () => g.disconnect();
  }

  return {
    get context() { return context; },
    start(target) {
      if (!context) build(target ?? new AudioContext());
      const offline = typeof OfflineAudioContext !== 'undefined' && context instanceof OfflineAudioContext;
      if (context.state === 'suspended' && !offline) context.resume();
    },
    setEnabled(value) { enabled = value; },
    // Every frame: the camera (the listener), each cocoon's place and glow
    // (0 to 1), and the air where the camera is (wind.js: its speed, as a
    // share of the strongest gust's).
    update(camera, cocoons, air = 0, at = context?.currentTime) {
      if (!context) return;
      master.gain.setTargetAtTime(enabled ? LEVEL : 0, at, .4);
      const listener = context.listener;
      camera.getWorldPosition(ears.position); camera.getWorldDirection(ears.forward); ears.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
      if (listener.positionX) {
        place({ positionX: listener.positionX, positionY: listener.positionY, positionZ: listener.positionZ }, ears.position.x, ears.position.y, ears.position.z, at);
        listener.forwardX.setTargetAtTime(ears.forward.x, at, .05); listener.forwardY.setTargetAtTime(ears.forward.y, at, .05); listener.forwardZ.setTargetAtTime(ears.forward.z, at, .05);
        listener.upX.setTargetAtTime(ears.up.x, at, .05); listener.upY.setTargetAtTime(ears.up.y, at, .05); listener.upZ.setTargetAtTime(ears.up.z, at, .05);
      } else {
        listener.setPosition(ears.position.x, ears.position.y, ears.position.z);
        listener.setOrientation(ears.forward.x, ears.forward.y, ears.forward.z, ears.up.x, ears.up.y, ears.up.z);
      }
      // The air: the breath louder and the leaves' hiss brighter as a gust
      // passes.
      const strength = Math.min(1, air);
      breath.gain.setTargetAtTime(.002 + .005 * strength, at, .4);
      rustle.gain.setTargetAtTime(.002 + .014 * strength * strength, at, .4);
      rustleBand.frequency.setTargetAtTime(2400 + 1800 * strength, at, .8);
      // Crickets: chirping on their beat, now and then pausing.
      for (const c of crickets) {
        if (at < c.next) continue;
        if (c.next === 0) c.next = at + Math.random() * 2;
        else { chirp(c, at + .02); c.next = at + c.every * (.95 + .1 * Math.random()) + (Math.random() < .04 ? 2 + 4 * Math.random() : 0); }
      }
      // The glows.
      cocoons.forEach(({ position, level }, i) => {
        const v = voices[i];
        if (!v) return;
        place(v.where, position.x, position.y, position.z, at);
        v.gain.gain.setTargetAtTime(.022 * level * level, at, .25);
        v.tone.frequency.setTargetAtTime(350 + 2200 * level, at, .25);
      });
    },
    suspend() { context?.suspend?.(); },
    resume() { if (context?.state === 'suspended') context.resume(); }
  };
}
