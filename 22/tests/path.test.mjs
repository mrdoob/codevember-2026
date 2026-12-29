import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arriving, createPath } from '../path.js';
import { clearance, COLUMN, LIGHT, SPRING } from '../room.js';

const seeded = seed => () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };

test('the light skips on over the water, under the vaults and between the columns', () => {
  for (const seed of [1, 7, 42]) {
    const path = createPath({ random: seeded(seed) }), start = path.position[2];
    let touches = 0;
    for (let i = 0; i < 30000; i++) {
      touches += path.advance(1 / 60).length;
      const [x, y, z] = path.position;
      assert.ok(y >= LIGHT - 1e-6 && y < SPRING && Math.abs(x) < 6);
      assert.ok(clearance([x, z], [x, z]) > COLUMN + LIGHT);
    }
    assert.ok(touches > 180 && touches < 500, `${touches} touches in 500 s`);
    assert.ok(path.position[2] < start - 250);
  }
});

test('light arrives as late as its distance says', () => {
  const random = seeded(3), path = createPath({ random }), c = 9;
  for (let i = 0; i < 3000; i++) {
    path.advance(random() * .2);
    const [px, , pz] = path.position;
    if (i % 40 === 0) path.send([px + random() * 4 - 2, pz + random() * 4 - 2]);
    const x = [px + random() * 30 - 15, random() * 5, pz + random() * 30 - 15], from = arriving(path.hops, x, path.time, c);
    assert.ok(from);
    const distance = Math.hypot(...x.map((v, k) => v - from.position[k]));
    assert.ok(Math.abs(distance - c * (path.time - from.time)) < 1e-2, `${distance - c * (path.time - from.time)}`);
  }
});
