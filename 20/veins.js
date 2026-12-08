import { noise3, random } from './random.js';

// The veins of a mulberry leaf in its own plane (plants.js: x along the
// midrib from the stalk, 0, to the tip, 1; y across, both in leaf lengths):
// the midrib; three main veins from the base (the leaf is trinerved), the
// outer pair running back into the heart-shaped lobes; eight pairs of
// side veins off the midrib, curving tipwards into the teeth; and between
// them the tertiary veins, rungs across from one side vein to the next every
// several millimetres (and from the basal pair to the midrib and the first
// side vein); and the finest, a net of small veins closing off the
// areoles, each a few millimetres across (`NET`, a Voronoi pattern's edges).
// Rasterised here, in plain JavaScript, so that the same picture shapes the
// leaves' relief (plants.js, which displaces the blade with it) and shades
// them (materials.js).
export const SPAN = { x: [-.14, 1.08], y: [-.61, .61] };

// The leaf's half-width at x (leaf lengths), roughly: for placing the veins.
const half = x => Math.max(.04, .42 * Math.sin(Math.PI * Math.min(1, Math.max(.02, x))) * (1 - .25 * Math.max(0, x - .6)));

// The strokes: quadratic curves {a, c, b} tapering from w0 to w1.
export function veinStrokes(seed = 31) {
  const rnd = random(seed), strokes = [];
  const vein = (a, c, b, w0, w1) => strokes.push({ a, c, b, w0, w1 });
  const point = (s, t) => [(1 - t) * (1 - t) * s.a[0] + 2 * (1 - t) * t * s.c[0] + t * t * s.b[0], (1 - t) * (1 - t) * s.a[1] + 2 * (1 - t) * t * s.c[1] + t * t * s.b[1]];
  vein([0, 0], [.5, .012], [.985, 0], .011, .0012);
  for (const side of [-1, 1]) {
    // The main veins from the base.
    vein([.01, 0], [.14, side * .2], [.42, side * .36], .0068, .0012);
    vein([.005, 0], [.0, side * .22], [-.05, side * .3], .0045, .001);
    // Their outward branches, into the lower teeth.
    for (let i = 0; i < 5; i++) {
      const t = .2 + i * .15, from = point(strokes[strokes.length - 2], t);
      vein(from, [from[0] - .02, from[1] + side * .09], [from[0] - .04 + i * .02, side * half(from[0]) * .97], .0026, .0008);
    }
    // The side veins off the midrib, above where the basal pair leaves it;
    // and a branch from each out to the edge between its end and the next
    // one's below (so that none crosses another).
    let below = .43;
    for (const x of [.29, .39, .49, .58, .67, .75, .83, .9]) {
      const x0 = x + side * .012 + rnd.range(-.01, .01), reach = .2 + .1 * (1 - x);
      const end = Math.min(.99, x0 + reach), h = half(end) * .97;
      vein([x0, 0], [x0 + reach * .42, side * h * .6], [end, side * h], .0042 * (1.15 - x * .7), .0009);
      const from = point(strokes.at(-1), .55), to = (end + below) / 2;
      vein(from, [(from[0] + to) / 2 + .01, (from[1] + side * half(to)) / 2], [to, side * half(to) * .98], .0018, .0007);
      below = end;
    }
  }
  // The tertiary veins: rungs across between neighbouring side veins (the
  // mulberry's are percurrent), wavering; and from the basal pair in to the
  // midrib, below the first side vein, leaning towards the tip, then on
  // across to that vein.
  const sides = { [-1]: [], [1]: [] };
  for (const v of strokes) if (Math.abs(v.b[1]) > .2 && v.a[1] === 0 && v.a[0] > .1) sides[Math.sign(v.b[1])].push(v);
  const rung = (from, to) => vein(from, [(from[0] + to[0]) / 2 + rnd.range(-.008, .008), (from[1] + to[1]) / 2 + rnd.range(-.008, .008)], to, .0011, .0008);
  for (const side of [-1, 1]) {
    const list = sides[side].sort((p, q) => p.a[0] - q.a[0]);
    for (let i = 0; i + 1 < list.length; i++) for (let t = .14; t < .9; t += rnd.range(.11, .17))
      rung(point(list[i], t), point(list[i + 1], Math.min(.95, t * rnd.range(.9, 1.05))));
    const basal = strokes.find(v => v.a[0] === .01 && Math.sign(v.b[1]) === side), first = list[0].a[0];
    let t = .1;
    for (; t < .95; t += rnd.range(.09, .13)) {
      const from = point(basal, t), x = from[0] + .04 + Math.abs(from[1]) * .5;
      if (x > first - .03) break;
      rung(from, [x, .024 * (x / .985) * (1 - x / .985)]);
    }
    for (const start = t; t < .95; t += rnd.range(.08, .12)) rung(point(basal, t), point(list[0], .12 + (t - start) / (1 - start) * .8));
  }
  return { strokes, point };
}

