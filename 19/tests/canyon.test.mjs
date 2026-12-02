import test from 'node:test';
import assert from 'node:assert/strict';
import { BEAMS, LAMINA, LENGTH, SEAM, SETS, bowlAt, centre, depth, floorHeight, hardness, rowSpacing, seam, setBase, slot, sunDirection, wrap } from '../canyon.js';
import { ROWS, buildBakeProxy, buildCanyon, extent, sampleField } from '../canyon-geometry.js';
import { PATH, TOUR_PERIOD, locate, walkView } from '../viewer.js';

const c = {}, s = {};

test('the canyon is a closed loop', () => {
  const a = centre(0, {}), b = centre(LENGTH, {}), d = centre(LENGTH - 1e-3, {});
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 1e-9);
  assert.ok(Math.hypot(a.x - d.x, a.z - d.z) < .01);
  assert.ok(Math.abs(a.tx * d.tx + a.tz * d.tz - 1) < 1e-4, 'the tangent is continuous across the seam');
});

test('no bend is tighter than the slot strays from its centreline', () => {
  // A wall grid column is a straight line across the canyon; columns would
  // cross (and the walls fold) if a bend's radius were smaller than the
  // farthest point of a wall from the centreline.
  let tightest = Infinity, widest = 0;
  const a = {}, b = {};
  for (let t = 0; t < LENGTH; t += .1) {
    centre(t, a); centre(t + .1, b);
    const turn = Math.acos(Math.min(1, a.tx * b.tx + a.tz * b.tz));
    tightest = Math.min(tightest, .1 / Math.max(turn, 1e-9));
    for (let y = -1.5; y < depth(t); y += .5) { slot(t, y, s); widest = Math.max(widest, Math.abs(s.centre) + Math.max(s.left, s.right)); }
  }
  assert.ok(tightest > widest + 1, `tightest bend ${tightest.toFixed(2)} m, widest reach ${widest.toFixed(2)} m`);
});

test('there is room to walk the whole loop', () => {
  let least = Infinity;
  for (let t = 0; t < LENGTH; t += .1) for (const y of [.3, 1, 1.6, 2.2]) { slot(t, y, s); least = Math.min(least, s.left + s.right); }
  assert.ok(least > .9, `narrowest ${least.toFixed(2)} m`);
});

test('each beam falls clear to the floor through its hole', () => {
  // Rays away from the sun, from points in each beam's hole just under the
  // rim, must reach the sand without touching a wall.
  assert.ok(BEAMS.length >= 3);
  const D = sunDirection;
  for (const beam of BEAMS) for (const line of beam.lines) {
    let clear = 0;
    for (let dt = -.6; dt <= .6; dt += .1) {
      const t = beam.topT + line.dt + dt, y0 = beam.depth - 1.2;
      slot(t, y0, s);
      for (let f = .2; f < .9; f += .3) {
        centre(t, c);
        const u = s.centre - s.left + f * (s.left + s.right);
        const p = { x: c.x + c.nx * u, z: c.z + c.nz * u };
        let y = y0, guess = t, ok = true;
        while (y > .3 && ok) {
          p.x -= D.x * .1; p.z -= D.z * .1; y -= D.y * .1;
          const at = locate(p, guess);
          guess = at.t;
          slot(at.t, y, s);
          if (at.u < s.centre - s.left || at.u > s.centre + s.right) ok = false;
        }
        if (ok) clear++;
      }
    }
    assert.ok(clear >= 4, `beam at ${beam.t.toFixed(1)} m, line ${line.dt}: ${clear} rays clear`);
  }
});

test('the slot is open to the sky all the way along', () => {
  // The floods cut it from the rim down: a hand's breadth at the least, at every
  // height.
  let least = Infinity, where = 0;
  for (let t = 0; t < LENGTH; t += .2) for (let y = 2; y < depth(t); y += .25) {
    slot(t, y, s);
    if (s.left + s.right < least) { least = s.left + s.right; where = t; }
  }
  assert.ok(least > .15, `${least.toFixed(2)} m wide at ${where.toFixed(1)} m`);
});

