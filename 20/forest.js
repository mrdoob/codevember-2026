import { BufferAttribute, BufferGeometry } from 'three';
import { MM, groundHeight } from './plants.js';
import { fbm3, noise3, random } from './random.js';

// Round the clearing: the forest floor, and the trees.
// The cocoons lie in a shallow hollow under mulberry trees (Morus alba, whose
// leaves they lie on): flat where the leaves and the moss are, the floor
// rising from 45 cm out, unevenly, a couple of centimetres by a metre and a
// half, in low hummocks beyond (higher, as at first, its crest a few metres
// off stood against the mist as a horizon). Old trunks stand close round,
// their feet from 40 cm out, just past where the camera goes on any screen
// (timeline.js), more behind them and farther off, each flaring at its foot
// into buttresses over its roots, which run out over the floor, half sunk in
// it, tapering, for half a metre to a metre and a half. From the camera, low
// over the leaves, what is seen of them is their feet, out of focus, lit by
// the cocoons, the dark closing in behind them (the mist, glow.js). (Six stood a metre and a half out at first, too far off to show
// in the cocoons' light.)
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function terrainHeight(x, z) {
  const r = Math.hypot(x, z), near = smooth(.45, 1.85, r);
  if (near <= 0) return groundHeight(x, z);
  return groundHeight(x, z) + near * (.025 + .025 * fbm3(x / .9, 3.3, z / .9, 3, 91)) + smooth(1, 4, r) * .05 * fbm3(x / 2.4, 7.1, z / 2.4, 2, 92);
}

// The trees: four old trunks close round the clearing, three more behind
// the gaps between them, then the wood beyond, where the camera sees it.
//   at      where it stands (x, z, metres);
//   radius  of its trunk above the flare;
//   roots   each under a buttress at its foot, out over the floor.
// (Nothing of them within 29 cm of the middle: the camera goes round 25 cm
// out, timeline.js; farther out, the wheel stops it short of them, main.js.)
export const CLEAR = .29;
// How far a foot spreads, at most, for its trunk's radius: with no root
// that way (FLARE), and over one (FOOT; trunkRadius).
const FLARE = 1.56, FOOT = 1.95, FAR_TREE = 6;
// From how many places a quarter or more of a trunk (as wide as its flare)
// shows past those nearer the camera: PLACES round each of OUT, the orbit
// (23.5 cm out) and as far as the wheel takes the camera (main.js), looking
// at the pile, ±21° across (a view 27° high at 16:10).
const PLACES = 48, OUT = [.235, .6, 1], ACROSS = 21 * Math.PI / 180;
export function inView(trees, tree) {
  let count = 0;
  for (let k = 0; k < PLACES * OUT.length; k++) {
    const a = k / PLACES * Math.PI * 2, out = OUT[Math.floor(k / PLACES)], cx = Math.sin(a) * out, cz = Math.cos(a) * out, look = Math.atan2(-cx, -cz);
    // (Out among the trees, only where the camera can be.)
    if (trees.some(t => Math.hypot(t.at[0] - cx, t.at[1] - cz) < t.radius * 1.6 + .05)) continue;
    const span = t => {
      const dx = t.at[0] - cx, dz = t.at[1] - cz, d = Math.hypot(dx, dz), w = Math.asin(Math.min(1, t.radius * 1.3 / d));
      const az = Math.atan2(dx, dz) - look, c = Math.atan2(Math.sin(az), Math.cos(az));
      return { d, lo: c - w, hi: c + w };
    };
    const own = span(tree), lo = Math.max(own.lo, -ACROSS), hi = Math.min(own.hi, ACROSS);
    if (hi <= lo) continue;
    const cuts = [];
    for (const t of trees) { if (t === tree) continue; const s = span(t); if (s.d < own.d && s.hi > lo && s.lo < hi) cuts.push([Math.max(s.lo, lo), Math.min(s.hi, hi)]); }
    cuts.sort((p, q) => p[0] - q[0]);
    let clear = 0, at = lo;
    for (const [p, q] of cuts) { if (p > at) clear += p - at; at = Math.max(at, q); }
    if (hi > at) clear += hi - at;
    if (clear > (own.hi - own.lo) / 4) count++;
  }
  return count;
}

