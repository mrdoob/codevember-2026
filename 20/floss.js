import { random } from './random.js';
import { MM } from './plants.js';

// The floss: the loose silk a silkworm casts round where it will spin, which
// holds the cocoon in place while it spins the shell inside it, and stays
// round the finished cocoon, broken where it was taken from where it was
// spun. Every thread is drawn (silk.js), as points along it.
// Its shapes are a thread's own. A bave is 24 µm across, and silk's modulus
// is about 10 GPa, so it bends as stiffly as EI = 1.6e-10 N m²; it weighs
// 6e-6 N a metre, and its weight bends it noticeably only over (EI/w)^⅓,
// 3 cm (a free end 10 mm long droops 0.05 mm under it). Round a cocoon, a
// thread is shaped by its stiffness and by where it is held, not by its
// weight:
//   taut, it is straight, and where it lies over a shell it takes the
//   shortest way over it, a geodesic, turning only as the shell does;
//   slack between two holds, it buckles out of the way, into an elastica
//   (Euler's bent rod), its shape set by how much more of it there is than
//   the way between them;
//   free, where it broke, nothing pulls on it, and it keeps the shape it
//   dried in: the head's swing as it was laid, bending one way and then the
//   other every few millimetres.
// And so the kinds of thread:
//   wrap    taut over the shell, a geodesic 8 to 36 mm long, at either end a
//           broken end, more often than not;
//   cage    what is left of the frame the cocoon was spun in, the fringe
//           round it: threads in layers 0.2 to 4 mm out, each resting on the
//           one under it, taut from hold to hold, a little slack now, broken
//           at either end, more often than not;
//   dark    bundles of browned floss, several baves stuck together, lying on
//           the shell: stiff, so straight but where they were creased, and
//           kinked there; fraying, where the sericin holding one together
//           gave, into two, their sections adding up to its own, each going
//           on its own way, a few times over;
//   bridge  threads from one cocoon to the next, taut or a little slack;
//   anchor  threads from each down to the leaves, taut;
//   fluff   the shell's loose outer layer, most of the floss: the bave in
//           figures of eight, as the shell is spun, lying loose in a felt a
//           millimetre or so deep, standing proud of it in small arches
//           between where it stuck (what makes a cocoon look like cotton
//           wool, and its outline soft).
export const KIND = { wrap: 0, cage: 1, dark: 2, bridge: 3, anchor: 4, fluff: 5 };
// What holds a point, as the cocoons float (timeline.js): a word, the
// cocoons a (bits 0 to 3) and b (4 to 7), or the ground in b's place (bit
// 8), and how far along from a to b the point is (0 to 1, in eighths of a
// 32nd: 9 to 16). On a shell, its own cocoon alone; along a thread across
// the air, from the shell it leaves to the one or the leaf it goes to, so
// that the thread stretches as they part (glow.held).
export const holdCode = (a, b, s = 0, ground = false) => (a | b << 4 | (ground ? 256 : 0) | Math.round(Math.min(1, Math.max(0, s)) * 255) << 9) >>> 0;
export const holdParts = code => ({ a: code & 15, b: code >> 4 & 15, ground: (code >> 8 & 1) === 1, s: (code >> 9 & 255) / 255 });
// (Floss is fine: a filament of fibroin, 10 µm across, where a bave has
// split in two, to a whole bave, 20 µm; a pixel is 40 to 120 µm at the
// orbit's distance, so each is faint, and there are many. At 16 to 36 µm, as
// at first, it was hair.)
const WIDTH = { wrap: [12e-6, 22e-6], cage: [12e-6, 22e-6], dark: [40e-6, 90e-6], bridge: [14e-6, 24e-6], anchor: [16e-6, 28e-6], fluff: [10e-6, 18e-6] };

