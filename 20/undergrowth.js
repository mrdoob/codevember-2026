import { MM, groundHeight } from './plants.js';
import { random, fbm3 } from './random.js';
import { createMeshBuilder, createMeshletLibrary, quatAxis, quatMultiply, quatRotate, quatUp } from './meshlets.js';
import { rootPath, trunkRound } from './forest.js';
import { mushroom, sorrel } from './herbs.js';

// The undergrowth round the leaves, on the soil they were laid on: a moss
// (an acrocarp, as Funaria hygrometrica or Bryum are, the mosses of bare,
// damp soil) in turfs, some of them fruiting. Each part is modelled once, a
// few ways (`prototypes`), in its own frame, and set down many times
// (instances): a tuft of moss shoots, a sporophyte; all of them cut into
// meshlets (meshlets.js) and drawn as the GPU picks them (vegetation.js).
// (A young lady fern grew round it too, as at first, a few plants out beyond
// the camera's round: out of focus behind the pile, its fronds were dark
// shapes against the dark, and gave way to the trees' trunks, forest.js.)
// Everything in metres, y up, the middle of the pile at the origin.

// What each vertex belongs to (vegetation.js shades by it).
export const ORGAN = { mossLeaf: 0, mossStem: 1, seta: 2, capsule: 3, cap: 4, gill: 5, stipe: 6, sorrelLeaf: 7, sorrelStalk: 8 };