export function placeTrees({ seed = 31, wood = 60, views = 3 } = {}) {
  const rnd = random(seed), trees = [];
  // (Their radii, m: 68 to 84 cm across above the flare, standing as near
  // as their feet let them, each set round from the last far enough on for
  // the flares to stay apart, the rest shared out unevenly.)
  const near = [.42, .36, .4, .34];
  const ring = near.map(radius => ({ radius, r: CLEAR + .02 + FLARE * radius + rnd.range(0, .04) }));
  const apart = (a, b) => (a.radius + b.radius) * FLARE + .06;
  const steps = ring.map((t, i) => { const u = ring[(i + 1) % ring.length]; return 2 * Math.asin(Math.min(1, apart(t, u) / (t.r + u.r))); });
  const spare = Math.PI * 2 - steps.reduce((a, b) => a + b, 0), shares = ring.map(() => rnd.range(.5, 1.5)), total = shares.reduce((a, b) => a + b, 0);
  const gaps = [];
  let azimuth = .3;
  for (const [i, t] of ring.entries()) {
    trees.push({ at: [Math.sin(azimuth) * t.r, Math.cos(azimuth) * t.r], radius: t.radius });
    const step = steps[i] + spare * shares[i] / total;
    gaps.push({ azimuth: azimuth + step / 2, width: step });
    azimuth += step;
  }
  // Behind three of the gaps (the widest), a trunk a metre and a quarter to
  // a metre and a half out, its flare clear of those in front (their roots
  // kept out of each other's, below).
  const behind = [.3, .34, .28];
  gaps.sort((a, b) => b.width - a.width);
  for (const [i, radius] of behind.entries()) {
    const a = gaps[i].azimuth + rnd.range(-.08, .08);
    for (let r = 1.2 + rnd.range(0, .2); r < 2.4; r += .02) {
      const x = Math.sin(a) * r, z = Math.cos(a) * r;
      if (trees.some(t => Math.hypot(t.at[0] - x, t.at[1] - z) < (t.radius + radius) * FLARE + .1)) continue;
      trees.push({ at: [x, z], radius });
      break;
    }
  }
  const close = trees.length;
  // And the wood beyond, 2.4 to 14 m off (the floor goes to 18): only where
  // the camera sees it. Going round, it looks across the pile at the old
  // trunks, which hide most of what is behind them, and sees past them only
  // through the gaps between (`inView`); so the trunks out there are set
  // where they will be seen, nearest first, each where a quarter of it or
  // more shows past those in front from `views` places or more (the orbit's,
  // and farther out, where the wheel takes the camera): in the gaps, one behind another, each paler in the mist than the
  // one in front (glow.js), the nearest dark against the haze, the farthest
  // ghosts in it, up to `wood` of them. (Set at random all round, as at
  // first, 212 trees, of which the camera ever saw 18; and with few in the
  // gaps, the wood had no depth.) Past 6 m, coarse and with no roots
  // (`FAR_TREE`): blurred and in the mist, no more is seen of them.
  const candidates = [];
  for (let k = 0; k < 6000; k++) {
    const a = rnd() * Math.PI * 2, r = Math.sqrt(2.4 ** 2 + (14 ** 2 - 2.4 ** 2) * rnd());
    candidates.push({ at: [Math.sin(a) * r, Math.cos(a) * r], radius: rnd.range(.15, .42), r });
  }
  candidates.sort((p, q) => p.r - q.r);
  for (const c of candidates) {
    if (trees.length >= close + wood) break;
    if (trees.some(t => Math.hypot(t.at[0] - c.at[0], t.at[1] - c.at[1]) < .6 + (t.radius + c.radius) * FOOT)) continue;
    if (inView(trees, c) < views) continue;
    trees.push({ at: c.at, radius: c.radius });
  }
  return trees.map((t, i) => {
    const r = random(seed * 100 + i), count = 5 + Math.floor(r() * 3), turn = r() * Math.PI * 2;
    // Its roots, one under each buttress, out over the floor (none of one,
    // nor its buttress, in past CLEAR or into another tree's foot, along the
    // way it wanders: shorter, or left out), as thick as a third of the trunk
    // or more where they leave it.
    // Old, and grown as it could: its bark's grain winding a little round
    // it, burrs here and there (woody swellings, a hand or two across, over
    // the old wounds of buds that never grew), none low on the side to the
    // clearing.
    const tree = { ...t, index: i, roots: [], lean: [r.range(-.05, .05), r.range(-.05, .05)], seed: seed * 100 + i, twist: r.range(-.35, .35), burls: [] };
    if (i < close) for (let k = 0, burls = 1 + Math.floor(r() * 3); k < burls; k++) {
      const height = r.range(.25, 1.4), angle = r() * Math.PI * 2;
      tree.burls.push({ height, angle, size: r.range(.1, .22) * Math.min(1, height / .6), tall: r.range(.05, .12), width: 18 + Math.floor(r() * 30) });
    }
    const others = trees.filter(u => u !== t && Math.hypot(u.at[0] - t.at[0], u.at[1] - t.at[1]) < 4);
    const blocked = (x, z, rr) => Math.hypot(x, z) - rr < CLEAR + .02 || others.some(u => Math.hypot(x - u.at[0], z - u.at[1]) - rr < u.radius * FLARE + .02);
    for (let k = 0; k < (Math.hypot(...t.at) < FAR_TREE ? count : 0); k++) {
      const root = { angle: turn + k / count * Math.PI * 2 + r.range(-.3, .3), length: r.range(.45, 1.3) * Math.sqrt(t.radius / .25), radius: t.radius * r.range(.28, .42), buttress: r.range(.22, .4), rise: r.range(.2, .45), wander: r() * 100 };
      const tip = t.radius * (FLARE + root.buttress);
      if (blocked(t.at[0] + Math.cos(root.angle) * tip, t.at[1] + Math.sin(root.angle) * tip, 0)) continue;
      const inside = () => rootPath(tree, root, 16).some(({ p, rr }) => blocked(p[0], p[2], rr));
      while (root.length > .15 && inside()) root.length -= .05;
      if (!inside()) tree.roots.push(root);
    }
    return tree;
  });
}

