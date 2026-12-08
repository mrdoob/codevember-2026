import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import { SPAN, rasterVeins, sampleVeins } from '../veins.js';
import { BLADE, LEAVES, MM, buildLeaves, groundHeight } from '../plants.js';
import { COCOONS, REST_GAP, buildShells, placeCocoons, sphereDirections } from '../cocoons.js';
import { KIND, buildFloss, holdParts } from '../floss.js';
import { FLOAT, LOOP, ORBIT, WAVES, fovFor, glowAt, kelvinAt, poseAt, posed, unposed, viewAt } from '../timeline.js';

// The scene, built as the page builds it, for all the tests.
const veins = rasterVeins();
const { leaves, field } = buildLeaves(veins);
const cocoons = placeCocoons(field);
const floss = buildFloss(cocoons, field);
const directions = sphereDirections(400), N = cocoons.length;

test('the veins: every channel in range, the areoles bulging between the veins', () => {
  for (const name of ['sharp', 'relief', 'puff', 'net', 'mottle']) {
    let lo = Infinity, hi = -Infinity;
    for (const v of veins[name]) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    assert.ok(lo >= 0 && hi <= 1, `${name} in [0, 1]: ${lo} to ${hi}`);
  }
  // On the midrib the blade is down; between the side veins, up.
  assert.ok(sampleVeins(veins, veins.puff, .5, 0) < .1, 'flat on the midrib');
  let high = 0;
  for (let x = .3; x < .7; x += .01) high = Math.max(high, sampleVeins(veins, veins.puff, x, .15));
  assert.ok(high > .6, `domed between the veins (${high.toFixed(2)})`);
  assert.ok(SPAN.x[0] < 0 && SPAN.x[1] > 1, 'the raster covers the whole leaf');
});

test('the leaves: face up, triangles about half a millimetre, none folded but at the teeth', () => {
  assert.equal(leaves.length, LEAVES.length);
  let triangles = 0, folded = 0, area = 0;
  for (const g of leaves) {
    const uv = g.attributes.uv.array, p = g.attributes.position.array, ix = g.index.array;
    for (let t = 0; t < ix.length; t += 3) {
      const a = ix[t], b = ix[t + 1], c = ix[t + 2];
      const cross = (uv[b * 2] - uv[a * 2]) * (uv[c * 2 + 1] - uv[a * 2 + 1]) - (uv[c * 2] - uv[a * 2]) * (uv[b * 2 + 1] - uv[a * 2 + 1]);
      if (cross >= 0) folded++;
      const ux = p[b * 3] - p[a * 3], uz = p[b * 3 + 2] - p[a * 3 + 2], vx = p[c * 3] - p[a * 3], vz = p[c * 3 + 2] - p[a * 3 + 2];
      area += Math.abs(ux * vz - uz * vx) / 2;
      triangles++;
    }
    let up = 0;
    const n = g.attributes.normal.array;
    for (let i = 1; i < n.length; i += 3) up += n[i];
    assert.ok(up / (n.length / 3) > .9, 'its normals point up');
  }
  const edge = Math.sqrt(area / triangles * 2) / MM;
  assert.ok(edge > .3 && edge < .7, `mean triangle edge ${edge.toFixed(2)} mm`);
  assert.ok(folded / triangles < 1e-3, `${folded} of ${triangles} folded`);
});

test('the leaves lie on the soil and on each other, not through them', () => {
  let below = 0, count = 0, top = 0;
  for (const g of leaves) {
    const p = g.attributes.position.array;
    for (let i = 0; i < p.length; i += 3 * 7) {
      count++;
      if (p[i + 1] < groundHeight(p[i], p[i + 2]) + BLADE * .5) below++;
      top = Math.max(top, p[i + 1]);
    }
  }
  assert.equal(below, 0, 'no leaf under the soil');
  assert.ok(top < 16 * MM, `the pile is ${(top / MM).toFixed(1)} mm high`);
});