test('between its holes, the crack over each beam lets no sun down', () => {
  // Sunlight through a crack open along the beam's straight run would come
  // down as a sheet, not a beam: rays towards the sun from under the run,
  // away from the holes' lines, must meet a wall before the rim.
  const D = sunDirection;
  for (const beam of BEAMS) {
    let leaks = 0;
    const reach = beam.drift / 2 + 2;
    for (let dt = -reach; dt <= reach; dt += .1) {
      const t = beam.t + dt, y0 = .6 * beam.depth;
      const near = beam.lines.some(line => Math.abs(wrap(t - beam.floorT - line.dt - beam.along * .6 + LENGTH / 2) - LENGTH / 2) < 1.3);
      if (near) continue;
      slot(t, y0, s); centre(t, c);
      const p = { x: c.x + c.nx * s.centre, z: c.z + c.nz * s.centre };
      let y = y0, guess = t, escaped = true;
      while (y < depth(guess) && escaped) {
        p.x += D.x * .1; p.z += D.z * .1; y += D.y * .1;
        const at = locate(p, guess);
        guess = at.t;
        slot(at.t, y, s);
        if (at.u < s.centre - s.left || at.u > s.centre + s.right) escaped = false;
      }
      if (escaped) leaks++;
    }
    assert.equal(leaks, 0, `beam at ${beam.t.toFixed(1)} m: ${leaks} rays reach the sky between the holes`);
  }
});

test('the walk keeps inside the slot, and loops', () => {
  const a = walkView(0).position.clone(), b = walkView(TOUR_PERIOD).position;
  assert.ok(a.distanceTo(b) < 1e-6, 'the walk loops');
});

test('the meshes are finite and every vertex reads the bake between its four coarse vertices', () => {
  const canyon = buildCanyon(), proxy = buildBakeProxy();
  for (const geometry of [...canyon.walls, canyon.floor, ...proxy.walls, proxy.floor]) {
    for (const v of geometry.attributes.position.array) assert.ok(Number.isFinite(v));
    for (const v of geometry.attributes.normal.array) assert.ok(Number.isFinite(v));
  }
  const triangles = canyon.walls.reduce((sum, g) => sum + g.index.count / 3, 0);
  // (The grids' 1.96 million, and the broken edges' sides.)
  assert.ok(triangles < 2.1e6, `${triangles} wall triangles`);
  // The bake's points: both walls, then the sand, column by column.
  const points = [...proxy.walls, proxy.floor].flatMap(g => [...g.attributes.position.array]), count = points.length / 3;
  const wall = proxy.columns * proxy.rows.wall;
  assert.equal(count, 2 * wall + proxy.columns * proxy.rows.floor);
  const at = (i, axis) => points[i * 3 + axis];
  let worst = [0, 0];
  for (const geometry of [...canyon.walls, canyon.floor, ...proxy.walls, proxy.floor]) {
    const p = geometry.attributes.position, b = geometry.attributes.bake;
    for (let v = 0; v < p.count; v += 13) {
      // (A vertex by an arête: its number in the list of those.)
      if (b.getX(v) < 0) { assert.ok(-b.getX(v) <= canyon.edges.sharp.length / 4); continue; }
      const packed = b.getX(v), i = Math.floor(packed / 16), fx = b.getY(v), fy = b.getZ(v), next = i < 2 * wall ? proxy.rows.wall : proxy.rows.floor;
      assert.ok(Number.isInteger(packed) && packed < 2 ** 24 && packed % 16 > 0 && fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1);
      assert.ok(i + next + 1 < count, 'the four points exist');
      // Their mix is where the vertex is, but for the flutes and ledges the
      // coarse canyon leaves out, and for a sliver of a bowl between coarse
      // vertices, which reads the light a cell or two off.
      const mixed = axis => (at(i, axis) * (1 - fx) + at(i + next, axis) * fx) * (1 - fy) + (at(i + 1, axis) * (1 - fx) + at(i + next + 1, axis) * fx) * fy;
      worst[0] = Math.max(worst[0], Math.hypot(mixed(0) - p.getX(v), mixed(2) - p.getZ(v)));
      worst[1] = Math.max(worst[1], Math.abs(mixed(1) - p.getY(v)));
    }
  }
  assert.ok(worst[0] < 1.2 && worst[1] < .85, `strays ${worst[0].toFixed(2)} m across, ${worst[1].toFixed(2)} m up`);
});

