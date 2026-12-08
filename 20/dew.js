import { MM, groundHeight } from './plants.js';
import { random } from './random.js';
import { placeOf } from './undergrowth.js';
import { quatRotate } from './prototypes.js';
import { KIND, holdCode, holdParts } from './floss.js';

// Dew: the night is still and humid, the leaves and the moss colder than the
// air, and water condenses on them. On a mulberry leaf's waxy upper face it
// stands in drops, each a spherical cap (smaller than the capillary length,
// 2.7 mm, so surface tension shapes it more than its weight does: the
// largest a little flattened, by their Bond number), meeting the leaf at
// 75 to 95° (its contact angle), the larger ones run down into the hollows
// along the veins; from a quarter of a millimetre to 4 mm across, half of
// them over a millimetre (at first, most of them small, a few large: under
// the cocoons, a drop shows little but a thin arc of their light, and the
// small ones hardly showed). On the moss and the fern, drops hang at the
// tips of the leaves and pinnules and on the capsules: near spheres, a fifth
// of a millimetre to 1.6 mm across.
// Each drop:
//   centre   of its sphere (metres);
//   radius   of the sphere;
//   axis     from the surface it stands on, out (unit);
//   cos      of its contact angle (-1: a whole sphere, touching at a point);
//   squash   its height over a sphere's (gravity);
//   onLeaf   whether a leaf lies under it (the light focused through it on
//            the leaf is worked out, drops.js).
const WATER = { density: 1000, tension: .072, g: 9.81 };

export function placeDew(field, cocoons, undergrowth, { seed = 91, count = 3500, reach = .23 } = {}) {
  const rnd = random(seed), drops = [];
  const local = [0, 0, 0];
  const clear = (x, y, z, r) => cocoons.every(c => c.level(c.toLocal([x, y, z], local)) > 1.03 + r / Math.min(...c.half));
  const top = (x, z) => field.sample(x, z);
  const normalAt = (x, z, h) => {
    const dx = (top(x + h, z) - top(x - h, z)) / (2 * h), dz = (top(x, z + h) - top(x, z - h)) / (2 * h), l = Math.hypot(dx, 1, dz);
    return [-dx / l, 1 / l, -dz / l];
  };
  const onALeaf = (x, z) => top(x, z) > groundHeight(x, z) + .2 * MM;
  // On the leaves, those under the pile and those fallen round it, out to
  // `reach` (on those under the pile alone, as at first, the leaves nearest
  // the camera were dry). (The drops already there by 4 mm cells, to keep
  // them apart.)
  const placed = new Map(), CELL = 4 * MM, key = (i, j) => i * 4096 + j;
  const crowded = (x, z, base) => {
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL);
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++)
      for (const p of placed.get(key(a, b)) ?? []) if (Math.hypot(p[0] - x, p[1] - z) < (p[2] + base) * 1.1) return true;
    return false;
  };
  let laid = 0;
  for (let attempt = 0; attempt < count * 30 && laid < count; attempt++) {
    const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * reach;
    let x = Math.cos(a) * r, z = Math.sin(a) * r;
    const base = (.12 + 1.9 * Math.pow(rnd(), 1.5)) * MM;
    // The larger ones run downhill a little, into the hollows.
    for (let step = 0; step < 12 * base / MM; step++) {
      const n = normalAt(x, z, .4 * MM);
      if (n[1] > .9995) break;
      x += n[0] * .25 * MM; z += n[2] * .25 * MM;
    }
    // Wholly on a leaf, not too steep, clear of the cocoons and the others.
    let ok = onALeaf(x, z);
    for (let k = 0; k < 6 && ok; k++) ok = onALeaf(x + Math.cos(k) * base * 1.2, z + Math.sin(k) * base * 1.2);
    if (!ok) continue;
    const n = normalAt(x, z, Math.max(.3 * MM, base * .6));
    if (n[1] < .82) continue;
    const y = top(x, z);
    if (!clear(x, y + base, z, base)) continue;
    if (crowded(x, z, base)) continue;
    const cell = key(Math.floor(x / CELL), Math.floor(z / CELL));
    if (!placed.has(cell)) placed.set(cell, []);
    placed.get(cell).push([x, z, base]);
    laid++;
    const angle = rnd.range(75, 95) * Math.PI / 180, R = base / Math.sin(angle), cos = Math.cos(angle);
    const bond = WATER.density * WATER.g * base * base / WATER.tension, squash = 1 / (1 + .22 * bond);
    // The base a hair into the leaf (it is curved under the drop).
    const b = [x - n[0] * .015 * MM, y - n[1] * .015 * MM, z - n[2] * .015 * MM];
    drops.push({ centre: [b[0] - n[0] * squash * R * cos, b[1] - n[1] * squash * R * cos, b[2] - n[2] * squash * R * cos], radius: R, axis: n, cos, squash, onLeaf: true });
  }
  // On the undergrowth: at the tips (undergrowth.js), hanging a little below
  // them; and on the sorrel's leaflets and the bonnets' caps (herbs.js),
  // sitting, as on the leaves, where the face is not too steep for them.
  if (undergrowth) {
    const { library, tips } = undergrowth, at = [0, 0, 0], way = [0, 0, 0];
    for (const tip of tips) {
      const inst = library.instances[tip.instance];
      placeOf(library, tip.instance, tip.at, at);
      quatRotate(inst.rotation, [tip.at[3], tip.at[4], tip.at[5]], way);
      if (tip.at[6] === 1) {
        const base = tip.size * inst.scale;
        if (way[1] < .6 || !clear(at[0], at[1] + base, at[2], base)) continue;
        const angle = rnd.range(80, 105) * Math.PI / 180, R = base / Math.sin(angle), cos = Math.cos(angle);
        const bond = WATER.density * WATER.g * base * base / WATER.tension, squash = 1 / (1 + .22 * bond);
        const b = [at[0] - way[0] * .01 * MM, at[1] - way[1] * .01 * MM, at[2] - way[2] * .01 * MM];
        drops.push({ centre: [b[0] - way[0] * squash * R * cos, b[1] - way[1] * squash * R * cos, b[2] - way[2] * squash * R * cos], radius: R, axis: [...way], cos, squash, onLeaf: true, onPlant: true });
        continue;
      }
      // (No larger than would fall from a tip so fine, 1.6 mm across: Tate's
      // law.)
      const R = Math.min(tip.size * inst.scale, .8 * MM);
      const centre = [at[0] + way[0] * R * .55, at[1] + way[1] * R * .55 - R * .25, at[2] + way[2] * R * .55];
      if (centre[1] - R < groundHeight(centre[0], centre[2]) || !clear(centre[0], centre[1], centre[2], R)) continue;
      drops.push({ centre, radius: R, axis: [0, 1, 0], cos: -1, squash: 1, onLeaf: false });
    }
  }
  return drops;
}