test('the cocoons: twelve, each its own glow, resting on the leaves, none in another', () => {
  assert.equal(cocoons.length, 12);
  assert.deepEqual(COCOONS.map(c => c.order).sort((a, b) => a - b), [...COCOONS.keys()]);
  const p = [0, 0, 0], w = [0, 0, 0], l = [0, 0, 0];
  for (const c of cocoons) {
    // Its lowest point REST_GAP over what is under it (sampled as it was
    // dropped there, cocoons.js).
    let gap = Infinity;
    for (const d of sphereDirections(500)) { c.toWorld(c.surface(d, p), w); gap = Math.min(gap, w[1] - field.sample(w[0], w[2])); }
    assert.ok(Math.abs(gap - REST_GAP) < .05 * MM, `cocoon ${c.index} rests ${(gap / MM).toFixed(2)} mm up`);
    for (const o of cocoons) {
      if (o === c) continue;
      for (const d of directions) { o.toWorld(o.surface(d, p), w); assert.ok(c.level(c.toLocal(w, l)) >= 1, `${o.index} is not inside ${c.index}`); }
    }
  }
  // Close together: each within a few millimetres of another.
  for (const c of cocoons) {
    let nearest = Infinity;
    for (const o of cocoons) if (o !== c) for (const d of directions) { o.toWorld(o.surface(d, p), w); nearest = Math.min(nearest, (c.level(c.toLocal(w, l)) - 1) * Math.min(...c.half)); }
    assert.ok(nearest < 6 * MM, `cocoon ${c.index} is ${(nearest / MM).toFixed(1)} mm from the next`);
  }
  const shells = buildShells(cocoons);
  assert.equal(shells.attributes.position.count, cocoons.length * 6 * 57 * 57);
});

test('the cocoons float: off the leaves, the same every loop, smoothly, never near each other', () => {
  const p = [0, 0, 0], w = [0, 0, 0], l = [0, 0, 0], back = [0, 0, 0];
  const poses = t => cocoons.map((_, i) => poseAt(t, cocoons, i));
  // The same every loop; at 60 frames a second, no jump (a point of a shell
  // moves under a pixel a frame, 60 µm).
  let step = 0, lowest = Infinity, highest = 0, previous = poses(0);
  for (let t = 1 / 60; t <= LOOP; t += 1 / 60) {
    const now = poses(t);
    for (const c of cocoons) {
      const a = now[c.index], b = poseAt(t + LOOP, cocoons, c.index);
      assert.ok(a.turn.every((v, j) => Math.abs(v - b.turn[j]) < 1e-9) && a.move.every((v, j) => Math.abs(v - b.move[j]) < 1e-9), 'the same every loop');
      lowest = Math.min(lowest, a.move[1]); highest = Math.max(highest, a.move[1]);
      c.toWorld(c.surface([1, 0, 0], p), w);
      const x = posed(c, a, w, [0, 0, 0]), y = posed(c, previous[c.index], w, [0, 0, 0]);
      step = Math.max(step, Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]));
    }
    previous = now;
  }
  // (Leaning, each lifted besides by as much as its lowest end comes down,
  // under its half-length's rise at the steepest.)
  const leaning = Math.max(...cocoons.map(c => c.half[0])) * Math.sin(FLOAT.lean * 1.2 + FLOAT.tilt * Math.SQRT2);
  assert.ok(lowest >= FLOAT.rise - 1e-12 && highest <= FLOAT.rise + FLOAT.vary + FLOAT.swell + FLOAT.bob + leaning + 1e-12, `${(lowest / MM).toFixed(2)} to ${(highest / MM).toFixed(2)} mm up`);
  // Each leaning, its length tipped up 10° or more (the wandering at most
  // against the lean), the whole loop through.
  let flattest = Infinity;
  for (let t = 0; t < LOOP; t += 1) for (const c of cocoons) {
    const q = poseAt(t, cocoons, c.index).turn, u = posed({ centre: [0, 0, 0] }, { turn: q, move: [0, 0, 0] }, [c.R[0], c.R[1], c.R[2]]);
    flattest = Math.min(flattest, Math.abs(Math.asin(Math.min(1, Math.abs(u[1])))) * 180 / Math.PI);
  }
  assert.ok(flattest > 10, `one tipped up only ${flattest.toFixed(1)}°`);
  // Each at its own height, those nearer the middle of the pile higher: the
  // nearer half, on the mean over the loop, over the outer half.
  const mean = cocoons.map((_, i) => { let h = 0; for (let t = 0; t < LOOP; t += 1) h += poseAt(t, cocoons, i).move[1] / LOOP; return h; });
  const middle = [0, 2].map(j => cocoons.reduce((s, c) => s + c.centre[j], 0) / N), out = c => Math.hypot(c.centre[0] - middle[0], c.centre[2] - middle[1]);
  const byOut = [...cocoons].sort((a, b) => out(a) - out(b)), inner = byOut.slice(0, N / 2), outer = byOut.slice(N / 2);
  const avg = set => set.reduce((s, c) => s + mean[c.index], 0) / set.length;
  assert.ok(avg(inner) - avg(outer) > FLOAT.vary * .25, `the middle ones ${((avg(inner) - avg(outer)) / MM).toFixed(1)} mm higher`);
  assert.ok(step < .06 * MM, `${(step / MM * 1000).toFixed(1)} µm a frame at most`);
  // Every half second: each two neighbours a millimetre apart or more (the
  // surface sampled every 2 mm or so, its wrinkles 0.3 mm deep), and every
  // one well over the leaves.
  const surfaces = cocoons.map(c => directions.map(d => c.toWorld(c.surface(d, p), [0, 0, 0])));
  const pairs = [];
  for (const c of cocoons) for (const o of cocoons) if (o.index > c.index && Math.hypot(c.centre[0] - o.centre[0], c.centre[2] - o.centre[2]) < Math.max(...c.half) + Math.max(...o.half) + 3 * MM) pairs.push([c, o]);
  let nearest = Infinity, ground = Infinity;
  for (let t = 0; t < LOOP; t += .5) {
    const now = poses(t);
    for (const [c, o] of pairs) for (const [a, b] of [[c, o], [o, c]]) for (const s of surfaces[b.index]) {
      posed(b, now[b.index], s, w);
      nearest = Math.min(nearest, (a.level(a.toLocal(unposed(a, now[a.index], w, back), l)) - 1) * Math.min(...a.half));
    }
    for (const c of cocoons) for (const s of surfaces[c.index]) { posed(c, now[c.index], s, w); ground = Math.min(ground, w[1] - field.sample(w[0], w[2])); }
  }
  assert.ok(nearest > 1 * MM, `two of them ${(nearest / MM).toFixed(2)} mm apart`);
  assert.ok(ground > 4 * MM, `one ${(ground / MM).toFixed(2)} mm over the leaves`);
});