// The trunk's radius at height h over its foot, round it at angle a: flared
// at the foot, a buttress running down over each root, a little uneven.
export function trunkRadius(tree, a, h) { return radiusRound(tree, h)(a); }
// (All round at height h: a function of the angle, for many angles.)
export const trunkRound = (tree, h) => radiusRound(tree, h);
// (Its radius all round at one height, the terms that hold for it worked
// out once.)
// (`ca`, `sa`: a's cosine and sine, if worked out already.)
function radiusRound(tree, h) {
  const y = Math.max(0, h), flare = 1 + .3 * Math.exp(-y / .35) + .12 * Math.exp(-y / .07);
  // (Flat: cosine, sine, size, and for a burr how narrow.)
  const lobes = new Float64Array(tree.roots.flatMap(root => [Math.cos(root.angle), Math.sin(root.angle), root.buttress * Math.exp(-y / root.rise)]));
  const burls = new Float64Array((tree.burls ?? []).flatMap(b => { const size = b.size * Math.exp(-(((y - b.height) / b.tall) ** 2)); return size > 1e-3 ? [Math.cos(b.angle), Math.sin(b.angle), size, b.width] : []; }));
  return (a, ca = Math.cos(a), sa = Math.sin(a)) => {
    let r = flare;
    for (let i = 0; i < lobes.length; i += 3) {
      const c = ca * lobes[i] + sa * lobes[i + 1];
      if (c > 0) { const c2 = c * c, c4 = c2 * c2; r += lobes[i + 2] * c4 * c4 * c2; }
    }
    for (let i = 0; i < burls.length; i += 4) { const c = ca * burls[i] + sa * burls[i + 1]; if (c > .5) r += burls[i + 2] * Math.pow(c, burls[i + 3]); }
    // Uneven round, as an old trunk is: in broad lumps and smaller ones.
    return tree.radius * (r + .07 * noise3(ca * .9, y * .45, sa * .9, tree.seed + 7) + .04 * noise3(ca * 2.6, y * 1.6, sa * 2.6, tree.seed));
  };
}

