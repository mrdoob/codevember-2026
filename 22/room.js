// The room, as numbers: light, geometry and sound all read it from here.
// Metres, y up, the floor at 0; the camera stands at the +z end.
export const HALF = [6.3, 3.6, 9], HEIGHT = 7.2;
// Round columns, floor to ceiling.
export const COLUMN = .34;
export const COLUMNS = [-6, -2, 2].flatMap(z => [[-3.15, z], [3.15, z]]);
// Balls resting on the floor: x, z, radius.
export const BALLS = [[-.9, -4.6, 1.25], [1.35, -1.2, .55]];
export const LIGHT = .13;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// The first thing a point meets going from `o` along `d` (unit length), when
// everything has grown by `grow`: how far, and the normal there.
export function cast(o, d, grow = 0) {
  let far = Infinity, normal = [0, 1, 0];
  const low = [-HALF[0], 0, -HALF[2]], high = [HALF[0], HEIGHT, HALF[2]];
  for (let i = 0; i < 3; i++) {
    if (!d[i]) continue;
    const s = ((d[i] > 0 ? high[i] - grow : low[i] + grow) - o[i]) / d[i];
    if (s < far) { far = Math.max(0, s); normal = [0, 0, 0]; normal[i] = -Math.sign(d[i]); }
  }
  const round = (center, radius, flat) => {
    const m = o.map((v, i) => flat && i === 1 ? 0 : v - center[i]), e = flat ? [d[0], 0, d[2]] : d;
    const a = dot(e, e), b = dot(m, e), c = dot(m, m) - radius * radius, q = b * b - a * c;
    if (a < 1e-9 || q <= 0 || b >= 0) return;
    const s = Math.max(0, (-b - Math.sqrt(q)) / a);
    if (s < far) { far = s; normal = m.map((v, i) => (v + e[i] * s) / radius); }
  };
  for (const [x, z] of COLUMNS) round([x, 0, z], COLUMN + grow, true);
  for (const [x, z, r] of BALLS) round([x, r, z], r + grow, false);
  return { distance: far, normal };
}
