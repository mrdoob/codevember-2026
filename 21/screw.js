// The nut on the bolt, floating free: two bodies turning about the bolt's
// axis, the nut and the bolt. The thread ties the nut's place
// along the bolt to how far the two have turned on each other, a pitch a turn:
//   y = p (θnut − θbolt) / 2π + c,
// c a whole number of pitches (fastener.js). Turned counter-clockwise on the
// bolt, seen from its end, the nut comes towards the end (a right-hand
// thread).
//
// Pulled along the axis (the pointer holds one by its flats or its shank and
// lets it turn: a hand, its hold a spring critically damped, so they ease
// into a pull and out of it, and never run past where it holds them), the
// nut runs along the thread and the two turn on each
// other; as nothing else holds them, both turn, the opposite ways, each as
// much as the other's share of their inertia (their angular momentum stays
// what it was), the nut, lighter, the more. Let go, they keep turning on
// each other, the thread carrying the nut along, until its friction (the
// flanks rubbing, a little oil: a constant part and one growing with the
// speed) brings them to rest together. The pair floats with its middle of
// mass where it was: as the nut runs one way, the bolt slides the other.
//
// At the head the nut comes down on its bearing face: it clanks, and, come
// fast, bounces back off it (steel on steel: nearly half its speed back, the
// thread winding it back up the bolt until its friction stops it; held, the
// hand's hold knocked back as far, once, the pull bringing it home); pressed
// on against it, it is tight, and the two turn as one, until it is
// pulled apart harder than it was tightened, when it breaks free with a
// crack. Run past the end of the thread, it comes off it with a click:
// `off`, and the thread holds them together no more (main.js lets them
// fall); reset() puts a new nut on, on a bolt of the same length or, given
// where its thread ends, another.
const TAU = Math.PI * 2;