// A gradient noise (Perlin's, with gradients to the cube's twelve edges),
// from -1 to 1 or so: its zero lines, unlike a value noise's, run on
// smoothly, without the lattice showing.
const PERM = (() => {
  const rnd = random(5), p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  return Uint8Array.from([...p, ...p, p[0], p[1]]);
})();
const GX = new Float32Array(256), GY = new Float32Array(256), GZ = new Float32Array(256);
for (let i = 0; i < 256; i++) { const g = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]][i % 12]; GX[i] = g[0]; GY[i] = g[1]; GZ[i] = g[2]; }
const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
const corner = (h, x, y, z) => GX[h] * x + GY[h] * y + GZ[h] * z;
export function gradientNoise(x, y, z) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), fx = x - X, fy = y - Y, fz = z - Z;
  const u = fade(fx), v = fade(fy), w = fade(fz);
  const A = PERM[X & 255] + (Y & 255), B = PERM[(X + 1) & 255] + (Y & 255), Zk = Z & 255;
  const AA = PERM[A] + Zk, AB = PERM[A + 1] + Zk, BA = PERM[B] + Zk, BB = PERM[B + 1] + Zk;
  const x0 = corner(PERM[AA], fx, fy, fz) + u * (corner(PERM[BA], fx - 1, fy, fz) - corner(PERM[AA], fx, fy, fz));
  const x1 = corner(PERM[AB], fx, fy - 1, fz) + u * (corner(PERM[BB], fx - 1, fy - 1, fz) - corner(PERM[AB], fx, fy - 1, fz));
  const x2 = corner(PERM[AA + 1], fx, fy, fz - 1) + u * (corner(PERM[BA + 1], fx - 1, fy, fz - 1) - corner(PERM[AA + 1], fx, fy, fz - 1));
  const x3 = corner(PERM[AB + 1], fx, fy - 1, fz - 1) + u * (corner(PERM[BB + 1], fx - 1, fy - 1, fz - 1) - corner(PERM[AB + 1], fx, fy - 1, fz - 1));
  const y0 = x0 + v * (x1 - x0), y1 = x2 + v * (x3 - x2);
  return (y0 + w * (y1 - y0)) * 1.4;
}

