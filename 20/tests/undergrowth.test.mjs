import test from 'node:test';
import assert from 'node:assert/strict';
import { rasterVeins } from '../veins.js';
import { MM, buildLeaves, groundHeight } from '../plants.js';
import { placeCocoons } from '../cocoons.js';
import { MAX_TRIANGLES, MAX_VERTICES, buildMeshlets, decodeNormal, encodeNormal } from '../meshlets.js';
import { buildUndergrowth, mossTuft, placeOf, sporophyte, surfaceOf } from '../undergrowth.js';
import { packDew, placeDew } from '../dew.js';

const veins = rasterVeins();
const { field } = buildLeaves(veins);
const cocoons = placeCocoons(field);
const undergrowth = buildUndergrowth(field, cocoons);
const dew = placeDew(field, cocoons, undergrowth);
const { library } = undergrowth;
const top = surfaceOf(field);

// Every vertex of every instance of the prototypes named `name`, in the
// world (each `every`th).
function* placed(name, every = 1) {
  const out = [0, 0, 0], p = [0, 0, 0];
  for (const [i, inst] of library.instances.entries()) {
    const proto = library.prototypes[inst.prototype];
    if (proto.name !== name) continue;
    const q = proto.mesh.position;
    for (let k = 0; k < q.length; k += 3 * every) {
      p[0] = q[k]; p[1] = q[k + 1]; p[2] = q[k + 2];
      yield { instance: i, inst, at: placeOf(library, i, p, out), reach: Math.hypot(...p) * inst.scale };
    }
  }
}