// The elastica held flat at both ends (its first mode: up from one end,
// over, and down to the other), for amplitudes (how steeply it climbs at its
// steepest) from 4° to 112°, each a curve of unit length, SAMPLES + 1 points:
// x along the way between its ends, y up from it; with that way (its chord)
// and its height, as shares of its length. The angle along it swings as a
// pendulum does, θ'' = −sin θ, from 0 through one whole swing.
const SAMPLES = 64;
export const ELASTICA = (() => {
  const agm = (a, b) => { for (let i = 0; i < 24; i++) [a, b] = [(a + b) / 2, Math.sqrt(a * b)]; return a; };
  const shapes = [];
  for (let j = 0; j < 40; j++) {
    const amplitude = (4 + 108 * j / 39) * Math.PI / 180, k = Math.sin(amplitude / 2);
    // The swing's period, 4 K(k).
    const period = 2 * Math.PI / agm(1, Math.sqrt(1 - k * k)), fine = 32, h = period / (SAMPLES * fine);
    const x = new Float64Array(SAMPLES + 1), y = new Float64Array(SAMPLES + 1);
    let theta = 0, turn = 2 * k, px = 0, py = 0;
    for (let i = 0; i < SAMPLES * fine; i++) {
      const a1 = turn, b1 = -Math.sin(theta), a2 = turn + h / 2 * b1, b2 = -Math.sin(theta + h / 2 * a1);
      const a3 = turn + h / 2 * b2, b3 = -Math.sin(theta + h / 2 * a2), a4 = turn + h * b3, b4 = -Math.sin(theta + h * a3);
      const before = theta;
      theta += h / 6 * (a1 + 2 * a2 + 2 * a3 + a4); turn += h / 6 * (b1 + 2 * b2 + 2 * b3 + b4);
      px += h * Math.cos((before + theta) / 2); py += h * Math.sin((before + theta) / 2);
      if ((i + 1) % fine === 0) { x[(i + 1) / fine] = px / period; y[(i + 1) / fine] = Math.max(0, py / period); }
    }
    shapes.push({ amplitude, x, y, chord: x[SAMPLES], height: Math.max(...y) });
  }
  return shapes;
})();
// The one as high as `rise` times its chord.
const archFor = rise => {
  let best = ELASTICA[0];
  for (const shape of ELASTICA) if (Math.abs(shape.height / shape.chord - rise) < Math.abs(best.height / best.chord - rise)) best = shape;
  return best;
};
const along = (shape, s, out) => {
  const f = Math.min(1, Math.max(0, s)) * SAMPLES, i = Math.min(SAMPLES - 1, Math.floor(f)), t = f - i;
  out[0] = shape.x[i] + (shape.x[i + 1] - shape.x[i]) * t; out[1] = shape.y[i] + (shape.y[i + 1] - shape.y[i]) * t;
  return out;
};
// The same, pinned at both ends rather than held flat (free to turn there, as
// a thread stuck to another is): the middle half of the swing, from its
// steepest one way to its steepest the other. As long as the way across over
// `ratio`.
export const PINNED = ELASTICA.map(shape => {
  const a = along(shape, .25, [0, 0]), b = along(shape, .75, [0, 0]);
  return { shape, x0: a[0], y0: a[1], ratio: (b[0] - a[0]) / .5 };
});
const pinnedFor = ratio => {
  let best = PINNED[0];
  for (const p of PINNED) if (Math.abs(p.ratio - ratio) < Math.abs(best.ratio - ratio)) best = p;
  return best;
};
// At s (0 to 1) along it, over the way across (0 to 1) and out from it.
export const pinnedAt = (p, s, out) => {
  along(p.shape, .25 + .5 * s, out);
  out[0] = (out[0] - p.x0) / (.5 * p.ratio); out[1] = (out[1] - p.y0) / (.5 * p.ratio);
  return out;
};

