import { Vector3 } from 'three/webgpu';

// The canyon's sound, Web Audio only:
// - reverb: a slot is a narrow corridor of hard stone, so a sound rings in a
//   flutter of quick echoes between walls a metre or two apart (one every 6
//   to 12 ms), then dies in under two seconds, darkening as it fades;
// - wind: the breeze over the plateau, heard down the crack as a soft, low
//   breath that swells and falls in slow gusts, and a faint whistle from
//   the crack itself, high overhead, its pitch drifting with the gusts: a
//   bed under the rest, not over it;
// - sand: where the beams come down, a fine trickle of sand falls in them (as
//   the guides throw it, to show the light), heard from where each lands,
//   in pours and grains;
// - the ball (ball.js), heard from where it is: as it rolls, the hiss of the
//   sand under it, as the sand pouring in the beams sounds, louder the faster it
//   goes and coming and going as the grains do, over a quiet low rumble; and the
//   knock of steel on rock when it strikes a wall. (As a crunch, clicks a few dozen a
//   second, it sounded like gravel: there are a great many grains.)
// Browsers only start audio after a gesture, so start() is called from the
// first click or key press.
const LEVEL = 2.5, REVERB = 1.8;

export function createSoundscape() {
  let context = null, master, send, enabled = true, nextGust = 0;
  let breath, whistle, whistleBand, sky, pours = [], ball = null, rolling = null, knocks = 0;
  const ears = { position: new Vector3(), forward: new Vector3(), up: new Vector3() };

  function impulse() {
    const rate = context.sampleRate, length = Math.round(rate * REVERB * 1.1), buffer = context.createBuffer(2, length, rate);
    for (let c = 0; c < 2; c++) {
      const data = buffer.getChannelData(c);
      let y = 0;
      for (let i = 0; i < length; i++) {
        const t = i / rate, cutoff = 1800 + 9000 * Math.exp(-t / .35), a = 1 - Math.exp(-2 * Math.PI * cutoff / rate);
        y += a * ((Math.random() * 2 - 1) - y);
        data[i] = y * 10 ** (-3 * t / REVERB) * Math.min(1, t / .004) * .7;
      }
      // Flutter: the walls passing a sound back and forth.
      const gap = .006 + .005 * c + Math.random() * .002;
      for (let k = 1; k < 40; k++) {
        const at = Math.round(rate * gap * k * (1 + .03 * Math.random()));
        if (at < length) data[at] += (k % 2 ? -1 : 1) * .5 * Math.exp(-k / 9);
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

  function build(target, beams) {
    context = target;
    master = context.createGain(); master.gain.value = 0;
    const floor = context.createBiquadFilter(); floor.type = 'highpass'; floor.frequency.value = 35; floor.Q.value = .5;
    const limiter = context.createDynamicsCompressor(); limiter.threshold.value = -8; limiter.knee.value = 6; limiter.ratio.value = 8; limiter.attack.value = .005; limiter.release.value = .3;
    master.connect(floor).connect(limiter).connect(context.destination);
    const reverb = context.createConvolver(); reverb.buffer = impulse();
    send = context.createGain(); send.gain.value = .9;
    send.connect(reverb).connect(master);
    // Wind: a breath down the slot, and a whistle from the crack overhead.
    const low = context.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 320; low.Q.value = .4;
    breath = context.createGain(); breath.gain.value = .008;
    noise(7, true).connect(low).connect(breath);
    const breathWet = context.createGain(); breathWet.gain.value = .3;
    breath.connect(master); breath.connect(breathWet).connect(send);
    whistleBand = context.createBiquadFilter(); whistleBand.type = 'bandpass'; whistleBand.frequency.value = 560; whistleBand.Q.value = 28;
    whistle = context.createGain(); whistle.gain.value = 0;
    sky = panner(20, 1);
    noise(5).connect(whistleBand).connect(whistle).connect(sky).connect(master);
    const whistleWet = context.createGain(); whistleWet.gain.value = .5; whistle.connect(whistleWet).connect(send);
    // Sand pouring in each beam: hiss, high-passed, in swells.
    const grains = noise(3);
    for (const beam of beams) {
      const high = context.createBiquadFilter(); high.type = 'bandpass'; high.frequency.value = 5200; high.Q.value = .7;
      const gain = context.createGain(); gain.gain.value = 0;
      const where = panner(1.5, 1.6);
      where.positionX.value = beam.x; where.positionY.value = 1.5; where.positionZ.value = beam.z;
      grains.connect(high).connect(gain).connect(where).connect(master);
      // Its echoes too fade with distance (sent from before the panner,
      // every beam's hiss rang everywhere in the canyon at once).
      const wet = context.createGain(); wet.gain.value = .35; where.connect(wet).connect(send);
      pours.push({ gain, phase: Math.random() * 100 });
    }
    // The ball: a rumble and a hiss, by its speed; its knocks, as they come.
    const where = panner(2, 1), rumbleBand = context.createBiquadFilter(), rumble = context.createGain();
    rumbleBand.type = 'lowpass'; rumbleBand.frequency.value = 120; rumbleBand.Q.value = .7; rumble.gain.value = 0;
    noise(6, true).connect(rumbleBand).connect(rumble).connect(where);
    // (Its hiss through two gains: one by its speed, the other fluttering round 1,
    // by a quarter either way, at a few to a dozen times a second: noise smoothed
    // that much is a hundredth of what it was, so it is turned up as much.)
    const hissBand = context.createBiquadFilter(), hiss = context.createGain(), flutter = context.createGain(), wobble = context.createBiquadFilter(), depth = context.createGain();
    hissBand.type = 'bandpass'; hissBand.frequency.value = 5000; hissBand.Q.value = .7; hiss.gain.value = 0; flutter.gain.value = 1;
    noise(3).connect(hissBand).connect(hiss).connect(flutter).connect(where);
    wobble.type = 'lowpass'; wobble.frequency.value = 12; depth.gain.value = 18;
    noise(5).connect(wobble).connect(depth).connect(flutter.gain);
    // (Little of it to the echoes: a hiss rang on there after the ball had stopped.)
    const wet = context.createGain(); wet.gain.value = .12;
    where.connect(master); where.connect(wet).connect(send);
    // (And half a second of noise for the knocks to draw on.)
    const burst = context.createBuffer(1, context.sampleRate / 2, context.sampleRate), white = burst.getChannelData(0);
    for (let i = 0; i < white.length; i++) white[i] = Math.random() * 2 - 1;
    rolling = { where, rumble, rumbleBand, hiss, hissBand, wobble, depth, burst };
  }
  // A knock against a wall, `speed` m/s into it: steel on sandstone. A clack, a few
  // milliseconds of noise round 3 kHz; a short thump under it; the ball's own ring,
  // three partials out of tune with one another, dying over half a second; and a
  // little sand shaken loose, a soft hiss trailing off. All the louder and the
  // brighter the harder it strikes. (A thud alone, as at first, sounded like a
  // bump, not like steel.)
  function knockAt(speed, at) {
    const strength = Math.min(1, speed / 2), out = rolling.where;
    const envelope = (node, peak, rise, fall) => { node.gain.setValueAtTime(0, at); node.gain.linearRampToValueAtTime(peak, at + rise); node.gain.exponentialRampToValueAtTime(.0001, at + fall); return node; };
    const noisy = (band, frequency, q, peak, rise, fall) => {
      const source = context.createBufferSource(), filter = context.createBiquadFilter();
      source.buffer = rolling.burst; source.playbackRate.value = .9 + Math.random() * .2;
      filter.type = band; filter.frequency.value = frequency; filter.Q.value = q;
      source.connect(filter).connect(envelope(context.createGain(), peak, rise, fall)).connect(out);
      source.start(at, Math.random() * .2); source.stop(at + fall + .02);
    };
    const tone = (from, to, peak, rise, fall) => {
      const oscillator = context.createOscillator();
      oscillator.frequency.setValueAtTime(from, at); if (to !== from) oscillator.frequency.exponentialRampToValueAtTime(to, at + fall * .6);
      oscillator.connect(envelope(context.createGain(), peak, rise, fall)).connect(out);
      oscillator.start(at); oscillator.stop(at + fall + .02);
    };
    noisy('bandpass', 2600 + 1400 * strength, .9, .4 * strength, .001, .035);
    tone(150, 85, .16 * strength, .002, .14);
    for (const [frequency, level, fall] of [[640, .045, .55], [1180, .03, .4], [1870, .02, .3]]) tone(frequency * (1 + (Math.random() - .5) * .02), frequency, level * strength, .003, fall);
    noisy('highpass', 4000, .7, .05 * strength, .012, .45);
  }

  return {
    get context() { return context; },
    start(target, beams = []) {
      if (!context) build(target ?? new AudioContext(), beams);
      const offline = typeof OfflineAudioContext !== 'undefined' && context instanceof OfflineAudioContext;
      if (context.state === 'suspended' && !offline) context.resume();
    },
    setEnabled(value) { enabled = value; },
    // The ball it hears roll (ball.js).
    follow(it) { ball = it; },
    // Every frame: the camera (the listener) and the time on the context.
    update(camera, time, at = context?.currentTime) {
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
      // Gusts: every few seconds a new strength, eased into.
      if (at >= nextGust) {
        const strength = .3 + .7 * Math.random() ** 1.6, length = 5 + Math.random() * 7;
        breath.gain.setTargetAtTime(.004 + .01 * strength, at, length / 3);
        whistle.gain.setTargetAtTime(.002 + .008 * strength ** 2, at, length / 2.5);
        whistleBand.frequency.setTargetAtTime(430 + 380 * strength + 60 * Math.random(), at, length / 2);
        nextGust = at + length;
      }
      place(sky, ears.position.x, ears.position.y + 24, ears.position.z, at);
      // The ball rolling, by its speed.
      if (ball && rolling) {
        // (Little at a crawl, and none at rest; the level follows in a few
        // hundredths of a second. In proportion to the speed, and eased over a
        // quarter of a second, it went on after the ball had all but stopped.)
        // Faster than it goes pushed, run (Shift: 4.7 m/s against 2.1), louder still,
        // brighter, and the grains coming quicker: the flutter twice as fast, as
        // deep as it was. (By the speed up to 1.6 m/s alone, as at first, it
        // sounded the same pushed and run.)
        const p = ball.position, metres = ball.enabled ? Math.hypot(ball.velocity.x, ball.velocity.z) : 0, f = Math.min(1, Math.max(0, (metres - .15) / 1.45)), loud = f * f * (3 - 2 * f);
        const r = Math.min(1, Math.max(0, (metres - 2.3) / 2.2)), run = r * r * (3 - 2 * r), quick = 12 + 16 * run;
        place(rolling.where, p.x, p.y - .3, p.z, at);
        rolling.rumble.gain.setTargetAtTime(.025 * loud * (1 + 2 * run), at, .02);
        rolling.rumbleBand.frequency.setTargetAtTime(120 + 180 * loud + 180 * run, at, .05);
        rolling.hiss.gain.setTargetAtTime(.08 * loud * (1 + run), at, .02);
        rolling.hissBand.frequency.setTargetAtTime(4200 + 1200 * loud + 1800 * run, at, .05);
        rolling.wobble.frequency.setTargetAtTime(quick, at, .05);
        rolling.depth.gain.setTargetAtTime(18 * Math.sqrt(12 / quick), at, .05);
        if (ball.knock.count !== knocks) { knocks = ball.knock.count; if (ball.enabled) knockAt(ball.knock.speed, at); }
      }
      // The sand in each beam, pouring in swells.
      for (const pour of pours) {
        const swell = .5 + .5 * Math.sin(time * .37 + pour.phase) * Math.sin(time * .13 + pour.phase * 1.7);
        pour.gain.gain.setTargetAtTime(.04 + .1 * swell * swell, at, .2);
      }
    },
    suspend() { context?.suspend?.(); },
    resume() { if (context?.state === 'suspended') context.resume(); }
  };
}