test('the floss: every thread outside the shells and above the leaves, each kind there', () => {
  const kinds = new Array(8).fill(0), w = [0, 0, 0], l = [0, 0, 0];
  let inside = 0, below = 0, starts = 0;
  for (let i = 0; i < floss.count; i++) {
    const kind = floss.extra[i * 4 + 1];
    kinds[kind % 8]++;
    if (kind >= 8) starts++;
    w[0] = floss.points[i * 4]; w[1] = floss.points[i * 4 + 1]; w[2] = floss.points[i * 4 + 2];
    for (const c of cocoons) if (c.level(c.toLocal(w, l)) < .995) { inside++; break; }
    if (w[1] < field.sample(w[0], w[2]) - 1e-6) below++;
    const width = floss.extra[i * 4 + 2];
    assert.ok(width >= 10e-6 && width < 200e-6);
  }
  assert.equal(inside, 0, 'no thread inside a shell');
  assert.equal(below, 0, 'no thread under the leaves');
  assert.equal(starts, floss.strands, 'every thread marks its start');
  // What holds each point as they float: on a shell, its own cocoon; across
  // the air, between the shell it leaves and the one, or the leaf, it goes
  // to; at the leaf end of a thread down to them, the leaf.
  const toLeaves = [];
  for (let i = 0; i < floss.count; i++) {
    const { a, b, ground, s } = holdParts(floss.held[i]), kind = floss.extra[i * 4 + 1] % 8;
    assert.ok(a < N && b < N && s >= 0 && s <= 1);
    if (kind !== KIND.bridge && kind !== KIND.anchor) assert.ok(a === floss.points[i * 4 + 3] && s === 0 && !ground, `point ${i} held by ${a}, ${s}`);
    if (kind === KIND.bridge) assert.ok(!ground);
    if (kind === KIND.anchor && ground && s > .97) toLeaves.push(floss.points[i * 4 + 1] - field.sample(floss.points[i * 4], floss.points[i * 4 + 2]));
  }
  // (Most of them: one may end over a leaf's raised edge.)
  toLeaves.sort((x, y) => x - y);
  assert.ok(toLeaves.length > 50 && toLeaves[toLeaves.length >> 1] < .5 * MM, `${toLeaves.length} points held by the leaves, half under ${(toLeaves[toLeaves.length >> 1] / MM).toFixed(2)} mm up`);
  for (const kind of Object.values(KIND)) assert.ok(kinds[kind] > 1000, `kind ${kind}: ${kinds[kind]} points`);
});