export function createScrew({ pitch, seat, end, nutInertia = 3.5e-6, boltInertia = 7.5e-6, height = .032 }) {
  const nut = { angle: 0, velocity: 0, inertia: nutInertia };
  const bolt = { angle: 0, velocity: 0, inertia: boltInertia };
  const I = nutInertia + boltInertia;
  const state = {
    nut, bolt, pitch, seat, end,
    // (c: the whole pitches; tight: how hard it was tightened, as the pull
    // past the seat it takes to break it, m.)
    c: Math.round(height / pitch) * pitch, tight: 0,
    held: null, friction: 1, events: [], off: false
  };
  const position = () => pitch * (nut.angle - bolt.angle) / TAU + state.c;
  const emit = (type, strength) => state.events.push({ type, strength });
  // Friction on the turning of the two on each other (rad/s², and 1/s); the
  // air's on their turning together (1/s); the hand's hold, a spring
  // critically damped (its natural frequency, rad/s: about a fifth of a
  // second to come up to a pull's speed, or to settle when it stops), the
  // fastest the thread lets the nut run (rad/s), the farthest it is pulled
  // on against the seat (m), how much of its speed comes back off it, and
  // how fast (rad/s) a held nut must come down for it to bounce at all.
  const THREAD = 9, OIL = 1.6, AIR = .15, HAND = 16, MOST = 110, BREAK = .0016, BOUNCE = .45, KICK = 8;
  let history = [];

  // Turning on each other at `relative` (rad/s), their turning together
  // kept.
  function spin(relative) {
    const w = (nut.inertia * nut.velocity + bolt.inertia * bolt.velocity) / I;
    nut.velocity = w + relative * bolt.inertia / I;
    bolt.velocity = w - relative * nut.inertia / I;
  }
  function grab(which, now = performance.now()) {
    state.held = { which, sign: which === 'bolt' ? -1 : 1, target: position() };
    history = [{ t: now, y: position() }];
  }
  // Pulled along the axis by `delta` (m, head to end).
  function drag(delta, now = performance.now()) {
    const g = state.held;
    if (!g) return;
    g.target += g.sign * delta;
    history.push({ t: now, y: g.target });
    while (history.length > 2 && now - history[0].t > 90) history.shift();
  }
  function release(now = performance.now()) {
    const g = state.held;
    if (!g) return;
    // Let go: as fast as the hand had them turning, or, flicked faster than
    // they had come up to, as fast as it was pulled over the last tenth of a
    // second.
    const first = history[0], last = history[history.length - 1], dt = (now - first.t) / 1000;
    const speed = dt > .012 && now - last.t < 80 ? (last.y - first.y) / dt : 0;
    const flick = Math.max(-MOST, Math.min(MOST, speed * TAU / pitch)), turning = nut.velocity - bolt.velocity;
    const relative = flick * turning > 0 && Math.abs(flick) > Math.abs(turning) ? flick : turning;
    const into = relative < 0 && position() <= seat + 1e-7, out = relative > 0 && state.tight > 0;
    if (!into && !out) spin(relative);
    state.held = null;
  }

  function step(dt) {
    const h = 1 / 960, n = Math.min(200, Math.ceil(dt / h));
    for (let i = 0; i < n && !state.off; i++) substep(dt / n);
  }
  // A new nut, at `y` (m) along a new bolt, both still (its thread ending
  // at `end`, m, if not where the last one's did).
  function reset(y, end = state.end) {
    state.end = end;
    nut.angle = bolt.angle = nut.velocity = bolt.velocity = 0;
    state.c = Math.round(y / pitch) * pitch;
    state.tight = 0; state.held = null; state.off = false; state.events.length = 0;
    history = [];
  }
  function substep(h) {
    const g = state.held, y0 = position();
    if (g) {
      // The hand's spring, on their turning on each other.
      const stretch = g.target - y0, rel = nut.velocity - bolt.velocity;
      let v = Math.max(-MOST, Math.min(MOST, rel + (HAND * HAND * stretch * TAU / pitch - 2 * HAND * rel) * h));
      if (state.tight > 0 && v > 0) {
        // Breaking it free takes more than it was tightened with.
        if (stretch > state.tight * 1.15) { emit('break', Math.min(1, state.tight / BREAK)); state.tight = 0; }
        else v = 0;
      } else if (y0 <= seat + 1e-7 && v < 0) {
        // Pulled on against the head: tighter, as hard as it is pulled.
        const pull = Math.min(BREAK, -stretch);
        if (pull > state.tight + BREAK * .05) { emit('creak', pull / BREAK); state.tight = pull; }
        if (-stretch > BREAK) g.target = y0 - BREAK;
        v = 0;
      }
      // (The hand turns them on each other at v.)
      spin(v);
    } else if (state.tight > 0) {
      const w = (nut.inertia * nut.velocity + bolt.inertia * bolt.velocity) / I;
      nut.velocity = bolt.velocity = w;
    } else {
      // The thread's friction on their turning on each other.
      const rel = nut.velocity - bolt.velocity;
      const slow = (THREAD + OIL * Math.abs(rel)) * state.friction * h;
      spin(Math.sign(rel) * Math.max(0, Math.abs(rel) - slow));
    }
    // The air, on their turning together.
    const damp = Math.exp(-AIR * h);
    const w = (nut.inertia * nut.velocity + bolt.inertia * bolt.velocity) / I;
    nut.velocity -= w * (1 - damp); bolt.velocity -= w * (1 - damp);
    nut.angle += nut.velocity * h; bolt.angle += bolt.velocity * h;
    const y1 = position();
    if (y1 < seat) stop(seat, y0, !g);
    else if (y1 > state.end) {
      // Off the end: the last flank slips off the last crest.
      state.off = true; state.held = null;
      emit('off', Math.max(.3, Math.min(1, Math.abs(nut.velocity - bolt.velocity) / 60)));
    }
  }
  // At the head: back to it, and the impact.
  function stop(at, before, free) {
    const over = position() - at;
    // (Back by the overshoot, shared as the turning was.)
    const back = over * TAU / pitch;
    nut.angle -= back * bolt.inertia / I; bolt.angle += back * nut.inertia / I;
    const rel = nut.velocity - bolt.velocity, speed = Math.abs(rel);
    if (Math.abs(before - at) > 1e-7 && speed > .4) emit('seat', Math.min(1, speed / 60));
    // (Held, once a hold: a hand still pressing on presses it home.)
    const kicked = !free && speed > KICK && !state.held.kicked;
    if (free || kicked) spin(-rel * BOUNCE);
    else spin(0);
    if (kicked) { state.held.kicked = true; state.held.target = Math.max(state.held.target, at + rebound(speed * BOUNCE)); }
  }
  // How far (m) the thread's friction lets the nut run from `speed` (rad/s):
  // slowing by THREAD + OIL × speed, ∫ v dt = v/B − A/B² ln(1 + B v / A).
  function rebound(speed) {
    const A = THREAD * state.friction, B = OIL * state.friction;
    if (A <= 0 || B <= 0) return .004;
    return Math.min(.004, (speed / B - A / (B * B) * Math.log(1 + B * speed / A)) * pitch / TAU);
  }

  Object.assign(state, { grab, drag, release, step, reset });
  return Object.defineProperties(state, {
    position: { get: position, set(y) { const d = (y - position()) * TAU / pitch; nut.angle += d * bolt.inertia / I; bolt.angle -= d * nut.inertia / I; } },
    // How fast they turn on each other (rad/s), and how hard the hand pulls
    // the flanks together (0 to 1), for the sound.
    slip: { get: () => nut.velocity - bolt.velocity },
    load: { get: () => (state.held ? Math.min(1, Math.abs(state.held.target - position()) / .003) : 0) }
  });
}
