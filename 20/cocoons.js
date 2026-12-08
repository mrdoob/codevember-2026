import { BufferAttribute, BufferGeometry, Euler, Matrix4 } from 'three';
import { noise3, fbm3, random } from './random.js';
import { MM } from './plants.js';

// Twelve silkworm cocoons (Bombyx mori), finished, lying close together on
// the leaves. Each is an ellipsoid drawn in a little about its middle (the
// Japanese races' are peanut-shaped, the Chinese plain ovals; these are
// between), fuller at one end, uneven, and wrinkled all over as the silk
// dries: a net of soft creases a couple of millimetres apart, rounder bumps
// between.
//   at     where it lies (x, z), before they are settled against each other;
//   yaw    the way its length runs (degrees from +x towards +z);
//   roll   turned about its length; tilt, its length tipped up (degrees);
//   half   its half-length and half-widths (mm), some smaller;
//   order  when it glows, of the twelve (timeline.js): the light hopping
//          across the pile, each as far from the last two as it allows
//          (each hop 38 mm or more);
//   darks  how much dark fibre lies on it (a fraying bundle of it for
//          every two, floss.js);
//   under  the one whose edge it lies under, with which it floats
//          (timeline.js).
// Laid as a handful set down would lie (at first they were laid by hand, in
// rows: three side by side, two end to end, three more on a slant, all one
// way and evenly apart): pushed together as they came, each at its own angle
// (a packing of their outlines from random places and headings, pulled
// together and pushed apart until settled, the clump a little longer one
// way), the last brought in from the side until it touched two of them, at
// an angle to both. (Lying across three of the others, as next, it was one
// on top of the pile.)
// Seen from +z (where the orbit starts, +x on the right): the long one in
// the middle, lying from the front left to the back right, and two lying the
// same way, on its right and at the front left; one across the front; one at
// the back right, lying across them; two behind on the left, lying towards
// the camera; and behind those, at the back of the leaves, the last, across.
// Round them, four more, smaller, brought in from the sides to the edge of
// the pile (with eight, as at first, the leaves showed round it).
export const COCOONS = [
  { at: [.0061, .0004], yaw: 128, roll: 20, half: [19, 11.1, 10.7], waist: .1, seed: 7, order: 11, darks: 46, silk: 'cream' },
  { at: [-.0302, -.0115], yaw: 268, roll: -10, half: [17.6, 10.6, 10.2], waist: .06, seed: 8, order: 10, darks: 36, silk: 'white' },
  { at: [.0032, .0275], yaw: 20, roll: 35, half: [16.4, 9.8, 9.5], waist: .08, seed: 9, order: 4, darks: 6, silk: 'yellow' },
  { at: [.027, .0085], yaw: 301, roll: 0, half: [18.8, 11, 10.6], waist: .12, seed: 10, order: 9, darks: 9, silk: 'white' },
  { at: [-.022, .0167], yaw: 302, roll: -20, half: [18.2, 10.6, 10.3], waist: .07, seed: 11, order: 7, darks: 22, silk: 'orange' },
  { at: [-.0167, -.0403], yaw: 150, roll: 15, half: [17.2, 10.3, 9.9], waist: .09, seed: 12, order: 5, darks: 14, under: 6, silk: 'yellow' },
  { at: [-.0082, -.0188], yaw: 285, roll: -25, half: [18.4, 10.8, 10.4], waist: .05, seed: 13, order: 8, darks: 28, silk: 'cream' },
  { at: [.0241, -.0227], yaw: 225, roll: 10, half: [16.8, 10, 9.7], waist: .1, seed: 14, order: 3, darks: 10, silk: 'orange' },
  { at: [.047, -.003], yaw: 75, roll: 12, half: [16.2, 9.6, 9.3], waist: .09, seed: 15, order: 6, darks: 12, silk: 'yellow' },
  { at: [-.052, .006], yaw: 200, roll: -15, half: [17.8, 10.5, 10.1], waist: .06, seed: 16, order: 2, darks: 18, silk: 'cream' },
  { at: [.026, .04], yaw: 160, roll: 25, half: [15.6, 9.3, 9], waist: .11, seed: 17, order: 1, darks: 8, silk: 'white' },
  { at: [.016, -.055], yaw: 20, roll: -8, half: [17, 10.1, 9.8], waist: .08, seed: 18, order: 0, darks: 24, silk: 'cream' }
];
// The silk's colour, its sericin's (Bombyx mori's breeds spin cocoons white,
// cream, yellow to golden, and flesh to orange): a tint over the cream they
// all were at first, of the shell and its floss where light falls on them
// and of the glow through the shell (main.js: as bright as the cream's), and
// so of the light it throws round it: the white's shell a neutral white,
// the cream's a little warm, the yellow's straw, the orange's apricot.
// Subtle: under the lamps' 2,000 to 2,550 K a white cocoon glows a paler
// gold, an orange one deeper. (Half as strong, as at first, they could not
// be told apart; twice as strong again, the orange ones were red.)
export const SILK = { white: [1, 1.06, 1.22], cream: [1, 1, 1], yellow: [1, .93, .5], orange: [1, .72, .34] };
export const silkOf = spec => SILK[spec.silk ?? 'cream'];
// How far the shell rests above the leaf: the floss under it.
export const REST_GAP = .7 * MM;
const GRAIN = .28 * MM, GRAIN_SIZE = 2.2 * MM;

