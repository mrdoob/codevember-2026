import { StorageBufferAttribute } from 'three/webgpu';
import { Fn, If, Loop, exp, float, instanceIndex, int, max, min, pow, select, smoothstep, storage, uniform, vec4 } from 'three/tsl';
import { FLOOD, GRID, LENGTH, curvature } from './canyon.js';
import { sampleField } from './canyon-geometry.js';

// Erosion: the floods that cut the slot, run again over the walls. (With
// ?erode=0 the walls are canyon.js's slot alone.)
//
// Not a simulation of the water: a reduced model of what it does to the
// rock, stepped on the GPU over the walls' own grid (canyon-geometry.js:
// every column and wall row, both walls), so that what comes out is the
// mesh, worn back, with nothing to rebuild. It starts from canyon.js's slot
// and its bowls; the ledges, and the bends' outer walls cut back, come of
// it.
//
//   The floor cuts down. The slot was cut from the rim to the sand over
//   the floods' history; the model replays it, the floor's level coming down
//   the walls step by step, and then standing at the sand for the last
//   floods. Each flood fills the slot to its own depth over the floor of
//   the time (a couple of metres, now and then ten), and only the rock
//   under water is worn: easing in over a few decimetres at the floor (the
//   sand there is churned, and the floor's level is not a line) and at the
//   surface (the flood's own waves). (Cut off between one row and the
//   next, the wear left a step at the sand a row tall.)
//   The water's speed. Along the canyon the same discharge passes every
//   section, and within a section each level carries its share by its
//   conveyance, as Manning's formula has it for a narrow slot: speed goes
//   as the two-thirds power of the gap's half width. So a narrow section
//   runs fast, and in it the wide levels faster than the tight ones; but
//   the water at one level is dragged along by the levels above and below
//   it, so the width a level's speed answers to is the gap's averaged over
//   half a metre or so up and down (`mixing`). (Each level on its own, a
//   row of the grid worn back a little ran faster for it and wore back
//   more: grooves a row wide, which no flood cuts.) Each
//   flood's discharge is set to the slot of its time (a mean speed of V0 in
//   the median section), since the formulas' slot is the history's result,
//   not its start.
//   The wear. Sand-laden water abrades the rock by something like the
//   speed to the power 2.5; most near the floor of the time, where the load
//   travels; more on the outer wall of a bend, where the current is thrown
//   (by the course's curvature, lagged a few metres downstream, as the fast
//   water is); more on a face that looks upstream; less in soft-water
//   cracks too narrow to carry much load; and by the rock's hardness
//   (canyon.js, hardness(): its bedding), so the hard beds are left
//   standing as ledges and the soft ones worn back between them. A point
//   that stands out past its neighbours wears faster than they do, which
//   keeps the walls smooth as abrasion does.
const SIM = {
  steps: 480, standing: 80, top: 3.5,        // steps while the floor cuts down, and at the sand; where below the rim it starts (m)
  speed: 2.5, fastest: 6,                    // V0 and the cap on the speed (m/s)
  rate: 8e-4, power: 2.5,                    // wear a step at 1 m/s (m), and the speed's power
  load: 2.5, wash: .15,                      // the load's height over the floor (m), and the share that reaches any height
  bend: .6, radius: 3, lag: 2.5, span: 8,    // the outer wall's share, the bend's radius for all of it (m), the lag (m), the columns its curvature is taken over
  attack: 1.2,                               // an upstream-looking face's share, per unit slope
  soft: .3,                                  // how much faster the softest rock wears than the mean (as an exponent: e^.3, a third; the hardest a quarter slower)
  smooth: .05,                               // how fast a point standing out is worn level with its neighbours, a step
  narrow: 1.5, least: .08,                   // the gap under which the load thins (m), and under which no water runs
  rounding: 4, evening: 3,                   // passes of the walls' rounding along the canyon before, and of the wear's after
  mixing: .5, floorEase: .3, surfaceEase: .25 // the height the flow's speed is averaged over, and the floor and surface's easing (m)
};
const random = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