export function buildFloss(cocoons, field, { seed = 20, amount = 1 } = {}) {
  const rnd = random(seed);
  const max = Math.round(210000 * cocoons.length * amount) + 1000;
  // x, y, z, which cocoon; height over its shell where it was laid (m), kind
  // (+ 8 where a thread starts), width (m), a random number; and what holds
  // it (holdCode).
  const points = new Float32Array(max * 4), extra = new Float32Array(max * 4), held = new Uint32Array(max);
  let count = 0, strands = 0;
  const reach = cocoons.map(c => Math.max(...c.half) * 1.15);
  const local = [0, 0, 0], d = [0, 0, 0], s = [0, 0, 0], n = [0, 0, 0];
  // How high a local point is over cocoon c's shell (m, along the way out
  // from its middle; less than 0 inside).
  const heightOver = (c, l) => {
    c.direction(l, d); c.surface(d, s);
    return Math.hypot(l[0], l[1], l[2]) - Math.hypot(s[0], s[1], s[2]);
  };
  const near = (c, w) => (w[0] - c.centre[0]) ** 2 + (w[1] - c.centre[1]) ** 2 + (w[2] - c.centre[2]) ** 2 < reach[c.index] ** 2;
  // Whether a world point is in a shell or the leaves: within 0.05 mm of any
  // shell but those in `own` (an index, or a list of cocoons, whose own
  // shells it may come as close to as it likes).
  const blocked = (w, own) => {
    for (const c of cocoons) {
      if (c.index === own || !near(c, w)) continue;
      if (heightOver(c, c.toLocal(w, local)) < (Array.isArray(own) && own.includes(c) ? .01 * MM : .05 * MM)) return true;
    }
    return w[1] < field.sample(w[0], w[2]) + .03 * MM;
  };
  // A thread lying over its own shell, where another presses on it, lies
  // over that one (out from its middle), and over the leaves.
  const clear = (w, own) => {
    for (const c of cocoons) {
      if (c.index === own || !near(c, w)) continue;
      const over = heightOver(c, c.toLocal(w, local)), r = Math.hypot(local[0], local[1], local[2]);
      if (over < .12 * MM) {
        const k = (r - over + .12 * MM) / r;
        for (let i = 0; i < 3; i++) local[i] *= k;
        c.toWorld(local, w);
      }
    }
    const ground = field.sample(w[0], w[2]) + .05 * MM;
    if (w[1] < ground) w[1] = ground;
    return w;
  };
  let first = true;
  const push = (w, cocoon, offset, kind, width, hold = holdCode(cocoon, cocoon)) => {
    if (count >= max) return;
    const o = count * 4;
    held[count] = hold;
    points[o] = w[0]; points[o + 1] = w[1]; points[o + 2] = w[2]; points[o + 3] = cocoon;
    extra[o] = offset; extra[o + 1] = kind + (first ? 8 : 0); extra[o + 2] = width; extra[o + 3] = rnd();
    first = false;
    count++;
  };
  const begin = () => { first = true; strands++; };
  const w = [0, 0, 0];
  // A local point of cocoon c, as a point of a thread lying on it.
  const lay = (c, l, offset, kind, width) => { c.toWorld(l, w); push(clear(w, c.index), c.index, offset, kind, width); };

  const cross = (a, b, out) => { out[0] = a[1] * b[2] - a[2] * b[1]; out[1] = a[2] * b[0] - a[0] * b[2]; out[2] = a[0] * b[1] - a[1] * b[0]; return out; };
  const unit = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; v[0] /= l; v[1] /= l; v[2] /= l; return v; };
  // v in the plane across n, as a unit vector (any, where it is along n).
  const across = (v, nn) => {
    const k = v[0] * nn[0] + v[1] * nn[1] + v[2] * nn[2];
    for (let i = 0; i < 3; i++) v[i] -= nn[i] * k;
    if (Math.hypot(v[0], v[1], v[2]) < 1e-6) { v[0] = nn[1]; v[1] = nn[2]; v[2] = nn[0]; return across(v, nn); }
    return unit(v);
  };

  // A way over cocoon c's shell (its own frame), `count` points `step`
  // apart: each point on the shell (S), the shell's normal (N) and the way
  // along (T). From the direction `start`, heading along `heading`, turning
  // in the shell by `turn(distance)` radians a metre: a geodesic, as a taut
  // thread lies, where that is 0.
  const way = { S: new Float64Array(0), N: new Float64Array(0), T: new Float64Array(0), count: 0, step: 0 };
  function trace(c, start, heading, length, step, turn = null) {
    const count = Math.max(2, Math.round(length / step) + 1);
    if (way.S.length < count * 3) for (const key of ['S', 'N', 'T']) way[key] = new Float64Array(count * 6);
    way.count = count; way.step = step;
    const P = c.surface(start, [0, 0, 0]), H = heading.slice(), B = [0, 0, 0];
    for (let i = 0; i < count; i++) {
      c.direction(P, d); c.surface(d, s); c.normal(d, n);
      across(H, n);
      way.S.set(s, i * 3); way.N.set(n, i * 3); way.T.set(H, i * 3);
      if (turn) {
        const a = turn(i * step) * step, ca = Math.cos(a), sa = Math.sin(a);
        cross(n, H, B);
        for (let k = 0; k < 3; k++) H[k] = H[k] * ca + B[k] * sa;
      }
      for (let k = 0; k < 3; k++) P[k] = s[k] + H[k] * step;
    }
  }
  // The way's point, normal and heading at a distance along it (straight on
  // past its ends).
  const at = (u, S, N, T) => {
    const f = u / way.step, i = Math.max(0, Math.min(way.count - 2, Math.floor(f))), t = f - i;
    for (let k = 0; k < 3; k++) {
      const a = i * 3 + k, b = a + 3;
      S[k] = way.S[a] + (way.S[b] - way.S[a]) * t; N[k] = way.N[a] + (way.N[b] - way.N[a]) * t; T[k] = way.T[a] + (way.T[b] - way.T[a]) * t;
    }
    unit(N); unit(T);
  };

  // A broken end, from the local point P0 (heading T0, the shell's normal
  // there N0) of cocoon c: on from its last hold the way it was going, in the
  // shape it dried in, the head's swing (as the fluff's, below): bending one
  // way and then the other, a turn in 1 to 2.5 mm at most, every 2.5 to 6 mm,
  // and turning slowly out of its plane; 0.6 to 5.6 mm long (most short: the
  // rest recoiled onto the floss and stuck), until its end, or until it meets
  // a shell (its own, curling back, or another) or the leaves; at three
  // threads' ends in five. Its points, world, in `end`; how many. (Straight
  // on from its last hold, curling only a turn in 50 to 300 mm, as at first, a
  // cocoon in focus wore a crown of spikes; bent, and as long, of curls.)
  const end = [];
  function brokenEnd(c, P0, T0, N0) {
    end.length = 0;
    if (rnd() < .4) return 0;
    const length = (.6 + 5 * rnd() ** 2) * MM, step = .3 * MM;
    const bend = 1 / (rnd.range(1, 2.5) * MM), loop = rnd.range(2.5, 6) * MM, phase = rnd() * Math.PI * 2, twist = rnd.normal() * .3 / MM;
    const P = P0.slice(), T = T0.slice(), side = cross(N0, T0, [0, 0, 0]), b = [0, 0, 0], q = rnd() * Math.PI * 2;
    for (let k = 0; k < 3; k++) b[k] = side[k] * Math.cos(q) + N0[k] * Math.sin(q);
    const bt = [0, 0, 0], floor = heightOver(c, P0) * .7, cw = Math.cos(twist * step), sw = Math.sin(twist * step);
    for (let t = step; t <= length; t += step) {
      // Bent about b as the swing bent it; b turned about the thread.
      const a = bend * Math.sin(Math.PI * 2 * t / loop + phase) * step, ca = Math.cos(a), sa = Math.sin(a);
      cross(b, T, bt);
      for (let k = 0; k < 3; k++) T[k] = T[k] * ca + bt[k] * sa;
      cross(T, b, bt);
      for (let k = 0; k < 3; k++) b[k] = b[k] * cw + bt[k] * sw;
      for (let k = 0; k < 3; k++) P[k] += T[k] * step;
      if (heightOver(c, P) < floor) break;
      const e = c.toWorld(P, [0, 0, 0]);
      if (blocked(e, c.index)) break;
      end.push(e);
    }
    return end.length;
  }
  const S = [0, 0, 0], N = [0, 0, 0], T = [0, 0, 0], B = [0, 0, 0], Q = [0, 0, 0], xy = [0, 0];
  // A thread's broken ends, before and after the way it was laid: the one
  // before backwards from its first point, drawn from its tip.
  const endBefore = (c, offset, kind, width) => {
    at(0, S, N, T);
    for (let k = 0; k < 3; k++) { Q[k] = S[k] + N[k] * offset; T[k] = -T[k]; }
    for (let i = brokenEnd(c, Q, T, N) - 1; i >= 0; i--) push(end[i], c.index, offset, kind, width);
  };
  const endAfter = (c, offset, kind, width) => {
    at((way.count - 1) * way.step, S, N, T);
    for (let k = 0; k < 3; k++) Q[k] = S[k] + N[k] * offset;
    const k = brokenEnd(c, Q, T, N);
    for (let i = 0; i < k; i++) push(end[i], c.index, offset, kind, width);
  };
  // Along the way from u0, `chord` of it, a thread `length` long buckled out
  // in an elastica (held at both ends, flat to the shell), leaning from the
  // shell's normal by `lean` (radians); `points` of it, from `from`.
  const buckle = (c, u0, chord, shape, lean, offset, points, from, kind, width) => {
    const length = chord / shape.chord, cl = Math.cos(lean), sl = Math.sin(lean);
    for (let j = from; j <= points; j++) {
      along(shape, j / points, xy);
      at(u0 + xy[0] * length, S, N, T);
      cross(N, T, B);
      const up = xy[1] * length;
      for (let k = 0; k < 3; k++) Q[k] = S[k] + N[k] * (offset + up * cl) + B[k] * up * sl;
      lay(c, Q, offset + up, kind, width);
    }
  };

  // From a hold on c's shell (the direction `start`), over the shell towards
  // the world point `to`, until the way to it clears the shell, where a taut
  // thread to it leaves it: the points on the way (local), or null if it does
  // not within 25 mm.
  function leave(c, start, to, offset) {
    const target = c.toLocal(to, [0, 0, 0]), P = c.surface(start, [0, 0, 0]), out = [], H = [0, 0, 0];
    for (let i = 0; i < 84; i++) {
      c.direction(P, d); c.surface(d, s); c.normal(d, n);
      const q = [0, 1, 2].map(k => s[k] + n[k] * offset);
      out.push(q);
      for (let k = 0; k < 3; k++) H[k] = target[k] - q[k];
      if (H[0] * n[0] + H[1] * n[1] + H[2] * n[2] >= 0) return out;
      across(H, n);
      for (let k = 0; k < 3; k++) P[k] = s[k] + H[k] * .3 * MM;
    }
    return null;
  }
  // A thread laid across open air, as the silkworm lays one: its head
  // swinging from side to side as it goes, sticking the thread to what it
  // touches every 2 to 7 mm, the swing dying away towards either end; between,
  // slack, as an elastica pinned at both ends is, in any plane (its weight
  // is nothing to it), from as good as taut to a fifth longer than the way
  // across (the head draws it out faster than it goes, and it shrank as it
  // dried). From world point a to b (a not included), a point about every
  // 0.35 mm along it; null if it passes through a shell or the leaves.
  // (Drawn taut or a little slack from end to end, as at first, every thread
  // across a gap was a ruled line: no silkworm's.)
  const W = [0, 0, 0], E = [0, 0, 0], pin = [0, 0];
  function scaffold(a, b, owners) {
    const D = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], length = Math.hypot(D[0], D[1], D[2]);
    unit(D);
    const side = perpendicular(D), up = cross(D, side, [0, 0, 0]);
    const swing = rnd.range(.8, 4) * MM, wobble = rnd.range(.3, 1.5) * MM, out = [];
    let prev = a.slice(), t = 0;
    for (let k = 0; ; k++) {
      t += rnd.range(2, 7) * MM;
      const last = t > length - 1.5 * MM;
      let next = b;
      if (!last) {
        const taper = Math.min(1, t / (5 * MM), (length - t) / (5 * MM));
        const sway = swing * (k % 2 ? 1 : -1) * rnd.range(.3, 1) * taper, lift = rnd.normal() * wobble * taper;
        next = [0, 1, 2].map(j => a[j] + D[j] * t + side[j] * sway + up[j] * lift);
      }
      for (let j = 0; j < 3; j++) E[j] = next[j] - prev[j];
      const chord = Math.hypot(E[0], E[1], E[2]);
      unit(E);
      const bend = perpendicular(E);
      const slack = rnd() < .3 ? rnd() * .01 : rnd.range(.01, .2), shape = pinnedFor(1 / (1 + slack));
      const n = Math.max(2, Math.ceil(chord * (1 + slack) / (.35 * MM)));
      for (let j = 1; j <= n; j++) {
        pinnedAt(shape, j / n, pin);
        for (let q = 0; q < 3; q++) W[q] = prev[q] + (E[q] * pin[0] + bend[q] * pin[1]) * chord;
        if ((j < n || !last) && blocked(W, owners)) return null;
        out.push(W.slice());
      }
      if (last) return out;
      prev = next;
    }
  }
  const pick = range => rnd.range(range[0], range[1]);
  // How far along from a to b p is (0 to 1).
  const fraction = (a, b, p) => {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    return Math.min(1, Math.max(0, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2)));
  };
  const towardEnds = () => {
    const dir = rnd.direction();
    if (rnd() < .6) { dir[0] = (rnd() < .5 ? -1 : 1) * rnd.range(.55, 1); const r = Math.hypot(dir[1], dir[2]) || 1, k = Math.sqrt(Math.max(0, 1 - dir[0] ** 2)) / r; dir[1] *= k; dir[2] *= k; }
    return dir;
  };
  const perpendicular = v => { const u = rnd.direction(); return across(u, unit(v.slice())); };

  for (const c of cocoons) {
    const crand = random(c.spec.seed * 13 + seed);
    // Both the taut threads and the cage are laid in passes: the silkworm
    // swings its head back and forth along much the same way, laying a few
    // threads side by side, a few tenths of a millimetre apart, that stick
    // together where they touch: the strands the floss lies in. (Each
    // thread on its own, the floss was a ball of yarn.)
    const nudge = (v, by) => { const j = rnd.direction(); return unit([0, 1, 2].map(k => v[k] + j[k] * by)); };
    // Taut over the shell, seven in ten of them lengthwise (as the floss is
    // drawn out from end to end), each lying on the shell's fluff (a point
    // every 0.8 mm: a geodesic bends only as the shell does).
    const wraps = Math.round(240 * amount * crand.range(.85, 1.15));
    for (let i = 0; i < wraps; i++) {
      const start = rnd.direction(), heading = rnd.direction(), length = rnd.range(8, 36) * MM, threads = 1 + Math.floor(rnd() * 4);
      if (rnd() < .7) {
        c.normal(start, n);
        heading[0] = rnd() < .5 ? -1 : 1; heading[1] = heading[2] = 0;
        across(heading, n); cross(n, heading, B);
        const a = rnd.normal() * .3;
        for (let k = 0; k < 3; k++) heading[k] = heading[k] * Math.cos(a) + B[k] * Math.sin(a);
      }
      for (let m = 0; m < threads; m++) {
        const offset = (.1 + .5 * rnd() ** 2) * MM, width = pick(WIDTH.wrap);
        trace(c, m ? nudge(start, .025) : start, m ? nudge(heading, .03) : heading, length * (m ? rnd.range(.85, 1.1) : 1), .8 * MM);
        begin();
        endBefore(c, offset, KIND.wrap, width);
        for (let j = 0; j < way.count; j++) {
          for (let k = 0; k < 3; k++) Q[k] = way.S[j * 3 + k] + way.N[j * 3 + k] * offset;
          lay(c, Q, offset, KIND.wrap, width);
        }
        endAfter(c, offset, KIND.wrap, width);
      }
    }
    // The cage: what is left of the frame the silkworm spun round itself
    // before the shell. It spins it in layers, each on a smaller envelope
    // than the last, closing in on the shell, every thread resting on the
    // layer under it; so each lies 0.2 to 4 mm out (most of them low;
    // higher at the ends), drawn taut from hold to hold, 5 to 16 mm apart,
    // the shortest way over its layer (a geodesic of the shell, raised: an
    // arc round the cocoon), from one layer's height to the next's; turning
    // at every hold; each run slack by up to 4% since the frame broke (a
    // shallow elastica, bowed aside), each thread of a pass by its own. (As
    // arches buckled up between holds on the shell, at first, every cocoon
    // stood in hoops of wire, or, held closer, in curls; as straight runs
    // from hold to hold, held by nothing between, in a nest of straw; out to
    // 7 mm, a bird's nest, where a cocoon is wool.)
    const passes = Math.round(100 * amount * crand.range(.85, 1.15));
    const R = [0, 0, 0];
    for (let i = 0; i < passes; i++) {
      const runs = 1 + Math.floor(rnd() * 4), threads = 1 + Math.floor(rnd() * 4), lengths = [], turns = [], heights = [];
      const dir0 = rnd() < .45 ? towardEnds() : rnd.direction(), heading0 = perpendicular(c.normal(dir0, n));
      const out = dir => { const tip = Math.abs(dir[0]); return 2.6 * rnd() ** 2.5 * (1 + .5 * tip * tip) * MM; };
      for (let m = 0; m < threads; m++) {
        const offset = rnd.range(.15, .3) * MM, width = pick(WIDTH.cage), apart = () => m ? rnd.normal() * .15 * MM : 0;
        let dir = m ? nudge(dir0, .025) : dir0, heading = m ? nudge(heading0, .03) : heading0;
        if (!m) heights.push(out(dir));
        let high = Math.max(0, heights[0] + apart()) + offset;
        begin();
        for (let k = 0; k < runs; k++) {
          if (!m) { lengths.push(rnd.range(5, 16) * MM); turns.push((rnd() < .5 ? -1 : 1) * rnd.range(.2, 1)); heights.push(out(dir)); }
          const next = Math.max(0, heights[k + 1] + apart()) + offset, bow = 2 / Math.PI * Math.sqrt(rnd() * .04), turn = rnd() * Math.PI * 2;
          // (A point every 0.5 mm over the shell: raised, the arc bends less
          // than the shell, and they are no more than 0.01 mm off it.)
          trace(c, dir, heading, lengths[k] * (m ? rnd.range(.95, 1.05) : 1), .5 * MM);
          const length = (way.count - 1) * way.step;
          if (k === 0) {
            at(0, S, N, T);
            for (let q = 0; q < 3; q++) { Q[q] = S[q] + N[q] * high; T[q] = -T[q]; }
            for (let j = brokenEnd(c, Q, T, N) - 1; j >= 0; j--) push(end[j], c.index, high, KIND.cage, width);
          }
          for (let j = k ? 1 : 0; j < way.count; j++) {
            const t = j / (way.count - 1), h = high + (next - high) * t * t * (3 - 2 * t), belly = Math.sin(Math.PI * t) * bow * length;
            at(j * way.step, S, N, T);
            cross(N, T, B);
            for (let q = 0; q < 3; q++) R[q] = S[q] + N[q] * (h + Math.max(0, belly * Math.sin(turn))) + B[q] * belly * Math.cos(turn);
            lay(c, R, h, KIND.cage, width);
          }
          at(length, S, N, T);
          if (k === runs - 1) {
            for (let q = 0; q < 3; q++) Q[q] = S[q] + N[q] * next;
            for (let j = 0, e = brokenEnd(c, Q, T, N); j < e; j++) push(end[j], c.index, next, KIND.cage, width);
          }
          dir = c.direction(S, [0, 0, 0]);
          cross(N, T, B);
          const a = turns[k] + (m ? rnd.normal() * .04 : 0);
          heading = [0, 1, 2].map(q => T[q] * Math.cos(a) + B[q] * Math.sin(a));
          high = next;
        }
      }
    }
    // The dark bundles (thick, so dark against the glow, as a tuft of hair
    // is against the sun): from one place, lying on the shell or on the cage
    // up to 2.7 mm out, kinked every 0.7 to 2 mm where they were creased as
    // they dried, curling a little between, fraying every 2 to 5 mm into two
    // parting at 8° to 26°, four times over at most along any one, and never
    // finer than a filament (10 µm). A few, 40 to 90 µm across.
    const fray = (from, heading, length, offset, depth, width) => {
      begin();
      const P = from.slice(), H = heading.slice(), forks = [], step = .25 * MM, curl = rnd.range(.05, .3) / MM, phase = rnd() * 6.3, wave = rnd.range(1.5, 4) * MM;
      const fd = [0, 0, 0], fs = [0, 0, 0], fn = [0, 0, 0], fb = [0, 0, 0], fq = [0, 0, 0];
      let kink = rnd.range(.7, 2) * MM;
      for (let t = 0; t <= length; t += step) {
        c.direction(P, fd); c.surface(fd, fs); c.normal(fd, fn);
        across(H, fn); cross(fn, H, fb);
        for (let k = 0; k < 3; k++) fq[k] = fs[k] + fn[k] * offset;
        lay(c, fq, offset, KIND.dark, width);
        let a = curl * Math.sin(Math.PI * 2 * t / wave + phase) * step;
        if ((kink -= step) < 0) { a += (rnd() < .5 ? -1 : 1) * rnd.range(.3, 1); kink = rnd.range(.7, 2) * MM; }
        const share = rnd.range(.35, .65);
        if (depth < 4 && width * Math.sqrt(Math.min(share, 1 - share)) > 10e-6 && t > .5 * MM && t < length - 1.5 * MM && rnd() < step / (rnd.range(2, 5) * MM)) {
          const part = (rnd() < .5 ? -1 : 1) * rnd.range(.14, .45);
          forks.push([fs.slice(), [0, 1, 2].map(k => H[k] * Math.cos(part * share) - fb[k] * Math.sin(part * share)), (length - t) * rnd.range(.6, 1), width * Math.sqrt(1 - share), depth + 1]);
          width *= Math.sqrt(share);
          depth++;
          a += part * (1 - share);
        }
        const ca = Math.cos(a), sa = Math.sin(a);
        for (let k = 0; k < 3; k++) H[k] = H[k] * ca + fb[k] * sa;
        for (let k = 0; k < 3; k++) P[k] = fs[k] + H[k] * step;
      }
      for (const [P2, H2, l2, w2, d2] of forks) fray(P2, H2, l2, offset, d2, w2);
    };
    // (Stained where it lay, so in a patch or two, a tangle; each on its
    // own, all over the shell, they were cracks in it.)
    const bundles = Math.round((c.spec.darks ?? 20) / 4 * amount), patches = [rnd.direction(), rnd.direction()];
    for (let i = 0; i < bundles; i++) {
      const dir = nudge(patches[i % (bundles > 10 ? 2 : 1)], .4), from = c.surface(dir, [0, 0, 0]);
      fray(from, perpendicular(c.normal(dir, n)), rnd.range(8, 22) * MM, (.25 + 2.5 * rnd() ** 2) * MM, 0, pick(WIDTH.dark));
    }
    // The outer layer: runs of bave 4 to 10 mm long in figures of eight 2.2
    // to 5 mm long, as the shell's (silkmap.js), half of them lengthwise,
    // each lying on those under it, 0.06 to 0.5 mm out, stuck every 0.6 to
    // 2.4 mm, and between, seven times in ten, standing 0.05 to 0.8 mm proud
    // (one time in twelve, 1 to 2.5 mm: the fringe round its outline). A point
    // every 0.35 mm, enough for its bends, 0.6 mm across at the tightest.
    const fluff = Math.round(3360 * amount * crand.range(.85, 1.15));
    for (let i = 0; i < fluff; i++) {
      const length = rnd.range(4, 10) * MM, loop = rnd.range(2.2, 5) * MM, bend = 1 / (rnd.range(.6, 1.4) * MM), phase = rnd() * Math.PI * 2;
      const start = rnd.direction(), heading = rnd.direction();
      if (rnd() < .5) { c.normal(start, n); heading[0] = rnd() < .5 ? -1 : 1; heading[1] = heading[2] = 0; across(heading, n); }
      trace(c, start, nudge(heading, .3), length, .12 * MM, t => bend * Math.sin(Math.PI * 2 * t / loop + phase));
      const offset = (.06 + .44 * rnd() ** 2) * MM, width = pick(WIDTH.fluff);
      begin();
      for (let u = 0, k = 0; u < length - .1 * MM; k++) {
        const chord = Math.min(length - u, rnd.range(.6, 2.4) * MM), lift = rnd();
        const shape = archFor((lift < .08 ? rnd.range(1, 2.5) : lift < .7 ? rnd.range(.05, .8) : .02 * chord / MM) * MM / chord);
        const lean = Math.max(-1.3, Math.min(1.3, rnd.normal() * .6));
        buckle(c, u, chord, shape, lean, offset, Math.max(3, Math.min(12, Math.ceil(chord / shape.chord / (.35 * MM)))), k ? 1 : 0, KIND.fluff, width);
        u += chord;
      }
    }
    // Down to the leaves round it, each from a hold low on the shell, over
    // it until it leaves it for a place on the leaves 1 to 5 mm out, taut.
    const anchors = Math.round(12 * amount);
    for (let i = 0, tries = 0; i < anchors && tries < anchors * 8; tries++) {
      const dir = rnd.direction(); dir[1] = -Math.abs(dir[1]) * .4; unit(dir);
      const a = rnd() * Math.PI * 2, r = Math.max(...c.half) * rnd.range(.5, .9) + rnd.range(1, 5) * MM;
      const x = c.centre[0] + Math.cos(a) * r, z = c.centre[2] + Math.sin(a) * r, to = [x, field.sample(x, z) + .1 * MM, z];
      const offset = rnd.range(.2, .6) * MM, over = leave(c, dir, to, offset);
      if (!over) continue;
      const from = c.toWorld(over.at(-1), [0, 0, 0]), down = scaffold(from, to, [c]);
      if (!down) continue;
      const width = pick(WIDTH.anchor);
      begin();
      for (const q of over) lay(c, q, offset, KIND.anchor, width);
      for (const e of down) push(e, c.index, 0, KIND.anchor, width, holdCode(c.index, c.index, fraction(from, to, e), true));
      i++;
    }
  }
  // Between neighbours: from a hold on each, on its side towards the other,
  // over it to where the thread leaves it, and across, taut, or a little
  // slack (up to 4% more thread than the way across), bowed aside.
  for (const a of cocoons) for (const b of cocoons) {
    if (b.index <= a.index) continue;
    const gap = Math.hypot(a.centre[0] - b.centre[0], a.centre[1] - b.centre[1], a.centre[2] - b.centre[2]);
    if (gap > 52 * MM) continue;
    const toward = (p, q) => {
      const l = p.toLocal(q.centre, [0, 0, 0]), dir = p.direction(l), j = rnd.direction();
      for (let k = 0; k < 3; k++) dir[k] += j[k] * .7;
      return unit(dir);
    };
    const threads = Math.round(16 * amount);
    for (let i = 0, tries = 0; i < threads && tries < threads * 8; tries++) {
      const da = toward(a, b), db = toward(b, a), oa = rnd.range(.2, .6) * MM, ob = rnd.range(.2, .6) * MM;
      let onA = leave(a, da, b.toWorld(b.surface(db, [0, 0, 0]), [0, 0, 0]), oa);
      if (!onA) continue;
      const onB = leave(b, db, a.toWorld(onA.at(-1), [0, 0, 0]), ob);
      if (!onB) continue;
      onA = leave(a, da, b.toWorld(onB.at(-1), [0, 0, 0]), oa);
      if (!onA) continue;
      const from = a.toWorld(onA.at(-1), [0, 0, 0]), to = b.toWorld(onB.at(-1), [0, 0, 0]);
      const between = scaffold(from, to, [a, b]);
      if (!between) continue;
      const owner = rnd() < .5 ? a.index : b.index, width = pick(WIDTH.bridge);
      begin();
      for (const q of onA) lay(a, q, oa, KIND.bridge, width);
      for (let k = 0; k < between.length - 1; k++) push(between[k], owner, 0, KIND.bridge, width, holdCode(a.index, b.index, fraction(from, to, between[k])));
      for (let k = onB.length - 1; k >= 0; k--) lay(b, onB[k], ob, KIND.bridge, width);
      i++;
    }
  }
  // (The points copied to their size, so that the room left over is let go;
  // the rest only a view, as it is packed and let go once drawn, silk.js.)
  return { points: points.slice(0, count * 4), extra: extra.subarray(0, count * 4), held: held.subarray(0, count), count, strands };
}