// The radius of the unit direction d's ray to the surface, in the cocoon's
// own frame scaled to a unit sphere (x along its length): 1 is the plain
// ellipsoid's. `wrinkles` adds the dried silk's creases.
export function radiusOf(spec, d, wrinkles = true) {
  const [hx, hy, hz] = spec.half.map(v => v * MM), seed = spec.seed;
  let r = 1 - spec.waist * Math.exp(-((d[0] / .42) ** 2));
  r *= 1 + .03 * d[0];
  r *= 1 + .028 * fbm3(d[0] * 1.7 + 3.1, d[1] * 1.7 - 1.3, d[2] * 1.7 + 7.7, 2, seed);
  if (!wrinkles) return r;
  const x = d[0] * hx, y = d[1] * hy, z = d[2] * hz, length = Math.hypot(x, y, z), g = 1 / GRAIN_SIZE;
  const crease = 1 - 2 * Math.abs(noise3(x * g, y * g, z * g, seed + 101));
  const bumps = noise3(x * g * 1.9 + 5, y * g * 1.9, z * g * 1.9, seed + 102);
  const wrinkle = .5 * (crease - .35) + .3 * bumps + .2 * noise3(x * g * 4.3, y * g * 4.3 + 2, z * g * 4.3, seed + 103);
  return r + GRAIN * wrinkle / length;
}

// A cocoon's frame: from the world to its own (metres) and back, and its
// surface along a direction of the scaled frame.
export function frameOf(spec, centre = [0, 0, 0]) {
  const m = new Matrix4().makeRotationFromEuler(new Euler(spec.roll * Math.PI / 180, -spec.yaw * Math.PI / 180, (spec.tilt ?? 0) * Math.PI / 180, 'YZX'));
  const e = m.elements, R = [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]]; // columns: its x, y, z axes
  const half = spec.half.map(v => v * MM);
  const frame = {
    spec, centre, R, half,
    toLocal(p, out = [0, 0, 0]) {
      const x = p[0] - frame.centre[0], y = p[1] - frame.centre[1], z = p[2] - frame.centre[2];
      out[0] = R[0] * x + R[1] * y + R[2] * z; out[1] = R[3] * x + R[4] * y + R[5] * z; out[2] = R[6] * x + R[7] * y + R[8] * z;
      return out;
    },
    toWorld(l, out = [0, 0, 0]) {
      out[0] = frame.centre[0] + R[0] * l[0] + R[3] * l[1] + R[6] * l[2];
      out[1] = frame.centre[1] + R[1] * l[0] + R[4] * l[1] + R[7] * l[2];
      out[2] = frame.centre[2] + R[2] * l[0] + R[5] * l[1] + R[8] * l[2];
      return out;
    },
    rotate(l, out = [0, 0, 0]) {
      out[0] = R[0] * l[0] + R[3] * l[1] + R[6] * l[2]; out[1] = R[1] * l[0] + R[4] * l[1] + R[7] * l[2]; out[2] = R[2] * l[0] + R[5] * l[1] + R[8] * l[2];
      return out;
    },
    // The unit direction (scaled frame) of a local point.
    direction(l, out = [0, 0, 0]) {
      const x = l[0] / half[0], y = l[1] / half[1], z = l[2] / half[2], s = Math.hypot(x, y, z) || 1;
      out[0] = x / s; out[1] = y / s; out[2] = z / s;
      return out;
    },
    // How far out a local point is: 1 on the (smooth) surface.
    level(l) {
      const d = frame.direction(l), x = l[0] / half[0], y = l[1] / half[1], z = l[2] / half[2];
      return Math.hypot(x, y, z) / radiusOf(spec, d, false);
    },
    // The local point on the smooth surface along d, and the outward normal.
    surface(d, out = [0, 0, 0]) {
      const r = radiusOf(spec, d, false);
      out[0] = d[0] * r * half[0]; out[1] = d[1] * r * half[1]; out[2] = d[2] * r * half[2];
      return out;
    },
    normal(d, out = [0, 0, 0]) {
      const x = d[0] / half[0], y = d[1] / half[1], z = d[2] / half[2], s = Math.hypot(x, y, z);
      out[0] = x / s; out[1] = y / s; out[2] = z / s;
      return out;
    }
  };
  return frame;
}