// The floods: for each step, the floor's level, the flood's depth and its
// discharge (from the section areas of the slot as it starts, every fourth
// column).
function floods(field, cutting, standing) {
  const { columns, rows, left, right, y } = field, list = [];
  let highest = 0;
  for (let ci = 0; ci < columns; ci++) highest = Math.max(highest, y[ci * rows + rows - 1]);
  const total = cutting + standing, areas = [];
  for (let step = 0; step < total; step++) {
    const floor = Math.max(0, (highest - SIM.top) * (1 - step / cutting)), depth = FLOOD.least + FLOOD.range * random(step) ** 2;
    areas.length = 0;
    for (let ci = 0; ci < columns; ci += 4) {
      let area = 0;
      for (let j = 1; j < rows - 1; j++) {
        const i = ci * rows + j, level = y[i];
        if (level < floor || level > floor + depth) continue;
        const gap = left[i] + right[i];
        if (gap > SIM.least) area += gap * (y[i + 1] - y[i - 1]) / 2;
      }
      areas.push(area);
    }
    areas.sort((a, b) => a - b);
    list.push({ floor, depth, discharge: SIM.speed * areas[areas.length >> 1] });
  }
  return list;
}

// A grid of columns and rows smoothed along its columns, round the loop:
// `passes` of [1 4 6 4 1] / 16 (each a columns' width of standard deviation).
function alongColumns(values, columns, rows, passes) {
  let from = values, to = new Float32Array(values.length);
  for (let pass = 0; pass < passes; pass++) {
    for (let c = 0; c < columns; c++) {
      const a = ((c + columns - 2) % columns) * rows, b = ((c + columns - 1) % columns) * rows, m = c * rows, d = ((c + 1) % columns) * rows, e = ((c + 2) % columns) * rows;
      for (let r = 0; r < rows; r++) to[m + r] = (from[a + r] + from[e + r] + 4 * (from[b + r] + from[d + r]) + 6 * from[m + r]) / 16;
    }
    [from, to] = [to, from];
  }
  return from;
}

