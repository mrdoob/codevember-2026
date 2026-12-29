import { cast, LIGHT } from './room.js';

// Where the light has been. It flies straight and bounces off whatever it
// meets; each leg of its flight keeps where and when it began, its velocity,
// its colour and the flash it began with. Light being slow here, that past is
// what lights the room: light.js looks up, for every point, the leg whose
// light is arriving there now.
export const LEGS = 16;
// Each bounce takes the next colour, never one of the last two (linear RGB,
// evened out in brightness).
export const COLORS = [
  [1, .42, .1], [1, .13, .1], [1, .1, .42], [.52, .2, 1], [.14, .36, 1], [.06, .72, .85], [1, .6, .27]
].map(c => { const y = .2126 * c[0] + .7152 * c[1] + .0722 * c[2], k = (.32 / y) ** .6; return c.map(v => v * k); });

export function createPath({ random = Math.random, speed = 3.4, decay = .35 } = {}) {
  const legs = [], recent = [];
  let time = 0, until = 0, hits = [];
  const at = t => { const l = legs[0]; return l.from.map((v, i) => v + l.velocity[i] * (t - l.start)); };
  function choose() {
    let next;
    do next = Math.floor(random() * COLORS.length); while (recent.includes(next));
    recent.unshift(next); recent.length = Math.min(recent.length, 2);
    return next;
  }
  function begin(from, direction, color, flash) {
    legs.unshift({ from, start: time, velocity: direction.map(v => v * path.speed), color, flash });
    if (legs.length > LEGS) legs.pop();
    const { distance, normal } = cast(from, direction, LIGHT);
    legs[0].normal = normal;
    until = time + distance / path.speed;
  }
  function bounce() {
    time = until;
    const from = at(time), { velocity, normal } = legs[0];
    const d = velocity.map(v => v / Math.hypot(...velocity)), k = 2 * d.reduce((s, v, i) => s + v * normal[i], 0);
    // A mirror's bounce, a little scattered so that no flight repeats, and
    // never quite level, upright or along a wall.
    const out = d.map((v, i) => { const m = v - k * normal[i] + (random() - .5) * .3; return Math.abs(m) < .18 ? .18 * (m < 0 ? -1 : 1) : m; });
    const into = out.reduce((s, v, i) => s + v * normal[i], 0);
    if (into < .2) for (let i = 0; i < 3; i++) out[i] += normal[i] * (.2 - into);
    const length = Math.hypot(...out), color = choose();
    // (Lifted off the surface by a hair, so the next leg does not start in it.)
    begin(from.map((v, i) => v + normal[i] * 1e-4), out.map(v => v / length), color, 1);
    hits.push({ position: from, color });
  }
  const path = {
    legs, speed, decay,
    get time() { return time; },
    get position() { return at(time); },
    // On by `dt` seconds; returns the bounces on the way.
    advance(dt) {
      const end = time + dt;
      hits = [];
      while (until <= end) bounce();
      time = end;
      return hits;
    },
    // Off towards `target` from where it is, in the same colour.
    send(target) {
      const from = at(time), d = target.map((v, i) => v - from[i]), length = Math.hypot(...d);
      if (length < .3) return;
      const l = legs[0];
      begin(from, d.map(v => v / length), l.color, l.flash * Math.exp(-(time - l.start) / path.decay));
    }
  };
  const start = [.4, -.35, -.75], n = Math.hypot(...start);
  begin([-3.8, 3.2, 5], start.map(v => v / n), choose(), 0);
  // Already some time in flight: the room starts full of its light.
  path.advance(40);
  return path;
}

// The moment (seconds) at which the light arriving at `x` at `t` left, and
// from where: the check of light.js's `arriving`, in plain numbers.
export function arriving(legs, x, t, c) {
  const leg = legs.find(l => Math.hypot(...x.map((v, i) => v - l.from[i])) <= c * (t - l.start));
  if (!leg) return null;
  const q = x.map((v, i) => v - leg.from[i]), T = t - leg.start, sum = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
  const a = c * c - sum(leg.velocity, leg.velocity), b = c * c * T - sum(q, leg.velocity), k = c * c * T * T - sum(q, q);
  const age = (b - Math.sqrt(Math.max(0, b * b - a * k))) / a;
  return { time: leg.start + age, position: leg.from.map((v, i) => v + leg.velocity[i] * age), leg };
}
