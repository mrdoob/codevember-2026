import test from 'node:test';
import assert from 'node:assert/strict';
import { packSilk, weaveSilk } from '../silkmap.js';

// Woven small (a quarter of the tile, a quarter of the texels: the same
// texel size), for speed.
const woven = weaveSilk({ size: 256, tile: 4e-3 });

test('the silk map: in range, the relief about .5, the density .5 on average', () => {
  const { size, height, density } = woven;
  let lo = Infinity, hi = -Infinity, h = 0, d = 0;
  for (let i = 0; i < size * size; i++) {
    lo = Math.min(lo, height[i], density[i]); hi = Math.max(hi, height[i], density[i]);
    h += height[i]; d += density[i];
  }
  h /= size * size; d /= size * size;
  assert.ok(lo >= 0 && hi <= 1, `in [0, 1]: ${lo} to ${hi}`);
  assert.ok(Math.abs(h - .5) < .1, `relief about .5 (${h.toFixed(3)})`);
  // (A little under .5 where the busiest texels are clipped at 1.)
  assert.ok(d > .4 && d <= .5, `density .5 on average (${d.toFixed(3)})`);
  assert.ok(woven.baves > 100, `baves laid (${woven.baves})`);
});

test('the silk map tiles: no seam where it wraps', () => {
  const { size, height } = woven;
  // The step from the last column to the first, against the steps between
  // neighbouring columns inside.
  const step = (a, b) => { let s = 0; for (let y = 0; y < size; y++) s += Math.abs(height[y * size + a] - height[y * size + b]); return s / size; };
  let inside = 0;
  for (let x = 1; x < size; x++) inside += step(x - 1, x);
  inside /= size - 1;
  assert.ok(step(size - 1, 0) < inside * 1.5, `across the seam ${step(size - 1, 0).toFixed(3)}, inside ${inside.toFixed(3)}`);
  const data = packSilk(woven);
  assert.equal(data.length, size * size * 4);
});