test('the wall normals face into the slot, and with their triangles', () => {
  // (The hooks' undersides face away from it, and where an arête is, a
  // vertex's normal is one side's; so most do, and nearly all agree with the
  // triangles round them.)
  const canyon = buildCanyon();
  for (const geometry of canyon.walls) {
    const p = geometry.attributes.position, n = geometry.attributes.normal, index = geometry.index.array, left = geometry.name.startsWith('Left');
    let inward = 0, counted = 0, agree = 0, triangles = 0;
    // (The grid's own vertices: after them come the arêtes' other sides, and
    // the broken edges', which face up and down.)
    const c0 = +geometry.name.split(' ').pop(), grid = (Math.min(canyon.columns, c0 + 48) - c0 + 1) * canyon.rows;
    for (let i = 0; i < grid; i += 97) {
      const y = p.getY(i);
      if (y < .5 || y > 20) continue;
      const guess = (c0 + Math.floor(i / canyon.rows)) * LENGTH / canyon.columns;
      const at = locate({ x: p.getX(i), z: p.getZ(i) }, guess);
      centre(at.t, c);
      const across = n.getX(i) * c.nx + n.getZ(i) * c.nz;
      if (left ? across > 0 : across < 0) inward++;
      counted++;
    }
    for (let k = 0; k < index.length; k += 291) {
      const [a, b, d] = [index[k - k % 3], index[k - k % 3 + 1], index[k - k % 3 + 2]];
      const e = [p.getX(b) - p.getX(a), p.getY(b) - p.getY(a), p.getZ(b) - p.getZ(a)], f = [p.getX(d) - p.getX(a), p.getY(d) - p.getY(a), p.getZ(d) - p.getZ(a)];
      const face = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
      if (Math.hypot(...face) < 1e-9) continue;
      triangles++;
      if (face[0] * n.getX(a) + face[1] * n.getY(a) + face[2] * n.getZ(a) > 0) agree++;
    }
    assert.ok(inward / counted > .9, `${geometry.name}: ${inward} of ${counted} face in`);
    assert.ok(agree / triangles > .97, `${geometry.name}: ${agree} of ${triangles} agree`);
  }
});

test('the hooks stay over the walker\'s head and out of the beams', () => {
  const field = sampleField({ colStep: 2, rowStep: 3, flutes: false }), n = field.columns * field.rows;
  let lowest = Infinity, near = 0, most = 0;
  for (let k = 0; k < n * 2; k++) {
    const slid = Math.hypot(field.along[k], field.up[k]);
    most = Math.max(most, slid);
    if (slid > .03) lowest = Math.min(lowest, field.height[k] + field.up[k]);
    for (const beam of BEAMS) if (slid > .02 && Math.abs(wrap(field.t[k] - beam.t + LENGTH / 2) - LENGTH / 2) < beam.drift / 2 + 1) near++;
  }
  assert.ok(most > .08, `slid ${most.toFixed(2)} m at most`);
  assert.ok(lowest > 2.1, `lowest hooked rock at ${lowest.toFixed(2)} m`);
  assert.equal(near, 0, `${near} vertices slid by a beam`);
});

test('wrap keeps positions on the loop', () => {
  assert.equal(wrap(-1), LENGTH - 1);
  assert.equal(wrap(LENGTH + 2), 2);
});

test('the sets of laminae lie in order, and dip no more than sand can', () => {
  // Each set's base lies over the last one's everywhere, by a hand's breadth at
  // least; its laminae are planes of the stack, tilted further: no steeper than
  // the 34 degrees or so dry sand stands at, the tilt and warp with them. And
  // neighbours differ, and nothing lies level.
  let thinnest = Infinity, steepest = 0, level = 0, all = 0, turned = 0;
  for (let x = -40; x <= 40; x += 1) for (let z = -40; z <= 40; z += 1) {
    let gx = LAMINA.tilt[0], gz = LAMINA.tilt[1];
    for (const [kx, kz, phase, amplitude] of LAMINA.warp) { const q = Math.cos(x * kx + z * kz + phase) * amplitude; gx += kx * q; gz += kz * q; }
    if (Math.hypot(gx, gz) < .03) level++;
    all++;
    for (let i = SETS.from; i < SETS.from + SETS.list.length - 1; i++) thinnest = Math.min(thinnest, setBase(i + 1, x, z) - setBase(i, x, z));
    for (const { dip } of SETS.list) steepest = Math.max(steepest, Math.hypot(gx + dip[0], gz + dip[1]));
  }
  SETS.list.forEach(({ dip }, n) => { const next = SETS.list[n + 1]; if (next && Math.hypot(dip[0] - next.dip[0], dip[1] - next.dip[1]) > .1) turned++; });
  assert.ok(thinnest > .2, `a set ${thinnest.toFixed(2)} m thick`);
  assert.ok(Math.atan(steepest) < 40 * Math.PI / 180, `steepest ${(Math.atan(steepest) * 180 / Math.PI).toFixed(1)} degrees`);
  assert.ok(level / all < .1, `level over ${(level / all * 100).toFixed(0)}% of the canyon`);
  assert.ok(turned > SETS.list.length * .5, `${turned} of ${SETS.list.length} sets turned from the last`);
});