test('meshlets: every triangle in exactly one, within the limits, inside its bound', () => {
  for (const mesh of [sporophyte(5, { length: 20 * MM, nod: 1, ripe: .5 }).mesh, mossTuft(3, 4 * MM).mesh]) {
    const meshlets = buildMeshlets(mesh, { reach: 30 * MM });
    const seen = new Map();
    for (let i = 0; i < mesh.index.length; i += 3) {
      const key = [mesh.index[i], mesh.index[i + 1], mesh.index[i + 2]].join();
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    let triangles = 0;
    for (const m of meshlets) {
      assert.ok(m.triangles.length <= MAX_TRIANGLES && m.vertices.length <= MAX_VERTICES, 'within the limits');
      const [cx, cy, cz, r] = m.sphere;
      for (const v of m.vertices) {
        const d = Math.hypot(mesh.position[v * 3] - cx, mesh.position[v * 3 + 1] - cy, mesh.position[v * 3 + 2] - cz);
        assert.ok(d <= r * (1 + 1e-6) + 1e-9, 'inside its bound');
      }
      for (const tri of m.triangles) {
        for (const local of tri) assert.ok(local < m.vertices.length);
        const key = tri.map(l => m.vertices[l]).join();
        assert.ok(seen.get(key) > 0, 'a triangle of the mesh, once');
        seen.set(key, seen.get(key) - 1);
        triangles++;
      }
    }
    assert.equal(triangles, mesh.index.length / 3, 'all of them');
  }
});

test('meshlets: normals packed in 24 bits come back within a degree', () => {
  for (let i = 0; i < 2000; i++) {
    const z = Math.cos(i * 2.399963), r = Math.sqrt(1 - z * z), a = i * .618034 * Math.PI * 2;
    const n = [r * Math.cos(a), z, r * Math.sin(a)], back = decodeNormal(encodeNormal(...n));
    assert.ok(n[0] * back[0] + n[1] * back[1] + n[2] * back[2] > Math.cos(Math.PI / 180));
  }
});

test('meshlets: the packed library points only at what it holds; levels of detail meet', () => {
  const packed = library.pack(), meshletCount = packed.meshlets.length / 4, instanceCount = packed.transforms.length / 8;
  for (let e = 0; e < packed.entryCount; e++) assert.ok(packed.entries[e * 2] < instanceCount && packed.entries[e * 2 + 1] < meshletCount);
  for (let m = 0; m < meshletCount; m++) {
    const [first, firstTriangle, count] = packed.meshlets.subarray(m * 4, m * 4 + 3);
    assert.ok(count > 0 && count <= MAX_TRIANGLES);
    const vertices = (m + 1 < meshletCount ? packed.meshlets[m * 4 + 4] : packed.vertices.length / 4) - first;
    for (let t = firstTriangle; t < firstTriangle + count; t++) for (let c = 0; c < 3; c++) assert.ok((packed.triangles[t] >> c * 8 & 255) < vertices);
  }
  // The moss's three levels: each drawn from where the one before stops.
  const bands = library.prototypes.filter(p => p.name.startsWith('tuft')).map(p => [Number(p.name.slice(5)), p.near, p.far]);
  for (const [level, near, far] of bands) {
    const next = bands.find(b => b[0] === level + 1 && b[1] === far);
    assert.ok(level === 2 ? far >= 1 : next, `level ${level} meets the next at ${far} m`);
    if (level === 0) assert.equal(near, 0);
  }
});

test('the undergrowth: on the soil, round the leaves, none of it in a cocoon', () => {
  const { tufts, fruiting } = undergrowth.counts;
  assert.ok(tufts > 2000 && fruiting > 100, JSON.stringify(undergrowth.counts));
  const local = [0, 0, 0];
  // The sporophytes clear of the cocoons.
  for (const { at } of placed('sporophyte', 2)) for (const c of cocoons) assert.ok(c.level(c.toLocal(at, local)) > 1.05, 'a sporophyte in a cocoon');
  // The moss on bare soil, not on the leaves.
  for (const inst of library.instances) {
    if (!library.prototypes[inst.prototype].name.startsWith('tuft')) continue;
    const [x, y, z] = inst.position;
    assert.ok(Math.abs(y - groundHeight(x, z)) < 1 * MM, 'a tuft off the soil');
    assert.ok(top(x, z) < groundHeight(x, z) + .1 * MM, 'a tuft on a leaf');
  }
});

test('the dew: drops on the leaves where they lie, round, small; others at the tips, and on the sorrel and the bonnets', () => {
  const onLeaves = dew.filter(d => d.onLeaf && !d.onPlant), hanging = dew.filter(d => !d.onLeaf), onPlants = dew.filter(d => d.onPlant);
  assert.ok(onLeaves.length > 200 && hanging.length > 1000 && onPlants.length > 100, `${onLeaves.length} on the leaves, ${hanging.length} hanging, ${onPlants.length} on the plants`);
  // Those on the plants: sitting up on a face not too steep, small, off the
  // soil.
  for (const d of onPlants) {
    const base = d.centre.map((c, j) => c + d.axis[j] * d.squash * d.radius * d.cos), width = d.radius * Math.sqrt(1 - d.cos * d.cos);
    assert.ok(d.axis[1] >= .6 && width >= .08 * MM && width <= 1.3 * MM && d.squash > .9, `${(width / MM).toFixed(2)} mm across, facing ${d.axis[1].toFixed(2)} up`);
    assert.ok(base[1] > groundHeight(base[0], base[2]), 'a drop on a plant under the soil');
  }
  const local = [0, 0, 0];
  for (const d of onLeaves) {
    const base = d.centre.map((c, j) => c + d.axis[j] * d.squash * d.radius * d.cos);
    const width = d.radius * Math.sqrt(1 - d.cos * d.cos);
    // Standing on the leaf, a little into it; on a leaf, not the soil.
    assert.ok(Math.abs(base[1] - field.sample(base[0], base[2])) < .05 * MM, 'on the leaf');
    assert.ok(field.sample(base[0], base[2]) > groundHeight(base[0], base[2]) + .2 * MM, 'on a leaf, not the soil');
    assert.ok(width >= .1 * MM && width <= 2.1 * MM, `${(width / MM).toFixed(2)} mm across`);
    // Under the capillary length (2.7 mm): flattened a little at most (by
    // a tenth, the largest, 2 mm across the base: Bond number 0.55).
    assert.ok(d.squash > .85 && d.squash <= 1, `squashed to ${d.squash.toFixed(3)}`);
    assert.ok(d.cos > Math.cos(96 * Math.PI / 180) && d.cos < Math.cos(74 * Math.PI / 180), 'its contact angle');
    for (const c of cocoons) assert.ok(c.level(c.toLocal(d.centre, local)) > 1, 'in a cocoon');
  }
  // None on another.
  for (let i = 0; i < onLeaves.length; i++) for (let j = i + 1; j < onLeaves.length; j++) {
    const a = onLeaves[i], b = onLeaves[j];
    const wa = a.radius * Math.sqrt(1 - a.cos * a.cos), wb = b.radius * Math.sqrt(1 - b.cos * b.cos);
    assert.ok(Math.hypot(a.centre[0] - b.centre[0], a.centre[2] - b.centre[2]) > (wa + wb) * .95, 'two drops in one');
  }
  for (const d of hanging) {
    assert.ok(d.cos === -1 && d.radius <= .8 * MM, `hanging, ${(d.radius / MM).toFixed(2)} mm`);
    assert.ok(d.centre[1] - d.radius > groundHeight(d.centre[0], d.centre[2]), 'a hanging drop in the soil');
  }
  // Packed for the GPU, three vec4 each.
  const packed = packDew(dew);
  assert.equal(packed.length, dew.length * 12);
  dew.forEach((d, i) => assert.deepEqual([...packed.subarray(i * 12, i * 12 + 12)], [...d.centre, d.radius, ...d.axis, d.cos, d.squash, d.onLeaf ? 1 : 0, 0, 0].map(Math.fround)));
});
