// Seeded randomness and smooth noise, the same in the browser, the worker and
// Node, so the spinning (spinning.js) and the plants (plants.js) come out the
// same every time.

export function random(seed = 1) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (lo, hi) => lo + (hi - lo) * next();
  // Roughly normal, mean 0, deviation 1.
  next.normal = () => (next() + next() + next() + next() - 2) * 1.7320508;
  next.pick = list => list[Math.floor(next() * list.length) % list.length];
  // A direction spread evenly over the sphere.
  next.direction = (out = [0, 0, 0]) => {
    const y = next() * 2 - 1, r = Math.sqrt(1 - y * y), a = next() * Math.PI * 2;
    out[0] = r * Math.cos(a); out[1] = y; out[2] = r * Math.sin(a);
    return out;
  };
  return next;
}

// An integer hash, 0 to 1.
export function hash(x, y = 0, z = 0, seed = 0) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(z | 0, 0x9e3779b1) ^ Math.imul(seed | 0, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
// Value noise, -1 to 1, smooth to the second derivative.
export function noise3(x, y, z, seed = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
  let total = 0;
  for (let k = 0; k < 2; k++) for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
    const weight = (i ? u : 1 - u) * (j ? v : 1 - v) * (k ? w : 1 - w);
    total += weight * hash(xi + i, yi + j, zi + k, seed);
  }
  return total * 2 - 1;
}

export function fbm3(x, y, z, octaves = 3, seed = 0) {
  let total = 0, amplitude = 1, sum = 0;
  for (let o = 0; o < octaves; o++) {
    total += noise3(x, y, z, seed + o * 31) * amplitude;
    sum += amplitude; amplitude *= .5; x *= 2.03; y *= 2.03; z *= 2.03;
  }
  return total / sum;
}