// Runs the floods. Returns the field it started from and how far each wall
// was worn back (metres; left walls then right, by column and row), and how
// long each part took. `length` is the history's, in SIM's own (twice the
// floods at 2); `rate` scales what each flood wears (with length 2 and rate
// ½ the same history is stepped twice as finely).
export async function erodeCanyon(renderer, { length = 1, rate = 1, onProgress = null } = {}) {
  const timing = {}, clock = () => performance.now();
  let t0 = clock();
  const field = sampleField(), { columns, rows } = field, N = columns * rows;
  timing.sample = clock() - t0; t0 = clock();
  const schedule = floods(field, Math.round(SIM.steps * length), Math.round(SIM.standing * length));
  timing.floods = clock() - t0; t0 = clock();

  // Each wall's cell: how far it stands from the centre, its hardness, its
  // height, and how much of the floods' work it takes (none near the rim).
  // (On the plain grid, as the walls lay before its vertices were moved on to
  // the arêtes, and rounded over half a metre or so along the canyon: what the
  // floods make of a sharp edge on a grid is a row of teeth. What they wear
  // is smoothed along the canyon the same before it is read back, so the
  // arêtes are worn back whole, and the beds keep their ledges.)
  const stands = [0, 1].map(side => {
    const out = new Float32Array(N);
    for (let i = 0; i < N; i++) out[i] = side ? field.flat[N + i] - field.centre[i] : field.centre[i] - field.flat[i];
    return alongColumns(out, columns, rows, SIM.rounding);
  });
  const base = new Float32Array(N * 8), place = new Float32Array(N * 4);
  for (let ci = 0; ci < columns; ci++) {
    const bend = curvature(ci / columns * LENGTH);
    for (let j = 0; j < rows; j++) {
      const i = ci * rows + j, dy = (field.y[ci * rows + Math.min(rows - 1, j + 1)] - field.y[ci * rows + Math.max(0, j - 1)]) / 2;
      base.set([stands[0][i], field.hardness[i * 2], field.y[i], field.weight[i]], i * 4);
      base.set([stands[1][i], field.hardness[i * 2 + 1], field.y[i], field.weight[i]], (N + i) * 4);
      place.set([field.centre[i], dy, bend, 0], i * 4);
    }
  }
  const attribute = (array, size) => new StorageBufferAttribute(array, size);
  const worn = [attribute(new Float32Array(N * 2), 1), attribute(new Float32Array(N * 2), 1)];
  const buffers = { base: attribute(base, 4), place: attribute(place, 4), mid: attribute(new Float32Array(N * 4), 4), conveyance: attribute(new Float32Array(columns), 1), mixed: attribute(new Float32Array(N), 1), bend: attribute(new Float32Array(N), 1) };
  const baseNode = storage(buffers.base, 'vec4', N * 2).toReadOnly(), placeNode = storage(buffers.place, 'vec4', N).toReadOnly();
  const floor = uniform(0), depth = uniform(0), discharge = uniform(0);
  const COLUMN = LENGTH / columns;

  // 1. Each level's gap and course (the middle of the gap), as worn so far.
  const measure = from => Fn(() => {
    const back = storage(worn[from], 'float', N * 2).toReadOnly(), i = int(instanceIndex);
    const l = baseNode.element(i).x.add(back.element(i)), r = baseNode.element(i.add(N)).x.add(back.element(i.add(N)));
    storage(buffers.mid, 'vec4', N).element(i).assign(vec4(placeNode.element(i).x.add(r.sub(l).mul(.5)), l.add(r), 0, 0));
  })().compute(N, [64]);
  const mid = storage(buffers.mid, 'vec4', N).toReadOnly();
  const under = y => y.greaterThanEqual(floor).and(y.lessThanEqual(floor.add(depth)));
  // 2. Each level's gap averaged over `mixing` up and down (exponentially,
  // there and back), and each section's conveyance: the sum over its
  // levels under water of gap × (half the averaged gap)^⅔ × the level's
  // height.
  const mixedNode = storage(buffers.mixed, 'float', N);
  const convey = Fn(() => {
    const column = int(instanceIndex), run = float(0).toVar(), sum = float(0).toVar();
    Loop(rows, ({ i: j }) => {
      const i = column.mul(rows).add(j), gap = mid.element(i).y.max(0), keep = exp(placeNode.element(i).y.div(-SIM.mixing));
      run.assign(select(j.equal(0), gap, run.mul(keep).add(gap.mul(keep.oneMinus()))));
      mixedNode.element(i).assign(run);
    });
    Loop({ start: rows - 1, end: 0, type: 'int', condition: '>=' }, ({ i: j }) => {
      const i = column.mul(rows).add(j), forward = mixedNode.element(i), keep = exp(placeNode.element(i).y.div(-SIM.mixing));
      run.assign(select(j.equal(rows - 1), forward, run.mul(keep).add(forward.mul(keep.oneMinus()))));
      mixedNode.element(i).assign(run);
      const gap = mid.element(i).y;
      If(under(baseNode.element(i).z).and(gap.greaterThan(SIM.least)), () => { sum.addAssign(gap.mul(pow(run.mul(.5), 2 / 3)).mul(placeNode.element(i).y)); });
    });
    storage(buffers.conveyance, 'float', columns).element(column).assign(sum);
  })().compute(columns, [64]);
  // 3. Each level's bend, lagged downstream: along the canyon (twice round,
  // so that the lag closes on itself), the curvature of the course eased
  // towards with every column.
  const keep = Math.exp(-COLUMN / SIM.lag), across = (SIM.span * COLUMN) ** 2;
  const turn = Fn(() => {
    const row = int(instanceIndex), lagged = float(0).toVar();
    Loop(columns * 2, ({ i: n }) => {
      const column = n.mod(columns), at = c => c.add(columns).mod(columns).mul(rows).add(row), i = at(column);
      const curved = placeNode.element(i).z.add(mid.element(at(column.add(SIM.span))).x.add(mid.element(at(column.sub(SIM.span))).x).sub(mid.element(i).x.mul(2)).div(across));
      lagged.assign(lagged.mul(keep).add(curved.mul(1 - keep)));
      If(n.greaterThanEqual(columns), () => { storage(buffers.bend, 'float', N).element(i).assign(lagged); });
    });
  })().compute(rows, [64]);
  // 4. The wear.
  const conveyance = storage(buffers.conveyance, 'float', columns).toReadOnly(), bend = storage(buffers.bend, 'float', N).toReadOnly(), mixedRead = storage(buffers.mixed, 'float', N).toReadOnly();
  const wear = from => Fn(() => {
    const before = storage(worn[from], 'float', N * 2).toReadOnly(), after = storage(worn[1 - from], 'float', N * 2);
    const i = int(instanceIndex), side = i.greaterThanEqual(N), cell = i.sub(select(side, int(N), int(0))), column = cell.div(rows), row = cell.mod(rows);
    const own = baseNode.element(i), y = own.z, gap = mid.element(cell).y, was = before.element(i).toVar(), now = was.toVar();
    const wet = smoothstep(floor.sub(SIM.floorEase), floor.add(.05), y).mul(smoothstep(floor.add(depth).sub(SIM.surfaceEase), floor.add(depth).add(SIM.surfaceEase), y).oneMinus());
    If(wet.greaterThan(0).and(gap.greaterThan(SIM.least)).and(row.greaterThan(0)).and(row.lessThan(rows - 1)), () => {
      const speed = discharge.mul(pow(mixedRead.element(cell).mul(.5), 2 / 3)).div(conveyance.element(column).max(1e-3)).min(SIM.fastest).toVar();
      // How far this wall and the cells round it stand back.
      const stands = j => baseNode.element(j).x.add(before.element(j));
      const offset = select(side, int(N), int(0)), wrapped = c => c.add(columns).mod(columns).mul(rows).add(row).add(offset);
      const here = stands(i), upstream = stands(wrapped(column.sub(1))), downstream = stands(wrapped(column.add(1))), above = stands(i.add(1)), below = stands(i.sub(1));
      // The outer wall of a bend (the right one where the course turns left).
      const outer = bend.element(cell).mul(SIM.radius).clamp(-1, 1).mul(select(side, float(1), float(-1))).mul(SIM.bend).add(1);
      // A face that looks upstream: the wall closing in downstream.
      const facing = upstream.sub(downstream).div(2 * COLUMN).clamp(-.6, 1.5).mul(SIM.attack).add(1).max(.2);
      const load = exp(y.sub(floor).div(-SIM.load)).mul(1 - SIM.wash).add(SIM.wash).mul(gap.div(SIM.narrow).min(1));
      const soft = exp(own.y.sub(.5).mul(-2 * SIM.soft));
      const abrasion = pow(speed, SIM.power).mul(SIM.rate * rate).mul(outer).mul(facing).mul(load).mul(soft);
      const proud = upstream.add(downstream).add(above).add(below).mul(.25).sub(here).mul(SIM.smooth * rate).mul(speed.div(SIM.speed).min(1));
      now.addAssign(max(0, abrasion.add(proud)).mul(own.w).mul(wet));
    });
    after.element(i).assign(now);
  })().compute(N * 2, [64]);
  const kernels = [0, 1].map(from => ({ measure: measure(from), wear: wear(from) }));
  timing.setup = clock() - t0; t0 = clock();

  const queue = renderer.backend.device.queue;
  let from = 0;
  for (let step = 0; step < schedule.length; step++) {
    const flood = schedule[step];
    floor.value = flood.floor; depth.value = flood.depth; discharge.value = flood.discharge;
    renderer.compute(kernels[from].measure); renderer.compute(convey); renderer.compute(turn); renderer.compute(kernels[from].wear);
    from = 1 - from;
    // (Short submissions, and the page kept alive.)
    if (step % 16 === 15) { await queue.onSubmittedWorkDone(); onProgress?.((step + 1) / schedule.length); }
  }
  await queue.onSubmittedWorkDone();
  timing.simulate = clock() - t0; t0 = clock();
  const read = new Float32Array(await renderer.getArrayBufferAsync(worn[from])), recession = new Float32Array(N * 2);
  for (let side = 0; side < 2; side++) recession.set(alongColumns(read.slice(side * N, (side + 1) * N), columns, rows, SIM.evening), side * N);
  timing.read = clock() - t0;
  for (const attribute of [...worn, ...Object.values(buffers)]) attribute.dispose?.();
  let sum = 0, most = 0;
  for (const value of recession) { sum += value; most = Math.max(most, value); }
  return { field, recession, timing, steps: schedule.length, cells: N * 2, mean: sum / recession.length, most };
}
