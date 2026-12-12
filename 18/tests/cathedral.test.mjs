import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCathedral, derived, M, NAVE } from '../cathedral.js';
import { MeshBuilder } from '../geometry.js';

const surfaces = [], shafts = [];
class RecordedBuilder extends MeshBuilder {
  surface(S, nu, nv, ...rest) {
    surfaces.push({ S, nu, nv });
    super.surface(S, nu, nv, ...rest);
  }
  lathe(points, x, z, ...rest) {
    if (points.length === 2 && points[0][0] === points[1][0]) shafts.push({ r: points[0][0], x, z, top: points[1][1] });
    super.lathe(points, x, z, ...rest);
  }
}
const cathedral = buildCathedral({ Builder: RecordedBuilder });
const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const pointKey = p => p.map(v => Math.round(v * 1e4)).join(',');
const edgeKey = (a, b) => [pointKey(a), pointKey(b)].sort().join('/');
const edges = new Map();
for (const { S, nu, nv } of surfaces) {
  for (const [sample, count] of [[t => S(t, 0), nu], [t => S(0, t), nv], [t => S(1, t), nv]]) {
    const a = sample(0), b = sample(1);
    if (distance(a, b) < 1e-5) continue;
    const points = Array.from({ length: count + 1 }, (_, i) => sample(i / count));
    if (pointKey(a) > pointKey(b)) points.reverse();
    const key = edgeKey(a, b);
    if (!edges.has(key)) edges.set(key, []);
    edges.get(key).push(points);
  }
}

function assertPaired(a, b) {
  const pair = edges.get(edgeKey(a, b));
  assert.equal(pair?.length, 2, `Unjoined roof boundary ${a} → ${b}`);
}

test('shared vault edges have identical sampled vertices, including asymmetric bays', () => {
  let pairs = 0;
  for (const [key, group] of edges) {
    if (group.length !== 2) continue;
    pairs++;
    const [a, b] = group;
    assert.equal(a.length, b.length, `Different tessellation on ${key}`);
    for (let i = 0; i < a.length; i++) assert.ok(distance(a[i], b[i]) < 1e-4, `Roof crack on ${key} at vertex ${i}`);
  }
  assert.ok(pairs > 350);
});

test('all four crossing openings connect to the neighboring vaults', () => {
  for (const z of [0, 2 * M]) assertPaired([-M, NAVE.vaultSpring, z], [M, NAVE.vaultSpring, z]);
  for (const x of [-M, M]) assertPaired([x, NAVE.vaultSpring, 0], [x, NAVE.vaultSpring, 2 * M]);
});

test('the ambulatory joins the choir aisles and all seven chapel mouths', () => {
  const az = derived.choirEnd;
  for (const sign of [-1, 1]) assertPaired([sign * (M + NAVE.wall / 2), NAVE.aisleSpring, az], [sign * 2 * M, NAVE.aisleSpring, az]);
  const ring = k => [Math.cos(Math.PI * k / NAVE.apseSides) * 2 * M, NAVE.aisleSpring, az + Math.sin(Math.PI * k / NAVE.apseSides) * 2 * M];
  for (let k = 0; k < NAVE.apseSides; k++) assertPaired(ring(k), ring(k + 1));
});

test('both halves of the apse shell weld to the last choir arch', () => {
  const r = M - NAVE.wall / 2, z = derived.choirEnd, boss = [0, derived.crown - .3, z];
  const left = [-r, NAVE.vaultSpring, z], right = [r, NAVE.vaultSpring, z];
  const choir = edges.get(edgeKey(left, right));
  assert.equal(choir?.length, 1);
  const halfEdges = [left, right].map(p => edges.get(edgeKey(p, boss)));
  assert.ok(halfEdges.every(group => group?.length === 1));
  const apsePoints = halfEdges.flat(2);
  assert.equal(choir[0].length, halfEdges[0][0].length + halfEdges[1][0].length - 1);
  for (const p of choir[0]) assert.ok(apsePoints.some(q => distance(p, q) < 1e-4), `Unwelded apse vertex ${p}`);
});

test('the Lady chapel straight bay joins its apse without a folded crown', () => {
  const half = 2 * M * Math.sin(Math.PI / (2 * NAVE.apseSides));
  const z = derived.choirEnd + 2 * M * Math.cos(Math.PI / (2 * NAVE.apseSides)) + 6.9;
  const r = half - NAVE.outerWall / 2;
  const left = [-r, NAVE.aisleSpring, z], right = [r, NAVE.aisleSpring, z];
  const boss = [0, derived.aisleCrown - .3, z];
  const chord = edges.get(edgeKey(left, right));
  assert.equal(chord?.length, 1);
  const halves = [left, right].map(p => edges.get(edgeKey(p, boss)));
  assert.ok(halves.every(group => group?.length === 1));
  const apsePoints = halves.flat(2);
  for (const p of chord[0]) assert.ok(apsePoints.some(q => distance(p, q) < 1e-4), `Unwelded Lady chapel vertex ${p}`);
  for (const { S } of surfaces) {
    const crown = S(.5, 1)[1];
    for (let u = 0; u <= 20; u++) for (let v = 0; v <= 20; v++) {
      assert.ok(S(u / 20, v / 20)[1] <= crown + 1e-4, 'A vault folds above its crown');
    }
  }
});

test('the apse chord has its two supports and choir aisle piers have eight shafts', () => {
  for (const sign of [-1, 1]) assert.ok(cathedral.piers.some(([x, z]) => Math.abs(x - sign * M) < 1e-4 && Math.abs(z - derived.choirEnd) < 1e-4));
  for (const sign of [-1, 1]) {
    const x = sign * 2 * M, z = 4 * M;
    const attached = shafts.filter(s => s.r < .3 && Math.hypot(s.x - x, s.z - z) < .8 && Math.abs(s.top - (NAVE.aisleSpring - .55)) < 1e-4);
    assert.equal(attached.length, 8);
    assert.equal(attached.filter(s => s.r > .15).length, 4);
  }
});

test('shaft and vault masonry tags survive geometry batching', () => {
  const counts = [0, 0, 0];
  for (const geometry of cathedral.stone) {
    const tag = geometry.getAttribute('tag');
    for (let i = 0; i < tag.count; i++) {
      const kind = tag.getX(i);
      assert.ok(Number.isInteger(kind) && kind >= 0 && kind < counts.length);
      counts[kind]++;
    }
    // Interpolating a tag across a face would switch the material's
    // projection within that triangle instead of at a masonry boundary.
    const index = geometry.index.array;
    for (let i = 0; i < index.length; i += 3) {
      assert.equal(tag.getX(index[i]), tag.getX(index[i + 1]));
      assert.equal(tag.getX(index[i]), tag.getX(index[i + 2]));
    }
  }
  assert.ok(counts.every(count => count > 0));
});
