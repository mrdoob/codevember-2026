import { BufferGeometry, Float32BufferAttribute, Uint32BufferAttribute } from 'three';

// An M16 × 2 hex bolt and a hex nut, to the ISO standards' proportions
// (ISO 4017; the nut DIN 934), modelled in millimetres and
// built in metres. The bolt's axis is +Y, its head's end at y = 0.
//
// Threads are ISO metric (ISO 68-1): flanks at 60°, the bolt's crest flat a
// sixteenth of the pitch either side of its middle, its root at d3 = d −
// 1.2269 p and rounded (radius 0.144 p, as rolled threads are), its crest
// rounded a little too; the nut's thread the bolt's own, cleared by 0.05 mm
// and cut off at its minor diameter D1 = d − 1.0825 p. Each is swept as a
// helical grid: every row of vertices is a helix of the thread itself, a
// fixed point of its profile, so the flanks, crests and roots are exact at
// any angle (a grid of rings would saw them).
//
// Both threads are right-handed and in phase: a point of the profile at
// phase u lies at height p (α / 2π + u) at angle α (three's rotation about
// +Y, counter-clockwise seen from above). So a nut whose bottom face is at
// height y over the bolt's floor fits it when y = p (θnut − θbolt) / 2π, to
// a whole number of pitches (screw.js).
export const MM = .001;
export const SPEC = {
  d: 16, p: 2,
  // The head: across flats, its corners rounded; height; the bearing
  // face's diameter and height; the fillet under it.
  s: 24, corner: .8, k: 10, dw: 22.5, c: .4, fillet: .6,
  // From the bearing face to the end, the threads running out by the head
  // (within the nut's countersink, as it comes down on the bearing face),
  // the end chamfered at 45°.
  length: 55,
  // The nut: height; its faces' turned diameter; the countersinks (120°).
  nut: { m: 13, dw: 22.5, cs: 17.4 },
  // Radial clearance between the threads.
  gap: .05
};

const TAU = Math.PI * 2;
const tan30 = Math.tan(Math.PI / 6), tan60 = Math.sqrt(3);

// Surface kinds, an attribute the finishes read (finishes.js).
export const SURFACE = { FACE: 0, FLAT: 1, CONE: 2, THREAD: 3, TAPPED: 4, END: 7, SHANK: 8, MARK: 9 };

// ---- The thread's profile ----

// A periodic height function sampled N times over a pitch, rounded with a
// disc: dilation lifts it by the disc, erosion lowers it.
function morph(f, rho, dx, sign) {
  const n = f.length, w = Math.ceil(rho / dx), out = new Float64Array(n);
  const lift = new Float64Array(2 * w + 1);
  for (let t = -w; t <= w; t++) { const x = t * dx; lift[t + w] = x * x <= rho * rho ? Math.sqrt(rho * rho - x * x) : -Infinity; }
  for (let i = 0; i < n; i++) {
    let best = sign > 0 ? -Infinity : Infinity;
    for (let t = -w; t <= w; t++) {
      const l = lift[t + w];
      if (l === -Infinity) continue;
      const v = f[((i - t) % n + n) % n] + sign * l;
      if (sign > 0 ? v > best : v < best) best = v;
    }
    out[i] = best;
  }
  return out;
}
// Rounds the convex corners of the material under f by `crest`, the concave
// ones by `root`.
function rounded(f, crest, root, dx) {
  let g = f;
  if (crest > 0) g = morph(morph(g, crest, dx, -1), crest, dx, 1);
  if (root > 0) g = morph(morph(g, root, dx, 1), root, dx, -1);
  return g;
}

// The profiles over one pitch, from the bolt's crest (u = 0) round to the
// next: the bolt's radius at phase u, and the nut's.
export function threadProfiles({ d, p, gap } = SPEC, N = 2048) {
  const R = d / 2, H = p * Math.sqrt(3) / 2, rootR = R - .61343 * p, minorR = R - 5 * H / 8;
  const dx = p / N, bolt = new Float64Array(N), nut = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const u = i / N, t = Math.min(u, 1 - u) * p;
    const sharp = R - Math.max(0, t - p / 16) * tan60;
    bolt[i] = Math.max(sharp, rootR);
    // The nut, as the material over it (negated, to round it the same way).
    nut[i] = -Math.max(sharp + gap, minorR + gap);
  }
  const b = rounded(bolt, .06 * p, .144 * p, dx);
  const n = rounded(nut, .04 * p, .1 * p, dx).map(v => -v);
  return { bolt: b, nut: n, R, rootR, minorR, N };
}

