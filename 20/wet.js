import { random } from './random.js';
import { MM } from './plants.js';
import { LOOP } from './timeline.js';

// The wet: it has rained, and the night is still and humid. Water stands in
// the soil's hollows, in puddles: a ring of small ones round the leaves, 2
// to 5 cm across, where a camera going round low sees the cocoons in them,
// and larger ones out among the trees' feet. Each an ellipse with a wavering
// edge (three sines round it); its water flat, a little under the soil round
// it (the ground's mesh is let down to it, `settle`); none where leaves
// cover most of it or a trunk stands (`foot`, its outline at the floor); no moss in them (undergrowth.js). Their shapes are
// drawn into a texture (`rasterPuddles`), how far in from the edge each
// texel is, which the soil's material reads (materials.js), and the soil
// round them is darker and glossier, as wet soil is.
// And drips: now and then a drop falls from the leaves overhead into one of
// the near puddles, and rings run out from where it fell over a second or
// so, wrinkling the cocoons' light in the water (`ripplesAt`): DRIPS a
// loop, at the same times every loop.
export const DRIPS = 46, RIPPLE_LIFE = 1.4, MOST_RIPPLES = 6;
const TAU = Math.PI * 2;

export function placePuddles({ seed = 47, terrain, trees = [], foot = () => 0, covered = () => false, near = 9, far = 7 } = {}) {
  const rnd = random(seed), puddles = [];
  const fits = (x, z, a) => puddles.every(p => Math.hypot(p.x - x, p.z - z) > p.a + a + 8 * MM)
    && trees.every(t => Math.hypot(t.at[0] - x, t.at[1] - z) > foot(t, Math.atan2(z - t.at[1], x - t.at[0])) + a + 10 * MM);
  const ring = (count, r0, r1, a0, a1) => {
    for (let i = 0, tries = 0; i < count && tries < count * 80; tries++) {
      const turn = rnd() * TAU, r = rnd.range(r0, r1), x = Math.cos(turn) * r, z = Math.sin(turn) * r, a = rnd.range(a0, a1);
      if (!fits(x, z, a)) continue;
      const p = { x, z, a, b: a * rnd.range(.45, .8), angle: rnd() * Math.PI, phase: [rnd() * TAU, rnd() * TAU, rnd() * TAU], level: 0 };
      // (Clear of leaves over more than half of it: a leaf or two may lie in it.)
      let clear = 0, low = 0, n = 0;
      for (let k = 0; k < 24; k++) {
        const q = pointIn(p, (k % 8) / 8 * TAU, [.2, .5, .8][Math.floor(k / 8)]);
        if (!covered(q[0], q[1])) clear++;
        low += terrain(q[0], q[1]); n++;
      }
      if (clear < 14) continue;
      // Its water a little under the mean of the soil there.
      p.level = low / n - .25 * MM;
      puddles.push(p);
      i++;
    }
  };
  ring(near, .118, .2, 10 * MM, 24 * MM);
  ring(far, .3, .48, 25 * MM, 55 * MM);
  return puddles;
}

// A point of puddle p at angle `turn` round it, `f` of the way out.
function pointIn(p, turn, f) {
  const c = Math.cos(p.angle), s = Math.sin(p.angle), u = Math.cos(turn) * p.a * f * edgeOf(p, turn), v = Math.sin(turn) * p.b * f * edgeOf(p, turn);
  return [p.x + u * c - v * s, p.z + u * s + v * c];
}
const edgeOf = (p, phi) => 1 + .16 * Math.sin(3 * phi + p.phase[0]) + .09 * Math.sin(5 * phi + p.phase[1]) + .05 * Math.sin(9 * phi + p.phase[2]);

// How far in from p's edge (x, z) is: 1 at its middle, 0 at the edge, less
// outside.
export function puddleDepth(p, x, z) {
  const dx = x - p.x, dz = z - p.z, c = Math.cos(p.angle), s = Math.sin(p.angle);
  const u = (dx * c + dz * s) / p.a, v = (-dx * s + dz * c) / p.b;
  return 1 - Math.hypot(u, v) / edgeOf(p, Math.atan2(v, u));
}
export function wetAt(puddles, x, z) {
  let depth = -Infinity;
  for (const p of puddles) if (Math.abs(x - p.x) < p.a * 1.6 && Math.abs(z - p.z) < p.a * 1.6) depth = Math.max(depth, puddleDepth(p, x, z));
  return depth;
}
// The soil at (x, z), y high, let down to the water where there is any.
export function settle(puddles, x, z, y) {
  for (const p of puddles) {
    if (Math.abs(x - p.x) > p.a * 1.6 || Math.abs(z - p.z) > p.a * 1.6) continue;
    const d = puddleDepth(p, x, z);
    if (d > -.1) { const f = Math.min(1, (d + .1) / .3), s = f * f * (3 - 2 * f); y += (p.level - y) * s; }
  }
  return y;
}

// The puddles as a texture: `size`² texels over `extent` metres about the
// middle, each how far in from the nearest edge, from −0.5 (and less) to 1,
// in eight bits.
export function rasterPuddles(puddles, { size = 1024, extent = 1.2 } = {}) {
  const data = new Uint8Array(size * size), cell = extent / size;
  // (Only the texels round each: the rest are dry.)
  for (const p of puddles) {
    const i0 = Math.max(0, Math.floor((p.x - p.a * 1.6 + extent / 2) / cell)), i1 = Math.min(size - 1, Math.ceil((p.x + p.a * 1.6 + extent / 2) / cell));
    const j0 = Math.max(0, Math.floor((p.z - p.a * 1.6 + extent / 2) / cell)), j1 = Math.min(size - 1, Math.ceil((p.z + p.a * 1.6 + extent / 2) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = puddleDepth(p, (i + .5) * cell - extent / 2, (j + .5) * cell - extent / 2);
      data[j * size + i] = Math.max(data[j * size + i], Math.round(Math.min(1, Math.max(0, (d + .5) / 1.5)) * 255));
    }
  }
  return { data, size, extent };
}

// The drips: when each falls (s into the loop), into which of the near
// puddles (`near`, those within `reach` of the middle) and where in it.
export function scheduleDrips(puddles, { seed = 53, reach = .25 } = {}) {
  const rnd = random(seed), near = puddles.filter(p => Math.hypot(p.x, p.z) < reach);
  if (!near.length) return [];
  return Array.from({ length: DRIPS }, (_, k) => {
    const p = rnd.pick(near), at = pointIn(p, rnd() * TAU, Math.sqrt(rnd()) * .7);
    return { time: LOOP * (k + rnd() * .85) / DRIPS, x: at[0], z: at[1], strength: rnd.range(.5, 1) };
  });
}
// Those whose rings are running at loop time t: into `out`, four floats
// each (x, z, seconds since it fell, strength), the rest of no strength.
export function ripplesAt(drips, t, out = new Float32Array(MOST_RIPPLES * 4)) {
  out.fill(0);
  let n = 0;
  for (const d of drips) {
    const age = (((t - d.time) % LOOP) + LOOP) % LOOP;
    if (age < RIPPLE_LIFE && n < MOST_RIPPLES) { out.set([d.x, d.z, age, d.strength], n * 4); n++; }
  }
  return out;
}
