import test from 'node:test';
import assert from 'node:assert/strict';
import { MM, SPEC, buildBolt, buildHead, buildNut, markingStrokes, roundedProfile, threadProfiles } from '../fastener.js';

const bolt = buildBolt(SPEC, { marking: ['A2-70', 'CV'] }), nut = buildNut();
const finite = g => [g.attributes.position.array, g.attributes.normal.array].every(a => a.every(Number.isFinite));

test('every part builds whole: finite positions and unit normals', () => {
  for (const g of [bolt.head, bolt.shank, nut]) {
    assert.ok(finite(g));
    const n = g.attributes.normal.array;
    for (let i = 0; i < n.length; i += 3 * 97) assert.ok(Math.abs(Math.hypot(n[i], n[i + 1], n[i + 2]) - 1) < 1e-3);
    assert.ok(g.index.array.every(i => i < g.attributes.position.count));
  }
});

test('the nut\'s thread clears the bolt\'s all round, by the clearance give or take its rounding', () => {
  const { bolt: b, nut: n } = threadProfiles(SPEC);
  let least = Infinity;
  for (let i = 0; i < b.length; i++) least = Math.min(least, n[i] - b[i]);
  assert.ok(least > .03 && least <= SPEC.gap + 1e-9, `closest ${least.toFixed(4)} mm`);
});

test('the knocks on the crests only take metal away', () => {
  const P = bolt.shank.attributes.position.array;
  let most = 0;
  for (let i = 0; i < P.length; i += 3) most = Math.max(most, Math.hypot(P[i], P[i + 2]));
  assert.ok(most <= SPEC.d / 2 * MM + 1e-6);
});

test('the marking stands 0.2 mm proud of the head\'s end, inside its chamfer', () => {
  const P = bolt.head.attributes.position.array;
  let low = 0, reach = 0;
  for (let i = 0; i < P.length; i += 3) if (P[i + 1] < -1e-6) { low = Math.min(low, P[i + 1]); reach = Math.max(reach, Math.hypot(P[i], P[i + 2])); }
  assert.ok(Math.abs(-low / MM - .2) < 1e-3);
  assert.ok(reach / MM < SPEC.dw / 2 * .975 - .5);
  // Each class's strokes fit the face; an unmarked head is flat.
  for (const mark of ['8.8', '10.9', 'A2-70', 'A4-80', 'GR5']) {
    for (const [x0, z0, x1, z1] of markingStrokes([mark, 'CV'])) assert.ok(Math.hypot(x0, z0) < 9 && Math.hypot(x1, z1) < 9, mark);
  }
  const plain = buildHead(SPEC, { marking: [null, null] }).attributes.position.array;
  for (let i = 1; i < plain.length; i += 3) assert.ok(plain[i] > -1e-6);
});

test('a rounded corner meets both its sides tangentially', () => {
  const points = roundedProfile([[0, 0], [10, 0, 1], [10, 10]], [{ kind: 0, tangent: 'up', n: 4 }, { kind: 1, tangent: 'up', n: 4 }], 8);
  // The arc's points are all one radius from (9, 1).
  const arc = points.filter(q => q.rho > 9 + 1e-9 && q.y < 1 - 1e-9);
  assert.ok(arc.length >= 6);
  for (const q of arc) assert.ok(Math.abs(Math.hypot(q.rho - 9, q.y - 1) - 1) < 1e-9);
  assert.equal(points.length, 4 + 8 + 4 + 1);
});