// The bark of an old mulberry: thick, in ridges, flat on top, parted by
// narrow fissures that wander, part and meet again across them, interlacing
// (the zero lines of two noises drawn out along the trunk, three times as
// long as across, the one crossing the other at a slant: a fissure where
// either is near zero, steep-sided, round at the bottom, up to 7.5 % of the
// trunk's radius deep, 3 cm for the largest, some shallower), the ridges
// broken here and there by a crack across them into blocks, rounded at
// their edges, their faces rough; its grain winding round the trunk a
// little (`twist`, radians a metre). (Drawn out five times as long, in one
// noise, V-shaped, as at first, the fissures were broad soft folds: the
// trunks looked hung with cloth.) At a point on the trunk's own cylinder
// (x, z round it, y up, in metres): how far in (m) and how deep in a fissure
// (0 on a ridge, 1 at a fissure's bottom).
const SPACING = .05, WIDE = .19;
export function barkAt(tree, x, y, z, out = { depth: 0, groove: 0 }) {
  const k = 1 / SPACING, s = tree.seed * .37 % 50, t = y * (tree.twist ?? 0), ct = Math.cos(t), st = Math.sin(t);
  const X = x * ct - z * st, Z = x * st + z * ct;
  // (A slow noise, three ways: the warp, where the second set of fissures
  // fades out, as a fissure ends, and where they are shallower.)
  const slow = gradientNoise(X * k * .35 + s, y * k * .12, Z * k * .35), warp = .5 * SPACING * slow;
  const n1 = Math.abs(gradientNoise((X + warp) * k + s, y * k / 3, (Z - warp) * k));
  const n2 = Math.abs(gradientNoise((X - warp) * k * .85 + 31 + s, y * k / 3.4 + (X + Z) * k * .25 + 7, (Z + warp) * k * .85));
  const n = Math.min(n1, n2 + .25 * smooth(.1, .5, -slow));
  const fissure = 1 - smooth(WIDE * .35, WIDE, n), edge = 1 - smooth(WIDE, WIDE * 2.6, n);
  const across = gradientNoise(X * k / 3.5, y * k * 1.1 + s, Z * k / 3.5);
  const crack = (1 - smooth(.03, .11, Math.abs(across))) * smooth(-.05, .3, slow) * .6;
  const groove = Math.max(fissure * (.65 + .35 * smooth(-.4, .2, slow)), crack);
  const face = .5 + .5 * gradientNoise(X * k * 2.3, y * k * .9 + 3, Z * k * 2.3);
  out.depth = tree.radius * .075 * (groove + (1 - groove) * (.14 * edge + .07 * (1 - face)));
  out.groove = Math.max(groove, .35 * edge);
  return out;
}

// A root's way out from inside its buttress over the floor, in `steps`: at
// each, where its middle is (a quarter of it over the floor where it leaves
// the trunk, less as it goes: the rest sunk), its radius, how far along it.
// It wanders a little, the same however finely it is followed.
export function rootPath(tree, root, steps) {
  const [x, z] = tree.at, path = [], reach = root.length + tree.radius * .6;
  let angle = root.angle, px = x + Math.cos(angle) * tree.radius * .6, pz = z + Math.sin(angle) * tree.radius * .6;
  for (let i = 0; i < steps; i++) {
    const f = i / (steps - 1), rr = Math.max(12 * MM, root.radius * Math.pow(1 - f, .9) + 8 * MM * (1 - f));
    path.push({ p: [px, terrainHeight(px, pz) + rr * (.1 + .45 * Math.exp(-f * 5)), pz], rr, f });
    const turn = .3 * noise3(f * 3, root.wander, 0, tree.seed) * 6, step = reach / (steps - 1);
    angle += turn / (steps - 1);
    px += Math.cos(angle) * step; pz += Math.sin(angle) * step;
  }
  return path;
}