// The threads' distance fields, for the reflections' occlusion: for each of
// U phases and V radii (from 4 to 11 mm), the distance (mm) to the profile
// as a curve of radius over height (a pitch a phase, the helix's lead left
// out), less than 0 in the metal; the bolt's rows, then the nut's. From
// every sixteenth point of the profile (within 7 µm of the whole profile's),
// searched out either side only as far as the nearest found so far: 2 ms.
export function threadField(prof, p, U = 64, V = 112, from = 4, to = 11, step = 16) {
  const data = new Float32Array(U * V * 2), K = prof.N / step, dy = p / K;
  for (const [row, R, metalInside] of [[0, prof.bolt, true], [1, prof.nut, false]]) {
    const r = new Float64Array(K);
    for (let i = 0; i < K; i++) r[i] = R[i * step];
    for (let j = 0; j < U; j++) {
      const x = (j + .5) / U * K, i0 = Math.floor(x), f = x - i0;
      const own = r[i0 % K] + (r[(i0 + 1) % K] - r[i0 % K]) * f;
      for (let v = 0; v < V; v++) {
        const rho = from + (to - from) * v / (V - 1);
        let best = Infinity;
        for (let o = 0; o <= K / 2; o++) {
          const below = (o + f) * dy, above = (o + 1 - f) * dy;
          if (Math.min(below, above) ** 2 >= best) break;
          const a = rho - r[(i0 - o + K) % K], b = rho - r[(i0 + 1 + o) % K];
          best = Math.min(best, a * a + below * below, b * b + above * above);
        }
        data[(row * V + v) * U + j] = (metalInside ? rho < own : rho > own) ? -Math.sqrt(best) : Math.sqrt(best);
      }
    }
  }
  return { data, U, V, from, to };
}

// Rows of a helical grid: points of the profile spread by its length and by
// how much it turns (more of them round the crests and roots), as phases u
// and radii r.
function profileRows(profile, p, count) {
  const N = profile.length, dx = p / N;
  const weights = new Float64Array(N + 1);
  let total = 0;
  const angle = i => Math.atan2(profile[(i + 1) % N] - profile[i % N], dx);
  for (let i = 0; i < N; i++) {
    const ds = Math.hypot(dx, profile[(i + 1) % N] - profile[i]);
    const turn = Math.abs(angle(i + 1) - angle(i));
    total += ds + .5 * turn;
    weights[i + 1] = total;
  }
  const rows = [];
  for (let k = 0; k < count; k++) {
    const target = total * k / count;
    let lo = 0, hi = N;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (weights[mid] <= target) lo = mid; else hi = mid; }
    const f = (target - weights[lo]) / Math.max(1e-12, weights[lo + 1] - weights[lo]);
    const u = (lo + f) / N;
    rows.push({ u, r: sample(profile, u) });
  }
  return rows;
}
export function sample(profile, u) {
  const N = profile.length, x = ((u % 1) + 1) % 1 * N, i = Math.floor(x), f = x - i;
  return profile[i % N] * (1 - f) + profile[(i + 1) % N] * f;
}

// ---- Geometry assembly ----

class Builder {
  constructor() { this.position = []; this.normal = []; this.tangent = []; this.surface = []; this.index = []; }
  get count() { return this.position.length / 3; }
  vertex(x, y, z, nx, ny, nz, tx, ty, tz, kind) {
    this.position.push(x * MM, y * MM, z * MM);
    this.normal.push(nx, ny, nz);
    this.tangent.push(tx, ty, tz, 1);
    this.surface.push(kind);
    return this.count - 1;
  }
  geometry({ normals = true } = {}) {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.normal, 3));
    g.setAttribute('tangent', new Float32BufferAttribute(this.tangent, 4));
    g.setAttribute('surface', new Float32BufferAttribute(this.surface, 1));
    g.setIndex(new Uint32BufferAttribute(this.index, 1));
    if (!normals) g.computeVertexNormals();
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

// A helical grid of `rows` (phases and radii) about +Y, C columns a turn,
// covering heights from `from` to `to` (mm); `shape(r, y, u)` returns the
// vertex's radius and height ({ r, y, kind }) where the part's ends and
// chamfers cut it. Its normals are worked out from the mesh (smooth across
// the rows, which follow the profile); they face out, or in (`inward`).
function helicalGrid(b, rows, { p, C, from, to, shape, inward = false }) {
  const K = rows.length;
  const j0 = Math.floor((from / p - 1) * C) - 1, j1 = Math.ceil(to / p * C) + 1, J = j1 - j0 + 1;
  const start = b.count;
  for (let j = j0; j <= j1; j++) {
    const a = TAU * j / C, ca = Math.cos(a), sa = Math.sin(a);
    for (let k = 0; k < K; k++) {
      const row = rows[k], y = p * (j / C + row.u);
      const v = shape(row.r, y, row.u);
      b.vertex(v.r * ca, v.y, -v.r * sa, 0, 1, 0, -sa, 0, -ca, v.kind);
    }
  }
  const at = (j, k) => start + j * K + k;
  const quad = (a, bb, c, d) => inward ? b.index.push(a, d, bb, bb, d, c) : b.index.push(a, bb, d, bb, c, d);
  for (let j = 0; j < J - 1; j++) {
    for (let k = 0; k < K - 1; k++) quad(at(j, k), at(j + 1, k), at(j + 1, k + 1), at(j, k + 1));
    // The last row meets the first a turn on.
    if (j + 1 + C < J) quad(at(j, K - 1), at(j + 1, K - 1), at(j + 1 + C, 0), at(j + C, 0));
  }
  return { start, end: b.count };
}

