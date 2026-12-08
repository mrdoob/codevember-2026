import test from 'node:test';
import assert from 'node:assert/strict';
import { ELASTICA, PINNED, pinnedAt } from '../floss.js';

// The complete elliptic integrals K(k) and E(k), by the arithmetic-geometric
// mean, for checking the elastica against its closed form.
function elliptic(k) {
  let a = 1, b = Math.sqrt(1 - k * k), c = k, sum = c * c / 2, power = .5;
  for (let i = 0; i < 20; i++) {
    c = (a - b) / 2; [a, b] = [(a + b) / 2, Math.sqrt(a * b)];
    power *= 2; sum += power * c * c;
  }
  const K = Math.PI / (2 * a);
  return { K, E: K * (1 - sum) };
}

test('the elastica: flat at both ends, never under them, as wide as the closed form says', () => {
  let last = Infinity;
  for (const shape of ELASTICA) {
    const n = shape.x.length - 1, h = 1 / n;
    // Back down where it started, and flat there (the slope over the last
    // step of the 64 no more than the curve's turn over it).
    assert.ok(Math.abs(shape.y[n]) < 1e-6, `ends on the ground (${shape.y[n]})`);
    assert.ok(Math.abs(shape.y[1] - shape.y[0]) / h < .2 && Math.abs(shape.y[n] - shape.y[n - 1]) / h < .2, 'held flat at both ends');
    for (const y of shape.y) assert.ok(y >= 0);
    // The way across, as a share of its length: 2E(k)/K(k) − 1, k = sin(α/2).
    const { K, E } = elliptic(Math.sin(shape.amplitude / 2));
    assert.ok(Math.abs(shape.chord - (2 * E / K - 1)) < 1e-4, `chord ${shape.chord.toFixed(5)}, closed form ${(2 * E / K - 1).toFixed(5)}`);
    assert.ok(shape.chord < last, 'narrower the steeper it climbs');
    last = shape.chord;
  }
});

test('the elastica pinned at both ends: from one end to the other, as long as it should be', () => {
  for (const p of PINNED) {
    // Each quarter of the swing goes as far across as any other, so the
    // middle half of it as much, for its length, as the whole.
    assert.ok(Math.abs(p.ratio - p.shape.chord) < 1e-3, `${p.ratio} against ${p.shape.chord}`);
    const a = pinnedAt(p, 0, [0, 0]), b = pinnedAt(p, 1, [0, 0]);
    assert.ok(Math.hypot(a[0], a[1]) < 1e-9 && Math.hypot(b[0] - 1, b[1]) < 1e-6, 'from (0, 0) to (1, 0)');
    // Its length, over the way across, is 1 / ratio.
    let length = 0;
    const q = [0, 0], r = [0, 0];
    for (let i = 1; i <= 256; i++) {
      pinnedAt(p, (i - 1) / 256, q); pinnedAt(p, i / 256, r);
      assert.ok(r[1] >= -1e-9, 'never under the way across');
      length += Math.hypot(r[0] - q[0], r[1] - q[1]);
    }
    assert.ok(Math.abs(length * p.ratio - 1) < 2e-3, `length ${length.toFixed(4)}, ratio ${p.ratio.toFixed(4)}`);
  }
});