// A box blur of radius r, along rows then columns, on a square of floats.
export function boxBlur(values, size, r) {
  const across = new Float32Array(size * size), out = new Float32Array(size * size), n = 2 * r + 1;
  for (let y = 0; y < size; y++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += values[y * size + Math.min(size - 1, Math.max(0, k))];
    for (let x = 0; x < size; x++) {
      across[y * size + x] = sum / n;
      sum += values[y * size + Math.min(size - 1, x + r + 1)] - values[y * size + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < size; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += across[Math.min(size - 1, Math.max(0, k)) * size + x];
    for (let y = 0; y < size; y++) {
      out[y * size + x] = sum / n;
      sum += across[Math.min(size - 1, y + r + 1) * size + x] - across[Math.max(0, y - r) * size + x];
    }
  }
  return out;
}

// The finest veins: the edges of the cells about points on a jittered grid
// NET apart (leaf lengths), as thick as NET_WIDTH.
const NET = .03, NET_WIDTH = .0007;
// The blade's bulge between the drawn veins: each cell of the blade between
// them grown more than they let it, so that it bulges as a membrane under
// pressure does (its height h, held at 0 along the veins, solves ∇²h = −1),
// rounded all over, the bigger cells higher. Before this the bulge rose
// with the distance from the nearest vein and was flat past a couple of
// millimetres: plateaus, their edges creased where the slopes from two veins
// met (the blade looked like a crocodile's skin).
// Solved on grids of SOLVE[k] pixels a side, coarse to fine, each starting
// from the last's answer, by successive over-relaxation, ITERATIONS[k] times.
const SOLVE = [1 / 8, 1 / 4, 1 / 2], ITERATIONS = [300, 120, 60];
function inflate(held, size) {
  let h = null, last = 0;
  for (let level = 0; level < SOLVE.length; level++) {
    const n = Math.round(size * SOLVE[level]), f = size / n, fixed = new Uint8Array(n * n), next = new Float32Array(n * n);
    // Held where any of its pixels is on a vein, and all round the edge.
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (held[y * size + x]) fixed[Math.floor(y / f) * n + Math.floor(x / f)] = 1;
    for (let k = 0; k < n; k++) fixed[k] = fixed[(n - 1) * n + k] = fixed[k * n] = fixed[k * n + n - 1] = 1;
    // From the coarser answer (nearest), where not held.
    if (h) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixed[y * n + x]) next[y * n + x] = h[Math.floor(y * last / n) * last + Math.floor(x * last / n)];
    // (h in squared pixels of the full size, whatever the grid.)
    const source = f * f, omega = 1.85;
    for (let it = 0; it < ITERATIONS[level]; it++) for (let colour = 0; colour < 2; colour++) for (let y = 1; y < n - 1; y++) {
      for (let x = 1 + ((y + colour) & 1); x < n - 1; x += 2) {
        const i = y * n + x;
        if (fixed[i]) continue;
        next[i] += omega * ((next[i - 1] + next[i + 1] + next[i - n] + next[i + n] + source) / 4 - next[i]);
      }
    }
    h = next; last = n;
  }
  // Up to full size, bilinearly.
  const out = new Float32Array(size * size), f = last / size;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fx = Math.min(last - 1.001, Math.max(0, (x + .5) * f - .5)), fy = Math.min(last - 1.001, Math.max(0, (y + .5) * f - .5));
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, k = j * last + i;
    out[y * size + x] = h[k] * (1 - u) * (1 - v) + h[k + 1] * u * (1 - v) + h[k + last] * (1 - u) * v + h[k + last + 1] * u * v;
  }
  return out;
}

