import { BackSide, BufferAttribute, BufferGeometry, Color, SpotLight, DynamicDrawUsage, DoubleSide, Frustum, HalfFloatType, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, LinearMipmapLinearFilter, MathUtils, Matrix4, Mesh, MeshBasicNodeMaterial, PerspectiveCamera, Quaternion, RenderTarget, RendererUtils, SphereGeometry, StorageBufferAttribute, Vector2, Vector3, Vector4 } from 'three/webgpu';
import { Fn, If, Loop, abs, attribute, cameraPosition, hash, modelWorldMatrix, cubeTexture, dot, exp, float, floor as whole, fwidth, instanceIndex, int, ivec2, log2, mix, mrt, mx_noise_float, output, positionGeometry, positionLocal, positionWorld, reflect, round, smoothstep, step as edge, sqrt, storage, texture, textureLoad, uniform, varying, vec2, vec3, vec4 } from 'three/tsl';
import { LENGTH, apart, floorHeight, slot } from './canyon.js';
import { ROCK, moving, where } from './materials.js';
import { randomSeed } from './noise.js';
import { PATH, locate } from './viewer.js';

// A ball of polished steel that rolls through the canyon along the walk's line at
// its pace, the camera behind it (viewer.js). Whoever takes over rolls it
// (viewer.js): pushed, it gathers speed and loses it in the sand, runs down the
// sand's slopes (as it banks against the walls) and is turned back by the walls,
// the worn ones. Handed back to the walk, it rolls back to its line as it goes.
//
//   What it reflects is the canyon, seen from it and drawn anew every frame, as a
//   mirror ball's own image of it: each vertex's direction from the ball's middle
//   is put where a mirror ball, looked at from the camera, shows it (`bent`), so one
//   picture has all that is round it, the most of it where the most of it shows, and
//   all but the 10 degrees straight behind it, which only the very rim would. It is
//   of the coarse walls the light is traced on, of the sand at half its spacing, and
//   the nearest stones: the bending wants fine triangles where they are near and few
//   in all. In the picture's alpha is how far off what it shows is, and by that a
//   reflection finds where it meets it, in a few steps: near as the sand and the
//   walls are, looked up by its direction alone it swam.
//   It is dented a little, and scratched (SCRATCHES), with straight grooves of
//   three sizes, so that it is seen to turn as it rolls (a perfect mirror that
//   rolls looks like one that slides): along each the reflection is bent, blurred
//   and a little lighter, as a groove scatters what it reflects across itself; and in a beam the sun catches
//   them, each where it would send the sun the camera's way, as a fine groove
//   sends what falls on it round a cone about itself. (Smudged and dusted with
//   sand, as at first, it looked dirty.)
//   The sand and the rock by it are shaded by it (`shade`, how much of the
//   hemisphere over each point it takes up), it casts the sun's shadow where it
//   crosses a beam (`sunlight`), it leaves a groove behind it in the sand
//   (`track`), and raises a little dust. And in a beam it throws the sun about,
//   faked by a wide spotlight with a soft edge at its middle, pointing up: a mirror
//   ball spreads the parallel light it is lit by over every way, E·ρ·r²/4 a
//   steradian, so the rock a metre off has 3% of full sun from it, two or three
//   times the light of the shade round it; the light is BALL.spot.gain times as
//   strong as that (as strong, it hardly showed), and thrown up the walls and not
//   on the sand. (The near light could not give it:
//   what the picture has of the ball is what it sends towards the camera.)
//   The groove is kept on a grid laid along the walk's line and across it, as the
//   sand's own `track` attribute has each of its points (how far along the line,
//   how far off it): in each cell, how near the ball's lowest point has passed and
//   how far it had rolled by then, written where it rolls (`stamp`, a small compute
//   pass), so that it fades as the ball rolls on and stays where it rests. (Worked
//   out from the walk's line alone, as at first, it could only follow that.)
//   ROLL: its pace pushed and a run's (m/s), how quickly it takes them up and loses
//   them (/s), what the sand takes from it (m/s²), how much of its speed into a wall
//   it keeps, and over how far it feels the sand's slope (m: it rides over the
//   smaller bumps). TRAIL: the grid's cell (m), how far off the line it goes (m),
//   how far from the ball a pass is written (m) and how many cells across one is.
export const BALL = { radius: .43, mirror: .6, sunlit: 32, spot: { angle: 1.4, penumbra: 1, every: 4, gain: 6 }, sunk: .02, speed: 4, map: [256, 384], large: 230, far: 60, behind: -.985, reach: 24, stones: 7, groove: { half: .145, deep: .028, fade: [9, 24] }, puffs: 64, life: 1.9,
  roll: { pace: 2.4, run: 5, grip: 2, drag: 1, sand: .6, bounce: .3, feel: .4 },
  trail: { cell: .035, off: 4.6, reach: .3, window: 64 } };
