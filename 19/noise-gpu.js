import { Fn, dot, float, floor, max, min, step, uint, vec3, vec4 } from 'three/tsl';

// Simplex noise (as noise.js's) in TSL, with its gradient: the walls'
// sandpaper grain, whose one evaluation gives the grain's colour and its bump
// (materials.js). Each corner's gradient, towards one of a cube's twelve edges,
// comes of a hash of its cell. (Out of noise.js's shuffled table, as at first,
// it took 24 reads of a uniform array, each waiting on the last, and cost more
// than all the rest of the noise.)
// "Hash Functions for GPU Rendering" (Jarzynski and Olano 2020): pcg3d.
const hashed = cell => {
  let v = cell.mul(uint(1664525)).add(uint(1013904223));
  const x = v.x.add(v.y.mul(v.z)).toVar(), y = v.y.add(v.z.mul(x)).toVar(), z = v.z.add(x.mul(y)).toVar();
  const a = x.bitXor(x.shiftRight(uint(16))).toVar(), b = y.bitXor(y.shiftRight(uint(16))).toVar(), c = z.bitXor(z.shiftRight(uint(16))).toVar();
  return a.add(b.mul(c));
};

export function createNoiseNode(seed = 1) {
  const sign = (h, bit) => float(h.shiftRight(uint(bit)).bitAnd(uint(1))).mul(2).sub(1);
  const gradient = cell => {
    const h = hashed(cell).toVar(), axis = h.shiftRight(uint(8)).mod(uint(3)).toVar();
    return vec3(sign(h, 0).mul(axis.notEqual(uint(0)).select(float(1), float(0))), sign(h, 1).mul(axis.notEqual(uint(1)).select(float(1), float(0))), sign(h, 2).mul(axis.notEqual(uint(2)).select(float(1), float(0)))).toVar();
  };
  // Each corner's part, and its gradient: t⁴ (g·x) with t = .6 − |x|², so
  // d/dx = t⁴ g − 8 t³ (g·x) x.
  const corner = (x, g) => {
    const t = float(.6).sub(dot(x, x)).max(0).toVar(), t2 = t.mul(t).toVar(), gx = dot(g, x).toVar();
    return vec4(t2.mul(t2).mul(gx), g.mul(t2.mul(t2)).sub(x.mul(t.mul(t2).mul(gx).mul(8))));
  };
  // The value in x, the gradient in yzw.
  return Fn(([position]) => {
    const s = position.x.add(position.y).add(position.z).mul(1 / 3), cell = floor(position.add(s)).toVar();
    const t = cell.x.add(cell.y).add(cell.z).mul(1 / 6), x0 = position.sub(cell).add(t).toVar();
    // Which simplex: the corners in order of x0's components (as noise.js's
    // branches pick them).
    const g = step(x0.yzx, x0.xyz).toVar(), l = g.oneMinus().toVar(), i1 = min(g, l.zxy).toVar(), i2 = max(g, l.zxy).toVar();
    const x1 = x0.sub(i1).add(1 / 6).toVar(), x2 = x0.sub(i2).add(1 / 3).toVar(), x3 = x0.sub(.5).toVar();
    // (Offset well clear of 0: a negative float has no unsigned integer.)
    const at = offset => cell.add(offset).add(1048576 + seed * 4099).toUVec3();
    return corner(x0, gradient(at(vec3(0)))).add(corner(x1, gradient(at(i1)))).add(corner(x2, gradient(at(i2)))).add(corner(x3, gradient(at(vec3(1))))).mul(32);
  });
}