// Smooth normals over a range of vertices from their triangles (the helical
// grids), leaving the rest (flat, analytic) as they are.
function smoothNormals(b, ranges) {
  const n = new Float64Array(b.count * 3);
  const P = b.position, I = b.index;
  const inRange = v => ranges.some(r => v >= r.start && v < r.end);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t], c = I[t + 1], d = I[t + 2];
    if (!inRange(a)) continue;
    const ux = P[c * 3] - P[a * 3], uy = P[c * 3 + 1] - P[a * 3 + 1], uz = P[c * 3 + 2] - P[a * 3 + 2];
    const vx = P[d * 3] - P[a * 3], vy = P[d * 3 + 1] - P[a * 3 + 1], vz = P[d * 3 + 2] - P[a * 3 + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const v of [a, c, d]) { n[v * 3] += nx; n[v * 3 + 1] += ny; n[v * 3 + 2] += nz; }
  }
  for (const r of ranges) for (let v = r.start; v < r.end; v++) {
    const l = Math.hypot(n[v * 3], n[v * 3 + 1], n[v * 3 + 2]);
    if (l > 0) { b.normal[v * 3] = n[v * 3] / l; b.normal[v * 3 + 1] = n[v * 3 + 1] / l; b.normal[v * 3 + 2] = n[v * 3 + 2] / l; }
    else {
      // (Collapsed onto an edge: the way the part's end faces.)
      const y = b.position[v * 3 + 1];
      b.normal[v * 3] = 0; b.normal[v * 3 + 1] = y > 0 ? 1 : -1; b.normal[v * 3 + 2] = 0;
    }
  }
}

// The hexagon's outline, across flats s, its corners rounded by `corner`:
// columns along it, each a point, its outward normal, and its distance out.
function hexOutline(s, corner, perFlat = 40, perCorner = 8) {
  const columns = [], inner = (s / 2 - corner) / Math.cos(Math.PI / 6);
  for (let i = 0; i < 6; i++) {
    // The flat facing angle i·60° (in three's rotation about +Y), from the
    // corner before to the corner after.
    const a = i * Math.PI / 3;
    const ca = (aa, r) => ({ x: r * Math.cos(aa), z: -r * Math.sin(aa) });
    const c0 = ca(a - Math.PI / 6, inner), c1 = ca(a + Math.PI / 6, inner);
    const nx = Math.cos(a), nz = -Math.sin(a);
    for (let j = 0; j < perFlat; j++) {
      const f = j / perFlat;
      columns.push({ x: c0.x + (c1.x - c0.x) * f + nx * corner, z: c0.z + (c1.z - c0.z) * f + nz * corner, nx, nz, flat: true });
    }
    for (let j = 0; j < perCorner; j++) {
      // Round the corner between this flat and the next: normals from a to a + 60°.
      const aa = a + (j / perCorner) * Math.PI / 3;
      const nnx = Math.cos(aa), nnz = -Math.sin(aa);
      columns.push({ x: c1.x + nnx * corner, z: c1.z + nnz * corner, nx: nnx, nz: nnz, flat: false });
    }
  }
  for (const col of columns) { col.r = Math.hypot(col.x, col.z); col.dx = col.x / col.r; col.dz = col.z / col.r; }
  return columns;
}

// A strip between two curves round the outline, A to B, each column's ends
// given by `a(col)` and `b(col)` as [x, y, z], with normals `na`, `nb` and
// tangents `ta`. The winding faces out when going along the profile up and
// round (see the notes in the README).
function strip(b, columns, { a, b: bEnd, na, nb = na, ta, kind }) {
  const start = b.count, n = columns.length;
  for (let i = 0; i <= n; i++) {
    const col = columns[i % n];
    const A = a(col), B = bEnd(col), NA = na(col), NB = nb(col), T = ta(col);
    b.vertex(A[0], A[1], A[2], NA[0], NA[1], NA[2], T[0], T[1], T[2], kind);
    b.vertex(B[0], B[1], B[2], NB[0], NB[1], NB[2], T[0], T[1], T[2], kind);
  }
  for (let i = 0; i < n; i++) {
    const a0 = start + i * 2, b0 = a0 + 1, a1 = a0 + 2, b1 = a0 + 3;
    b.index.push(a0, a1, b0, a1, b1, b0);
  }
}
const circumferential = col => [col.dz, 0, -col.dx];
const up = [0, 1, 0];