const centreR = uniform(new Vector4(0, -100, 0, BALL.radius)), on = uniform(1), toSun = uniform(new Vector3(0, 1, 0)), step = uniform(new Vector3()), time = uniform(0);
// The scratches, in three sizes: cells to its radius, the share of them that have
// one, how long one is at most (of a cell) and how wide (m).
const SCRATCHES = [{ cells: 10, share: .45, long: .8, wide: .0014, seed: 3 }, { cells: 6, share: .5, long: .8, wide: .0018, seed: 1 }, { cells: 3, share: .6, long: .8, wide: .0024, seed: 2 }];
const ROLL = BALL.roll, TRAIL = BALL.trail, COLUMNS = Math.ceil(PATH.total / TRAIL.cell), ROWS = Math.ceil(2 * TRAIL.off / TRAIL.cell);
const ALONG = PATH.total / COLUMNS, ACROSS = 2 * TRAIL.off / ROWS;
// The heights over the sand at which the ball stands clear of the walls, and how
// far its sides are from its middle there (a couple of centimetres to spare).
const STANDS = [.15, .3, .43, .6, .8], HALVES = STANDS.map(h => Math.sqrt(Math.max(0, BALL.radius ** 2 - (h - BALL.radius + BALL.sunk) ** 2)) + .02);
// (Never passed: far, and long ago.)
const trail = new StorageBufferAttribute(new Float32Array(COLUMNS * ROWS * 2), 2);
for (let i = 0; i < trail.array.length; i += 2) { trail.array[i] = 10; trail.array[i + 1] = -1e5; }
const trailRead = storage(trail, 'vec2', COLUMNS * ROWS).toReadOnly(), odometer = uniform(0);
// The sun (its irradiance), and how much of the ball is in it (0 to 1), from a
// compute pass a frame (createBall).
const sunColour = uniform(new Color()), sunlit = new StorageBufferAttribute(new Float32Array(1), 1);

// How much of its light a point keeps beside the ball.
export const shade = (p, n) => {
  const d = centreR.xyz.sub(p), l = d.length().max(1e-3), h = l.div(centreR.w).max(1);
  return dot(n, d).div(l).mul(.55).add(.45).max(0).div(h.pow(1.6)).mul(on).oneMinus().clamp(.04, 1);
};
// How near the ball a point is, for the near light to leave what `shade` has
// shaded alone (0 to 1).
export const beside = p => smoothstep(BALL.radius * 1.5, BALL.radius * 3, p.sub(centreR.xyz).length()).oneMinus().mul(on);
// How much of the sun's.
export const sunlight = p => {
  const d = centreR.xyz.sub(p), b = dot(d, toSun), off = dot(d, d).sub(b.mul(b)).max(0).sqrt(), soft = b.max(0).mul(.0047).add(.004);
  return mix(float(1), smoothstep(centreR.w.sub(soft), centreR.w.add(soft), off), smoothstep(0, .05, b).mul(on));
};
// The groove at a point of the sand: how high it stands (m), and how far inside it
// the point is (0 to 1).
export const track = p => {
  const at = attribute('track', 'vec2'), f = vec2(at.y.div(PATH.total).fract().mul(COLUMNS).sub(.5), at.x.add(TRAIL.off).div(ACROSS).sub(.5).clamp(0, ROWS - 1.001));
  const base = whole(f), w = f.sub(base), c0 = int(base.x).add(COLUMNS).mod(COLUMNS), c1 = c0.add(1).mod(COLUMNS), r0 = int(base.y).mul(COLUMNS), r1 = r0.add(COLUMNS);
  const cell = (c, r) => trailRead.element(r.add(c));
  const passed = mix(mix(cell(c0, r0), cell(c1, r0), w.x), mix(cell(c0, r1), cell(c1, r1), w.x), w.y).toVar(), behind = odometer.sub(passed.y);
  const there = smoothstep(0, .12, behind).mul(smoothstep(BALL.groove.fade[0], BALL.groove.fade[1], behind).oneMinus()).mul(on);
  // (Worked out only where there is one: a strip a metre wide behind the ball.)
  const groove = where(there.greaterThan(0), [p, passed, there], vec2(0), (p, passed, there) => {
    const ragged = mx_noise_float(p.mul(9)), x = abs(passed.x.add(ragged.mul(.012))).div(BALL.groove.half);
    const inside = x.mul(x).oneMinus().max(0), berm = x.sub(1.22).div(.2);
    return vec2(exp(berm.mul(berm).negate()).mul(ragged.mul(.5).add(.75)).mul(.34).sub(inside).mul(BALL.groove.deep).mul(there), smoothstep(0, .35, inside).mul(there));
  });
  return { height: groove.x, inside: groove.y };
};

