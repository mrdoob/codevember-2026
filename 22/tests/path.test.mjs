import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arriving, createPath } from '../path.js';
import { BALLS, COLUMN, COLUMNS, HALF, HEIGHT, LIGHT } from '../room.js';

const seeded = seed => () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };

test('the light stays in the room and out of everything in it', () => {
  for (const seed of [1, 7, 42]) {
    const path = createPath({ random: seeded(seed) });
    let bounces = 0;
    for (let i = 0; i < 30000; i++) {
      bounces += path.advance(1 / 60).length;
      const [x, y, z] = path.position, slack = LIGHT - 1e-3;
      assert.ok(Math.abs(x) <= HALF[0] - slack && y >= slack && y <= HEIGHT - slack && Math.abs(z) <= HALF[2] - slack);
      for (const [cx, cz] of COLUMNS) assert.ok(Math.hypot(x - cx, z - cz) >= COLUMN + slack);
      for (const [bx, bz, r] of BALLS) assert.ok(Math.hypot(x - bx, y - r, z - bz) >= r + slack);
    }
    assert.ok(bounces > 100 && bounces < 1000, `${bounces} bounces in 500 s`);
  }
});

test('light arrives as late as its distance says', () => {
  const random = seeded(3), path = createPath({ random }), c = 9;
  for (let i = 0; i < 2000; i++) {
    path.advance(random() * .2);
    if (i % 50 === 0) path.send([random() * 8 - 4, random() * 6 + .5, random() * 16 - 8]);
    const x = [(random() * 2 - 1) * HALF[0], random() * HEIGHT, (random() * 2 - 1) * HALF[2]];
    const from = arriving(path.legs, x, path.time, c);
    assert.ok(from);
    assert.ok(from.time <= path.time + 1e-9);
    const distance = Math.hypot(...x.map((v, k) => v - from.position[k]));
    assert.ok(Math.abs(distance - c * (path.time - from.time)) < 1e-6);
  }
});
