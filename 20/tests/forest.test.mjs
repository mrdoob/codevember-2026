import test from 'node:test';
import assert from 'node:assert/strict';
import { groundHeight } from '../plants.js';
import { CLEAR, buildTrees, inView, placeTrees, rootPath, terrainHeight } from '../forest.js';
import { GUSTS, airAt } from '../wind.js';
import { LOOP, viewAt } from '../timeline.js';

const trees = placeTrees();

test('the forest floor: the soil itself within 45 cm, rising a little beyond', () => {
  for (let a = 0; a < Math.PI * 2; a += .2) for (const r of [.05, .2, .3, .44]) {
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    assert.equal(terrainHeight(x, z), groundHeight(x, z), `flat at ${r} m`);
  }
  for (let a = 0; a < Math.PI * 2; a += .2) for (const r of [2, 3, 6]) {
    const x = Math.cos(a) * r, z = Math.sin(a) * r, rise = terrainHeight(x, z) - groundHeight(x, z);
    assert.ok(rise > -.06 && rise < .12, `${(rise * 100).toFixed(1)} cm up at ${r} m`);
  }
});

test('the trees: four old ones close round, three behind, the wood beyond where the camera sees it, all apart, nothing of them where the camera goes on any screen', () => {
  // The wood: a dozen or so, near to far, every one of them seen (a
  // quarter of it or more) from three places or more.
  const wood = trees.slice(7);
  assert.ok(wood.length >= 8 && wood.length <= 60, `${wood.length} in the wood`);
  assert.ok(Math.max(...wood.map(t => Math.hypot(...t.at))) > 8, 'some far off');
  for (const t of wood) assert.ok(inView(trees, t) >= 3, `tree ${t.index} not seen`);
  assert.equal(trees.filter(t => Math.hypot(...t.at) < 1.2 && t.radius >= .3).length, 4);
  assert.equal(trees.filter(t => Math.hypot(...t.at) < 2.4 && t.radius >= .25).length, 7);
  for (const [i, a] of trees.entries()) for (const b of trees.slice(i + 1)) {
    assert.ok(Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) > (a.radius + b.radius) * 1.5, 'trunks apart');
  }
  // No root, all along the way it wanders, into another tree's foot.
  for (const a of trees) for (const root of a.roots) for (const b of trees) if (b !== a) {
    for (const { p, rr } of rootPath(a, root, 32)) assert.ok(Math.hypot(p[0] - b.at[0], p[2] - b.at[1]) - rr > b.radius * 1.42, `a root of tree ${a.index} in tree ${b.index}`);
  }
  // The camera's round, on the narrowest screen (a phone's, upright): no
  // part of a tree, root or trunk, comes within 3.5 cm of it.
  const eye = { set(x, y, z) { this.v = [x, y, z]; } };
  let widest = 0;
  for (let t = 0; t < LOOP; t += .5) { viewAt(t, eye, { set() {} }, .45); widest = Math.max(widest, Math.hypot(eye.v[0], eye.v[2])); }
  assert.ok(widest < CLEAR - .035, `the camera ${widest.toFixed(3)} m out`);
  const p = buildTrees(trees).attributes.position.array;
  let nearest = Infinity;
  // (Up to a metre: higher, a trunk leaning in over the clearing may.)
  for (let i = 0; i < p.length; i += 3) if (p[i + 1] < 1) nearest = Math.min(nearest, Math.hypot(p[i], p[i + 2]));
  assert.ok(nearest > CLEAR - .01, `a tree ${nearest.toFixed(3)} m from the middle`);
});

test('the wind: the same every loop, still between the gusts', () => {
  for (let t = 0; t < LOOP; t += .37) for (const [x, z] of [[.1, .2], [-.3, .1], [.2, -.4]]) {
    const a = airAt(t, x, z), b = airAt(t + LOOP, x, z);
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-12, `the same a loop later, at ${t} s`);
    assert.ok(Math.hypot(...a) <= 1.01, `within the strongest at ${t} s`);
  }
  // Between the gusts, the calm's faint drift only.
  const calm = GUSTS.reduce((t, g) => Math.max(t, g.at + g.length + 3), 0);
  if (calm < LOOP) assert.ok(Math.hypot(...airAt(calm, 0, 0)) < .02, 'still between gusts');
});

test('the moss out to the trees: on the floor or on a root, none in a trunk, some on the roots', async () => {
  const { rasterVeins } = await import('../veins.js');
  const { buildLeaves, scatterLeaves } = await import('../plants.js');
  const { placeCocoons } = await import('../cocoons.js');
  const { buildUndergrowth } = await import('../undergrowth.js');
  const { trunkRound } = await import('../forest.js');
  const veins = rasterVeins(), { field } = buildLeaves(veins);
  const fallen = scatterLeaves(field, veins, { trees, foot: (tree, a) => trunkRound(tree, 0)(a), terrain: terrainHeight });
  const { library, counts } = buildUndergrowth(field, placeCocoons(field), { litter: fallen.litter, trees, terrain: terrainHeight });
  assert.ok(counts.outer > 3000, JSON.stringify(counts));
  const feet = trees.map(tree => trunkRound(tree, 0)), roots = trees.flatMap(tree => tree.roots.map(root => rootPath(tree, root, 24)));
  // The top of a root at (x, z), as high as it stands there.
  const rootTop = (x, z) => {
    let best = -Infinity;
    for (const path of roots) for (let k = 0; k < path.length - 1; k++) {
      const a = path[k], b = path[k + 1], ex = b.p[0] - a.p[0], ez = b.p[2] - a.p[2];
      const f = Math.min(1, Math.max(0, ((x - a.p[0]) * ex + (z - a.p[2]) * ez) / Math.max(ex * ex + ez * ez, 1e-12)));
      const rr = a.rr + (b.rr - a.rr) * f, h = Math.hypot(x - a.p[0] - ex * f, z - a.p[2] - ez * f);
      if (h < rr) best = Math.max(best, a.p[1] + (b.p[1] - a.p[1]) * f + Math.sqrt(rr * rr - h * h));
    }
    return best;
  };
  let raised = 0;
  for (const inst of library.instances) {
    if (!library.prototypes[inst.prototype].name.startsWith('tuft')) continue;
    const [x, y, z] = inst.position;
    if (Math.hypot(x, z) < .27) continue;
    trees.forEach((tree, i) => {
      const dx = x - tree.at[0], dz = z - tree.at[1];
      assert.ok(Math.hypot(dx, dz) > feet[i](Math.atan2(dz, dx)), `a tuft in a trunk's foot at ${x.toFixed(3)}, ${z.toFixed(3)}`);
    });
    const ground = terrainHeight(x, z);
    if (y > ground + 1e-3) {
      raised++;
      // On a root: as high as its top there.
      assert.ok(Math.abs(y - rootTop(x, z)) < 1e-3, `a tuft in the air at ${x.toFixed(3)}, ${y.toFixed(3)}, ${z.toFixed(3)}`);
    } else assert.ok(y > ground - 1e-3, 'a tuft in the floor');
  }
  assert.ok(raised > 50, `${raised} on the roots`);
});
