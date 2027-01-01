import { clearance, LIGHT } from './room.js';

// The light's flight, a stone skipping over the water: each hop an arc under
// a gentle gravity, each touch sending out rings. The last hops are kept,
// for light is slow here and what lights the cistern now left the lamp some
// time ago: light.js looks up, for every point, the hop whose light is
// arriving there.
export const HOPS = 9;
const wrap = v => v - Math.floor(v);

export function createPath({ random = Math.random, gravity = 4.2 } = {}) {
  const hops = [];
  let time = 0, until = 0, wanted = null;
  const at = (t, h = hops[0]) => { const s = t - h.start; return [h.from[0] + h.velocity[0] * s, h.from[1] + h.velocity[1] * s - path.gravity * s * s / 2, h.from[2] + h.velocity[2] * s]; };
  // Off from `from` to come down at `to` (x, z), up to at least `height`.
  function leap(from, to, height, hue, age) {
    const top = Math.max(height, from[1] + .15), up = Math.sqrt(2 * path.gravity * (top - from[1])), down = Math.sqrt(2 * path.gravity * (top - LIGHT));
    const flight = (up + down) / path.gravity;
    hops.unshift({ from, start: time, velocity: [(to[0] - from[0]) / flight, up, (to[1] - from[2]) / flight], hue, age, gravity: path.gravity });
    if (hops.length > HOPS) hops.pop();
    until = time + flight;
  }
  // A place to come down: ahead, to one side or the other, the way there
  // clear of the columns.
  function ahead([x, , z]) {
    let best = null, most = -1;
    for (let i = 0; i < 24; i++) {
      const to = [Math.max(-5.4, Math.min(5.4, x + (random() - .5) * 7 - x * .25)), z - .4 - random() * 3.4], clear = clearance([x, z], to);
      if (clear > .55 && Math.hypot(to[0] - x, to[1] - z) > 1.4) return to;
      if (clear > most) { most = clear; best = to; }
    }
    return best;
  }
  function touch() {
    const from = at(until); from[1] = LIGHT;
    time = until;
    const hue = wrap(hops[0].hue + .04 + random() * .07);
    leap(from, wanted ?? ahead(from), wanted ? 2 : .9 + random() ** .8 * 2.3, hue, 0);
    wanted = null;
    return { position: from, hue };
  }
  const path = {
    hops, gravity,
    get time() { return time; },
    get position() { return at(time); },
    // On by `dt` seconds; returns the touches on the way.
    advance(dt) {
      const end = time + dt, touches = [];
      while (until <= end) touches.push(touch());
      time = end;
      return touches;
    },
    // Off in mid-air to come down at `to` (x, z), still ringing.
    send(to) {
      const h = hops[0], from = at(time);
      if (hops.length > 1 && time - h.start < .12) { wanted = to; return; }
      leap(from, to, Math.max(from[1] + .3, 1.6), h.hue, h.age + time - h.start);
    }
  };
  leap([1.1, LIGHT, 1], [-.6, -1], 2, random(), 0);
  // Some hops already behind it.
  path.advance(30);
  return path;
}

// When the light arriving at `x` at `t` left, and from where: light.js's
// `arriving`, in plain numbers.
export function arriving(hops, x, t, c) {
  const hop = hops.find(h => Math.hypot(...x.map((v, i) => v - h.from[i])) <= c * (t - h.start));
  if (!hop) return null;
  const q = x.map((v, i) => v - hop.from[i]), T = t - hop.start, sum = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
  const a = c * c - sum(hop.velocity, hop.velocity), b = c * c * T - sum(q, hop.velocity), k = c * c * T * T - sum(q, q);
  let age = Math.min(T, Math.max(0, (b - Math.sqrt(Math.max(0, b * b - a * k))) / a));
  const where = s => hop.from.map((v, i) => v + hop.velocity[i] * s - (i === 1 ? hop.gravity * s * s / 2 : 0));
  for (let i = 0; i < 4; i++) {
    const o = where(age).map((v, k) => x[k] - v), d = Math.hypot(...o), v = [hop.velocity[0], hop.velocity[1] - hop.gravity * age, hop.velocity[2]];
    age = Math.min(T, Math.max(0, age - (d - c * (T - age)) / (c - sum(o, v) / Math.max(d, 1e-6))));
  }
  return { time: hop.start + age, position: where(age), hop };
}