// Directions spread evenly over the sphere (a Fibonacci lattice).
export function sphereDirections(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const y = 1 - 2 * (i + .5) / n, r = Math.sqrt(1 - y * y), a = i * Math.PI * (3 - Math.sqrt(5));
    out.push([r * Math.cos(a), y, r * Math.sin(a)]);
  }
  return out;
}

// Lay them on the leaves: each dropped onto the height field (plants.js) to
// rest REST_GAP above it, those that would pass into each other pushed apart
// across the ground, until none does.
export function placeCocoons(field, specs = COCOONS, { directions: count = 500 } = {}) {
  const frames = specs.map(spec => frameOf(spec, [spec.at[0], 0, spec.at[1]]));
  const directions = sphereDirections(count), p = [0, 0, 0], w = [0, 0, 0], l = [0, 0, 0];
  const drop = f => {
    f.centre[1] = 0;
    let rest = -Infinity;
    for (const d of directions) {
      f.toWorld(f.surface(d, p), w);
      rest = Math.max(rest, field.sample(w[0], w[2]) + REST_GAP - w[1]);
    }
    f.centre[1] = rest;
  };
  // How far a point of b's surface is inside a (scaled to a's size), worst
  // over b's surface; and the way to push them apart.
  const overlap = (a, b, margin) => {
    let worst = 0;
    for (const d of directions) {
      b.toWorld(b.surface(d, p), w);
      const level = a.level(a.toLocal(w, l));
      worst = Math.max(worst, 1 + margin - level);
    }
    return worst;
  };
  frames.forEach(drop);
  for (let pass = 0; pass < 80; pass++) {
    let moved = false;
    for (let i = 0; i < frames.length; i++) for (let j = i + 1; j < frames.length; j++) {
      const a = frames[i], b = frames[j], depth = overlap(a, b, .02);
      if (depth <= 0) continue;
      const dx = b.centre[0] - a.centre[0], dz = b.centre[2] - a.centre[2], s = Math.hypot(dx, dz) || 1, step = Math.min(2 * MM, depth * 6 * MM + .2 * MM);
      a.centre[0] -= dx / s * step / 2; a.centre[2] -= dz / s * step / 2;
      b.centre[0] += dx / s * step / 2; b.centre[2] += dz / s * step / 2;
      drop(a); drop(b);
      moved = true;
    }
    if (!moved) break;
  }
  return frames.map((f, index) => {
    // As a body in the way of the light (glow.js), and as one light for the
    // pile: a sphere of the same volume.
    const radius = Math.cbrt(f.half[0] * f.half[1] * f.half[2]) * .97;
    // As a light for what is round it: a capsule along its length, its ends'
    // radius `round` and its straight middle `straight` long either way of
    // the centre, such that from the side it shows as much as the cocoon
    // does (an ellipse's π a b: π r² + 4 r e, so e = π/4 (a − r)), and all
    // round, on the mean, as much as the sphere did (πr² + πre = π radius²),
    // so that it sends out as much light. (The sphere, as at first, lit the
    // leaves round each cocoon in a round pool, as much off its ends as off
    // its sides, and it did not turn as the cocoon tilts.)
    let round = Math.sqrt(f.half[1] * f.half[2]), straight = 0;
    for (let k = 0; k < 12; k++) { straight = Math.PI / 4 * (f.half[0] - round); round = (Math.sqrt(straight * straight + 4 * radius * radius) - straight) / 2; }
    return { ...f, index, radius, capsule: { round, straight } };
  });
}

