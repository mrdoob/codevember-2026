import { BufferAttribute, BufferGeometry } from 'three';
import { random, noise3, fbm3 } from './random.js';
import { sampleVeins } from './veins.js';

// Mulberry leaves (Morus alba), picked and laid on the soil in a rosette,
// their stalks to the middle, overlapping: broad, ovate, heart-shaped at the
// base, drawn out to a point and toothed all round, the teeth leaning towards
// the tip; the blade quilted between its veins (bullate, as an older mulberry
// leaf is), the veins sunk into it. Each lies on what is under it, the soil
// or the leaves laid before it, its edge curling a little off it.
// Everything in metres; y up, the rosette's middle at the origin.
export const MM = 1e-3;

// In the order they were laid (the first at the bottom): the way the midrib
// runs from the stalk (degrees from +x towards +z), how long the blade is,
// where its base is, how much its edge curls up, its green (young, -1, to
// old, 1), and bites out of it.
export const LEAVES = [
  { yaw: 300, length: .1108, base: [-.0125, .0172], curl: .4, tone: .6, bites: 0, seed: 3 },
  { yaw: 205, length: .1154, base: [.0187, .0047], curl: .7, tone: .2, bites: 1, seed: 5 },
  { yaw: 30, length: .1045, base: [-.0172, -.0125], curl: .3, tone: .8, bites: 0, seed: 8 },
  { yaw: 250, length: .103, base: [.0078, .0265], curl: .9, tone: -.2, bites: 0, seed: 11 },
  { yaw: 140, length: .1076, base: [.0172, -.0187], curl: .5, tone: .5, bites: 1, seed: 13 },
  { yaw: 345, length: .1061, base: [-.0234, .0047], curl: .6, tone: .1, bites: 0, seed: 17 },
  { yaw: 95, length: .0998, base: [.0031, -.0234], curl: .8, tone: -.5, bites: 0, seed: 19 },
  { yaw: 170, length: .0936, base: [.0265, -.0031], curl: .5, tone: .3, bites: 2, seed: 23 }
];
// How thick a blade is: one lies this far above what it lies on.
export const BLADE = .32 * MM;

// The soil: a little uneven, a few millimetres over ten centimetres.
export function groundHeight(x, z) {
  return 1.4 * MM * fbm3(x / .045, 0, z / .045, 3, 41) + .25 * MM * noise3(x / .006, 3, z / .006, 42);
}