// ---- Rounded edges, marks and knocks ----

// A seeded random sequence (mulberry32), for the knocks.
export function random(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A profile in a column's radial plane: corners [ρ, y, radius] joined by
// straight segments (each { kind, tangent: 'round' | 'up', n } intervals),
// every corner rounded by its radius (no corner is sharp: each edge of a
// forged or turned part catches the light along a fillet of a few tenths of
// a millimetre), in `arc` intervals. The same number of points whatever the
// column, so the columns make one grid.
export function roundedProfile(corners, segments, arc = 4) {
  const out = [], P = corners;
  const turns = P.map((c, i) => {
    if (i === 0 || i === P.length - 1 || !c[2]) return null;
    const ax = c[0] - P[i - 1][0], ay = c[1] - P[i - 1][1], bx = P[i + 1][0] - c[0], by = P[i + 1][1] - c[1];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    const a = [ax / la, ay / la], b = [bx / lb, by / lb];
    const theta = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1])));
    if (theta < 1e-4) return null;
    const delta = Math.min(c[2] * Math.tan(theta / 2), .45 * la, .45 * lb), r = delta / Math.tan(theta / 2);
    const left = a[0] * b[1] - a[1] * b[0] > 0 ? 1 : -1;
    const t1 = [c[0] - a[0] * delta, c[1] - a[1] * delta], t2 = [c[0] + b[0] * delta, c[1] + b[1] * delta];
    const center = [t1[0] - a[1] * r * left, t1[1] + a[0] * r * left];
    return { t1, t2, center, r, a0: Math.atan2(t1[1] - center[1], t1[0] - center[0]), sweep: theta * left };
  });
  const start = i => turns[i] ? turns[i].t2 : P[i], end = i => turns[i] ? turns[i].t1 : P[i];
  for (let i = 0; i < P.length - 1; i++) {
    const seg = segments[i], A = start(i), B = end(i + 1);
    for (let j = 0; j < seg.n; j++) { const f = j / seg.n; out.push({ rho: A[0] + (B[0] - A[0]) * f, y: A[1] + (B[1] - A[1]) * f, kind: seg.kind, tangent: seg.tangent }); }
    const t = turns[i + 1];
    if (t) for (let j = 0; j < arc; j++) {
      const f = j / arc, a = t.a0 + t.sweep * f, seg2 = f < .5 ? seg : segments[i + 1];
      out.push({ rho: t.center[0] + t.r * Math.cos(a), y: t.center[1] + t.r * Math.sin(a), kind: seg2.kind, tangent: seg2.tangent });
    } else if (i + 1 < P.length - 1) {
      // (A corner left sharp: its point once for each side.)
      out.push({ rho: B[0], y: B[1], kind: seg.kind, tangent: seg.tangent });
    }
  }
  const last = P[P.length - 1], seg = segments[segments.length - 1];
  out.push({ rho: last[0], y: last[1], kind: seg.kind, tangent: seg.tangent });
  return out;
}

// The columns' profiles swept round the outline as one grid, its normals
// from the mesh. `profile(col)` gives each column's points (as
// roundedProfile); `knock(x, y, z, col)` may move a point (mm) before the
// normals are found. Returns the grid's range and its first ring.
function sweep(b, columns, profile, knock = null) {
  const start = b.count, n = columns.length;
  let K = 0;
  for (let i = 0; i <= n; i++) {
    const col = columns[i % n], points = profile(col);
    K = points.length;
    for (const q of points) {
      let x = col.dx * q.rho, y = q.y, z = col.dz * q.rho;
      if (knock) [x, y, z] = knock(x, y, z, col);
      const T = q.tangent === 'up' ? up : circumferential(col);
      b.vertex(x, y, z, 0, 1, 0, T[0], T[1], T[2], q.kind);
    }
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < K - 1; j++) {
    const a0 = start + i * K + j, a1 = a0 + K;
    b.index.push(a0, a1, a0 + 1, a1, a1 + 1, a0 + 1);
  }
  const range = { start, end: b.count };
  smoothNormals(b, [range]);
  const ring = [];
  for (let i = 0; i < n; i++) ring.push(start + i * K);
  return { range, ring, K };
}