test('the loop: the camera and the glows come back exactly, and move smoothly', () => {
  const a = new Vector3(), b = new Vector3(), ta = new Vector3(), tb = new Vector3();
  for (let t = 0; t < LOOP; t += 7.3) {
    viewAt(t, a, ta); viewAt(t + LOOP, b, tb);
    assert.ok(a.distanceTo(b) < 1e-9 && ta.distanceTo(tb) < 1e-9);
    for (let order = 0; order < N; order++) assert.ok(Math.abs(glowAt(t, order, N) - glowAt(t + LOOP, order, N)) < 1e-9);
  }
  // At 60 frames a second, no jump.
  let step = 0, glowStep = 0;
  viewAt(0, a, ta);
  for (let t = 1 / 60; t <= LOOP; t += 1 / 60) {
    viewAt(t, b, tb); step = Math.max(step, a.distanceTo(b)); a.copy(b);
    for (let order = 0; order < N; order++) glowStep = Math.max(glowStep, Math.abs(glowAt(t, order, N) - glowAt(t - 1 / 60, order, N)));
  }
  assert.ok(step < .0006, `the camera moves at most ${(step * 1000).toFixed(2)} mm a frame`);
  assert.ok(glowStep < .02, `a glow changes at most ${glowStep.toFixed(3)} a frame`);
});

test('the glows: two or three lit at a time, each in its turn, warmer as they dim', () => {
  let lit = 0, samples = 0, fewest = N, most = 0;
  const peaks = new Array(N).fill(0);
  for (let t = 0; t < LOOP; t += .25) {
    let now = 0;
    for (let order = 0; order < N; order++) { const g = glowAt(t, order, N); if (g > .5) now++; peaks[order] = Math.max(peaks[order], g); }
    lit += now; samples++; fewest = Math.min(fewest, now); most = Math.max(most, now);
  }
  const mean = lit / samples;
  assert.ok(mean > 2 && mean < 3.2, `${mean.toFixed(2)} lit on average`);
  assert.ok(fewest >= 1 && most <= 4, `between ${fewest} and ${most} lit`);
  for (const p of peaks) assert.ok(p > .95, 'every one comes to its full glow');
  assert.ok(kelvinAt(.1) < kelvinAt(1) && kelvinAt(1) <= 3200);
  assert.equal(WAVES, 4);
});

test('the orbit keeps the cocoons in view, on any screen', () => {
  const camera = new PerspectiveCamera(24, 1, .01, 4), target = new Vector3(), p = new Vector3();
  for (const aspect of [16 / 9, 4 / 3, 1, 9 / 19.5]) {
    camera.aspect = aspect; camera.fov = fovFor(aspect); camera.updateProjectionMatrix();
    for (let t = 0; t < LOOP; t += 3) {
      viewAt(t, camera.position, target, aspect);
      camera.lookAt(target); camera.updateMatrixWorld();
      // (Each where it floats then.)
      for (const c of cocoons) for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]]) {
        const s = posed(c, poseAt(t, cocoons, c.index), c.toWorld(c.surface(d, [0, 0, 0])));
        p.set(...s).project(camera);
        assert.ok(Math.abs(p.x) < 1 && Math.abs(p.y) < 1, `at ${t} s, aspect ${aspect.toFixed(2)}: cocoon ${c.index} is in view (${p.x.toFixed(2)}, ${p.y.toFixed(2)})`);
      }
    }
  }
  assert.ok(ORBIT.elevation - ORBIT.swing >= 4 && ORBIT.elevation + ORBIT.swing <= 32);
});