// All the trees' trunks and roots, one geometry (world space), with each
// vertex's place on the bark (`bark`: round a trunk, its height on it; along
// a root, its length), how deep in a fissure it is (`groove`) and how mossy.
// The four near trunks fine enough round (a vertex every 6 mm or so)
// and up their feet (every 1.1 cm up to 45 cm, 1.6 to 80, higher than the
// camera sees them, even through a phone's wider lens), the three behind
// them every centimetre round and 1.2 cm up, for their fissures to be in
// the mesh itself; those far off coarse, smooth. (Filled in place: built up
// in arrays, the half a million vertices they were at first took the page
// 160 MB more.)
const fineTree = tree => Math.hypot(...tree.at) < 2.4, nearTree = tree => Math.hypot(...tree.at) < 1.2, farTree = tree => Math.hypot(...tree.at) >= FAR_TREE;
const trunkHeights = tree => {
  const heights = [];
  if (nearTree(tree)) { for (let h = -.12; h < .45; h += .011) heights.push(h); for (let h = .45; h < .8; h += .016) heights.push(h); for (let i = 1; i <= 24; i++) heights.push(.8 + 6.2 * (i / 24) ** 1.6); }
  else if (fineTree(tree)) { for (let h = -.12; h < .55; h += .012) heights.push(h); for (let i = 1; i <= 26; i++) heights.push(.55 + 6.4 * (i / 26) ** 1.6); }
  else if (farTree(tree)) for (let i = 0; i < 14; i++) heights.push(-.12 + 7.1 * (i / 13) ** 2);
  else for (let i = 0; i < 40; i++) heights.push(-.12 + 7.1 * (i / 39) ** 2.2);
  return heights;
};
const trunkAround = tree => nearTree(tree) ? 2 * Math.round(Math.PI * tree.radius * 1.45 / .0085) : fineTree(tree) ? 2 * Math.round(Math.PI * tree.radius * 1.45 / .01) : farTree(tree) ? 16 : 48;
const ROOT = { fine: [40, 28], coarse: [16, 10] };
export function buildTrees(trees) {
  let vertices = 0, quads = 0;
  for (const tree of trees) {
    const rings = trunkHeights(tree).length, around = trunkAround(tree), [steps, sides] = ROOT[fineTree(tree) ? 'fine' : 'coarse'];
    vertices += rings * around + tree.roots.length * steps * sides;
    quads += (rings - 1) * around + tree.roots.length * (steps - 1) * sides;
  }
  const position = new Float32Array(vertices * 3), bark = new Float32Array(vertices * 3), groove = new Float32Array(vertices), moss = new Float32Array(vertices), index = new Uint32Array(quads * 6);
  let n = 0, m = 0;
  const at = { depth: 0, groove: 0 };
  const ring = (AROUND, centre, radiusAt, side, front, h, along, mossy, relief) => {
    for (let j = 0; j < AROUND; j++, n++) {
      const a = j / AROUND * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      let r = radiusAt(a, c, s), g = 0;
      if (relief) { relief(c * along, h, s * along, at); r -= at.depth; g = at.groove; }
      position[n * 3] = centre[0] + (side[0] * c + front[0] * s) * r; position[n * 3 + 1] = centre[1] + (side[1] * c + front[1] * s) * r; position[n * 3 + 2] = centre[2] + (side[2] * c + front[2] * s) * r;
      bark[n * 3] = c * along; bark[n * 3 + 1] = h; bark[n * 3 + 2] = s * along;
      groove[n] = g; moss[n] = mossy(a);
    }
  };
  const tube = (AROUND, first, rings) => {
    for (let i = 0; i < rings - 1; i++) for (let j = 0; j < AROUND; j++) {
      const a = first + i * AROUND + j, b = first + i * AROUND + (j + 1) % AROUND, c = a + AROUND, d = b + AROUND;
      index[m++] = a; index[m++] = c; index[m++] = b; index[m++] = b; index[m++] = c; index[m++] = d;
    }
  };
  for (const tree of trees) {
    const [x, z] = tree.at, foot = terrainHeight(x, z), fine = fineTree(tree);
    const relief = fine ? (bx, h, bz, out) => barkAt(tree, bx, h, bz, out) : null;
    // The trunk: from a little under the floor up past anything the camera
    // can see.
    const heights = trunkHeights(tree), AROUND = trunkAround(tree), first = n;
    const side = tree.seed % 7;
    for (const h of heights) {
      const centre = [x + tree.lean[0] * Math.max(0, h), foot + h, z + tree.lean[1] * Math.max(0, h)];
      ring(AROUND, centre, radiusRound(tree, h), [1, 0, 0], [0, 0, 1], h, tree.radius,
        a => Math.exp(-Math.max(0, h) / .3) * (.55 + .45 * Math.cos(a - side)), relief);
    }
    tube(AROUND, first, heights.length);
    // The roots: each from inside its buttress, out along the floor, a
    // quarter of it over the floor where it leaves the trunk and less as it
    // goes (the rest sunk), wandering a little, tapering.
    for (const root of tree.roots) {
      const [STEPS, SIDES] = ROOT[fine ? 'fine' : 'coarse'], start = n;
      const path = rootPath(tree, root, STEPS), reach = root.length + tree.radius * .6;
      path.forEach(({ p, rr, f }, i) => {
        const q = path[Math.min(STEPS - 1, i + 1)].p, o = path[Math.max(0, i - 1)].p;
        let tx = q[0] - o[0], ty = q[1] - o[1], tz = q[2] - o[2];
        const tl = Math.hypot(tx, ty, tz); tx /= tl; ty /= tl; tz /= tl;
        // Across it, level, and up from it.
        const across = [-tz, 0, tx], sl = Math.hypot(across[0], across[2]);
        across[0] /= sl; across[2] /= sl;
        const up = [across[1] * tz - across[2] * ty, across[2] * tx - across[0] * tz, across[0] * ty - across[1] * tx];
        // (Its bark drawn out along it, as the trunk's is up it.)
        ring(SIDES, p, () => rr, across, up, f * reach, rr, a => .45 + .55 * Math.max(0, Math.sin(a)) * (1 - f * .5),
          relief && ((bx, h, bz, out) => { barkAt(tree, bx * 1.6, h, bz * 1.6, out); out.depth *= .5 * rr / tree.radius / .35; return out; }));
      });
      tube(SIDES, start, STEPS);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('bark', new BufferAttribute(bark, 3));
  geometry.setAttribute('groove', new BufferAttribute(groove, 1));
  geometry.setAttribute('moss', new BufferAttribute(moss, 1));
  geometry.setIndex(new BufferAttribute(index, 1));
  // (Each vertex's normal, its triangles' areas' normals summed: three's own
  // way, through its attributes' accessors, took a fifth of a second.)
  const normal = new Float32Array(vertices * 3);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
    const ex = position[b] - position[a], ey = position[b + 1] - position[a + 1], ez = position[b + 2] - position[a + 2];
    const fx = position[c] - position[a], fy = position[c + 1] - position[a + 1], fz = position[c + 2] - position[a + 2];
    const nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx;
    normal[a] += nx; normal[a + 1] += ny; normal[a + 2] += nz; normal[b] += nx; normal[b + 1] += ny; normal[b + 2] += nz; normal[c] += nx; normal[c + 1] += ny; normal[c + 2] += nz;
  }
  for (let i = 0; i < normal.length; i += 3) { const l = Math.hypot(normal[i], normal[i + 1], normal[i + 2]) || 1; normal[i] /= l; normal[i + 1] /= l; normal[i + 2] /= l; }
  geometry.setAttribute('normal', new BufferAttribute(normal, 3));
  geometry.name = 'Trees';
  return geometry;
}

// The floor beyond the square of soil round the leaves (main.js), out to
// `outer` metres: rings, each wider than the last, under the square where
// they meet it (a millimetre down, out of sight).
export function buildFloor({ inner = .5, outer = 18, rings = 64, around = 256, square = .6 } = {}) {
  const position = new Float32Array((rings + 1) * around * 3), index = [];
  for (let i = 0; i <= rings; i++) {
    const r = inner * Math.pow(outer / inner, i / rings);
    for (let j = 0; j < around; j++) {
      const a = j / around * Math.PI * 2, x = Math.cos(a) * r, z = Math.sin(a) * r;
      const under = Math.max(Math.abs(x), Math.abs(z)) < square + 1e-3 ? 1 * MM : 0;
      position.set([x, terrainHeight(x, z) - under, z], (i * around + j) * 3);
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < around; j++) {
    const a = i * around + j, b = i * around + (j + 1) % around, c = a + around, d = b + around;
    index.push(a, b, c, b, d, c);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  geometry.name = 'Forest floor';
  return geometry;
}