// Two rings of vertices round +Y on one plane joined by triangles, sorted by
// angle and zipped (the disc of the head's end to the swept sides).
function zip(b, ringA, ringB, faceDown) {
  const angle = v => { const x = b.position[v * 3], z = b.position[v * 3 + 2]; const a = Math.atan2(-z, x); return a < 0 ? a + TAU : a; };
  const sort = ring => ring.map(v => ({ v, a: angle(v) })).sort((p, q) => p.a - q.a);
  const A = sort(ringA), B = sort(ringB);
  const at = (R, i) => i < R.length ? R[i] : { v: R[i - R.length].v, a: R[i - R.length].a + TAU };
  let i = 0, j = 0;
  const tri = (p, q, r) => faceDown ? b.index.push(p, r, q) : b.index.push(p, q, r);
  while (i < A.length || j < B.length) {
    if (j >= B.length || (i < A.length && at(A, i + 1).a < at(B, j + 1).a)) { tri(at(A, i).v, at(A, i + 1).v, at(B, j).v); i++; }
    else { tri(at(A, i).v, at(B, j + 1).v, at(B, j).v); j++; }
  }
}

// Knocks: nicks pressed into a part, each round a centre (mm), `r` across
// and `long` times that along its direction `t` (as an edge it struck
// leaves), `depth` deep, pushing in towards the axis.
function knocker(dents) {
  return (x, y, z) => {
    let dx = 0, dz = 0;
    const rho = Math.hypot(x, z) || 1;
    for (const d of dents) {
      const ex = x - d.c[0], ey = y - d.c[1], ez = z - d.c[2], t = d.t ?? [0, 1, 0], along = ex * t[0] + ey * t[1] + ez * t[2];
      const q = Math.sqrt(Math.max(0, ex * ex + ey * ey + ez * ez - along * along) + (along / (d.long ?? 1)) ** 2) / d.r;
      if (q >= 1) continue;
      const f = (1 - q * q) ** 2 * d.depth;
      dx -= x / rho * f; dz -= z / rho * f;
    }
    return [x + dx, y, z + dz];
  };
}
function knocks(rand, count, place) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const d = place(rand), a = rand() * TAU, b = Math.acos(2 * rand() - 1);
    out.push({ t: [Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)], long: 1.5 + rand() * 2.5, ...d });
  }
  return out;
}

// ---- The marking on the head: the strength class and the maker's mark,
// raised, as the heading die forges them ----