// The veins on a square of `size` pixels over SPAN:
//   sharp   the veins themselves, antialiased (0 to 1);
//   relief  the same softened over a tenth of a millimetre or so: the veins'
//           own rounded section;
//   puff    the blade between the veins, bulging (bullate, as an old
//           mulberry leaf's is): 0 at the drawn veins, rounded between,
//           the bigger cells higher, under 1.
export function rasterVeins(size = 1024, seed = 31) {
  const { strokes, point } = veinStrokes(seed);
  const sx = size / (SPAN.x[1] - SPAN.x[0]), sy = size / (SPAN.y[1] - SPAN.y[0]);
  const X = x => (x - SPAN.x[0]) * sx, Y = y => (y - SPAN.y[0]) * sy;
  const sharp = new Float32Array(size * size);
  // Which pixels are on a drawn vein; and how far across its areole of the
  // net each is.
  const held = new Uint8Array(size * size), awayNet = new Float32Array(size * size);
  const reach = 2;
  for (const s of strokes) for (let k = 0; k < 12; k++) {
    const p = point(s, k / 12), q = point(s, (k + 1) / 12);
    const ax = X(p[0]), ay = Y(p[1]), bx = X(q[0]), by = Y(q[1]);
    const radius = Math.max(.35, (s.w0 + (s.w1 - s.w0) * (k + .5) / 12) * sx * .5);
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - reach)), x1 = Math.min(size - 1, Math.ceil(Math.max(ax, bx) + reach));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - reach)), y1 = Math.min(size - 1, Math.ceil(Math.max(ay, by) + reach));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + .5 - ax, py = y + .5 - ay, t = Math.min(1, Math.max(0, (px * dx + py * dy) / l2));
      const d = Math.hypot(px - dx * t, py - dy * t), cover = Math.min(1, Math.max(0, radius + .5 - d));
      const i = y * size + x;
      if (cover > sharp[i]) sharp[i] = cover;
      if (d <= radius) held[i] = 1;
    }
  }
  // The net: each pixel's distance to the nearest edge between its nearest
  // point and the others round it.
  const rnd = random(seed + 1), cols = Math.ceil((SPAN.x[1] - SPAN.x[0]) / NET) + 2, rows = Math.ceil((SPAN.y[1] - SPAN.y[0]) / NET) + 2;
  const sites = new Float32Array(cols * rows * 2);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    sites[(j * cols + i) * 2] = SPAN.x[0] + (i + .5 + rnd.range(-.42, .42)) * NET;
    sites[(j * cols + i) * 2 + 1] = SPAN.y[0] + (j + .5 + rnd.range(-.42, .42)) * NET;
  }
  const near = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const px = SPAN.x[0] + (x + .5) / sx, py = SPAN.y[0] + (y + .5) / sy;
    const ci = Math.floor((px - SPAN.x[0]) / NET), cj = Math.floor((py - SPAN.y[0]) / NET);
    near.length = 0;
    let best = -1, bestD = Infinity;
    for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) {
      if (i < 0 || j < 0 || i >= cols || j >= rows) continue;
      const k = (j * cols + i) * 2, d = (sites[k] - px) ** 2 + (sites[k + 1] - py) ** 2;
      near.push(k);
      if (d < bestD) { bestD = d; best = k; }
    }
    let edge = Infinity;
    const ax = sites[best], ay = sites[best + 1];
    for (const k of near) {
      if (k === best) continue;
      const ex = sites[k] - ax, ey = sites[k + 1] - ay, l = Math.hypot(ex, ey);
      edge = Math.min(edge, ((px - (ax + sites[k]) / 2) * -ex + (py - (ay + sites[k + 1]) / 2) * -ey) / l);
    }
    // (The net's veins fainter than the drawn ones.)
    const i = y * size + x, cover = .55 * Math.min(1, Math.max(0, NET_WIDTH / 2 * sx + .5 - edge * sx));
    if (cover > sharp[i]) sharp[i] = cover;
    // How far across its areole, from its middle (0) to its edge (1).
    const inside = Math.max(0, edge - NET_WIDTH / 2), centre = Math.sqrt(bestD);
    awayNet[i] = centre / (centre + inside + 1e-9);
  }
  const relief = boxBlur(boxBlur(sharp, size, 1), size, 1);
  const smooth = x => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
  // Off the leaf (outside its outline, roughly), held too: the cells at the
  // margin bulge no more than the others.
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const px = SPAN.x[0] + (x + .5) / sx, py = SPAN.y[0] + (y + .5) / sy;
    if (px < 0 || px > 1 || Math.abs(py) > half(px) * 1.1) held[y * size + x] = 1;
  }
  const h = inflate(held, size);
  // As high as it is wide, more or less (the square root): scaled to the
  // tallest cells' (the 95th centile), and leaning off softly towards 1.
  const sample = [];
  for (let i = 0; i < size * size; i += 7) if (h[i] > 0) sample.push(h[i]);
  sample.sort((a, b) => a - b);
  const top = sample[Math.floor(sample.length * .95)] || 1;
  let puff = new Float32Array(size * size);
  // (Some bulging more than others; each areole of the net barely domed
  // over again.)
  const swell = (x, y) => .7 + .3 * noise3(x * 31, y * 31, 2.7, seed) + .15 * noise3(x * 90, y * 90, 5.1, seed);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x;
    const p = Math.sqrt(h[i] / top) * 1.15;
    puff[i] = p / (1 + p ** 4) ** .25 * (.9 + .1 * (1 - awayNet[i] ** 2)) * swell(SPAN.x[0] + (x + .5) / sx, SPAN.y[0] + (y + .5) / sy);
  }
  puff = boxBlur(boxBlur(puff, size, 1), size, 1);
  return { size, sharp, relief, puff, ...fineDetail(size, sx, sy, seed), span: SPAN };
}