// Every point of the sand's place by the line the ball rolls along: how far off it
// is (m), and how far along (m; running on past the end rather than starting over,
// so that nothing is drawn between the two).
export function addTrack(geometry, columns) {
  const p = geometry.attributes.position, data = new Float32Array(p.count * 2), rows = p.count / (columns + 1), at = { i: -1 };
  let last = null;
  for (let v = 0; v < p.count; v++) {
    // (Searched from the last one's nearest point, a few metres either way.)
    PATH.project(p.getX(v), p.getZ(v), at, at.i);
    let s = at.s;
    if (last !== null) s += Math.round((last - s) / PATH.total) * PATH.total;
    if (v % rows === rows >> 1) last = s;
    last ??= s;
    data[v * 2] = at.off; data[v * 2 + 1] = s;
  }
  geometry.setAttribute('track', new BufferAttribute(data, 2));
}

// `canyon`: what is drawn for it to reflect, { walls, floor, stones }: geometries
// with what each is drawn in. `room`: the slot it rolls in, as canyon.js's slot()
// (the worn one, canyon-geometry.js).
export function createBall(renderer, scene, { sun, sky, settings, canyon, room = slot }) {
  const pixels = uniform(BALL.map[0]), target = new RenderTarget(BALL.map[0], BALL.map[0], { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter });
  const eye = new PerspectiveCamera(90, 1, .05, 400);
  eye.layers.set(1);
  sun.layers.enable(1);
  // The mirror ball's axes: towards the camera, to its right and up.
  const toCamera = uniform(new Vector3(0, 0, 1)), right = uniform(new Vector3(1, 0, 0)), upward = uniform(new Vector3(0, 1, 0));
  // Where a direction shows on it: across and up its disc, -1 to 1. (Mirrored, as
  // seen from in it, so that what faces it is drawn.)
  const shown = direction => { const half = direction.add(toCamera), l = half.length().max(1e-3); return vec2(dot(half, right).div(l).negate(), dot(half, upward).div(l)); };
  const bent = Fn(() => {
    const off = positionLocal.sub(centreR.xyz), far = off.length().max(1e-4), direction = off.div(far);
    return vec4(shown(direction), mix(far.div(BALL.far), float(2), edge(dot(direction, toCamera), BALL.behind)), 1);
  });
  const copies = [], mirrored = (geometry, material) => {
    material.vertexNode = bent();
    material.outputNode = vec4(output.rgb, positionWorld.sub(centreR.xyz).length());
    const mesh = new Mesh(geometry, material);
    mesh.layers.set(1); mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  // The walls and the sand go round the canyon column by column, and only a stretch
  // of them either side of the ball is drawn: two of it where the loop closes.
  const stretch = (geometry, material, columns, rows) => {
    const pieces = [0, 1].map(() => { const piece = new BufferGeometry(); for (const name in geometry.attributes) piece.setAttribute(name, geometry.attributes[name]); piece.setIndex(geometry.index); piece.boundingSphere = geometry.boundingSphere; return piece; });
    const meshes = pieces.map(piece => mirrored(piece, material)), column = (rows - 1) * 6;
    copies.push(t => {
      const from = Math.floor((t - BALL.reach) / LENGTH * columns), to = Math.ceil((t + BALL.reach) / LENGTH * columns), cut = from < 0 ? [[0, to], [columns + from, columns]] : to > columns ? [[from, columns], [0, to - columns]] : [[from, to], [0, 0]];
      pieces.forEach((piece, i) => { piece.setDrawRange(cut[i][0] * column, (cut[i][1] - cut[i][0]) * column); meshes[i].visible = cut[i][1] > cut[i][0]; });
    });
  };
  for (const { geometry, material, columns, rows } of canyon.walls) stretch(geometry, material, columns, rows);
  stretch(canyon.floor.geometry, canyon.floor.material, canyon.floor.columns, canyon.floor.rows);
  for (const { geometry, material } of canyon.stones) {
    const mesh = mirrored(geometry, material), [a, b] = geometry.userData.span;
    copies.push(t => { mesh.visible = apart((a + b) / 2, t) < BALL.stones; });
  }
  // And the sky, as a dome: overhead, where the crack shows it. (Lower, it is only
  // where the walls drawn come to an end, and as dark as they are down there.)
  const skyScale = uniform(1), sky1 = new MeshBasicNodeMaterial({ side: BackSide, fog: false });
  const domeGeometry = new SphereGeometry(BALL.far * .97, 64, 40), dome = mirrored(domeGeometry, sky1);
  dome.renderOrder = 5;
  sky1.vertexNode = Fn(() => { const direction = positionGeometry.normalize(); return vec4(shown(direction), mix(float(.985), float(2), edge(dot(direction, toCamera), BALL.behind)), 1); })();
  const up = varying(positionGeometry.normalize().y);
  sky1.colorNode = cubeTexture(sky.texture, varying(positionGeometry)).rgb.mul(skyScale).mul(smoothstep(.7, .8, up)).add(vec3(34, 15, 6));
  sky1.outputNode = vec4(output.rgb, BALL.far * .97);

  const read = (direction, lod) => { const at = shown(direction.normalize()), r = at.length(), held = at.mul(r.min(.965).div(r.max(1e-4))); return texture(target.texture, vec2(held.x.mul(.5).add(.5), float(.5).sub(held.y.mul(.5)))).level(lod); };
  const shadowMatrix = uniform(new Matrix4());

  const material = new MeshBasicNodeMaterial({ fog: false });
  material.name = 'Ball';
  // A size of scratch: in each cell of a grid round it, `cells` to its radius, one
  // or none (a `share` of them have one), straight, of up to `long` of the cell,
  // `wide` metres across; how much of the point it covers, and the way it runs
  // (on the ball, and in the world). Laid in its surface: its way, and how far a
  // point is from it, taken across the ball as seen along the point's normal, so
  // that each lies on it wherever in the cell it is. (Left to point any way, as at
  // first, most pointed into the ball, and showed as stubs.)
  const scratched = (q, normal, { cells, share, long, wide, seed }) => {
    const x = q.mul(cells).add(seed * 17.31), cell = whole(x), f = x.sub(cell).sub(.5), base = cell.x.mul(157).add(cell.y.mul(311)).add(cell.z.mul(613)).add(10007 + seed * 7919);
    const h = i => hash(base.add(i * 131)), flat = v => v.sub(normal.mul(dot(v, normal)));
    // (Kept inside its cell, or it was cut off at the cell's edge.)
    const way = flat(vec3(h(1), h(2), h(3)).mul(2).sub(1)).normalize().toVar(), from = vec3(h(4), h(5), h(6)).sub(.5).mul(.16), half = h(7).mul(long * .25).add(long * .25);
    const off = flat(f.sub(from)), along = dot(off, way), across = off.sub(way.mul(along.clamp(half.negate(), half))).length().div(cells).mul(BALL.radius);
    // (No thinner than a pixel, and fainter by as much: further off, a haze.)
    const pixel = fwidth(positionWorld).length().mul(.7), width = pixel.max(wide);
    const amount = smoothstep(width, 0, across).mul(float(wide).div(width)).mul(smoothstep(half, half.mul(.55), abs(along))).mul(edge(h(0), float(share))).mul(h(8).mul(.7).add(.3));
    // (A groove: its sides lean in towards its middle.)
    const inward = off.sub(way.mul(along.clamp(half.negate(), half))).negate().normalize();
    return { amount, way: modelWorldMatrix.mul(vec4(way, 0)).xyz.normalize(), lean: modelWorldMatrix.mul(vec4(inward, 0)).xyz.normalize().mul(amount.mul(.3)) };
  };
  const lit = Fn(() => {
    const p = positionWorld, n0 = p.sub(centreR.xyz).normalize(), q = positionGeometry.div(BALL.radius), qn = q.normalize();
    // Its finish, fixed to it: a little uneven, and scratched.
    const dents = vec3(mx_noise_float(q.mul(6)), mx_noise_float(q.mul(6).add(19)), mx_noise_float(q.mul(6).add(41))).mul(.026)
      .add(vec3(mx_noise_float(q.mul(17).add(5)), mx_noise_float(q.mul(17).add(23)), mx_noise_float(q.mul(17).add(47))).mul(.009));
    const scratches = SCRATCHES.map(size => scratched(q, qn, size));
    const n = n0.add(dents).add(scratches.reduce((sum, s) => sum.add(s.lean), vec3(0))).normalize(), view = p.sub(cameraPosition).normalize(), r = reflect(view, n).toVar();
    // Where the reflection meets what it shows: from the sand, level, or a couple of
    // metres off, then on or back along it by how far short or past that is of what
    // the picture has in that direction.
    const off = p.sub(centreR.xyz), along = off.y.add(centreR.w.sub(BALL.sunk)).div(r.y.negate().max(1e-4)).clamp(0, 2.5).toVar();
    for (let k = 0; k < 4; k++) { const to = off.add(r.mul(along)).toVar(); along.assign(along.add(read(to, float(0)).a.sub(to.length()).mul(.85)).clamp(.01, BALL.far)); }
    const direction = off.add(r.mul(along)).toVar();
    const lod = log2(fwidth(n0).length().mul(pixels).mul(.25).max(1));
    const marked = scratches.reduce((most, s) => most.max(s.amount), float(0)).toVar();
    const mirror = mix(read(direction, lod).rgb, read(direction, lod.add(2.6)).rgb.mul(2.2), marked);
    const grazing = dot(view, n).negate().clamp(0, 1).oneMinus().pow(5), steel = mix(vec3(.6, .59, .57), vec3(.95), grazing);
    // The sun on it, where it crosses a beam: in the mirror, and along the
    // scratches where the cone each sends it round lies the camera's way (the
    // reflected view at the same angle to the scratch as the sun).
    const sc = shadowMatrix.mul(vec4(centreR.xyz.add(n.mul(centreR.w.add(.03))), 1)).xyz, inBeam = texture(sun.shadow.map.depthTexture, vec2(sc.x, sc.y.oneMinus())).compare(sc.z).mul(edge(0, dot(n, toSun))).toVar();
    const glint = smoothstep(.9975, .9995, dot(r, toSun)).mul(inBeam).mul(25);
    const caught = scratches.reduce((sum, s) => sum.add(s.amount.mul(smoothstep(.06, 0, abs(dot(r, s.way).sub(dot(toSun, s.way)))))), float(0)).mul(inBeam).mul(4);
    // (Held under the largest half float, 65504, which the sun in the mirror is
    // 25 times: the frame is kept in half floats, and a GPU may store what is over
    // their largest as infinity.)
    return mirror.add(sunColour.mul(glint.add(caught))).mul(steel).min(60000);
  })();
  material.colorNode = lit;
  // (In its alpha, that it is no matt rock: the near light leaves it be.)
  material.mrtNode = mrt({ output: vec4(output.rgb, 0), velocity: moving(step) });
  const mesh = new Mesh(new SphereGeometry(BALL.radius, 72, 48), material);
  mesh.name = 'Ball';
  mesh.frustumCulled = false;

  // The dust it raises: puffs let go behind it, a little after one another,
  // swelling and thinning as they drift.
  const quad = new InstancedBufferGeometry();
  quad.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  quad.instanceCount = BALL.puffs;
  const born = new InstancedBufferAttribute(new Float32Array(BALL.puffs * 4).fill(-100), 4), drift = new InstancedBufferAttribute(new Float32Array(BALL.puffs * 4), 4);
  born.setUsage(DynamicDrawUsage); drift.setUsage(DynamicDrawUsage);
  quad.setAttribute('born', born); quad.setAttribute('drift', drift);
  const puff = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide, fog: false });
  puff.name = 'Dust';
  const b = attribute('born', 'vec4'), d = attribute('drift', 'vec4'), age = time.sub(b.w).div(BALL.life), alive = edge(0, age).mul(edge(age, 1)), slowed = exp(age.mul(-2.2)).oneMinus();
  const size = sqrt(age.max(0)).mul(.3).add(.04).mul(d.w), middle = b.xyz.add(vec3(d.x, 0, d.z).mul(slowed)).add(vec3(0, d.y.mul(slowed).add(size.mul(.55)), 0));
  const towards = cameraPosition.sub(middle), aside = vec3(towards.z, 0, towards.x.negate()).normalize(), above = towards.normalize().cross(aside);
  puff.positionNode = mix(vec3(0, -50, 0), middle.add(aside.mul(positionGeometry.x.mul(size))).add(above.mul(positionGeometry.y.mul(size))), alive);
  // (As the quad is made: positionLocal, by here, is where it has been moved to.)
  const uv = varying(positionGeometry.xy), life = varying(age), which = varying(d.w.add(b.x.mul(3.7)));
  const light = varying([[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, z]) => read(vec3(x, .25, z), log2(pixels).sub(3.2)).rgb).reduce((a, b) => a.add(b)).mul(.25));
  puff.colorNode = vec3(...ROCK.sand).mul(1.5).mul(light);
  puff.opacityNode = smoothstep(.05, 1, uv.length()).oneMinus().mul(mx_noise_float(vec3(uv.mul(2.1), which.add(life.mul(1.5)))).mul(.9).add(.55).clamp(0, 1)).mul(life.oneMinus().max(0).pow(1.5)).mul(smoothstep(0, .06, life)).mul(.13);
  const dustMesh = new Mesh(quad, puff);
  dustMesh.name = 'Dust';
  dustMesh.frustumCulled = false;
  dustMesh.renderOrder = 3;
  scene.add(mesh, dustMesh);

  // The groove, written from where the ball's lowest point was to where it is, in
  // the cells of a window round the two: in each, the nearer pass, or the newer
  // where the one before has faded. A cell's place on the ground, from its place
  // along the line and off it, is worked out as the sand's attribute was, the other
  // way round, from the line's nearest point and the way it runs there.
  const n = PATH.n, lineData = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) lineData.set([PATH.x[i], PATH.z[i], PATH.tx[i], PATH.tz[i]], i * 4);
  const line = storage(new StorageBufferAttribute(lineData, 4), 'vec4', n).toReadOnly(), trailWrite = storage(trail, 'vec2', COLUMNS * ROWS);
  const W = TRAIL.window, from = uniform(new Vector3()), to = uniform(new Vector3()), corner = uniform(new Vector2());
  const stamp = Fn(() => {
    const i = int(instanceIndex), row = int(corner.y).add(i.div(W)), column = int(corner.x).add(i.mod(W)).add(COLUMNS * 8).mod(COLUMNS);
    If(row.greaterThanEqual(0).and(row.lessThan(ROWS)), () => {
      const s = float(column).add(.5).mul(ALONG), off = float(row).add(.5).mul(ACROSS).sub(TRAIL.off);
      const k = round(s.div(PATH.step)), at = line.element(int(k).mod(n)).toVar();
      const here = at.xy.add(at.zw.mul(s.sub(k.mul(PATH.step)))).add(vec2(at.w, at.z.negate()).mul(off));
      const pa = here.sub(from.xy), ba = to.xy.sub(from.xy), h = dot(pa, ba).div(dot(ba, ba).max(1e-8)).clamp(0, 1), d = pa.sub(ba.mul(h)).length();
      const cell = trailWrite.element(row.mul(COLUMNS).add(column)), was = cell.toVar();
      const faded = smoothstep(BALL.groove.fade[0], BALL.groove.fade[1], to.z.sub(was.y));
      If(d.lessThan(TRAIL.reach).and(d.lessThan(was.x.add(faded))), () => { cell.assign(vec2(d, mix(from.z, to.z, h))); });
    });
  })().compute(W * W, [64]);

  // How much of it is in the sun: of BALL.sunlit points over its sunward side,
  // spread evenly over its disc as the sun sees it, those the sun's shadow map
  // has in the light.
  const mapSize = uniform(new Vector2(1, 1)), depthMap = sun.shadow.map.depthTexture, sunlitWrite = storage(sunlit, 'float', 1);
  const measureSunlit = Fn(() => {
    const across = toSun.cross(vec3(0, 1, 0)).normalize().toVar(), other = toSun.cross(across).toVar(), sum = float(0).toVar();
    Loop(BALL.sunlit, ({ i }) => {
      const out = float(i).add(.5).div(BALL.sunlit).sqrt().mul(.95), turn = float(i).mul(2.39996);
      const point = centreR.xyz.add(toSun.mul(centreR.w.mul(out.mul(out).oneMinus().sqrt()))).add(across.mul(turn.cos()).add(other.mul(turn.sin())).mul(centreR.w.mul(out)));
      const sc = shadowMatrix.mul(vec4(point, 1)).xyz, texel = ivec2(vec2(sc.x, sc.y.oneMinus()).mul(mapSize).clamp(vec2(0), mapSize.sub(1)));
      sum.addAssign(edge(sc.z.sub(.0005), textureLoad(depthMap, texel).x));
    });
    sunlitWrite.element(0).assign(sum.div(BALL.sunlit));
  })().compute(1);

  // The sun it throws about: a spotlight at its middle, pointing up, as strong as
  // the share of it in the sun makes it (read back from the GPU every BALL.spot.every
  // frames, and eased to, a frame or so behind).
  const spot = new SpotLight(0xffffff, 0, 0, BALL.spot.angle, BALL.spot.penumbra, 2);
  spot.name = 'Ball light';
  // (Not in what it reflects: there, in the pass of bent vertices, it lit the
  // reflected walls white, far brighter than the walls themselves.)
  scene.add(spot, spot.target);
  let share = 0, reading = false, frames = 0;

  const position = new Vector3(), velocity = new Vector3(), last = new Vector3(), offset = new Vector3(), want = new Vector3(), was = new Vector3();
  const axis = new Vector3(), turn = new Quaternion(), frustum = new Frustum(), matrix = new Matrix4(), axes = [new Vector3(), new Vector3(), new Vector3()];
  const here = {}, there = {}, gap = {}, sand = {}, at = {}, rnd = randomSeed(1);
  let s = null, t = 0, rolled = 0, next = 0, since = 0, kept;
  // Its knocks against the walls, for the sound (soundscape.js): how many, and
  // how hard the last (m/s into the wall).
  const knock = { count: 0, speed: 0 };
  // Where it lies on the line, and how far off it (kept so in every way it is
  // moved: the walk rolls it on from there, the offset fading).
  const onLine = () => { s = PATH.wrap(PATH.project(position.x, position.z, here).s); offset.subVectors(position, PATH.point(s, want)).setY(0); };
  // Kept in the slot, clear of the walls at every height it stands at, on the
  // sand; what of `v` went into a wall turned back off it.
  function settle(p, v = null) {
    const c = locate(p, t, at).c;
    t = at.t;
    slot(at.t, 0, sand);
    const ground = floorHeight(at.t, at.u, sand);
    let low = -Infinity, high = Infinity;
    for (let k = 0; k < STANDS.length; k++) {
      room(at.t, ground + STANDS[k], gap);
      low = Math.max(low, gap.centre - gap.left + HALVES[k]); high = Math.min(high, gap.centre + gap.right - HALVES[k]);
    }
    const u = low < high ? MathUtils.clamp(at.u, low, high) : (low + high) / 2, wall = Math.sign(at.u - u);
    if (wall) {
      p.x += c.nx * (u - at.u); p.z += c.nz * (u - at.u);
      const into = v ? (v.x * c.nx + v.z * c.nz) * wall : 0;
      if (into > 0) { v.x -= c.nx * into * wall * (1 + ROLL.bounce); v.z -= c.nz * into * wall * (1 + ROLL.bounce); if (into > .25) { knock.count++; knock.speed = into; } }
    }
    p.y = floorHeight(at.t, u, sand) + BALL.radius - BALL.sunk;
  }
  // On the walk's line at s, or rolling back to it.
  function place() {
    PATH.point(s, position);
    position.x += offset.x; position.z += offset.z;
    t = PATH.t(s);
    settle(position);
  }
  // The groove from the start, as if it had rolled there (only those rows of the
  // grid sent again).
  function lay() {
    const a = trail.array, first = Math.floor((s - BALL.groove.fade[1]) / ALONG), end = Math.floor(s / ALONG - .5) + 1;
    for (let r = 0; r < ROWS; r++) {
      const off = Math.abs((r + .5) * ACROSS - TRAIL.off);
      if (off >= TRAIL.reach) continue;
      for (let c = first; c < end; c++) { const k = (r * COLUMNS + (c % COLUMNS + COLUMNS) % COLUMNS) * 2; a[k] = off; a[k + 1] = rolled - (s - (c + .5) * ALONG); }
      // (In one run, or two where it crosses where the loop closes.)
      const from = (first % COLUMNS + COLUMNS) % COLUMNS, count = end - first;
      if (from + count <= COLUMNS) trail.addUpdateRange((r * COLUMNS + from) * 2, count * 2);
      else { trail.addUpdateRange((r * COLUMNS + from) * 2, (COLUMNS - from) * 2); trail.addUpdateRange(r * COLUMNS * 2, (from + count - COLUMNS) * 2); }
    }
    trail.needsUpdate = true;
  }
  const ball = {
    mesh, position, velocity, target, sunlit, knock, spin: null,
    get s() { return s; }, get t() { return t; }, get enabled() { return settings.sphere; },
    // To `to` metres along the walk's line (catching up at BALL.speed, waiting if
    // it is ahead).
    follow(to, dt) {
      was.copy(position);
      if (s === null || Math.abs(PATH.ahead(s, to)) > 12) {
        const first = s === null;
        s = PATH.wrap(to); offset.set(0, 0, 0); place(); last.copy(position); velocity.set(0, 0, 0);
        if (first) lay();
        return;
      }
      s = PATH.wrap(s + Math.min(Math.max(0, PATH.ahead(s, to)), Math.max(.05, BALL.speed * dt)));
      offset.multiplyScalar(Math.exp(-dt * .8));
      place();
      if (dt > 0) velocity.subVectors(position, was).setY(0).divideScalar(dt);
    },
    // Pushed towards `wish` (horizontal, up to 1 long), at a run or not.
    roll(wish, dt, run = false) {
      if (s === null || dt <= 0) return;
      // Down the sand's slope, as a rolling ball: five sevenths of g along it.
      const c = locate(position, t, at).c, e = ROLL.feel;
      slot(at.t, 0, sand);
      const across = (floorHeight(at.t, at.u + e, sand) - floorHeight(at.t, at.u - e, sand)) / (2 * e), along = (floorHeight(at.t + e, at.u) - floorHeight(at.t - e, at.u)) / (2 * e);
      velocity.x -= 7 * (c.nx * across + c.tx * along) * dt; velocity.z -= 7 * (c.nz * across + c.tz * along) * dt;
      if (wish.lengthSq() > 1e-6) velocity.lerp(want.copy(wish).setY(0).multiplyScalar(run ? ROLL.run : ROLL.pace), 1 - Math.exp(-dt * ROLL.grip));
      else velocity.multiplyScalar(Math.exp(-dt * ROLL.drag));
      const speed = Math.hypot(velocity.x, velocity.z);
      if (speed > 0) velocity.multiplyScalar(Math.max(0, speed - ROLL.sand * dt) / speed);
      velocity.y = 0;
      position.addScaledVector(velocity, dt);
      settle(position, velocity);
      onLine();
    },
    // Put down at a place, at rest (when it is shown again, there), `guess` its
    // place along the canyon.
    drop(x, z, guess = t) {
      position.set(x, 0, z); velocity.set(0, 0, 0); t = guess;
      settle(position);
      last.copy(position);
      onLine();
    },
    // Its look, from where it is now.
    update(elapsed) {
      on.value = settings.sphere ? 1 : 0; mesh.visible = dustMesh.visible = settings.sphere;
      time.value = elapsed;
      toSun.value.copy(sun.position).sub(sun.target.position).normalize();
      sunColour.value.copy(sun.color).multiplyScalar(sun.intensity);
      shadowMatrix.value.copy(sun.shadow.matrix);
      mapSize.value.copy(sun.shadow.mapSize);
      if (settings.sphere) {
        renderer.compute(measureSunlit);
        if (!reading && frames++ % BALL.spot.every === 0) { reading = true; renderer.getArrayBufferAsync(sunlit).then(data => { share = new Float32Array(data)[0]; reading = false; }); }
      }
      const strong = settings.sphere ? sun.intensity * BALL.mirror * BALL.radius ** 2 / 4 * share * BALL.spot.gain : 0;
      spot.intensity += (strong - spot.intensity) * .25;
      spot.color.copy(sun.color);
      // (How far it went since the last frame, for the antialiasing: none, if it
      // was put somewhere else.)
      const dx = position.x - last.x, dz = position.z - last.z, jump = Math.hypot(dx, dz), moved = jump < 2 ? jump : 0;
      if (jump < 2) step.value.subVectors(position, last); else step.value.set(0, 0, 0);
      if (moved > 1e-6) { axis.set(dz / moved, 0, -dx / moved); mesh.quaternion.premultiply(turn.setFromAxisAngle(axis, moved / BALL.radius)); }
      // (And a turn of its own a frame, about its own axes, if it is given one: the
      // video's, so that a loop of rolling brings it back as it was;
      // scripts/capture-video.js.)
      if (ball.spin) mesh.quaternion.multiply(ball.spin);
      mesh.position.copy(position);
      mesh.updateMatrixWorld();
      spot.position.copy(position); spot.target.position.copy(position).y += 4;
      spot.updateMatrixWorld(); spot.target.updateMatrixWorld();
      centreR.value.set(position.x, position.y, position.z, BALL.radius);
      if (moved > 1e-4 && settings.sphere) {
        PATH.project(last.x, last.z, there); PATH.project(position.x, position.z, here);
        from.value.set(last.x, last.z, rolled); to.value.set(position.x, position.z, rolled + moved);
        const middle = here.s + PATH.ahead(here.s, there.s) / 2;
        corner.value.set(Math.round(middle / ALONG - .5) - W / 2, Math.round(((here.off + there.off) / 2 + TRAIL.off) / ACROSS - .5) - W / 2);
        renderer.compute(stamp);
      }
      rolled += moved;
      odometer.value = rolled;
      // A puff every few centimetres.
      since += moved;
      if (moved > 1e-4 && since > .04) {
        since = 0;
        const ux = dx / moved, uz = dz / moved, side = (rnd() - .5) * .34, back = .3 + .22 * rnd(), k = next++ % BALL.puffs;
        born.setXYZW(k, position.x - ux * back - uz * side, position.y - BALL.radius + BALL.sunk, position.z - uz * back + ux * side, elapsed);
        drift.setXYZW(k, -ux * (.1 + .3 * rnd()) - uz * side * 1.6, .06 + .3 * rnd() ** 2, -uz * (.1 + .3 * rnd()) + ux * side * 1.6, .7 + .6 * rnd());
        born.needsUpdate = drift.needsUpdate = true;
      }
      last.copy(position);
    },
    // What it reflects, drawn while it is in the picture (and `always` once at the
    // start, for its shaders to be ready when it comes into it).
    reflect(camera, always = false) {
      if (!settings.sphere && !always) return;
      frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      if (!always && !frustum.intersectsObject(mesh)) return;
      axes[0].copy(camera.position).sub(position).normalize(); axes[1].set(0, 1, 0).cross(axes[0]).normalize(); axes[2].copy(axes[0]).cross(axes[1]);
      toCamera.value.copy(axes[0]); right.value.copy(axes[1]); upward.value.copy(axes[2]);
      skyScale.value = scene.backgroundIntensity;
      // (Larger as it is larger in the picture.)
      const across = BALL.radius / camera.position.distanceTo(position) / Math.tan(camera.fov * Math.PI / 360) * renderer.domElement.height;
      if (across > BALL.large !== pixels.value > BALL.map[0] && Math.abs(across / BALL.large - 1) > .1) { pixels.value = BALL.map[across > BALL.large ? 1 : 0]; target.setSize(pixels.value, pixels.value); }
      for (const copy of copies) copy(t);
      eye.position.copy(position); eye.lookAt(camera.position); eye.updateMatrixWorld();
      kept = RendererUtils.resetRendererAndSceneState(renderer, scene, kept);
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(target);
      renderer.render(scene, eye);
      RendererUtils.restoreRendererAndSceneState(renderer, scene, kept);
    }
  };
  return ball;
}