// A stroke font, in a box 4 wide and 6 tall: each glyph a few polylines.
const arc = (cx, cy, rx, ry, a0, a1, n = 18) => Array.from({ length: n + 1 }, (_, i) => { const a = (a0 + (a1 - a0) * i / n) * Math.PI / 180; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; });
const GLYPHS = {
  '0': { w: 4, lines: [arc(2, 3, 1.9, 2.9, 0, 360, 36)] },
  '1': { w: 3, lines: [[[.4, 4.9], [1.9, 6], [1.9, 0]]] },
  '2': { w: 4, lines: [[...arc(2, 4.15, 1.85, 1.85, 165, -35), [.15, 0], [4, 0]]] },
  '4': { w: 4, lines: [[[3, 0], [3, 6], [0, 1.7], [4, 1.7]]] },
  '5': { w: 4, lines: [[[3.7, 6], [.6, 6], [.35, 3.4], ...arc(2, 1.95, 1.95, 1.95, 128, -150)]] },
  '7': { w: 4, lines: [[[0, 6], [4, 6], [1.3, 0]]] },
  '8': { w: 4, lines: [arc(2, 4.5, 1.55, 1.45, 0, 360, 30), arc(2, 1.6, 1.85, 1.6, 0, 360, 30)] },
  '9': { w: 4, lines: [arc(2, 4, 1.85, 1.95, 0, 360, 30), [[3.85, 4], [3.85, 2.2], ...arc(2, 2.2, 1.85, 2.1, 0, -135)]] },
  '.': { w: 1.3, lines: [arc(.65, .5, .2, .2, 0, 360, 12)] },
  '-': { w: 3, lines: [[[.3, 3], [2.7, 3]]] },
  'A': { w: 4, lines: [[[0, 0], [2, 6], [4, 0]], [[.75, 2.1], [3.25, 2.1]]] },
  'C': { w: 4, lines: [arc(2.2, 3, 2.1, 2.9, 45, 315)] },
  'G': { w: 4, lines: [[...arc(2.2, 3, 2.1, 2.9, 45, 335), [4.1, 2.8], [2.6, 2.8]]] },
  'R': { w: 4, lines: [[[0, 0], [0, 6], [2.3, 6], ...arc(2.3, 4.5, 1.6, 1.5, 90, -90), [0, 3]], [[2, 3], [4, 0]]] },
  'V': { w: 4, lines: [[[0, 6], [2, 0], [4, 6]]] }
};
// The marking's strokes, as segments [x0, z0, x1, z1] (mm) on the head's end
// (read from outside it: x to the right, z up), its lines centred one over
// the other, letters `height` tall.
export function markingStrokes(lines, height = 3.6) {
  const unit = height / 6, gap = 1.5, segments = [];
  const rows = lines.filter(Boolean);
  rows.forEach((text, row) => {
    const glyphs = [...text].map(ch => GLYPHS[ch]).filter(Boolean);
    const width = glyphs.reduce((w, g) => w + g.w, 0) + gap * (glyphs.length - 1);
    let x = -width / 2;
    const z0 = rows.length === 1 ? -3 : row === 0 ? 1.2 : -7.2;
    for (const g of glyphs) {
      for (const line of g.lines) for (let i = 0; i < line.length - 1; i++) {
        segments.push([(x + line[i][0]) * unit, (z0 + line[i][1]) * unit, (x + line[i + 1][0]) * unit, (z0 + line[i + 1][1]) * unit]);
      }
      x += g.w + gap;
    }
  });
  return segments;
}
// How high the marking stands at (x, z): strokes `half` wide either side,
// raised `height`, their edges rounded over `edge` (top and foot alike).
function markingHeight({ half = .26, edge = .1, height = .2 } = {}) {
  const reach = half + edge;
  return (segments, x, z) => {
    let best = Infinity;
    for (const [x0, z0, x1, z1] of segments) {
      const ux = x1 - x0, uz = z1 - z0, l2 = ux * ux + uz * uz;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - x0) * ux + (z - z0) * uz) / l2)) : 0;
      const d = Math.hypot(x - x0 - ux * t, z - z0 - uz * t);
      if (d < best) best = d;
    }
    if (best >= reach) return 0;
    const f = Math.min(1, (reach - best) / (2 * edge));
    return height * f * f * (3 - 2 * f);
  };
}
// The head's end: a disc of radius `R` on y = 0 facing down, the marking
// raised on it. A square grid mapped onto the disc (Shirley's concentric
// map), each cell near a stroke cut into finer ones (their edges stay
// straight on the flat face round them, so nothing cracks). Returns its
// rim's vertices.
function markedDisc(b, R, segments, { cells = 96, fine = 5 } = {}) {
  const height = markingHeight();
  const map = (u, v) => {
    const a = 2 * u - 1, c = 2 * v - 1;
    if (a === 0 && c === 0) return [0, 0];
    let r, phi;
    if (Math.abs(a) > Math.abs(c)) { r = a; phi = Math.PI / 4 * (c / a); } else { r = c; phi = Math.PI / 2 - Math.PI / 4 * (a / c); }
    return [R * r * Math.cos(phi), R * r * Math.sin(phi)];
  };
  // The strokes near a cell: within their reach and the cell's width.
  const reach = .36 + 2.2 * R / cells;
  const nearby = (x, z) => segments.filter(([x0, z0, x1, z1]) => {
    const ux = x1 - x0, uz = z1 - z0, l2 = ux * ux + uz * uz;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - x0) * ux + (z - z0) * uz) / l2)) : 0;
    return Math.hypot(x - x0 - ux * t, z - z0 - uz * t) < reach;
  });
  const e = .01;
  const vertex = (x, z, local = []) => {
    const lift = (xx, zz) => local.length ? height(local, xx, zz) : 0;
    const h = lift(x, z), hx = (lift(x + e, z) - lift(x - e, z)) / (2 * e), hz = (lift(x, z + e) - lift(x, z - e)) / (2 * e);
    const l = Math.hypot(hx, 1, hz), r = Math.hypot(x, z) || 1;
    // (Its grain runs round, as the face was pressed.)
    return b.vertex(x, -h, z, -hx / l, -1 / l, -hz / l, z / r, 0, -x / r, SURFACE.MARK);
  };
  const corner = [];
  for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) { const [x, z] = map(i / cells, j / cells); corner.push({ x, z, v: -1 }); }
  const at = (i, j) => corner[j * (cells + 1) + i];
  const use = c => (c.v < 0 ? (c.v = vertex(c.x, c.z, nearby(c.x, c.z))) : c.v);
  // (Faces down: wound clockwise seen from above.)
  const quad = (a, c, d, f) => b.index.push(a, c, f, c, d, f);
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    const c00 = at(i, j), c10 = at(i + 1, j), c01 = at(i, j + 1), c11 = at(i + 1, j + 1);
    const mx = (c00.x + c11.x) / 2, mz = (c00.z + c11.z) / 2, local = nearby(mx, mz);
    if (!local.length) { quad(use(c00), use(c10), use(c11), use(c01)); continue; }
    const grid = [];
    for (let q = 0; q <= fine; q++) for (let p = 0; p <= fine; p++) {
      const u = p / fine, v = q / fine;
      const x = (1 - u) * (1 - v) * c00.x + u * (1 - v) * c10.x + (1 - u) * v * c01.x + u * v * c11.x;
      const z = (1 - u) * (1 - v) * c00.z + u * (1 - v) * c10.z + (1 - u) * v * c01.z + u * v * c11.z;
      grid.push((p === 0 || p === fine) && (q === 0 || q === fine) ? use(p ? (q ? c11 : c10) : (q ? c01 : c00)) : vertex(x, z, local));
    }
    for (let q = 0; q < fine; q++) for (let p = 0; p < fine; p++) {
      const g = (pp, qq) => grid[qq * (fine + 1) + pp];
      quad(g(p, q), g(p + 1, q), g(p + 1, q + 1), g(p, q + 1));
    }
  }
  // The rim: the grid's edge, all round.
  const rim = [];
  for (let i = 0; i < cells; i++) rim.push(use(at(i, 0)));
  for (let j = 0; j < cells; j++) rim.push(use(at(cells, j)));
  for (let i = cells; i > 0; i--) rim.push(use(at(i, cells)));
  for (let j = cells; j > 0; j--) rim.push(use(at(0, j)));
  return rim;
}