// The ground (`height`) and whatever lies on it, as heights over a square
// grid `extent` metres across, `size` points a side, centred on the origin.
export function createHeightField({ extent = .5, size = 1000, height = groundHeight } = {}) {
  const data = new Float32Array(size * size), cell = extent / (size - 1), o = -extent / 2;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) data[j * size + i] = height(o + i * cell, o + j * cell);
  const field = {
    extent, size, cell, data,
    // Bilinear, clamped at the edge.
    sample(x, z) {
      const fx = Math.min(size - 1.001, Math.max(0, (x - o) / cell)), fz = Math.min(size - 1.001, Math.max(0, (z - o) / cell));
      const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * size + i;
      return data[k] * (1 - u) * (1 - v) + data[k + 1] * u * (1 - v) + data[k + size] * (1 - u) * v + data[k + size + 1] * u * v;
    },
    // Raise the field to a triangle mesh's top (positions in metres).
    raise(position, index) {
      for (let t = 0; t < index.length; t += 3) {
        const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
        const ax = (position[a] - o) / cell, az = (position[a + 2] - o) / cell, bx = (position[b] - o) / cell, bz = (position[b + 2] - o) / cell, cx = (position[c] - o) / cell, cz = (position[c + 2] - o) / cell;
        const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
        if (Math.abs(area) < 1e-12) continue;
        const i0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), i1 = Math.min(size - 1, Math.floor(Math.max(ax, bx, cx)));
        const j0 = Math.max(0, Math.ceil(Math.min(az, bz, cz))), j1 = Math.min(size - 1, Math.floor(Math.max(az, bz, cz)));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const w1 = ((bx - i) * (cz - j) - (cx - i) * (bz - j)) / area, w2 = ((cx - i) * (az - j) - (ax - i) * (cz - j)) / area, w3 = 1 - w1 - w2;
          if (w1 < -1e-6 || w2 < -1e-6 || w3 < -1e-6) continue;
          const h = w1 * position[a + 1] + w2 * position[b + 1] + w3 * position[c + 1], k = j * size + i;
          if (h > data[k]) data[k] = h;
        }
      }
    },
    // A smooth surface over the field in a box (grid indices): each point the
    // highest within `reach` metres, then blurred over as much, so that what
    // is draped on it clears the bumps of what is under it.
    envelope(i0, i1, j0, j1, reach) {
      const w = i1 - i0 + 1, h = j1 - j0 + 1, r = Math.max(1, Math.round(reach / cell));
      let a = new Float32Array(w * h), b = new Float32Array(w * h);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) a[j * w + i] = data[(j + j0) * size + i + i0];
      // Highest along rows, then columns.
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let m = -1; for (let k = Math.max(0, i - r); k <= Math.min(w - 1, i + r); k++) m = Math.max(m, a[j * w + k]); b[j * w + i] = m; }
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let m = -1; for (let k = Math.max(0, j - r); k <= Math.min(h - 1, j + r); k++) m = Math.max(m, b[k * w + i]); a[j * w + i] = m; }
      // Averaged along rows, then columns.
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let s = 0, n = 0; for (let k = Math.max(0, i - r); k <= Math.min(w - 1, i + r); k++) { s += a[j * w + k]; n++; } b[j * w + i] = s / n; }
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let s = 0, n = 0; for (let k = Math.max(0, j - r); k <= Math.min(h - 1, j + r); k++) { s += b[k * w + i]; n++; } a[j * w + i] = s / n; }
      return (x, z) => {
        const fx = Math.min(w - 1.001, Math.max(0, (x - o) / cell - i0)), fz = Math.min(h - 1.001, Math.max(0, (z - o) / cell - j0));
        const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * w + i;
        return a[k] * (1 - u) * (1 - v) + a[k + 1] * u * (1 - v) + a[k + w] * (1 - u) * v + a[k + w + 1] * u * v;
      };
    },
    index: (x, z) => [Math.round((x - o) / cell), Math.round((z - o) / cell)]
  };
  return field;
}

// The leaf's outline in its own plane: x along the midrib from the stalk (0)
// to the tip (1), y across, both in leaf lengths. Ovate and broad, the base
// heart-shaped round the stalk, the tip drawn out, toothed.
function outline(rnd, samples, toothed = true) {
  const centre = .42, smooth = [], teeth = [];
  const lean = rnd.range(-.03, .03);
  for (let i = 0; i < samples; i++) {
    const a = (i / samples) * Math.PI * 2, side = Math.sin(a);
    let r = .5 + .085 * Math.cos(a) + lean * side;
    r += .1 * Math.exp(-(((a > Math.PI ? a - Math.PI * 2 : a) / .2) ** 2));
    const back = a - Math.PI;
    r -= .085 * Math.exp(-((back / .22) ** 2));
    r += .035 * Math.exp(-(((Math.abs(back) - .55) / .3) ** 2));
    smooth.push([centre + r * Math.cos(a), r * side * .82]);
  }
  // Teeth along the edge, a few millimetres each, leaning tipwards, smaller at
  // the base and tip; every few a larger one (doubly serrate).
  let run = 0;
  const perimeter = [];
  for (let i = 0; i < samples; i++) {
    const a = smooth[i], b = smooth[(i + 1) % samples];
    perimeter.push(run);
    run += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const count = Math.round(run / .03);
  for (let i = 0; i < samples; i++) {
    const a = smooth[(i + samples - 1) % samples], b = smooth[(i + 1) % samples], p = smooth[i];
    const tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty);
    const nx = ty / l, ny = -tx / l;
    const phase = (perimeter[i] / run) * count, f = phase - Math.floor(phase);
    const saw = p[1] > 0 ? 1 - f : f, g = Math.pow(saw, .62);
    const tooth = Math.pow(Math.sin(Math.PI * g), 1.35) * (.85 + .15 * Math.pow(g, 4));
    const big = 1 + .6 * Math.max(0, Math.sin(phase / 3 * Math.PI * 2));
    const ends = Math.min(1, Math.abs(p[0] - .02) / .12) * Math.min(1, (1.02 - p[0]) / .12);
    const depth = .016 * big * Math.max(.2, ends) * (.8 + .4 * noise3(phase * .37, 1, 2));
    const out = nx * (p[0] - centre) + ny * p[1] > 0 ? 1 : -1;
    teeth.push(toothed ? [p[0] + nx * out * depth * (tooth - .5), p[1] + ny * out * depth * (tooth - .5)] : [p[0], p[1]]);
  }
  return { centre: [centre, 0], smooth, teeth };
}