// Finer than the raster's veins, for the shading only (materials.js):
//   net     the finest veins, round areoles a millimetre or two across
//           (FINE apart, wavering), here and there (0 to 1);
//   mottle  the blade's colour, blotched (0 to 1).
const FINE = 1 / 64;
function fineDetail(size, sx, sy, seed) {
  const rnd = random(seed + 2), cols = Math.ceil((SPAN.x[1] - SPAN.x[0]) / FINE) + 2, rows = Math.ceil((SPAN.y[1] - SPAN.y[0]) / FINE) + 2;
  const sites = new Float32Array(cols * rows * 2);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    sites[(j * cols + i) * 2] = (i + .5 + rnd.range(-.45, .45)) * FINE;
    sites[(j * cols + i) * 2 + 1] = (j + .5 + rnd.range(-.45, .45)) * FINE;
  }
  // The smoother noises on coarser grids, looked up bilinearly.
  const grid = (n, f) => {
    const g = new Float32Array((n + 1) * (n + 1));
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) g[j * (n + 1) + i] = f(SPAN.x[0] + i / n * (SPAN.x[1] - SPAN.x[0]), SPAN.y[0] + j / n * (SPAN.y[1] - SPAN.y[0]));
    return (x, y) => {
      const fx = x / size * n, fy = y / size * n, i = Math.min(n - 1, Math.floor(fx)), j = Math.min(n - 1, Math.floor(fy)), u = fx - i, v = fy - j, k = j * (n + 1) + i;
      return g[k] * (1 - u) * (1 - v) + g[k + 1] * u * (1 - v) + g[k + n + 1] * (1 - u) * v + g[k + n + 2] * u * v;
    };
  };
  const warpX = grid(160, (x, y) => noise3(x * 23, y * 23, 1.5, seed) * .35 * FINE), warpY = grid(160, (x, y) => noise3(x * 23, y * 23, 8.5, seed) * .35 * FINE);
  const here = grid(640, (x, y) => noise3(x * 140, y * 140, 3.3, seed));
  const blotch = grid(256, (x, y) => noise3(x * 9, y * 9, 4.4, seed) * .65 + noise3(x * 31, y * 31, 6.6, seed) * .35);
  const net = new Float32Array(size * size), mottle = new Float32Array(size * size);
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, cx = x + .5, cy = y + .5;
    // (Measured from the span's corner, wavering by a third of a cell.)
    const qx = cx / sx + warpX(cx, cy), qy = cy / sy + warpY(cx, cy);
    const ci = Math.floor(qx / FINE), cj = Math.floor(qy / FINE);
    let d1 = Infinity, d2 = Infinity;
    for (let j = cj - 1; j <= cj + 1; j++) for (let k = ci - 1; k <= ci + 1; k++) {
      if (k < 0 || j < 0 || k >= cols || j >= rows) continue;
      const o = (j * cols + k) * 2, dx = sites[o] - qx, dy = sites[o + 1] - qy, d = dx * dx + dy * dy;
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    net[i] = smooth(.12, .02, (Math.sqrt(d2) - Math.sqrt(d1)) / FINE) * smooth(-.3, .3, here(cx, cy));
    mottle[i] = Math.min(1, Math.max(0, .5 + .5 * blotch(cx, cy)));
  }
  return { net, mottle };
}

// Bilinear lookup in a raster (one of rasterVeins' arrays) at leaf-plane (x, y).
export function sampleVeins(raster, values, x, y) {
  const { size, span } = raster;
  const fx = (x - span.x[0]) / (span.x[1] - span.x[0]) * size - .5, fy = (y - span.y[0]) / (span.y[1] - span.y[0]) * size - .5;
  const i = Math.max(0, Math.min(size - 2, Math.floor(fx))), j = Math.max(0, Math.min(size - 2, Math.floor(fy)));
  const u = Math.min(1, Math.max(0, fx - i)), v = Math.min(1, Math.max(0, fy - j)), k = j * size + i;
  return values[k] * (1 - u) * (1 - v) + values[k + 1] * u * (1 - v) + values[k + size] * (1 - u) * v + values[k + size + 1] * u * v;
}