test('the rock hardens and softens no faster than the mesh can show', () => {
  // The floods cut every step the hardness takes; one within a row stood
  // out as a tooth a row tall. (Unbounded, a bed's boundary stepped by
  // half the range in a row.) The seams' lips are the sharpest of it, meant to
  // overhang: over three rows at least.
  let worst = 0, lip = 0;
  for (let t = 0; t < LENGTH; t += .37) {
    centre(t, c);
    for (let y = 0; y < depth(t) - 4; y += .29) {
      slot(t, y, s);
      const u = s.centre - s.left, x = c.x + c.nx * u, z = c.z + c.nz * u;
      const above = seam(x, y + rowSpacing(y), z), here = seam(x, y, z);
      worst = Math.max(worst, Math.abs(hardness(x, y + rowSpacing(y), z) + SEAM.weak * above - hardness(x, y, z) - SEAM.weak * here));
      lip = Math.max(lip, Math.abs(above - here));
    }
  }
  assert.ok(worst < .25, `${worst.toFixed(2)} in a row`);
  assert.ok(lip > .1 && lip < .4, `a seam by ${lip.toFixed(2)} in a row`);
});

test('the mesh follows the arêtes', () => {
  // Wherever a grid edge crosses from a bowl to the next, one of its ends has
  // been moved on to the arête: there the two deepest bowls are level.
  const field = sampleField({ colStep: 2, rowStep: 3, flutes: false }), { columns, rows } = field, n = columns * rows, b = {};
  let crossed = 0, missed = 0, off = 0, snapped = 0;
  for (let side = 0; side < 2; side++) for (let ci = 0; ci < columns; ci++) for (let j = 1; j < rows - 2; j++) {
    const i = side * n + ci * rows + j, k = side * n + ((ci + 1) % columns) * rows + j;
    if (field.weight[i - side * n] < .02) continue;
    if (field.snapped[i]) { snapped++; bowlAt(field.t[i], field.height[i], side, b); if (b.v - b.next > .03) off++; }
    if (field.bowl[i] !== field.bowl[k]) { crossed++; if (!field.snapped[i] && !field.snapped[k]) missed++; }
  }
  assert.ok(crossed > 5000 && missed === 0, `${missed} of ${crossed} crossings missed`);
  assert.ok(off / snapped < .02, `${off} of ${snapped} moved vertices off their arête`);
});

test('the sun\'s shadow map covers the whole canyon', () => {
  // What lies outside it is lit as if nothing stood over it.
  const D = sunDirection, l = Math.hypot(D.x, D.z), X = { x: D.z / l, y: 0, z: -D.x / l }, Y = { x: D.y * X.z, y: D.z * X.x - D.x * X.z, z: -D.y * X.x };
  const [x, y] = extent([X, Y, D], 2.5);
  const canyon = buildCanyon();
  for (const geometry of canyon.walls) {
    const p = geometry.attributes.position, grid = Math.floor(p.count / canyon.rows) * canyon.rows;
    for (let i = 0; i < grid; i += 7) {
      // (Not the plateau out behind the walls, which lies in the sun.)
      if (i % canyon.rows >= ROWS.wall) continue;
      const px = p.getX(i) * X.x + p.getZ(i) * X.z, py = p.getX(i) * Y.x + p.getY(i) * Y.y + p.getZ(i) * Y.z;
      assert.ok(px >= x[0] && px <= x[1] && py >= y[0] && py <= y[1], `${geometry.name} at ${px.toFixed(1)}, ${py.toFixed(1)}`);
    }
  }
});