// ---- The parts ----

// The head: a hex with rounded corners, chamfered at 30° at its end, a
// washer face under it; every edge rounded a little; the marking raised on
// its end; a few knocks in its corners and edges.
export function buildHead(spec = SPEC, { marking = ['8.8', 'CV'], seed = 7 } = {}) {
  const { d, p, s, corner, k, dw, c, fillet } = spec;
  const b = new Builder();
  const cols = hexOutline(s, corner, 48, 10);
  const rf = dw / 2 * .975, rw = dw / 2, blank = d / 2 - .3248 * p, rFillet = blank + fillet;
  const h = col => (col.r - rf) * tan30;
  // Round from the end face's rim: up the chamfer and the flat, in over the
  // top of the hex, up the washer face and in under it.
  const edge = { end: .3, chamfer: .22, top: .3, foot: .15, rim: .12 };
  const rim = rf - edge.end * Math.tan(Math.PI / 12);
  const profile = col => roundedProfile([
    [rim, 0], [rf, 0, edge.end], [col.r, h(col), edge.chamfer], [col.r, k - c, edge.top], [rw, k - c, edge.foot], [rw, k, edge.rim], [rFillet, k]
  ], [
    { kind: SURFACE.MARK, tangent: 'round', n: 1 }, { kind: SURFACE.CONE, tangent: 'round', n: 6 }, { kind: SURFACE.FLAT, tangent: 'up', n: 36 },
    { kind: SURFACE.FACE, tangent: 'round', n: 3 }, { kind: SURFACE.FACE, tangent: 'up', n: 1 }, { kind: SURFACE.FACE, tangent: 'round', n: 2 }
  ], 5);
  // Knocks: in the corners, where it was dropped and binned, and on the
  // edges of the end.
  const rand = random(seed);
  const dents = knocks(rand, 7, r => {
    const at = (Math.floor(r() * 6) + .5) * Math.PI / 3 + (r() - .5) * .25, y = r() < .5 ? 1 + r() * 2.5 : 2 + r() * (k - c - 3);
    return { c: [13.7 * Math.cos(at), y, -13.7 * Math.sin(at)], r: .5 + r() * .7, depth: .05 + r() * .12 };
  });
  const side = sweep(b, cols, profile, knocker(dents));
  const disc = markedDisc(b, rim, markingStrokes(marking));
  zip(b, disc, side.ring, true);
  return b.geometry();
}

export function buildBolt(spec = SPEC, { C = 240, rowsPerPitch = 40, marking, seed = 7 } = {}) {
  return { head: buildHead(spec, { marking, seed }), ...buildShank(spec, { C, rowsPerPitch, seed }) };
}