// Beads of dew strung along the floss (floss.js) where it crosses the air,
// from one cocoon to the next and down to the leaves: water on a thread
// gathers into beads (it is unstable as a film, Plateau and Rayleigh), each
// round the thread, 0.1 to 0.36 mm across (0.06 to 0.22, as at first, under
// a pixel or two), 0.45 to 1.4 mm apart (0.8 to 2.4, as at first, and the
// threads across the air looked dry);
// none within a few tenths of a millimetre of a shell. Each held as the
// thread is where it hangs (`held`, floss.holdCode): it goes with the thread
// as the cocoons float.
export function beadThreads(floss, cocoons, { seed = 97 } = {}) {
  const rnd = random(seed), drops = [], local = [0, 0, 0];
  const clear = (p, r) => cocoons.every(c => c.level(c.toLocal(p, local)) > 1.04 + r / Math.min(...c.half));
  const { points, extra, held, count } = floss;
  // (`left`: how far along the thread the next bead is.)
  let left = 0;
  for (let i = 1; i < count; i++) {
    const kind = extra[i * 4 + 1] % 8;
    if (extra[i * 4 + 1] >= 8) { left = rnd.range(.2, .9) * MM; continue; }
    // (In the air: laid with no offset from a shell.)
    if ((kind !== KIND.bridge && kind !== KIND.anchor) || extra[i * 4] !== 0 || extra[(i - 1) * 4] !== 0) continue;
    const a = i * 4 - 4, b = i * 4, step = Math.hypot(points[b] - points[a], points[b + 1] - points[a + 1], points[b + 2] - points[a + 2]);
    let at = left;
    for (; at <= step; at += rnd.range(.45, 1.4) * MM) {
      const f = at / step, R = rnd.range(.05, .18) * MM;
      const centre = [0, 1, 2].map(k => points[a + k] + (points[b + k] - points[a + k]) * f);
      const from = holdParts(held[i - 1]), to = holdParts(held[i]);
      if (clear(centre, R)) drops.push({ centre, radius: R, axis: [0, 1, 0], cos: -1, squash: 1, onLeaf: false, held: holdCode(to.a, to.b, from.s + (to.s - from.s) * f, to.ground) });
    }
    left = at - step;
  }
  return drops;
}

// Packed for the GPU, three vec4 a drop: centre and radius; axis and cos;
// squash, onLeaf, and what holds it (its word + 1; 0, nothing: it stays).
export function packDew(drops) {
  const data = new Float32Array(drops.length * 12);
  drops.forEach((d, i) => data.set([...d.centre, d.radius, ...d.axis, d.cos, d.squash, d.onLeaf ? 1 : 0, d.held === undefined ? 0 : d.held + 1, 0], i * 12));
  return data;
}