test('the broken edges leave no holes in the walls, and show', () => {
  // Every edge of a triangle is another's, the other way round, but along the
  // walls' own ends and where three sets meet on a line; so what edges are
  // left over enclose nothing (as loops: a step wound the wrong way, or left
  // out, leaves its own outline).
  const { walls } = buildCanyon(), sides = walls.reduce((sum, g) => sum + g.index.count / 3, 0) - buildCanyon({ breaks: false }).walls.reduce((sum, g) => sum + g.index.count / 3, 0);
  assert.ok(sides > 5e3, `${sides} triangles of broken edges`);
  for (const side of ['Left', 'Right']) {
    const ids = new Map(), places = [], uses = new Map(), M = 2 ** 22;
    let corners = 0;
    for (const geometry of walls.filter(g => g.name.startsWith(side))) {
      const p = geometry.attributes.position, index = geometry.index.array, id = new Uint32Array(p.count);
      for (let v = 0; v < p.count; v++) {
        const at = [p.getX(v), p.getY(v), p.getZ(v)], key = at.map(x => Math.round(x * 2e4)).join();
        if (!ids.has(key)) { ids.set(key, places.length); places.push(at); }
        id[v] = ids.get(key);
      }
      corners += p.count;
      for (let i = 0; i < index.length; i += 3) for (let k = 0; k < 3; k++) {
        const a = id[index[i + k]], b = id[index[i + (k + 1) % 3]];
        if (a === b) continue;
        const key = Math.min(a, b) * M + Math.max(a, b);
        uses.set(key, (uses.get(key) ?? 0) + (a < b ? 1 : -1));
      }
    }
    assert.ok(places.length < M && corners > 5e5);
    const parent = new Map(), root = v => { while (parent.get(v) !== v) v = parent.get(v); return v; }, left = [];
    for (const [key, n] of uses) if (n) {
      const a = Math.floor(key / M), b = key % M, [A, B] = [places[a], places[b]];
      if (A[1] < -1.4 && B[1] < -1.4 || A[1] > 20) continue;
      left.push([a, A, B, n]);
      for (const v of [a, b]) if (!parent.has(v)) parent.set(v, v);
      parent.set(root(a), root(b));
    }
    const loops = new Map();
    for (const [a, A, B, n] of left) {
      const k = root(a);
      if (!loops.has(k)) loops.set(k, { o: A, area: [0, 0, 0] });
      const { o, area } = loops.get(k), [x1, y1, z1] = A.map((v, i) => v - o[i]), [x2, y2, z2] = B.map((v, i) => v - o[i]);
      area[0] += n * (y1 * z2 - z1 * y2) / 2; area[1] += n * (z1 * x2 - x1 * z2) / 2; area[2] += n * (x1 * y2 - y1 * x2) / 2;
    }
    const worst = Math.max(0, ...[...loops.values()].map(({ area }) => Math.hypot(...area))) * 1e4;
    assert.ok(worst < 1, `${side}: a hole of ${worst.toFixed(1)} square centimetres`);
  }
});

test('the sand meets itself where the loop closes', () => {
  // (A noise that did not repeat round the loop stepped it by 6 cm there.)
  for (let u = -2.5; u <= 2.5; u += .1) assert.ok(Math.abs(floorHeight(LENGTH - 1e-4, u) - floorHeight(0, u)) < .002, `a step at u ${u.toFixed(1)}`);
});

test('the walk\'s camera, low behind the ball, keeps clear of the walls and the sand', () => {
  let walls = Infinity, sand = Infinity;
  for (let time = 0; time < TOUR_PERIOD; time += .25) {
    const view = walkView(time), at = locate(view.position, view.t);
    slot(at.t, view.position.y, s);
    walls = Math.min(walls, at.u - (s.centre - s.left), s.centre + s.right - at.u);
    sand = Math.min(sand, view.position.y - floorHeight(at.t, at.u));
  }
  assert.ok(walls > .3, `${(walls * 100).toFixed(0)} cm from a wall`);
  assert.ok(sand > .5, `${(sand * 100).toFixed(0)} cm over the sand`);
});

test('there is room for the ball along the walk\'s line', () => {
  let least = Infinity;
  for (let i = 0; i < PATH.x.length; i += 2) {
    const at = locate({ x: PATH.x[i], z: PATH.z[i] }, PATH.t(i * PATH.step)), ground = floorHeight(at.t, at.u);
    for (const h of [.15, .3, .43, .6, .8]) {
      slot(at.t, ground + h, s);
      const half = Math.sqrt(Math.max(0, .43 ** 2 - (h - .41) ** 2));
      least = Math.min(least, at.u - (s.centre - s.left) - half, s.centre + s.right - at.u - half);
    }
  }
  assert.ok(least > -.03, `${(least * 100).toFixed(0)} cm into a wall before the floods wore it`);
});