// The bolt's shank alone (a bolt of another length, the same head).
export function buildShank(spec = SPEC, { C = 240, rowsPerPitch = 40, seed = 7 } = {}) {
  const { d, p, k, fillet, length } = spec;
  const prof = threadProfiles(spec);
  const rows = profileRows(prof.bolt, p, rowsPerPitch);
  const shank = new Builder();
  const blank = d / 2 - .3248 * p, rFillet = blank + fillet;

  // The shank: the thread, running out by the head into the plain blank and
  // its fillet, chamfered at the end, the chamfer's edge rounded; a few
  // crests knocked flat here and there.
  const top = k + length, rEnd = prof.rootR - .2;
  const runFrom = k + .3, runTo = k + 1.1;
  const roll = .35, delta = roll * Math.tan(Math.PI / 8), cr = rEnd - delta, cy = top - roll;
  const smooth = x => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
  const rand = random(seed * 3 + 1);
  const dings = knocks(rand, 7, r => {
    const turn = Math.floor(k + 6 + r() * (length - 10)), a = r() * TAU, y = p * (turn / p + a / TAU) % 1e9;
    return { c: [prof.R * Math.cos(a), p * Math.floor(turn / p) + p * a / TAU, -prof.R * Math.sin(a)], r: .45 + r() * .4, depth: .08 + r() * .12 };
  });
  const knock = knocker(dings);
  const grid = helicalGrid(shank, rows, {
    p, C, from: k, to: top,
    shape(r, y) {
      let kind = SURFACE.THREAD;
      const w = smooth((runTo - y) / (runTo - runFrom));
      if (w > 0) { r = r + (blank - r) * w; if (w > .5) kind = SURFACE.SHANK; }
      if (y < k + fillet) {
        const q = k + fillet - y, f = blank + fillet - Math.sqrt(Math.max(0, fillet * fillet - q * q));
        if (f > r) { r = f; kind = SURFACE.SHANK; }
      }
      if (y <= k) return { r: rFillet, y: k, kind: SURFACE.SHANK };
      if (y >= top) return { r: cr, y: top, kind: SURFACE.CONE };
      // The chamfer, and its edge into the end rounded over.
      let ch = rEnd + (top - y);
      if (y > cy + roll * Math.SQRT1_2) ch = cr + Math.sqrt(Math.max(0, roll * roll - (y - cy) ** 2));
      if (ch < r) { r = ch; kind = SURFACE.CONE; }
      return { r, y, kind };
    }
  });
  // (The knocks, on the crests, before the normals.)
  for (let v = grid.start; v < grid.end; v++) {
    const x = shank.position[v * 3] / MM, y = shank.position[v * 3 + 1] / MM, z = shank.position[v * 3 + 2] / MM;
    const [nx, , nz] = knock(x, y, z);
    shank.position[v * 3] = nx * MM; shank.position[v * 3 + 2] = nz * MM;
  }
  smoothNormals(shank, [grid]);
  // Its end: a flat disc.
  const ring = [];
  for (let i = 0; i < C; i++) { const a = TAU * i / C; ring.push({ dx: Math.cos(a), dz: -Math.sin(a) }); }
  strip(shank, ring, { a: col => [col.dx * cr, top, col.dz * cr], b: () => [0, top, 0], na: () => up, ta: circumferential, kind: SURFACE.END });
  return { shank: shank.geometry(), top, rEnd, blank };
}

export function buildNut(spec = SPEC, { C = 240, rowsPerPitch = 40, seed = 11 } = {}) {
  const { p, s, corner } = spec, { m, dw, cs } = spec.nut;
  const prof = threadProfiles(spec);
  const rows = profileRows(prof.nut, p, rowsPerPitch);
  const b = new Builder();
  const cols = hexOutline(s, corner, 48, 10);
  const rf = dw / 2, rcs = cs / 2;
  const h = col => (col.r - rf) * tan30;
  // Its outside, chamfered both ends, every edge rounded a little.
  const profile = col => roundedProfile([
    [rcs, 0], [rf, 0, .3], [col.r, h(col), .22], [col.r, m - h(col), .22], [rf, m, .3], [rcs, m]
  ], [
    { kind: SURFACE.FACE, tangent: 'round', n: 4 }, { kind: SURFACE.CONE, tangent: 'round', n: 6 }, { kind: SURFACE.FLAT, tangent: 'up', n: 40 },
    { kind: SURFACE.CONE, tangent: 'round', n: 6 }, { kind: SURFACE.FACE, tangent: 'round', n: 4 }
  ], 5);
  const rand = random(seed);
  const dents = knocks(rand, 8, r => {
    const at = (Math.floor(r() * 6) + .5) * Math.PI / 3 + (r() - .5) * .25, y = r() < .6 ? (r() < .5 ? 1 + r() * 1.5 : m - 1 - r() * 1.5) : 2 + r() * (m - 4);
    return { c: [13.7 * Math.cos(at), y, -13.7 * Math.sin(at)], r: .5 + r() * .7, depth: .05 + r() * .12 };
  });
  sweep(b, cols, profile, knocker(dents));
  // Its thread, countersunk at both faces.
  const grid = helicalGrid(b, rows, {
    p, C, from: 0, to: m, inward: true,
    shape(r, y) {
      if (y <= 0) return { r: rcs, y: 0, kind: SURFACE.CONE };
      if (y >= m) return { r: rcs, y: m, kind: SURFACE.CONE };
      const sink = rcs - Math.min(y, m - y) * tan60;
      return sink > r ? { r: sink, y, kind: SURFACE.CONE } : { r, y, kind: SURFACE.TAPPED };
    }
  });
  smoothNormals(b, [grid]);
  return b.geometry();
}
