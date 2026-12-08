import { random } from './random.js';
import { boxBlur } from './veins.js';

// The outside of a cocoon's shell, close to: the last layers the silkworm
// laid, one bave (two fibres of fibroin in their sericin, about 24 µm across)
// in loops, as it swings its head from side to side in figures of eight, a
// few millimetres each, the bave drying where it lies on those before it. A
// square TILE wide, SIZE texels a side, tiling: woven once, at the start, in
// plain JavaScript, so that the shells' material (materials.js) can read the
// silk's relief and how much of it there is wherever it is drawn.
//   height   the baves' tops over what they lie on, high-passed (0 to 1,
//            about .5 on average): the fibres' relief, in units of `UNIT`;
//   density  how many baves lie over each texel, to a mean of .5: where the
//            silk is thicker, and lets less of the glow through.
export const TILE = 16e-3, SIZE = 1024, BAVE = 24e-6;
// One unit of `height`, in metres: two baves' thickness.
export const UNIT = 2 * BAVE;

export function weaveSilk({ size = SIZE, tile = TILE, layers = 5, seed = 61 } = {}) {
  const texel = tile / size, rnd = random(seed), mm = 1e-3 / texel, mask = size - 1;
  if (size & mask) throw new Error('weaveSilk: size must be a power of two');
  const height = new Float32Array(size * size), density = new Float32Array(size * size);
  // A bave's half-width in texels, with half a texel for the edge.
  const radius = BAVE / texel / 2 + .5, r2 = radius * radius;
  let baves = 0;
  for (let layer = 0; layer < layers; layer++) {
    // What this layer lies on: the ones before (each bave of a layer lies on
    // the layers under it, and only crosses the others of its own).
    const under = height.slice();
    // As much bave as covers the tile once.
    let laid = 0;
    const length = tile * tile / BAVE / texel;
    while (laid < length) {
      let x = rnd() * size, y = rnd() * size, a = rnd() * Math.PI * 2;
      // Its loops: a wave of curvature, one way then the other (a figure of
      // eight), a few millimetres long, wandering.
      const run = rnd.range(5, 12) * mm, loop = rnd.range(2.2, 5) * mm, bend = 1 / (rnd.range(.45, 1.1) * mm), phase = rnd() * Math.PI * 2;
      let lie = -1;
      for (let s = 0; s < run; s++) {
        a += bend * Math.sin(Math.PI * 2 * s / loop + phase) + (rnd() - .5) * .05;
        x += Math.cos(a); y += Math.sin(a);
        const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
        // It lies on what is under it, stiffly: following it only over a
        // few tenths of a millimetre.
        const ground = under[(iy & mask) * size + (ix & mask)];
        lie = lie < 0 ? ground : lie + (ground - lie) * .08;
        // How much of it is here (spread over the four texels round it).
        const k00 = (iy & mask) * size, k10 = ((iy + 1) & mask) * size;
        density[k00 + (ix & mask)] += (1 - fx) * (1 - fy); density[k00 + ((ix + 1) & mask)] += fx * (1 - fy);
        density[k10 + (ix & mask)] += (1 - fx) * fy; density[k10 + ((ix + 1) & mask)] += fx * fy;
        // Its top, a round section, over the texels it spans.
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const ox = ix + dx + .5 - x, oy = iy + dy + .5 - y, d2 = ox * ox + oy * oy;
          if (d2 >= r2) continue;
          const k = ((iy + dy) & mask) * size + ((ix + dx) & mask), top = lie + .5 * Math.sqrt(1 - d2 / r2);
          if (top > height[k]) height[k] = top;
        }
      }
      laid += run;
      baves++;
    }
  }
  // The relief: the tops over their surroundings (a quarter of a millimetre
  // or so), in units, centred on .5; the density smoothed over a texel and
  // scaled to a mean of .5.
  const broad = boxBlur(boxBlur(height, size, Math.round(.12 * mm)), size, Math.round(.12 * mm));
  const spread = boxBlur(density, size, 1);
  let mean = 0;
  for (let i = 0; i < size * size; i++) mean += spread[i];
  mean /= size * size;
  for (let i = 0; i < size * size; i++) {
    height[i] = Math.min(1, Math.max(0, .5 + (height[i] - broad[i]) * .5));
    density[i] = Math.min(1, spread[i] / mean * .5);
  }
  return { size, tile, height, density, baves };
}

// As texels, for a texture: red, the relief; green, the density (0 to 255).
export function packSilk({ size, height, density }) {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = Math.round(height[i] * 255); data[i * 4 + 1] = Math.round(density[i] * 255); data[i * 4 + 3] = 255;
  }
  return data;
}

// Woven off the main thread (silk-worker.js) while the leaves are laid, or
// here if workers cannot load modules.
export function weaveSilkAside() {
  return new Promise(resolve => {
    const here = () => { const woven = weaveSilk(); resolve({ size: woven.size, data: packSilk(woven), baves: woven.baves }); };
    let worker;
    try { worker = new Worker(new URL('./silk-worker.js', import.meta.url), { type: 'module' }); } catch { here(); return; }
    worker.onmessage = ({ data }) => { worker.terminate(); resolve(data); };
    worker.onerror = () => { worker.terminate(); here(); };
    worker.postMessage('weave');
  });
}