// Bites out of the edge: arcs, as a caterpillar eats from the edge in.
function bite(shape, rnd, count) {
  const { centre, smooth, teeth } = shape;
  for (let b = 0; b < count; b++) {
    const at = smooth[Math.floor(rnd.range(.15, .85) * smooth.length)];
    const radius = rnd.range(.07, .14), inwards = rnd.range(.25, .6) * radius;
    const dx = at[0] - centre[0], dy = at[1] - centre[1], l = Math.hypot(dx, dy);
    const cx = at[0] + dx / l * (radius - inwards), cy = at[1] + dy / l * (radius - inwards);
    for (const list of [smooth, teeth]) for (const p of list) {
      const ox = p[0] - centre[0], oy = p[1] - centre[1], ol = Math.hypot(ox, oy), ux = ox / ol, uy = oy / ol;
      const fx = centre[0] - cx, fy = centre[1] - cy, bb = fx * ux + fy * uy, cc = fx * fx + fy * fy - radius * radius, disc = bb * bb - cc;
      if (disc <= 0) continue;
      const t = -bb - Math.sqrt(disc);
      if (t > 0 && t < ol) { p[0] = centre[0] + ux * t; p[1] = centre[1] + uy * t; }
    }
  }
}

// One leaf: rings about its middle out to the toothed edge, laid on `field`
// (and then raising it), quilted by the veins' raster (veins.js) if given.
// The rings are evenly spaced, each with as many points as its length needs,
// so that the triangles are all about half a millimetre across: none of them
// slivers, which the GPU shades at a loss (four pixels at a time, however few
// it covers). They fill the outline drawn in a little (`INSET`, more than the
// teeth go in), and the last few go from that to the teeth, every point of
// the edge each.
const INSET = .025, EDGE = 6;
export function buildLeaf(spec, field, veins = null, { samples = 600, rings = 92, toothed = true, edge = EDGE } = {}) {
  const rnd = random(spec.seed);
  const shape = outline(rnd, samples, toothed);
  if (spec.bites) bite(shape, rnd, spec.bites);
  const { centre, smooth, teeth } = shape, L = spec.length, EDGE_RINGS = toothed ? edge : 1;
  const inner = smooth.map(([x, y]) => { const dx = x - centre[0], dy = y - centre[1], f = Math.max(0, 1 - INSET / Math.hypot(dx, dy)); return [centre[0] + dx * f, centre[1] + dy * f]; });
  const body = rings - EDGE_RINGS, starts = [0], counts = [1];
  let count = 1;
  for (let k = 1; k <= rings; k++) { const n = k >= body ? samples : Math.max(6, Math.round(samples * k / body)); starts.push(count); counts.push(n); count += n; }
  const plane = new Float32Array(count * 2);
  plane[0] = centre[0]; plane[1] = centre[1];
  const on = u => { const s = u * samples, i = Math.floor(s) % samples, j = (i + 1) % samples, f = s - Math.floor(s); return [inner[i][0] * (1 - f) + inner[j][0] * f, inner[i][1] * (1 - f) + inner[j][1] * f]; };
  for (let k = 1; k <= rings; k++) for (let j = 0; j < counts[k]; j++) {
    const o = (starts[k] + j) * 2;
    if (k <= body) { const f = k / body, edge = on(j / counts[k]); plane[o] = centre[0] + (edge[0] - centre[0]) * f; plane[o + 1] = centre[1] + (edge[1] - centre[1]) * f; }
    else { const f = (k - body) / EDGE_RINGS; plane[o] = inner[j][0] + (teeth[j][0] - inner[j][0]) * f; plane[o + 1] = inner[j][1] + (teeth[j][1] - inner[j][1]) * f; }
  }
  const yaw = spec.yaw * Math.PI / 180, ax = Math.cos(yaw), az = Math.sin(yaw), cx = -az, cz = ax;
  const worldX = (x, y) => spec.base[0] + ax * x * L + cx * y * L, worldZ = (x, y) => spec.base[1] + az * x * L + cz * y * L;
  // What it lies on, smoothed over a few millimetres (a blade is stiff enough
  // to bridge the edge of another under it).
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < count; i++) { const x = worldX(plane[i * 2], plane[i * 2 + 1]), z = worldZ(plane[i * 2], plane[i * 2 + 1]); minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  const [i0, j0] = field.index(minX - .01, minZ - .01), [i1, j1] = field.index(maxX + .01, maxZ + .01);
  const clampI = v => Math.max(0, Math.min(field.size - 1, v));
  const under = field.envelope(clampI(i0), clampI(i1), clampI(j0), clampI(j1), 4 * MM);
  const phase = rnd() * 10;
  const position = new Float32Array(count * 3), uv = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const x = plane[i * 2], y = plane[i * 2 + 1];
    const half = Math.max(.05, .42 * Math.sin(Math.PI * Math.min(1, Math.max(0, x))));
    const outward = Math.min(1.3, Math.abs(y) / half);
    // Its own shape, off what it lies on: the middle a little up on the
    // veins under it, the edge curling up (more towards the tip) and
    // rippling, the tip lifting a little.
    // (Curling only out along the blade, where no other leaf lies on it.)
    const free = Math.min(1, Math.max(0, (x - .3) / .45));
    let lift = .35 * MM * (1 - Math.min(1, outward) ** 2);
    lift += spec.curl * 2.6 * MM * Math.pow(Math.max(0, outward - .6) / .7, 2.2) * free;
    lift += .45 * MM * Math.pow(outward, 3) * (.5 + .5 * Math.sin(x * 26 + Math.sign(y) * 1.7 + phase)) * (.6 + .4 * noise3(x * 3, y * 3, phase)) * free;
    lift += 1.8 * MM * Math.pow(Math.max(0, x - .82) / .18, 2) * spec.curl;
    // Quilted: the areoles bulge, the veins are sunk.
    if (veins) lift += .65 * MM * sampleVeins(veins, veins.puff, x, y) - .25 * MM * sampleVeins(veins, veins.relief, x, y);
    const wx = worldX(x, y), wz = worldZ(x, y);
    position[i * 3] = wx; position[i * 3 + 1] = under(wx, wz) + BLADE + Math.max(0, lift); position[i * 3 + 2] = wz;
    uv[i * 2] = x; uv[i * 2 + 1] = y;
  }
  // Each ring stitched to the next by walking both round together.
  const triangles = [];
  for (let j = 0; j < counts[1]; j++) triangles.push(0, starts[1] + (j + 1) % counts[1], starts[1] + j);
  for (let k = 1; k < rings; k++) {
    const sa = starts[k], na = counts[k], sb = starts[k + 1], nb = counts[k + 1];
    for (let i = 0, j = 0; i < na || j < nb;) {
      if (j >= nb || (i < na && (i + 1) / na <= (j + 1) / nb)) { triangles.push(sa + i % na, sa + (i + 1) % na, sb + j % nb); i++; }
      else { triangles.push(sa + i % na, sb + (j + 1) % nb, sb + j % nb); j++; }
    }
  }
  const index = new Uint32Array(triangles);
  field.raise(position, index);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('uv', new BufferAttribute(uv, 2));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.setAttribute('tone', new BufferAttribute(new Float32Array(count).fill(spec.tone), 1));
  geometry.computeVertexNormals();
  geometry.name = 'Leaf';
  geometry.userData = { spec };
  return geometry;
}