const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mix = (a, b, f) => a + (b - a) * f;
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// A tube along a polyline, `sides` round, its radius at each point; its
// frames carried along the line (parallel transport), so it does not twist.
function tube(b, points, radii, sides, kind, along, tone = 0) {
  const first = b.vertexCount, n = points.length;
  let T = unit(add(points[1], points[0], -1));
  let N = unit(cross(T, Math.abs(T[1]) < .9 ? [0, 1, 0] : [1, 0, 0]));
  for (let i = 0; i < n; i++) {
    const next = unit(add(points[Math.min(n - 1, i + 1)], points[Math.max(0, i - 1)], -1));
    N = unit(add(N, next, -dot(N, next))); T = next;
    const B = cross(T, N);
    for (let k = 0; k < sides; k++) {
      const a = k / sides * Math.PI * 2, d = add(scale(N, Math.cos(a)), B, Math.sin(a));
      b.vertex(add(points[i], d, radii[i]), d, along(i / (n - 1)), kind, tone);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < sides; k++) {
    const a = first + i * sides + k, c = first + i * sides + (k + 1) % sides;
    b.triangle(a, c, a + sides); b.triangle(c, c + sides, a + sides);
  }
}

// ---- The moss ----
// A shoot (a gametophore): a stem a few millimetres high, hidden by its
// leaves, which stand in a spiral (two fifths of a turn apart) all the way
// up, spreading below, erect at the top, where they close into a bud:
// lanceolate, a single layer of cells, keeled along the costa, curving
// outward when wet as they are at night. Each leaf four triangles: its
// base, its widest across (the costa lower than the margins), its tip. In a
// turf the shoots stand so close that their leaves touch. (With the stem
// drawn and the lower leaves small, as at first, the turf was a field of
// seedlings, bare stems under green tops.)
function mossLeaf(b, rnd, A, T, R, length, width, spread, tone, tips) {
  const D = unit(add(scale(T, Math.cos(spread)), R, Math.sin(spread)));
  const N = unit(add(T, D, -dot(T, D))), X = cross(D, N);
  const first = b.vertexCount;
  const mid = add(add(A, D, length * .4), N, length * .03);
  const base = b.vertex(add(A, D, .02 * MM), N, 0, ORGAN.mossLeaf, tone);
  const left = b.vertex(add(add(mid, X, width / 2), N, width * .28), N, .4, ORGAN.mossLeaf, tone);
  const costa = b.vertex(mid, N, .4, ORGAN.mossLeaf, tone);
  const right = b.vertex(add(add(mid, X, -width / 2), N, width * .28), N, .4, ORGAN.mossLeaf, tone);
  const tipAt = add(add(A, D, length), N, -length * rnd.range(.05, .16));
  const tip = b.vertex(tipAt, N, 1, ORGAN.mossLeaf, tone);
  b.triangle(base, left, costa); b.triangle(base, costa, right); b.triangle(left, tip, costa); b.triangle(costa, tip, right);
  if (tips) tips.push([...tipAt, ...unit(add(tipAt, mid, -1))]);
  return first;
}

function mossShoot(b, rnd, { height, at, lean, leanTo, level = 0, tips }) {
  const pointAt = s => {
    const out = lean * height * s * s, slope = 2 * lean * height * s;
    return { p: [at[0] + Math.cos(leanTo) * out, at[1] + height * s, at[2] + Math.sin(leanTo) * out], t: unit([Math.cos(leanTo) * slope, height, Math.sin(leanTo) * slope]) };
  };
  // Fewer, larger leaves for the farther levels of detail: a half, a quarter.
  let count = Math.max(9, Math.min(17, Math.round(8 + 1.3 * height / MM)));
  const size = 1 + .14 * height / MM, every = 2 ** level;
  count = Math.max(3, Math.ceil(count / every));
  let turn = rnd() * Math.PI * 2;
  for (let k = 0; k < count; k++) {
    const f = k / (count - 1), s = .03 + .97 * Math.pow(f, .8);
    const { p, t } = pointAt(s);
    turn += Math.PI * 2 * .4 * every + rnd.range(-.15, .15);
    // Outward, square to the stem.
    const ref = Math.abs(t[1]) < .95 ? [0, 1, 0] : [1, 0, 0], u = unit(cross(t, ref)), v = cross(t, u);
    const R = add(scale(u, Math.cos(turn)), v, Math.sin(turn));
    const length = mix(.72, 1, Math.pow(f, .8)) * size * MM * rnd.range(.88, 1.12) * [1, 1.15, 1.6][level];
    const spread = (k >= count - 2 ? rnd.range(10, 18) : mix(58, 28, Math.pow(f, 1.2)) + rnd.range(-7, 7)) * Math.PI / 180;
    const tone = Math.round(15 * (1 - f));
    mossLeaf(b, rnd, p, t, R, length, length * rnd.range(.32, .4) * [1, 1.3, 1.8][level], spread, tone, f > .55 ? tips : null);
  }
}

// A tuft: shoots side by side, a little under a millimetre apart, the outer
// ones leaning out a little. `height`: their stems' (metres).
// (Each shoot its own random numbers, so that a sparser tuft's shoots stand
// where the dense one's do.)
export function mossTuft(seed, height, { level = 0 } = {}) {
  const b = createMeshBuilder(), tips = [];
  const inner = 3 + Math.floor(random(seed)() * 2), outer = 4 + Math.floor(random(seed + 1)() * 2);
  for (let i = 0; i < 1 + inner + outer; i++) {
    const rnd = random(seed * 31 + i * 7 + 1);
    const ring = i === 0 ? 0 : i <= inner ? 1 : 2, n = ring === 1 ? inner : outer;
    // (Farthest off, the outer shoots left out, the others' leaves larger.)
    if (level === 2 && ring === 2) continue;
    const a = (i / n) * Math.PI * 2 + ring * .7 + rnd.range(-.3, .3), r = ring === 0 ? 0 : ring === 1 ? rnd.range(.75, 1) * MM : rnd.range(1.45, 1.8) * MM;
    const at = [Math.cos(a) * r, 0, Math.sin(a) * r];
    mossShoot(b, rnd, { height: height * rnd.range(.78, 1.1) * (ring === 2 ? .92 : 1), at, lean: ring === 0 ? rnd.range(0, .08) : rnd.range(.05, .16) * ring, leanTo: ring === 0 ? rnd() * 6.3 : a, level, tips });
  }
  b.smooth();
  return { mesh: b, tips, height, radius: 2.6 * MM };
}

// A sporophyte, as on Funaria or Bryum: a seta (the stalk) from the top of a
// shoot, 8 to 22 mm, wavering a little, its top bent over (the swan neck),
// and on it the capsule, pear-shaped, leaning or nodding, narrowing to its
// neck at the seta, with a domed lid (the operculum) at its mouth. Green
// and translucent young, orange and brown as it ripens (`ripe`, 0 to 1);
// the seta yellow to red.
export function sporophyte(seed, { length, nod, ripe }) {
  const rnd = random(seed), b = createMeshBuilder(), tips = [];
  const n = 16, sway = rnd.range(.02, .06) * length, phase = rnd() * Math.PI * 2, side = [Math.cos(phase), 0, Math.sin(phase)];
  // The seta: its angle from upright, through the bend at the top.
  const points = [];
  let p = [0, 0, 0], angle = rnd.range(-.08, .08);
  const ds = length / n;
  for (let i = 0; i <= n; i++) {
    points.push(p);
    const s = i / n;
    angle += (s > .82 ? nod / (n * .18) : 0);
    const w = sway / length * Math.cos(s * Math.PI * 1.3 + phase) * .6;
    const d = unit(add(scale(side, Math.sin(angle) + w), [0, 1, 0], Math.cos(angle)));
    p = add(p, d, ds);
  }
  tube(b, points, points.map((_, i) => mix(.11, .075, i / n) * MM), 4, ORGAN.seta, s => s, Math.round(ripe * 15));
  // The capsule: turned about its own axis from the seta's last direction.
  const top = points[n], axis = unit(add(points[n], points[n - 1], -1));
  const L = rnd.range(2, 2.9) * MM * mix(.85, 1.05, ripe), widest = L * rnd.range(.22, .27);
  const up = unit(add([0, 1, 0], axis, -axis[1])), across = cross(axis, up);
  const rings = 10, sides = 8, first = b.vertexCount;
  const profile = u => {
    // Neck (narrowing to the seta), body (widest beyond the middle), mouth,
    // and the lid, domed.
    if (u < .86) return mix(.09 * MM / widest, 1, Math.pow(Math.sin(Math.min(1, u / .66) * Math.PI / 2), 1.6)) * (u > .66 ? mix(1, .72, (u - .66) / .2) : 1);
    return .72 * Math.sqrt(Math.max(0, 1 - ((u - .86) / .14) ** 2));
  };
  for (let i = 0; i <= rings; i++) {
    const u = i / rings, r = profile(u) * widest;
    // Bowed: the upper side fuller (the capsule asymmetric, as Funaria's).
    const centre = add(add(top, axis, u * L), up, Math.sin(Math.PI * u) * L * .07);
    for (let k = 0; k < sides; k++) {
      const a = k / sides * Math.PI * 2, d = add(scale(up, Math.cos(a)), across, Math.sin(a));
      const bulge = 1 + .12 * Math.cos(a) * Math.sin(Math.PI * u);
      b.vertex(add(centre, d, r * bulge), d, u, ORGAN.capsule, Math.round(ripe * 15));
    }
  }
  for (let i = 0; i < rings; i++) for (let k = 0; k < sides; k++) {
    const a = first + i * sides + k, c = first + i * sides + (k + 1) % sides;
    b.triangle(a, c, a + sides); b.triangle(c, c + sides, a + sides);
  }
  b.smooth(first);
  tips.push([...add(top, axis, L), ...axis]);
  return { mesh: b, tips, length };
}

// ---- Where they grow ----
// The top of what lies at (x, z): the leaves' height field where it reaches,
// the soil beyond it.
// (And beyond it, those fallen farther out, `litter`, if given: plants.js.)
export function surfaceOf(field, litter = null) {
  const half = field.extent / 2 - field.cell, out = litter ? litter.extent / 2 - litter.cell : 0;
  return (x, z) => Math.abs(x) < half && Math.abs(z) < half ? field.sample(x, z) : Math.abs(x) < out && Math.abs(z) < out ? litter.sample(x, z) : groundHeight(x, z);
}
const coveredAt = (top, x, z) => top(x, z) > groundHeight(x, z) + .1 * MM;

// The moss, set out round the leaves (`field`,
// plants.js) and the cocoons: as prototypes and instances in a meshlet
// library, with what the drawing and the dew need besides.
//   tufts       moss turf on the bare soil, in patches (a noise, more just
//               outside the leaves, where it is damp in their shade, thinning
//               out far off), a tuft every 3.6 mm or so, lower towards a
//               patch's edge; none where a leaf lies (or within 1.8 mm of
//               one).
//   sporophytes in fruiting patches, on one tuft in a few.
//   out         beyond, out to the trees (`trees`, forest.js) and among
//               their feet, on the forest floor (`terrain`), as on day 16's
//               floor: in cushions, larger and farther apart the farther
//               out (a tuft every 7.5 mm, nearly twice as large, out to two
//               and a half times),
//               in patches, more at the trunks' feet and along their roots,
//               on top of them where they stand out of the floor, leaning
//               up off them; out to OUT.
//   canopy      the top of the moss turf, a height field (metres; 1 mm
//               cells), for the light inside it (vegetation.js).
// None of it in the puddles (`wet`, how far in from a puddle's edge, wet.js).
export const EXTENT = 1.3, OUT = .62;
export function buildUndergrowth(field, cocoons, { seed = 77, amount = 1, litter = null, trees = [], terrain = groundHeight, wet = () => -1 } = {}) {
  const rnd = random(seed), wetter = random(seed + 911), library = createMeshletLibrary(), top = surfaceOf(field, litter);
  const tips = [];

  // Prototypes: tufts from low to tall, each in three levels of detail, by
  // how far off it is (`BANDS`, metres).
  const TUFTS = 16, BANDS = [0, .17, .32, 1e3];
  const tuftKinds = [];
  for (let i = 0; i < TUFTS; i++) {
    const height = mix(1.6, 6.4, i / (TUFTS - 1)) * MM, levels = [0, 1, 2].map(level => mossTuft(seed * 101 + i, height, { level }));
    tuftKinds.push({ height, levels: levels.map((l, level) => library.add(l.mesh, { near: BANDS[level], far: BANDS[level + 1], name: `tuft ${level}` })), tips: levels[0].tips });
  }
  const SPOROPHYTES = 10, sporeKinds = [];
  for (let i = 0; i < SPOROPHYTES; i++) {
    const s = sporophyte(seed * 211 + i, { length: rnd.range(8, 22) * MM, nod: rnd.range(.5, 1.6), ripe: rnd() });
    sporeKinds.push({ id: library.add(s.mesh, { name: 'sporophyte' }), tips: s.tips });
  }

  // Is a point clear of the cocoons (scaled, as solids)?
  const local = [0, 0, 0];
  // (Clear, without working out its shape, when outside its bounding sphere.)
  const reachOf = cocoons.map(c => Math.max(...c.half) * 1.1);
  const clearOfCocoons = (p, margin = 1.08) => cocoons.every((c, i) => Math.hypot(p[0] - c.centre[0], p[1] - c.centre[1], p[2] - c.centre[2]) > reachOf[i] * margin || c.level(c.toLocal(p, local)) > margin);

  // The moss turf.
  const CELL = 1 * MM, SIDE = Math.round(EXTENT / CELL), canopy = new Float32Array(SIDE * SIDE).fill(-1);
  const SPACING = 3.7 * MM / Math.sqrt(Math.max(.05, amount)), R = .3;
  let tufts = 0, fruiting = 0;
  for (let gz = -R; gz <= R; gz += SPACING) for (let gx = -R; gx <= R; gx += SPACING) {
    const x = gx + rnd.range(-.45, .45) * SPACING, z = gz + rnd.range(-.45, .45) * SPACING, r = Math.hypot(x, z);
    if (r < .07 || r > R) continue;
    const m = fbm3(x / .045, 7.7, z / .045, 3, 61) * .5 + .5 + .18 * Math.exp(-(((r - .105) / .035) ** 2)) - .18 * smoothstep(.22, .3, r);
    if (m < .57) continue;
    // (None in the puddles, wet.js.)
    if (wet(x, z) > -.15) continue;
    let bare = !coveredAt(top, x, z);
    for (let k = 0; k < 6 && bare; k++) bare = !coveredAt(top, x + Math.cos(k * 1.05) * 1.8 * MM, z + Math.sin(k * 1.05) * 1.8 * MM);
    if (!bare) continue;
    if (!clearOfCocoons([x, groundHeight(x, z) + 3 * MM, z], 1.2)) continue;
    // Lower at a patch's edge, and unevenly.
    const want = (1.6 + 4.8 * smoothstep(.52, .7, m)) * MM * (.85 + .3 * (fbm3(x / .012, 2.2, z / .012, 2, 63) * .5 + .5));
    let best = 0;
    for (let i = 1; i < TUFTS; i++) if (Math.abs(tuftKinds[i].height - want) < Math.abs(tuftKinds[best].height - want)) best = i;
    best = Math.max(0, Math.min(TUFTS - 1, best + (rnd() < .5 ? 0 : rnd() < .5 ? -1 : 1)));
    const kind = tuftKinds[best], s = rnd.range(.9, 1.12);
    const lean = quatAxis(unit([rnd.normal(), 0, rnd.normal()]), rnd.range(0, .12));
    const rotation = quatMultiply(lean, quatAxis([0, 1, 0], rnd() * Math.PI * 2));
    const base = [x, groundHeight(x, z) - .25 * MM, z];
    const [instance] = kind.levels.map(level => library.place(level, base, s, rotation));
    tufts++;
    // Its top, over the canopy (each tuft a dome as wide as it is).
    const crest = base[1] + kind.height * s * 1.05, reach = 2.6 * MM * s;
    const i0 = Math.floor((x - reach + EXTENT / 2) / CELL), i1 = Math.ceil((x + reach + EXTENT / 2) / CELL);
    const j0 = Math.floor((z - reach + EXTENT / 2) / CELL), j1 = Math.ceil((z + reach + EXTENT / 2) / CELL);
    for (let j = Math.max(0, j0); j <= Math.min(SIDE - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(SIDE - 1, i1); i++) {
      const dx = (i + .5) * CELL - EXTENT / 2 - x, dz = (j + .5) * CELL - EXTENT / 2 - z, d = Math.hypot(dx, dz) / reach;
      if (d < 1) canopy[j * SIDE + i] = Math.max(canopy[j * SIDE + i], base[1] + (crest - base[1]) * Math.sqrt(1 - d * d * .6));
    }
    // Dew on the leaf tips of its upper leaves, three in ten or so, a few of
    // them large beads, up to 1.6 mm across (it has rained: at one in
    // twenty, as at first, the moss looked dry, and its drops, all under a
    // quarter of a millimetre, showed only as a sheen; at one in five, as
    // next, it was hardly wet; with its drops 1.6 times smaller, as next
    // again, they hardly showed).
    // (The more of them from their own numbers, `wetter`, so that the moss
    // lies as it did.)
    for (const tip of kind.tips) {
      if (rnd() < .2) tips.push({ instance, at: tip, size: (rnd() < .2 ? rnd.range(.42, .8) : rnd.range(.1, .42)) * MM });
      else if (wetter() < .12) tips.push({ instance, at: tip, size: (wetter() < .15 ? wetter.range(.42, .72) : wetter.range(.1, .38)) * MM });
    }
    // Fruiting: where a second noise is high, one tuft in three or so.
    const fertile = fbm3(x / .03, 4.4, z / .03, 2, 67) * .5 + .5 + .15 * Math.exp(-(((r - .1) / .025) ** 2));
    if (rnd() < .45 * smoothstep(.5, .68, fertile)) {
      const spore = rnd.pick(sporeKinds), at = [x + rnd.range(-.6, .6) * MM, base[1] + kind.height * s * .92, z + rnd.range(-.6, .6) * MM];
      const tilt = quatAxis(unit([rnd.normal(), 0, rnd.normal()]), rnd.range(0, .25));
      const sp = library.place(spore.id, at, rnd.range(.85, 1.15), quatMultiply(tilt, quatAxis([0, 1, 0], rnd() * Math.PI * 2)));
      for (const tip of spore.tips) if (rnd() < .4) tips.push({ instance: sp, at: tip, size: rnd.range(.24, .6) * MM });
      fruiting++;
    }
  }
  // Out to the trees.
  const near = trees.filter(t => Math.hypot(t.at[0], t.at[1]) < OUT + 2), feet = near.map(tree => trunkRound(tree, 0));
  // (Each root's path, and the box round it on the floor.)
  const roots = near.flatMap(tree => tree.roots.map(root => {
    const path = rootPath(tree, root, 24), box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const { p, rr } of path) { box[0] = Math.min(box[0], p[0] - rr); box[1] = Math.min(box[1], p[2] - rr); box[2] = Math.max(box[2], p[0] + rr); box[3] = Math.max(box[3], p[2] + rr); }
    return { path, box };
  })).filter(({ box }) => box[2] > -OUT && box[0] < OUT && box[3] > -OUT && box[1] < OUT);
  const STEP = 7.5 * MM / Math.sqrt(Math.max(.05, amount));
  let outer = 0;
  for (let gz = -OUT; near.length && gz <= OUT; gz += STEP) for (let gx = -OUT; gx <= OUT; gx += STEP) {
    const x = gx + rnd.range(-.45, .45) * STEP, z = gz + rnd.range(-.45, .45) * STEP, r = Math.hypot(x, z);
    if (r < .27 || r > OUT) continue;
    // Out of the trunks; how near their feet.
    let foot = Infinity;
    near.forEach((tree, i) => {
      const dx = x - tree.at[0], dz = z - tree.at[1], d = Math.hypot(dx, dz);
      if (d < tree.radius * 2.6) foot = Math.min(foot, d - feet[i](Math.atan2(dz, dx)));
    });
    if (foot < 2 * MM) continue;
    // On a root, where one stands out of the floor here: its top, and the
    // way out of it.
    const ground = terrain(x, z);
    let on = null;
    for (const { path, box } of roots) for (let k = 0; x > box[0] && x < box[2] && z > box[1] && z < box[3] && k < path.length - 1; k++) {
      const a = path[k], b = path[k + 1], ex = b.p[0] - a.p[0], ez = b.p[2] - a.p[2], len2 = ex * ex + ez * ez;
      const f = Math.min(1, Math.max(0, ((x - a.p[0]) * ex + (z - a.p[2]) * ez) / Math.max(len2, 1e-12)));
      const cx = a.p[0] + ex * f, cz = a.p[2] + ez * f, rr = a.rr + (b.rr - a.rr) * f, cy = a.p[1] + (b.p[1] - a.p[1]) * f;
      const hx = x - cx, hz = z - cz, h = Math.hypot(hx, hz);
      if (h > rr * .97) continue;
      const top = cy + Math.sqrt(rr * rr - h * h);
      if (top > ground + 1 * MM && (!on || top > on.top)) on = { top, up: unit([hx / rr + 0, (top - cy) / rr + 1, hz / rr]) };
    }
    const m = fbm3(x / .05, 3.1, z / .05, 3, 71) * .5 + .5 + .3 * Math.exp(-foot / .05) + (on ? .22 : 0) - .25 * smoothstep(OUT - .08, OUT, r);
    if (m < .56) continue;
    if (!on && wet(x, z) > -.15) continue;
    // (None under the leaves fallen here, plants.js.)
    if (!on && top(x, z) > ground + .1 * MM) continue;
    const want = (2.2 + 4.2 * smoothstep(.52, .72, m)) * MM * (.85 + .3 * (fbm3(x / .015, 2.7, z / .015, 2, 73) * .5 + .5));
    let best = 0;
    for (let i = 1; i < TUFTS; i++) if (Math.abs(tuftKinds[i].height - want) < Math.abs(tuftKinds[best].height - want)) best = i;
    const kind = tuftKinds[best], s = (1.8 + .7 * smoothstep(.3, .55, r)) * rnd.range(.9, 1.12);
    const yaw = rnd() * Math.PI * 2;
    const rotation = on ? quatUp(on.up, yaw) : quatMultiply(quatAxis(unit([rnd.normal(), 0, rnd.normal()]), rnd.range(0, .12)), quatAxis([0, 1, 0], yaw));
    const base = [x, (on ? on.top - .3 * MM : ground - .25 * MM), z];
    const [instance] = kind.levels.map(level => library.place(level, base, s, rotation));
    tufts++; outer++;
    const crest = base[1] + kind.height * s * 1.05, reach = 2.6 * MM * s;
    const i0 = Math.floor((x - reach + EXTENT / 2) / CELL), i1 = Math.ceil((x + reach + EXTENT / 2) / CELL);
    const j0 = Math.floor((z - reach + EXTENT / 2) / CELL), j1 = Math.ceil((z + reach + EXTENT / 2) / CELL);
    for (let j = Math.max(0, j0); j <= Math.min(SIDE - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(SIDE - 1, i1); i++) {
      const dx = (i + .5) * CELL - EXTENT / 2 - x, dz = (j + .5) * CELL - EXTENT / 2 - z, d = Math.hypot(dx, dz) / reach;
      if (d < 1) canopy[j * SIDE + i] = Math.max(canopy[j * SIDE + i], base[1] + (crest - base[1]) * Math.sqrt(1 - d * d * .6));
    }
    // (Dew on fewer of them: far off, a drop is less than a pixel.)
    for (const tip of kind.tips) if (rnd() < .03) tips.push({ instance, at: tip, size: rnd.range(.16, .48) * MM });
    if (rnd() < .12 * smoothstep(.5, .68, fbm3(x / .03, 4.4, z / .03, 2, 67) * .5 + .5)) {
      const spore = rnd.pick(sporeKinds), at = quatRotate(rotation, [0, kind.height * s * .92, 0]);
      const tilt = quatAxis(unit([rnd.normal(), 0, rnd.normal()]), rnd.range(0, .25));
      library.place(spore.id, [base[0] + at[0], base[1] + at[1], base[2] + at[2]], rnd.range(.85, 1.15) * Math.sqrt(s), quatMultiply(tilt, rotation));
      fruiting++;
    }
  }
  // The bonnets (herbs.js): small, glowing (vegetation.js), their caps 2 to
  // 5 mm across on stems as fine as a hair, 5 to 18 mm tall, in tufts of
  // three to ten, each leaning out of its tuft: round the leaves, out
  // among the trees, at their feet and on their roots, where the wood rots,
  // and farther off, specks of light in the dark; and wood sorrel, in
  // clumps, low round the leaves, taller out among the trees. Neither in
  // the puddles, on the leaves, or in the camera's way (20 to 27 cm out,
  // where it goes round, nothing taller than the moss). (At first, a third
  // as many tufts of larger ones, 9 to 34 mm tall, caps a centimetre
  // across: pale saucers in the moss, and their glow, under the gills,
  // hardly seen.)
  const BONNETS = 14, bonnetKinds = [];
  for (let i = 0; i < BONNETS; i++) {
    const m = mushroom(seed * 307 + i, { height: mix(5, 18, i / (BONNETS - 1)) * MM, cap: mix(1.1, 2.6, (i * 5 % BONNETS) / (BONNETS - 1)) * MM, lean: rnd.range(.15, .5) });
    bonnetKinds.push({ id: library.add(m.mesh, { name: 'bonnet' }), tips: m.tips, height: m.height });
  }
  const SORRELS = 8, sorrelKinds = [];
  for (let i = 0; i < SORRELS; i++) {
    const s = sorrel(seed * 401 + i, { leaves: 3 + (i % 4), height: mix(10, 34, i / (SORRELS - 1)) * MM, size: mix(6, 9.5, i / (SORRELS - 1)) * MM, sleep: rnd.range(.12, .4) });
    sorrelKinds.push({ id: library.add(s.mesh, { name: 'sorrel' }), tips: s.tips, height: s.height });
  }
  const closest = (kinds, want) => kinds.reduce((best, k) => Math.abs(k.height - want) < Math.abs(best.height - want) ? k : best);
  const groundOK = (x, z, r) => {
    const d = Math.hypot(x, z);
    if (d > .2 && d < .27) return false;
    if (wet(x, z) > -.3 || coveredAt(top, x, z)) return false;
    if (!clearOfCocoons([x, terrain(x, z) + 4 * MM, z], 1.25)) return false;
    let foot = Infinity;
    near.forEach((tree, i) => { const dx = x - tree.at[0], dz = z - tree.at[1], dd = Math.hypot(dx, dz); if (dd < tree.radius * 2.6) foot = Math.min(foot, dd - feet[i](Math.atan2(dz, dx))); });
    return foot > r;
  };
  // A spot on a root: its top, and the way out of it.
  const onRoot = () => {
    const { path } = rnd.pick(roots), k = 2 + Math.floor(rnd() * (path.length - 6)), q = path[k], side = rnd.range(-.5, .5);
    const ahead = path[k + 1].p, along = unit([ahead[0] - q.p[0], 0, ahead[2] - q.p[2]]), across = [-along[2], 0, along[0]];
    const up = unit([across[0] * side, 1, across[2] * side]);
    return { at: [q.p[0] + up[0] * q.rr, q.p[1] + up[1] * q.rr, q.p[2] + up[2] * q.rr], up };
  };
  let bonnets = 0, sorrels = 0;
  const tuft = (centre, up, count, size, spread) => {
    for (let i = 0; i < count; i++) {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * spread, dx = Math.cos(a) * r, dz = Math.sin(a) * r;
      const base = [centre[0] + dx, centre[1] - .4 * MM, centre[2] + dz];
      if (!up) base[1] = terrain(base[0], base[2]) - .4 * MM;
      const kind = closest(bonnetKinds, size * rnd.range(.75, 1.2)), s = rnd.range(.9, 1.1);
      // (Leaning out of the tuft: the prototype leans to +x.)
      const yaw = -Math.atan2(dz, dx) + rnd.range(-.3, .3);
      const instance = library.place(kind.id, base, s, up ? quatUp(up, yaw) : quatAxis([0, 1, 0], yaw));
      for (const tip of kind.tips) if (rnd() < .35) tips.push({ instance, at: tip, size: rnd.range(.16, .42) * MM });
      bonnets++;
    }
  };
  for (let i = 0, tries = 0; i < 16 && tries < 800; tries++) {
    const a = rnd() * Math.PI * 2, r = rnd.range(.09, .19), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (!groundOK(x, z, 0)) continue;
    tuft([x, 0, z], null, 3 + Math.floor(rnd() * 7), rnd.range(6, 13) * MM, 3 * MM);
    i++;
  }
  for (let i = 0, tries = 0; i < 12 && tries < 800; tries++) {
    const a = rnd() * Math.PI * 2, r = rnd.range(.28, .5), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (!groundOK(x, z, 2 * MM)) continue;
    tuft([x, 0, z], null, 4 + Math.floor(rnd() * 7), rnd.range(8, 16) * MM, 4 * MM);
    i++;
  }
  if (near.length) {
    for (let i = 0; i < 14 && roots.length; i++) { const { at, up } = onRoot(); tuft(at, up, 4 + Math.floor(rnd() * 7), rnd.range(8, 18) * MM, 4 * MM); }
    for (let i = 0, tries = 0; i < 14 && tries < 800; tries++) {
      const t = Math.floor(rnd() * near.length), tree = near[t], a = rnd() * Math.PI * 2, r = feet[t](a) + rnd.range(3, 25) * MM;
      const x = tree.at[0] + Math.cos(a) * r, z = tree.at[1] + Math.sin(a) * r, d = Math.hypot(x, z);
      if (d < .28 || d > OUT || !groundOK(x, z, 2 * MM)) continue;
      tuft([x, 0, z], null, 4 + Math.floor(rnd() * 7), rnd.range(10, 18) * MM, 5 * MM);
      i++;
    }
  }
  // Farther off, among the trees, a metre or two out: tufts seen only as
  // their light, through the haze.
  for (let i = 0, tries = 0; i < 20 && tries < 800; tries++) {
    const a = rnd() * Math.PI * 2, r = rnd.range(.65, 2.2), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (trees.some(t => Math.hypot(x - t.at[0], z - t.at[1]) < t.radius * 2.2)) continue;
    tuft([x, 0, z], null, 4 + Math.floor(rnd() * 8), rnd.range(10, 18) * MM, 8 * MM);
    i++;
  }
  const clump = (x, z, height) => {
    const kind = closest(sorrelKinds, height * rnd.range(.85, 1.15)), base = [x, terrain(x, z) - .3 * MM, z];
    const instance = library.place(kind.id, base, rnd.range(.9, 1.1), quatAxis([0, 1, 0], rnd() * Math.PI * 2));
    // (Those sitting on its leaflets larger: a millimetre or so.)
    for (const tip of kind.tips) if (rnd() < .6) tips.push({ instance, at: tip, size: (tip[6] === 1 ? rnd.range(.4, 1.12) : rnd.range(.24, .64)) * MM });
    sorrels++;
  };
  for (let i = 0, tries = 0; i < 9 && tries < 500; tries++) {
    const a = rnd() * Math.PI * 2, r = rnd.range(.11, .17), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (!groundOK(x, z, 0)) continue;
    clump(x, z, rnd.range(10, 17) * MM);
    i++;
  }
  for (let i = 0, tries = 0; near.length && i < 14 && tries < 600; tries++) {
    const a = rnd() * Math.PI * 2, r = rnd.range(.28, .5), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (!groundOK(x, z, 4 * MM)) continue;
    clump(x, z, rnd.range(18, 34) * MM);
    i++;
  }
  // Where there is no moss, the canopy is the floor (worked out every 8 mm
  // and in between from those: it is smooth at that scale).
  const C = 8, n = Math.ceil(SIDE / C) + 1, coarse = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) coarse[j * n + i] = terrain((i * C + .5) * CELL - EXTENT / 2, (j * C + .5) * CELL - EXTENT / 2);
  for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
    const k = j * SIDE + i;
    if (canopy[k] > -.5) continue;
    const ci = Math.floor(i / C), cj = Math.floor(j / C), fi = i / C - ci, fj = j / C - cj, at = cj * n + ci;
    canopy[k] = (coarse[at] * (1 - fi) + coarse[at + 1] * fi) * (1 - fj) + (coarse[at + n] * (1 - fi) + coarse[at + n + 1] * fi) * fj - 1 * MM;
  }
  return { library, canopy, canopySize: SIDE, canopyExtent: EXTENT, tips, counts: { tufts, fruiting, outer, bonnets, sorrels } };
}

// Where a prototype's point lands for an instance.
export function placeOf(library, instance, point, out = [0, 0, 0]) {
  const inst = library.instances[instance];
  quatRotate(inst.rotation, [point[0] * inst.scale, point[1] * inst.scale, point[2] * inst.scale], out);
  out[0] += inst.position[0]; out[1] += inst.position[1]; out[2] += inst.position[2];
  return out;
}