// The shells' surfaces, all of them in one geometry (world space): the cube's
// faces, each a grid, pushed out to the wrinkled surface; with each vertex's
// cocoon and its place in the cocoon's scaled frame (`local`, about a unit
// sphere) for the shading.
const FACES = [
  { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] }, { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] }, { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] }, { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] }
];
export function buildShells(cocoons, { resolution = 56 } = {}) {
  const side = resolution + 1, perCocoon = 6 * side * side, total = perCocoon * cocoons.length;
  const position = new Float32Array(total * 3), normal = new Float32Array(total * 3), local = new Float32Array(total * 3), owner = new Float32Array(total);
  const index = new Uint32Array(cocoons.length * 6 * resolution * resolution * 6);
  const d = [0, 0, 0], q = [0, 0, 0], w = [0, 0, 0], e = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  // The surface point (local, metres) along the cube face's (a, b).
  const at = (c, F, a, b, out) => {
    const x = F.n[0] + F.u[0] * a + F.v[0] * b, y = F.n[1] + F.u[1] * a + F.v[1] * b, z = F.n[2] + F.u[2] * a + F.v[2] * b, s = Math.hypot(x, y, z);
    d[0] = x / s; d[1] = y / s; d[2] = z / s;
    const r = radiusOf(c.spec, d);
    out[0] = d[0] * r * c.half[0]; out[1] = d[1] * r * c.half[1]; out[2] = d[2] * r * c.half[2];
    return r;
  };
  const h = .25 / resolution;
  let v = 0, n = 0;
  for (const c of cocoons) {
    for (let face = 0; face < 6; face++) {
      const F = FACES[face], base = v;
      for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
        const sa = -1 + 2 * i / resolution, sb = -1 + 2 * j / resolution, ta = Math.tan(sa * Math.PI / 4), tb = Math.tan(sb * Math.PI / 4);
        const r = at(c, F, ta, tb, q);
        local.set([d[0] * r, d[1] * r, d[2] * r], v * 3);
        c.toWorld(q, w);
        position.set(w, v * 3);
        // The normal from the surface itself (no seams along the cube's
        // edges): across its neighbours a fraction of a cell either way.
        at(c, F, Math.tan((sa + h) * Math.PI / 4), tb, e[0]); at(c, F, Math.tan((sa - h) * Math.PI / 4), tb, e[1]);
        at(c, F, ta, Math.tan((sb + h) * Math.PI / 4), e[2]); at(c, F, ta, Math.tan((sb - h) * Math.PI / 4), e[3]);
        const ux = e[0][0] - e[1][0], uy = e[0][1] - e[1][1], uz = e[0][2] - e[1][2], vx = e[2][0] - e[3][0], vy = e[2][1] - e[3][1], vz = e[2][2] - e[3][2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        if (nx * q[0] + ny * q[1] + nz * q[2] < 0) { nx = -nx; ny = -ny; nz = -nz; }
        const l = Math.hypot(nx, ny, nz);
        c.rotate([nx / l, ny / l, nz / l], w);
        normal.set(w, v * 3);
        owner[v] = c.index;
        v++;
      }
      for (let j = 0; j < resolution; j++) for (let i = 0; i < resolution; i++) {
        const a = base + j * side + i, b = a + 1, cc = a + side, dd = cc + 1;
        index[n++] = a; index[n++] = b; index[n++] = dd; index[n++] = a; index[n++] = dd; index[n++] = cc;
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('normal', new BufferAttribute(normal, 3));
  geometry.setAttribute('local', new BufferAttribute(local, 3));
  geometry.setAttribute('cocoon', new BufferAttribute(owner, 1));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.name = 'Cocoons';
  return geometry;
}

// Inside each, where its light is and the pupa that throws a shadow on the
// shell (scaled frame): the light a little towards one end, the pupa, dark,
// lying along the other half.
export function interiorOf(c) {
  const rnd = random(c.spec.seed + 500);
  const end = rnd() < .5 ? -1 : 1;
  return {
    light: [end * .32, rnd.range(-.1, .15), rnd.range(-.1, .1)],
    pupa: [-end * .2, rnd.range(-.12, 0), rnd.range(-.08, .08)],
    pupaRadius: rnd.range(.38, .48)
  };
}