export function buildLeaves(veins = null, field = createHeightField()) {
  const leaves = LEAVES.map(spec => buildLeaf(spec, field, veins));
  return { leaves, field };
}

// More leaves, fallen round the clearing, as they lie under any mulberry:
// the same leaves, half of them still green, the rest yellowing or gone
// brown (`tone` past 1, to 2), curling up at the edges as they dry, more of
// them bitten, alone or a few over one another: `ring` of them round the
// leaves the cocoons lie on, over their tips, lying out from the pile as
// they do, and in its light, `close` more out among the moss, in focus with
// it, and `count` more out over the floor (`terrain`), in drifts against the trunks' feet (`trees`, their
// radius at the foot round them `foot(tree, angle)`, forest.js) and in
// patches. Those over the leaves the cocoons lie on are laid on them, in
// their height field (`field`), as finely; the rest on a field of their own,
// 4 mm a point (`litter`), and copied into `field` where they reach it (the
// moss keeps off them, the cocoons' light is shadowed by them), coarser the
// farther out, past where the lens could show their teeth (all of them as
// fine, a hundred leaves of 30,000 vertices, would have been three
// million). (Out beyond the pile alone, as at first, they lay out of focus
// and, seen from so low, nearly edge on, and too far from the cocoons to be
// lit by them: they hardly showed.)
export function scatterLeaves(field, veins = null, { trees = [], foot = () => 0, terrain = groundHeight, seed = 61, ring = 10, close = 14, count = 60, reach = 1.1 } = {}) {
  const rnd = random(seed), extent = 2 * reach + .3;
  const litter = createHeightField({ extent, size: Math.round(extent / (4 * MM)) + 1, height: terrain });
  const on = [], laid = [], half = field.extent / 2 - 3 * MM, smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const inTrunk = (x, z) => trees.some(t => { const dx = x - t.at[0], dz = z - t.at[1], d = Math.hypot(dx, dz); return d < 2 * t.radius && d < foot(t, Math.atan2(dz, dx)) + .01; });
  // (Where it is, roughly: its stalk, its middle, its tip and either side.)
  const OUTLINE = [[0, 0], [.25, .24], [.25, -.24], [.5, .33], [.5, -.33], [.75, .22], [.75, -.22], [1.05, 0]];
  // (`spread`: how far a leaf's way may turn from outward, radians.)
  const lay = (from, to, wanted, keep, spread = Math.PI) => {
    for (let tries = 0, n = 0; n < wanted && tries < wanted * 80; tries++) {
      const a = rnd() * Math.PI * 2, r = from + (to - from) * (spread < Math.PI ? rnd() : Math.sqrt(rnd())), x = Math.cos(a) * r, z = Math.sin(a) * r;
      const drift = trees.reduce((m, t) => Math.max(m, Math.exp(-Math.max(0, Math.hypot(x - t.at[0], z - t.at[1]) - 1.5 * t.radius) / .12)), 0);
      const patch = .5 + .5 * fbm3(x / .22, 3.1, z / .22, 2, 67);
      if (rnd() > keep(patch, drift)) continue;
      const dry = rnd() < .5 ? 0 : rnd();
      const spec = { yaw: (a + rnd.range(-spread, spread)) * 180 / Math.PI, length: rnd.range(.085, .125), base: [x, z], curl: rnd.range(.3, 1.2) + 1.6 * dry, tone: dry ? 1 + dry : rnd.range(-.6, 1), bites: rnd() < .5 ? 0 : 1 + Math.floor(rnd() * 3), seed: 1000 + Math.floor(rnd() * 1e6) };
      const yaw = spec.yaw * Math.PI / 180, ax = Math.cos(yaw), az = Math.sin(yaw), L = spec.length;
      const points = OUTLINE.map(([u, v]) => [x + (ax * u - az * v) * L, z + (az * u + ax * v) * L]);
      if (points.some(([px, pz]) => inTrunk(px, pz) || Math.hypot(px, pz) < from * .6 || Math.hypot(px, pz) > reach + .12)) continue;
      // Over the leaves under the cocoons (within 16 cm), in their field
      // alone, wholly, nearly as finely; anywhere else, on the litter's.
      if (points.some(([px, pz]) => Math.hypot(px, pz) < .16)) {
        if (!points.every(([px, pz]) => Math.max(Math.abs(px), Math.abs(pz)) < half - .01)) continue;
        on.push(buildLeaf(spec, field, veins, { samples: 360, rings: 48 }));
      } else {
        const leaf = buildLeaf(spec, litter, veins, r < .36 ? { samples: 300, rings: 20, edge: 4 } : r < .6 ? { samples: 120, rings: 14, toothed: false } : { samples: 64, rings: 8, toothed: false });
        field.raise(leaf.attributes.position.array, leaf.index.array);
        laid.push(leaf);
      }
      n++;
    }
  };
  // (Round the leaves under the pile, their stalks in among those leaves'
  // tips; then out among the moss, lying out from the pile too.)
  lay(.075, .13, ring, () => 1, .45);
  lay(.13, .24, close, patch => .3 + .7 * smoothstep(.3, .6, patch), 1.2);
  lay(.3, reach, count, (patch, drift) => smoothstep(.35, .7, patch + .35 * drift));
  // (In SECTORS geometries, each the leaves whose middles lie in a slice of
  // the clearing round the pile, so that the slices out of view are not
  // drawn: all in one, the leaves behind the camera were drawn as well.)
  const SECTORS = 8, slices = Array.from({ length: SECTORS }, () => []);
  for (const leaf of [...on, ...laid]) {
    const p = leaf.attributes.position.array, n = p.length / 3;
    let x = 0, z = 0;
    for (let i = 0; i < p.length; i += 3) { x += p[i]; z += p[i + 2]; }
    slices[Math.floor(((Math.atan2(z / n, x / n) / (Math.PI * 2) + 1) % 1) * SECTORS) % SECTORS].push(leaf);
  }
  return { leaves: slices.filter(s => s.length).map(mergeLeaves), litter };
}

// Leaves in one geometry, to be drawn at once.
function mergeLeaves(geometries) {
  let vertices = 0, indices = 0;
  for (const g of geometries) { vertices += g.attributes.position.count; indices += g.index.count; }
  const position = new Float32Array(vertices * 3), normal = new Float32Array(vertices * 3), uv = new Float32Array(vertices * 2), tone = new Float32Array(vertices), index = new Uint32Array(indices);
  let v = 0, i = 0;
  for (const g of geometries) {
    position.set(g.attributes.position.array, v * 3); normal.set(g.attributes.normal.array, v * 3);
    uv.set(g.attributes.uv.array, v * 2); tone.set(g.attributes.tone.array, v);
    const from = g.index.array;
    for (let k = 0; k < from.length; k++) index[i + k] = from[k] + v;
    v += g.attributes.position.count; i += from.length;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('normal', new BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new BufferAttribute(uv, 2));
  geometry.setAttribute('tone', new BufferAttribute(tone, 1));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.name = 'Fallen leaves';
  return geometry;
}
