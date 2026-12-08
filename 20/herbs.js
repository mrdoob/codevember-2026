import { MM } from './plants.js';
import { random } from './random.js';
import { createMeshBuilder } from './prototypes.js';
import { ORGAN } from './undergrowth.js';

// What else grows in the wet round the leaves (set out by undergrowth.js):
// small bonnets, and wood sorrel. Each modelled once, a few ways, in its own
// frame (metres, its base at the origin, y up), a prototype (prototypes.js).
// Their dew (`tips`, for dew.js): where a drop hangs, [x, y, z] and the way
// down from it; or, with a seventh number, 1, where one sits on the
// surface, [x, y, z] and the surface's normal.

const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mix = (a, b, f) => a + (b - a) * f;

// A tube along a polyline, `sides` round, its radius at each point (its
// frames carried along it, so that it does not twist).
function tube(b, points, radii, sides, kind, tone) {
  const first = b.vertexCount, n = points.length;
  let N = unit(cross(unit(add(points[1], points[0], -1)), [0, 0, 1]));
  for (let i = 0; i < n; i++) {
    const T = unit(add(points[Math.min(n - 1, i + 1)], points[Math.max(0, i - 1)], -1));
    N = unit(add(N, T, -dot(N, T)));
    const B = cross(T, N);
    for (let k = 0; k < sides; k++) {
      const a = k / sides * Math.PI * 2, d = add(scale(N, Math.cos(a)), B, Math.sin(a));
      b.vertex(add(points[i], d, radii[i]), d, i / (n - 1), kind, tone);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < sides; k++) {
    const a = first + i * sides + k, c = first + i * sides + (k + 1) % sides;
    b.triangle(a, c, a + sides); b.triangle(c, c + sides, a + sides);
  }
}

// A bonnet (Mycena, as M. chlorophos or M. lux-coeli, the bonnets that glow):
// a thin stem, `height` long, its foot leaning out by `lean` (towards +x)
// and straightening up to the cap, a little thicker and downy at its foot;
// the cap a bell `cap` across its radius, as high as it is wide or flatter,
// its margin flaring a little; under it, 10 to 18 gills from the stem to
// the margin, thin fins. Pale, grey-brown at the middle of the cap,
// translucent at its margin. Dew where it would bead: hanging from its
// margin, and sitting on the cap. (Small ones, 2 to 5 mm across the cap,
// in fewer pieces.)
export function mushroom(seed, { height, cap, lean }) {
  const rnd = random(seed), b = createMeshBuilder(), tips = [], tone = Math.floor(rnd() * 16), small = cap < 3 * MM;
  const n = small ? 8 : 12, points = [], side = rnd.range(-.25, .25), wave = rnd() * 6;
  let p = [0, 0, 0];
  for (let i = 0; i <= n; i++) {
    points.push(p);
    const s = i / n, a = lean * (1 - s) ** 1.6 + .05 * Math.sin(s * 4 + wave);
    p = add(p, unit([Math.sin(a), Math.cos(a), side * Math.sin(a)]), height / n);
  }
  const thick = cap * rnd.range(.09, .13);
  tube(b, points, points.map((_, i) => thick * (1 + .6 * Math.exp(-i / n * 14)) * mix(1, .85, i / n)), small ? 5 : 6, ORGAN.stipe, tone);
  // The cap: its axis upright, tipped a little.
  const top = points[n], axis = unit([rnd.range(-.12, .12) + lean * .1, 1, rnd.range(-.12, .12)]);
  const u0 = unit(cross(axis, [0, 0, 1])), v0 = cross(axis, u0);
  const H = cap * rnd.range(.55, .95), rings = small ? 6 : 9, sides = small ? 12 : 16;
  // Its profile, from the apex (f 0) to the margin (1): out, and down.
  const out = f => cap * Math.pow(f, .7), up = f => H * (1 - Math.pow(f, 1.7)) - .12 * H * Math.pow(f, 4);
  const origin = add(top, axis, -.3 * H);
  const at = (f, turn, drop = 0) => add(add(origin, axis, up(f) - drop), add(scale(u0, Math.cos(turn)), v0, Math.sin(turn)), out(f));
  // Gills first (their normals are their own; the cap's are smoothed).
  const gills = (small ? 10 : 14) + Math.floor(rnd() * 5);
  for (let g = 0; g < gills; g++) {
    const turn = (g + rnd.range(-.2, .2)) / gills * Math.PI * 2, across = add(scale(u0, -Math.sin(turn)), v0, Math.cos(turn));
    const inner = f => add(add(origin, axis, up(f) - .03 * H), add(scale(u0, Math.cos(turn)), v0, Math.sin(turn)), Math.max(out(f), thick * 1.3));
    const a = b.vertex(inner(.12), across, 0, ORGAN.gill, tone), m = b.vertex(inner(.55), across, .55, ORGAN.gill, tone);
    const e = b.vertex(at(.97, turn, .02 * H), across, 1, ORGAN.gill, tone);
    const low = b.vertex(add(inner(.55), axis, -.3 * H), across, .55, ORGAN.gill, tone), foot = b.vertex(add(inner(.12), axis, -.42 * H), across, 0, ORGAN.gill, tone);
    b.triangle(a, m, low); b.triangle(a, low, foot); b.triangle(m, e, low);
  }
  const capFirst = b.vertexCount;
  b.vertex(at(0, 0), axis, 0, ORGAN.cap, tone);
  for (let i = 1; i <= rings; i++) for (let k = 0; k < sides; k++) b.vertex(at(i / rings, k / sides * Math.PI * 2), axis, i / rings, ORGAN.cap, tone);
  for (let k = 0; k < sides; k++) b.triangle(capFirst, capFirst + 1 + (k + 1) % sides, capFirst + 1 + k);
  for (let i = 1; i < rings; i++) for (let k = 0; k < sides; k++) {
    const a = capFirst + 1 + (i - 1) * sides + k, c = capFirst + 1 + (i - 1) * sides + (k + 1) % sides;
    b.triangle(a, c, a + sides); b.triangle(c, c + sides, a + sides);
  }
  b.smooth(capFirst);
  // (Sitting on the cap: its normal there, from the profile's slope.)
  for (let k = 0; k < 2; k++) {
    const f = rnd.range(.05, .55), turn = rnd() * 6.3, out = add(scale(u0, Math.cos(turn)), v0, Math.sin(turn)), e = 1e-3;
    const slope = (up(f + e) - up(f)) / (cap * (Math.pow(f + e, .7) - Math.pow(f, .7)));
    tips.push([...at(f, turn), ...unit(add(axis, out, -slope)), 1]);
  }
  for (let k = 0; k < 3; k++) { const turn = rnd() * 6.3; tips.push([...at(1, turn), ...unit(add(add(scale(u0, Math.cos(turn)), v0, Math.sin(turn)), axis, -1.5))]); }
  return { mesh: b, tips, height: top[1] + H };
}

// Wood sorrel (Oxalis acetosella): from its creeping stem, a few leaves on
// thin stalks `height` long, arching up and out; on each three leaflets
// `size` long, heart-shaped (obcordate: the notch at the tip, narrowing to
// the stalk), and, as the night is, going to sleep: each folding down along
// its midrib and drooping from the top of the stalk (`sleep`, 0 to 1; a
// third or so: asleep, folded shut, as at first, they were dark umbrellas). Fresh
// green above, purplish under.
export function sorrel(seed, { leaves, height, size, sleep }) {
  const rnd = random(seed), b = createMeshBuilder(), tips = [], tone = Math.floor(rnd() * 16);
  const Y = [0, 1, 0];
  for (let k = 0; k < leaves; k++) {
    const az = k * 2.4 + rnd.range(-.4, .4), outward = [Math.cos(az), 0, Math.sin(az)];
    const L = height * rnd.range(.65, 1.05), lean = rnd.range(.15, .5), n = 8, points = [];
    let p = add([0, 0, 0], outward, rnd.range(0, 2) * MM);
    for (let i = 0; i <= n; i++) {
      points.push(p);
      const a = lean * (1 - .5 * i / n);
      p = add(p, add(scale(outward, Math.sin(a)), Y, Math.cos(a)), L / n);
    }
    tube(b, points, points.map((_, i) => mix(.34, .24, i / n) * MM), 4, ORGAN.sorrelStalk, tone);
    const top = points[n], spin = rnd() * Math.PI * 2;
    for (let j = 0; j < 3; j++) {
      const theta = spin + j * Math.PI * 2 / 3 + rnd.range(-.15, .15), h = [Math.cos(theta), 0, Math.sin(theta)], c = [-Math.sin(theta), 0, Math.cos(theta)];
      const droop = sleep * rnd.range(.7, 1.2) * .9 + rnd.range(-.1, .1), fold = sleep * rnd.range(.6, 1) * .9;
      const m = add(scale(h, Math.cos(droop)), Y, -Math.sin(droop)), nrm = unit(cross(c, m));
      const l = size * rnd.range(.85, 1.1), first = b.vertexCount;
      // Its outline, from the stalk (polar about it), and the point of it at
      // (along, across), folded: the halves down from the midrib.
      const R = th => l * (1 - .3 * Math.exp(-((th / .16) ** 2))) * (1 - .55 * Math.abs(th / .95) ** 3);
      const point = (x, y) => add(add(add(top, m, x), c, y * Math.cos(fold)), nrm, -Math.abs(y) * Math.sin(fold));
      b.vertex(point(0, 0), nrm, 0, ORGAN.sorrelLeaf, tone);
      const A = 11;
      for (const f of [.45, 1]) for (let i = 0; i < A; i++) {
        const th = -.95 + 1.9 * i / (A - 1), r = R(th) * f;
        b.vertex(point(r * Math.cos(th), r * Math.sin(th) * 1.25), nrm, f, ORGAN.sorrelLeaf, tone);
      }
      for (let i = 0; i < A - 1; i++) {
        b.triangle(first, first + 1 + i, first + 2 + i);
        const a = first + 1 + i, d = first + 1 + A + i;
        b.triangle(a, d, a + 1); b.triangle(a + 1, d, d + 1);
      }
      b.smooth(first);
      // (Its upper face towards nrm.)
      const o = first * 3;
      if (b.normal[o] * nrm[0] + b.normal[o + 1] * nrm[1] + b.normal[o + 2] * nrm[2] < 0) for (let v = o; v < b.normal.length; v++) b.normal[v] = -b.normal[v];
      if (rnd() < .7) { const th = rnd.range(-.6, .6), r = R(th); tips.push([...point(r * Math.cos(th), r * Math.sin(th) * 1.25), ...unit(add(m, Y, -.6))]); }
      // Drops sitting on its upper face, one to three (each half's normal:
      // folded down from the midrib by `fold`).
      for (let k = 1 + Math.floor(rnd() * 3); k > 0; k--) {
        const th = rnd.range(-.7, .7), r = R(th) * rnd.range(.3, .8), y = r * Math.sin(th) * 1.25;
        const normal = unit(add(scale(nrm, Math.cos(fold)), c, Math.sign(y || 1) * Math.sin(fold)));
        tips.push([...point(r * Math.cos(th), y), ...normal, 1]);
      }
    }
  }
  return { mesh: b, tips, height };
}
