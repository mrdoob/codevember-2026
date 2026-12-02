import { BufferGeometry, Float32BufferAttribute, StorageBufferAttribute, Uint32BufferAttribute } from 'three/webgpu';
import { Fn, If, Loop, attribute, cos, cubeTexture, dot, exp, float, floor as whole, fract, hash, instanceIndex, int, max, min, mix, pow, select, sin, smoothstep, sqrt, storage, uint, uniform, varying, vec2, vec3, vec4 } from 'three/tsl';
import { BVHComputeData, rayIntersectionResultStruct, rayStruct, wgslTagFn } from 'three-mesh-bvh/webgpu';
import { REC709 } from './display-transform.js';

// The light that bounces down the slot, traced at startup at the vertices
// of the coarse canyon (canyon-geometry.js, buildBakeProxy: its broad
// forms, every second column and third row) and read by the fine walls
// between the four coarse vertices round each of theirs. In a slot canyon
// nearly all the light is indirect: the sun reaches only the upper walls
// and a few spots of floor, and from there it is passed down wall to wall,
// reddening at every bounce, while the blue sky looks in through the crack.
// That glow is the look of the place, and it comes from light far off
// screen, so it is traced rather than gathered from the screen.
//
// Radiosity at the vertices, in compute shaders, through a three-mesh-bvh
// BVH of the coarse canyon. First the sun's direct light at each vertex,
// with one shadow ray. Then, a pass at a time, every vertex casts RAYS
// cosine-distributed rays: those that leave see the sky, those that land
// read the light leaving the surface there, between the three vertices of
// the triangle they hit, as the last pass left it. The first BOUNCES passes
// each replace the last, a bounce more each time; then SAMPLES more are
// averaged in, still passing the light on, and the walk starts; then REFINE
// more as it goes, a sliver of the points a frame, until the light is
// clean (the few rays that find a bright patch of sunlit rock or sky
// through a gap leave it blotched at first). After each pass the light is
// smoothed along the grids, and what leaves each surface (its colour times
// all the light on it, the sun's too) is set for the next. The sun's own
// light is left out of what the materials read: they light that live, with
// the shadow map.
//
// Rays in a slot are expensive (they run long distances between walls a
// few metres apart), and a WebGPU submission that holds the GPU for long
// loses the device on macOS, so each pass is cast in CHUNKS of the
// vertices, one a frame; and once the walk has started in pieces, SLICES of them
// to a pass of FEW rays, about a millisecond each on an M1, as many a frame as
// there is time for (main.js). The smoothing, after EVERY so many of those, is
// cut into PARTS the same.
const RAYS = 8, BOUNCES = 6, SAMPLES = 12, REFINE = 130, CHUNKS = 2, SLICES = 32, FEW = 2, PARTS = 6, EVERY = 16, BIAS = .01, SPOT_RANGE = 12;

// How many times brighter or darker the light over an arête may be to be mixed
// with this side's: wholly, and not at all.
const UNLIKE = [1.25, 1.7];
// Fixed-point steps of the R2 low-discrepancy sequence (Roberts).
const R2 = [3242174889, 2447445414];

export function createBake(renderer, { proxy, edges, sky, rock, sand }) {
  const { walls, floor, columns: COLS, rows: { wall: WALL_ROWS, floor: FLOOR_ROWS } } = proxy;
  const WALL = COLS * WALL_ROWS, POINTS = 2 * WALL + COLS * FLOOR_ROWS;
  // The points, walls then sand, and four more for the corners of a black
  // floor under everything: the rock is modelled as its surfaces only,
  // hollow behind them, and the walls run down below the sand; the floor
  // closes the hollow, or rays in there (from the walls' buried feet) would
  // see the sky below the horizon.
  const COUNT = POINTS + 4;
  const positions = new Float32Array(COUNT * 4), normals = new Float32Array(COUNT * 4), index = new Uint32Array([...walls, floor].reduce((sum, g) => sum + g.index.count, 6));
  // (The mesh the rays meet, and the points they leave from: on the walls'
  // arêtes a point a little inside its own bowl; buildBakeProxy.)
  const mesh = new Float32Array(COUNT * 3);
  let offset = 0, indexed = 0;
  [...walls, floor].forEach((geometry, part) => {
    const p = geometry.attributes.position.array, own = proxy.points.position[part], n = proxy.points.normal[part], bowl = proxy.points.bowl[part], count = p.length / 3;
    mesh.set(p, offset * 3);
    for (let i = 0; i < count; i++) {
      for (let a = 0; a < 3; a++) { positions[(offset + i) * 4 + a] = own[i * 3 + a]; normals[(offset + i) * 4 + a] = n[i * 3 + a]; }
      normals[(offset + i) * 4 + 3] = bowl[i];
    }
    for (const v of geometry.index.array) index[indexed++] = v + offset;
    offset += count;
  });
  if (offset !== POINTS) throw new Error(`bake grid of ${POINTS} points, meshes of ${offset}`);
  [[-200, -200], [200, -200], [-200, 200], [200, 200]].forEach(([x, z], i) => mesh.set([x, -1.6, z], (POINTS + i) * 3));
  index.set([POINTS, POINTS + 2, POINTS + 1, POINTS + 1, POINTS + 2, POINTS + 3], indexed);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(mesh, 3));
  geometry.setIndex(new Uint32BufferAttribute(index, 1));

  // Each point's position and normal, in turn, in one buffer (a compute
  // shader may bind only eight).
  const surfaces = new Float32Array(COUNT * 8);
  for (let i = 0; i < COUNT; i++) { surfaces.set(positions.subarray(i * 4, i * 4 + 4), i * 8); surfaces.set(normals.subarray(i * 4, i * 4 + 4), i * 8 + 4); }
  // (The rest start at nothing, and are only ever written on the GPU: one array of
  // zeros for all of them, or each kept its own 3 MB for as long as the page.)
  const zeros = new Float32Array(COUNT * 4), buffer = (data = zeros) => new StorageBufferAttribute(data, 4);
  const buffers = { surface: buffer(surfaces), sun: buffer(), spots: buffer(), gathered: buffer(), direction: buffer(), directionSmooth: buffer(), directionScratch: buffer(), directionSpare: buffer(), light: buffer(), scratch: buffer(), spare: buffer(), exitance: buffer() };
  const read = name => storage(buffers[name], 'vec4', COUNT).toReadOnly(), write = name => storage(buffers[name], 'vec4', COUNT);
  const surface = storage(buffers.surface, 'vec4', COUNT * 2).toReadOnly();
  const position = { element: i => surface.element(uint(i).mul(2)) }, normal = { element: i => surface.element(uint(i).mul(2).add(1)) };

  // &bake=sky or &bake=sun in the address bakes only that light, to compare.
  const only = new URLSearchParams(location.search).get('bake');
  const sunLight = uniform(sky.sun.color.clone().multiplyScalar(only === 'sky' ? 0 : sky.illuminance));
  const toSun = uniform(sky.toSun.clone().normalize());
  // The sky's radiance in a direction, times π (a cosine-distributed ray
  // stands for π of the hemisphere's irradiance).
  const skyScale = uniform(0);
  const skyRadiance = direction => cubeTexture(sky.texture, direction, float(0)).rgb.mul(skyScale);

  const first = uniform(0, 'uint'), firstRay = uniform(0, 'uint'), weight = uniform(1), cast = uniform(1), spread = uniform(1);
  let kernels = null, visible = null;

  function build() {
    const bvh = new BVHComputeData(geometry, { attributes: { position: 'vec4f' } });
    bvh.update();
    const { raycastFirstHit, raycastAnyHit } = bvh.fns, exitance = read('exitance');
    // The light leaving the surface a ray lands on, between its triangle's
    // vertices (w 1); nothing hit (w 0, the sky); or the back of a surface
    // (w 2: the ray started inside the rock or under the sand).
    const lookup = wgslTagFn/* wgsl */`
      // fn
      fn bakeLookup( origin: vec3f, direction: vec3f ) -> vec4f {

        var ray: ${ rayStruct };
        ray.origin = origin;
        ray.direction = direction;
        ray.maxDist = 0.0;

        var hit: ${ rayIntersectionResultStruct };
        ${ raycastFirstHit }( ray, &hit );

        if ( ! hit.didHit ) {

          return vec4f( 0.0 );

        }

        if ( hit.side < 0.0 ) {

          return vec4f( 0.0, 0.0, 0.0, 2.0 );

        }

        let b = hit.barycoord;
        let light = ${ exitance }[ hit.indices.x ].xyz * b.x + ${ exitance }[ hit.indices.y ].xyz * b.y + ${ exitance }[ hit.indices.z ].xyz * b.z;

        return vec4f( light, 1.0 );

      }
    `;
    // Whether a ray is clear for `reach` metres (0: all the way).
    visible = wgslTagFn/* wgsl */`
      // fn
      fn bakeVisible( origin: vec3f, direction: vec3f, reach: f32 ) -> f32 {

        var ray: ${ rayStruct };
        ray.origin = origin;
        ray.direction = direction;
        ray.maxDist = reach;

        return select( 1.0, 0.0, ${ raycastAnyHit }( ray ) );

      }
    `;

    // The sun's direct light at every point, once.
    const sun = Fn(() => {
      const i = instanceIndex;
      If(i.lessThan(POINTS), () => {
        const n = normal.element(i).xyz.toVar(), cosine = dot(n, toSun).toVar(), lit = float(0).toVar();
        If(cosine.greaterThan(0), () => { lit.assign(visible(position.element(i).xyz.add(n.mul(BIAS)), toSun, float(0))); });
        write('sun').element(i).assign(vec4(sunLight.mul(cosine.max(0).mul(lit)), 0));
      });
    })().compute(POINTS, [64]);

    // One pass of rays from a chunk of the points: into `gathered`, the
    // light on each (blended by `weight` with what was there), and in its w
    // a count of the rays that met the back of a surface; into `direction`,
    // the rays' directions weighted by the luminance each brought, and in
    // its w their mean luminance (for turned(), below).
    const direction = write('direction');
    const gathered = write('gathered'), chunk = Math.ceil(POINTS / CHUNKS), slice = Math.ceil(POINTS / SLICES);
    const tracing = rays => Fn(() => {
      const i = instanceIndex.add(first).toVar();
      If(i.lessThan(POINTS), () => {
        const n = normal.element(i).xyz.toVar();
        const origin = position.element(i).xyz.add(n.mul(BIAS)).toVar();
        const [tangent, bitangent] = orthonormalBasis(n);
        const offset = vec2(hash(i), hash(i.add(POINTS))).toVar();
        const sum = vec3(0).toVar(), back = float(0).toVar(), towards = vec3(0).toVar();
        Loop({ start: uint(0), end: uint(rays), type: 'uint', condition: '<' }, ({ i: r }) => {
          const k = firstRay.add(r).toVar();
          const u = fract(offset.add(vec2(float(k.mul(R2[0])), float(k.mul(R2[1]))).mul(2 ** -32))).toVar();
          const radius = sqrt(u.x), phi = u.y.mul(2 * Math.PI);
          const ray = tangent.mul(radius.mul(cos(phi))).add(bitangent.mul(radius.mul(sin(phi)))).add(n.mul(sqrt(u.x.oneMinus().max(0)))).toVar();
          const hit = lookup(origin, ray).toVar();
          const seen = vec3(0).toVar();
          If(hit.w.equal(0), () => { seen.assign(skyRadiance(ray)); })
            .ElseIf(hit.w.equal(1), () => { seen.assign(hit.xyz); })
            .Else(() => { back.addAssign(1); });
          sum.addAssign(seen); towards.addAssign(ray.mul(dot(seen, REC709)));
        });
        const before = gathered.element(i).toVar(), was = direction.element(i).toVar();
        gathered.element(i).assign(vec4(mix(before.xyz, sum.div(rays), weight), before.w.add(back)));
        direction.element(i).assign(mix(was, vec4(towards.div(rays), dot(sum, REC709).div(rays)), weight));
      });
    })();
    const gather = tracing(RAYS).compute(chunk, [64]), refine = tracing(FEW).compute(slice, [64]);

    // Then the light smoothed along the grids, round the loop and never
    // across the ends of the rows. A point whose rays met the backs of
    // surfaces (more than a quarter of them) is hidden: under the sand, or
    // the sand's edge inside the wall. Its light, which nobody sees, is left
    // out, and it takes its neighbours': the fine mesh reads between points,
    // and the walls' feet would darken towards the buried row below them.
    // A point's place in its grid, and the index of the one so many columns
    // and rows from it (and whether that row exists).
    const grid = i => {
      const onWall = i.lessThan(2 * WALL);
      const base = select(i.lessThan(WALL), uint(0), select(onWall, uint(WALL), uint(2 * WALL))).toVar();
      const rows = select(onWall, uint(WALL_ROWS), uint(FLOOR_ROWS)).toVar();
      const local = i.sub(base).toVar();
      // The last column is the first again.
      const column = local.div(rows).mod(COLS - 1).toVar(), row = int(local.mod(rows)).toVar();
      const tap = (x, y) => {
        const r = row.add(y), inside = r.greaterThanEqual(0).and(r.lessThan(int(rows)));
        return [base.add(column.add(COLS - 1 + x).mod(COLS - 1).mul(rows)).add(uint(r.clamp(0, int(rows).sub(1)))).toVar(), inside];
      };
      return { onWall, at: tap(0, 0)[0], tap };
    };
    // First the speckles: a point more than twice as bright as the third
    // brightest of its eight neighbours (a ray or two through a small gap to
    // the sky, or onto sunlit rock high above, each bringing a hundred times
    // the light of the rest; the third, as they come two or three
    // together) is brought down to that, and takes their colour (with its own,
    // the sky's, it left a blue spot). A gap that lights a whole patch, as the
    // open crack does, is left alone.
    const despeckle = (input, output) => Fn(() => {
      const i = instanceIndex.add(first).toVar();
      If(i.lessThan(POINTS), () => {
        const { at, tap } = grid(i), valid = value => value.w.lessThan(cast.mul(.25));
        const centre = input.element(at).toVar(), brightest = float(0).toVar(), second = float(0).toVar(), third = float(0).toVar(), round = vec3(0).toVar();
        for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
          if (!x && !y) continue;
          const [j, inside] = tap(x, y), value = input.element(j).toVar();
          const v = select(inside.and(valid(value)), dot(value.xyz, REC709), float(0)).toVar();
          round.addAssign(value.xyz.mul(select(inside.and(valid(value)), float(1), float(0))).div(v.add(1e-3)));
          third.assign(max(third, min(v, second))); second.assign(max(second, min(v, brightest))); brightest.assign(max(brightest, v));
        }
        const own = dot(centre.xyz, REC709), keep = select(third.greaterThan(0), third.mul(2).div(own.max(1e-6)).min(1), float(1));
        const tint = round.div(dot(round, REC709).max(1e-6)).mul(own);
        output.element(i).assign(select(valid(centre), vec4(mix(tint, centre.xyz, keep).mul(keep), 1), vec4(0)));
      });
    })();
    // Then an edge-avoiding à-trous filter (Dammertz et al. 2010): passes
    // of 5 × 5 taps, so many points apart, each weighed by the B3 spline,
    // how near its point is and how alike the normals are. Its last pass
    // adds the sunlit sand's glow, which needs no smoothing, and sets what
    // leaves each surface for the next.
    // (And not across an arête, only between points of one bowl, but as far as the
    // arête is not sharp: how soft it is, is the fraction of the bowl's number.)
    const KERNEL = [1 / 16, 1 / 4, 3 / 8, 1 / 4, 1 / 16];
    // (On the sand the smoothing stays wide: few rays from it find the crack.)
    const reach = onWall => select(onWall, spread.mul(spread), float(1));
    const shared = (a, b, unlike) => select(whole(a).equal(whole(b)), float(1), min(fract(a), fract(b)).mul(1 / .9).mul(smoothstep(float(UNLIKE[0]), float(UNLIKE[1] * UNLIKE[1]), unlike).oneMinus()));
    const ratio = (u, v) => { const a = dot(u.xyz, REC709).add(1e-3), b = dot(v.xyz, REC709).add(1e-3); return max(a.div(b), b.div(a)); };
    const alike = (n, n0, unlike) => pow(max(dot(n.xyz, n0.xyz), 0), 8).mul(shared(n.w, n0.w, unlike));
    const smooth = (input, output, step, sigma, end = false) => Fn(() => {
      const i = instanceIndex.add(first).toVar(), albedo = select(i.lessThan(2 * WALL), vec3(...rock), vec3(...sand));
      If(i.lessThan(POINTS), () => {
        const { onWall, at, tap } = grid(i), valid = value => value.w.greaterThan(.5);
        const p0 = position.element(at).xyz.toVar(), n0 = normal.element(at).toVar();
        const here = input.element(at).toVar(), own = valid(here).toVar();
        const sum = vec3(0).toVar(), total = float(0).toVar();
        for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
          const [j, inside] = tap(x * step, y * step), value = input.element(j).toVar(), d = position.element(j).xyz.sub(p0);
          const w = float(KERNEL[x + 2] * KERNEL[y + 2])
            .mul(select(inside.and(valid(value)), float(1), float(0)))
            .mul(alike(normal.element(j), n0, ratio(value, here)))
            .mul(select(own, exp(dot(d, d).div(reach(onWall).mul(-sigma * sigma))), float(1)));
          sum.addAssign(value.xyz.mul(w)); total.addAssign(w);
        }
        // (A point with no lit neighbour in its own bowl takes the light of those
        // that face as it does: black, it showed as a tab.)
        If(total.lessThanEqual(1e-12), () => {
          for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
            const [j, inside] = tap(x * step, y * step), value = input.element(j).toVar();
            const w = select(inside.and(valid(value)), pow(max(dot(normal.element(j).xyz, n0.xyz), 0), 4), float(0)).mul(KERNEL[x + 2] * KERNEL[y + 2]);
            sum.addAssign(value.xyz.mul(w)); total.addAssign(w);
          }
        });
        const result = select(total.greaterThan(1e-12), vec4(sum.div(total.max(1e-12)), 1), vec4(0)).toVar();
        if (end) {
          result.addAssign(vec4(read('spots').element(i).xyz, 0));
          // (The sand's own sunlight is passed on by spots(), not by the rays.)
          const direct = select(onWall, read('sun').element(i).xyz, vec3(0));
          write('exitance').element(i).assign(vec4(albedo.mul(result.xyz.add(direct)), 0));
        }
        output.element(i).assign(result);
      });
    })();
    // Steps of 1 to 8 points (28 cm along the canyon, 20 to 60 cm up the
    // walls), reaching about four metres: the bounce light is smooth over a
    // metre or two, but for the glow of the sunlit sand.
    // The light's directions likewise, over a metre or so (unsmoothed, the
    // few rays a pass that find a bright patch turned points this way and
    // that, and the walls caught dark spots where their faces turned away):
    // all four components, the points' validity from the smoothed light.
    const smoothDirection = (input, output, step, sigma) => Fn(() => {
      const i = instanceIndex.add(first).toVar();
      If(i.lessThan(POINTS), () => {
        const { onWall, at, tap } = grid(i), light = read('light');
        const p0 = position.element(at).xyz.toVar(), n0 = normal.element(at).toVar();
        const sum = vec4(0).toVar(), total = float(0).toVar();
        for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
          const [j, inside] = tap(x * step, y * step), d = position.element(j).xyz.sub(p0);
          const w = float(KERNEL[x + 2] * KERNEL[y + 2])
            .mul(select(inside.and(light.element(j).w.greaterThan(.5)), float(1), float(0)))
            .mul(alike(normal.element(j), n0, ratio(light.element(j), light.element(at))))
            .mul(exp(dot(d, d).div(reach(onWall).mul(-sigma * sigma))));
          // (None from a point that far outshone the light there, cleaned of its
          // specks: one ray in a thousand out to the sky turned a metre of wall
          // round it that way, in patches.)
          const value = input.element(j).toVar(), bright = value.w.div(dot(light.element(j).xyz, REC709).max(1e-6)), sound = smoothstep(float(2), float(4), bright).oneMinus();
          sum.addAssign(value.mul(w).mul(sound)); total.addAssign(w.mul(sound));
        }
        output.element(i).assign(select(total.greaterThan(1e-12), sum.div(total.max(1e-12)), input.element(at)));
      });
    })();
    // (What the walls read, `light` and `directionSmooth`, only the last of each
    // writes: between them a pass may take many frames.)
    const smoothing = [
      despeckle(read('gathered'), write('spare')),
      smooth(read('spare'), write('scratch'), 1, .35),
      smooth(read('scratch'), write('spare'), 2, .6),
      smooth(read('spare'), write('scratch'), 4, 1),
      smooth(read('scratch'), write('light'), 8, 1.6, true),
      smoothDirection(read('direction'), write('directionScratch'), 1, .35),
      smoothDirection(read('directionScratch'), write('directionSpare'), 2, .6),
      smoothDirection(read('directionSpare'), write('directionScratch'), 4, 1),
      smoothDirection(read('directionScratch'), write('directionSmooth'), 8, 1.6)
    ];
    const part = Math.ceil(POINTS / PARTS), passes = smoothing.map(kernel => kernel.compute(POINTS, [64])), partly = smoothing.map(kernel => kernel.compute(part, [64]));
    kernels = { sun, gather, refine, passes, partly, part, chunk, slice };
  }

  // The glow of the sunlit sand. The sun comes down to the sand in a few
  // small spots under the holes in the crack (28 points in all), a hundred
  // times brighter than the shade round them; rays seldom find them, and the
  // few that do would light the walls about them in bright speckles. So
  // their light is added directly, once: each point takes that of every
  // sunlit point of sand within SPOT_RANGE that it can see, as a small disc
  // of the sand's area there.
  function spots(sun) {
    const list = [], at = (c, r, a) => floor.attributes.position.array[(c * FLOOR_ROWS + r) * 3 + a];
    const distance = (c0, r0, c1, r1) => Math.hypot(at(c1, r1, 0) - at(c0, r0, 0), at(c1, r1, 1) - at(c0, r0, 1), at(c1, r1, 2) - at(c0, r0, 2));
    for (let c = 0; c < COLS - 1; c++) for (let r = 0; r < FLOOR_ROWS; r++) {
      const i = 2 * WALL + c * FLOOR_ROWS + r;
      if (sun[i * 4] + sun[i * 4 + 1] + sun[i * 4 + 2] <= 0) continue;
      const along = distance(c ? c - 1 : COLS - 2, r, c + 1, r) / 2;
      const across = distance(c, Math.max(0, r - 1), c, Math.min(FLOOR_ROWS - 1, r + 1)) / (r > 0 && r < FLOOR_ROWS - 1 ? 2 : 1);
      const n = [normals[i * 4], normals[i * 4 + 1], normals[i * 4 + 2]];
      list.push(...[0, 1, 2].map(a => positions[i * 4 + a] + n[a] * BIAS), along * across, ...n, 0, ...[0, 1, 2].map(a => sun[i * 4 + a] * sand[a]), 0);
    }
    const count = list.length / 12;
    if (!count) return null;
    const data = storage(new StorageBufferAttribute(new Float32Array(list), 4), 'vec4', count * 3).toReadOnly();
    return Fn(() => {
      const i = instanceIndex;
      If(i.lessThan(POINTS), () => {
        const n = normal.element(i).xyz.toVar(), origin = position.element(i).xyz.add(n.mul(BIAS)).toVar(), sum = vec3(0).toVar();
        Loop(count, ({ i: j }) => {
          const spot = data.element(j.mul(3)).toVar(), facing = data.element(j.mul(3).add(1)).xyz, exitance = data.element(j.mul(3).add(2)).xyz;
          const d = spot.xyz.sub(origin).toVar(), d2 = dot(d, d).toVar(), reach = sqrt(d2).toVar(), direction = d.div(reach).toVar();
          const lit = dot(n, direction).toVar(), seen = dot(facing, direction).negate().toVar();
          If(lit.greaterThan(0).and(seen.greaterThan(0)).and(d2.lessThan(SPOT_RANGE * SPOT_RANGE)), () => {
            const share = spot.w.mul(lit).mul(seen).div(d2.mul(Math.PI).add(spot.w));
            sum.addAssign(exitance.mul(share).mul(visible(origin, direction, reach.sub(.02))));
          });
        });
        write('spots').element(i).assign(vec4(sum, 0));
      });
    })().compute(POINTS, [64]);
  }

  // The materials read nothing until the first pass lands.
  // (&denoise=0 in the address shows the light as gathered.)
  const raw = new URLSearchParams(location.search).get('denoise') === '0';
  const scale = uniform(0), lightRead = read(raw ? 'gathered' : 'light');
  // Between the four points round a vertex (canyon-geometry.js: the index of
  // the one below and behind and which of them count, the fractions to the
  // next column and row), in the vertex shader.
  const cell = attribute('bake', 'vec3');
  // A vertex by an arête has its light, the normal and the light's direction
  // there worked out once a pass, by compute, into `edgeLight` (its place there
  // is in the attribute, negative): the points of the vertex's own bowl round
  // it, by their distance from it and those with light in them only. (Between
  // whichever of the four were in the bowl, as at first, the light stepped from
  // one cell to the next, and thin fins were lit in bars; worked out in the
  // vertex shader, it doubled the frame's time.)
  const EDGES = edges.sharp.length / 4, edgeLight = new StorageBufferAttribute(new Float32Array(Math.max(1, EDGES) * 12), 4);
  const edgeRead = storage(edgeLight, 'vec4', Math.max(1, EDGES) * 3).toReadOnly(), directionRead = read(raw ? 'direction' : 'directionSmooth');
  const edgePart = Math.ceil(EDGES / PARTS), edgeFirst = uniform(0, 'uint'), edging = EDGES ? Fn(() => {
    const index = instanceIndex.add(edgeFirst).min(EDGES - 1).toVar();
    const at = storage(new StorageBufferAttribute(edges.at, 4), 'vec4', EDGES).toReadOnly().element(index).toVar(), here = at.xyz;
    const packed = uint(at.w).toVar(), i = packed.shiftRight(uint(4)).toVar(), mask = packed.bitAnd(uint(15)).toVar(), rows = uint(WALL_ROWS);
    const first = select(mask.bitAnd(uint(1)).notEqual(0), i, select(mask.bitAnd(uint(2)).notEqual(0), i.add(rows), select(mask.bitAnd(uint(4)).notEqual(0), i.add(1), i.add(rows).add(1)))).toVar();
    const bowl = normal.element(first).w.toVar(), apart = storage(new StorageBufferAttribute(edges.sharp, 4), 'vec4', EDGES).toReadOnly().element(index).toVar(), base = select(i.lessThan(WALL), uint(0), uint(WALL)).toVar();
    const column = i.sub(base).div(rows).toVar(), row = int(i.sub(base).mod(rows)).toVar(), sigma = here.y.max(0).mul(.014).add(.26).toVar();
    const light = vec3(0).toVar(), n = vec3(0).toVar(), towards = vec4(0).toVar(), total = float(0).toVar();
    for (let x = -2; x <= 3; x++) for (let y = -2; y <= 3; y++) {
      const c = int(column).add(x).add(COLS - 1).mod(COLS - 1), r = row.add(y);
      const k = base.add(uint(c).mul(rows)).add(uint(r.clamp(0, WALL_ROWS - 1))).toVar(), d = position.element(k).xyz.sub(here).toVar();
      const inside = r.greaterThanEqual(0).and(r.lessThan(WALL_ROWS)), same = whole(normal.element(k).w).equal(whole(bowl));
      const w = exp(dot(d, d).div(sigma.mul(sigma).negate())).mul(select(inside.and(same), float(1), float(0))).mul(raw ? 1 : lightRead.element(k).w.mul(.999).add(.001)).toVar();
      light.addAssign(lightRead.element(k).xyz.mul(w)); n.addAssign(normal.element(k).xyz.mul(w)); towards.addAssign(directionRead.element(k).mul(w)); total.addAssign(w);
    }
    const some = total.greaterThan(1e-9), over = total.max(1e-9), out = storage(edgeLight, 'vec4', EDGES * 3), o = index.mul(3);
    const own = select(some, light.div(over), lightRead.element(first).xyz).toVar();
    // Where the rock only bends there, the light between the four points round
    // it, as the vertices farther from the arête have it (by distance across it
    // as well, as at first, it stepped from the ones to the others in teeth);
    // but for where that is nothing like its own: grazed by the light, a small
    // bend is an edge.
    const p = uint(apart.y).toVar(), four = (source, type) => { const at = k => type === 'vec4' ? source.element(k) : source.element(k).xyz; return mix(mix(at(p), at(p.add(rows)), apart.z), mix(at(p.add(1)), at(p.add(rows).add(1)), apart.z), apart.w); };
    const all = four(lightRead).toVar(), a = dot(own, REC709).add(1e-3), b = dot(all, REC709).add(1e-3);
    const sharp = max(apart.x, smoothstep(float(UNLIKE[0]), float(UNLIKE[1]), max(a.div(b), b.div(a)))).toVar();
    out.element(o).assign(vec4(mix(all, own, sharp), 1));
    out.element(o.add(1)).assign(vec4(mix(four(normal), select(some, n.div(over), normal.element(first).xyz), sharp), 0));
    out.element(o.add(2)).assign(mix(four(directionRead, 'vec4'), select(some, towards.div(over), directionRead.element(first)), sharp));
  })() : null, edgeKernel = edging?.compute(EDGES, [64]), edgePartly = edging?.compute(edgePart, [64]);
  const between = (source, slot, type = 'vec3') => Fn(() => {
    const of = (from, k) => type === 'vec4' ? from.element(k) : from.element(k).xyz, result = (type === 'vec4' ? vec4(0) : vec3(0)).toVar();
    If(cell.x.lessThan(0), () => { result.assign(of(edgeRead, uint(cell.x.negate().sub(.5)).mul(3).add(slot))); }).Else(() => {
      const i = uint(cell.x).shiftRight(uint(4)).toVar(), rows = select(i.lessThan(2 * WALL), uint(WALL_ROWS), uint(FLOOR_ROWS)).toVar();
      result.assign(mix(mix(of(source, i), of(source, i.add(rows)), cell.y), mix(of(source, i.add(1)), of(source, i.add(rows).add(1)), cell.y), cell.z));
    });
    return result;
  })();
  const gatheredLight = between(lightRead, 0), gathered = varying(gatheredLight), node = gathered.mul(scale), bakedNormal = between(normal, 1), lightDirection = between(directionRead, 2, 'vec4');

  let jobs = null, done = 0, total = 0, raysDone = 0, state = 'idle', started = 0, finished = 0, refined = 0, strength = 1;
  function* schedule() {
    renderer.compute(kernels.sun);
    let sun = null;
    renderer.getArrayBufferAsync(buffers.sun).then(data => { sun = new Float32Array(data); });
    while (!sun) yield 'waiting';
    const glow = spots(sun);
    if (glow) renderer.compute(glow);
    // (Refining, the passes are of FEW rays each: a piece of the points with eight
    // takes as long as its slowest few do, however few points it has.)
    const passes = BOUNCES + SAMPLES + REFINE * RAYS / FEW;
    for (let k = 0; k < passes; k++) {
      const early = k < BOUNCES + SAMPLES, rays = early ? RAYS : FEW, before = early ? k * RAYS : (BOUNCES + SAMPLES) * RAYS + (k - BOUNCES - SAMPLES) * FEW;
      weight.value = k < BOUNCES ? 1 : rays / (before - BOUNCES * RAYS + rays);
      firstRay.value = before;
      const [count, size, kernel] = early ? [CHUNKS, kernels.chunk, kernels.gather] : [SLICES, kernels.slice, kernels.refine];
      for (let c = 0; c < count; c++) {
        first.value = c * size;
        renderer.compute(kernel);
        if (c < count - 1) yield;
      }
      first.value = 0;
      cast.value = before + rays;
      // (The smoothing draws in as the rays add up: over metres for the first
      // few, a point or two at the end, so the edges of the shadows the fins
      // cast on one another come out as the noise goes.)
      spread.value = Math.max(.62, Math.min(1, 1.5 / Math.sqrt(Math.max(1, (before + rays) / RAYS - BOUNCES) / 3)));
      // While the walk goes, only after every few passes, each kernel in parts
      // between which a frame may be drawn. (All of them in the one frame, as at
      // first, held up every thirty-second frame by a tenth of a second.)
      if (state === 'baking') {
        renderer.compute(kernels.passes);
        if (edgeKernel) { edgeFirst.value = 0; renderer.compute(edgeKernel); }
      } else if ((k - BOUNCES - SAMPLES) % EVERY === EVERY - 1 || k === passes - 1) {
        for (const kernel of kernels.partly) for (let c = 0; c < PARTS; c++) { yield; first.value = c * kernels.part; renderer.compute(kernel); }
        first.value = 0;
        if (edgePartly) for (let c = 0; c < PARTS; c++) { yield; edgeFirst.value = c * edgePart; renderer.compute(edgePartly); }
      }
      raysDone = before + rays;
      scale.value = strength;
      if (k === BOUNCES + SAMPLES - 1) { state = 'refining'; finished = performance.now(); }
      yield;
    }
  }
  return {
    // 'baking' until the walk can start, 'refining' while the light is
    // cleaned up as it goes, then 'done'.
    get state() { return state; },
    get progress() { return total ? Math.min(1, done / total) : 0; },
    get seconds() { return ((finished || performance.now()) - started) / 1000; },
    get refineSeconds() { return ((refined || performance.now()) - started) / 1000; },
    // Rays cast from each point.
    get samples() { return raysDone; },
    // The irradiance the fine walls read, in lux (times the setting).
    node,
    // The same, turned for a surface whose normal differs from the one the
    // bake saw (the coarse grid's), by where the light comes from there.
    // Each point's rays give its light as a linear lobe, L0 + L1·ω (the
    // first two bands of spherical harmonics): over the hemisphere about the
    // baked normal n0, sampled by cosine, the mean luminance M = L0 + ⅔ L1·n0
    // and the luminance-weighted mean direction V = (⅔ L0 + ½ L1·n0) n0 +
    // ¼ L1 across n0; so L1 across n0 is 4 V across, and along it 18 (V·n0 −
    // ⅔ M) (held to ±1.5 M: the noisy part). Read straight, such a lobe is too
    // soft for light that comes from one side, and in here it comes down a
    // crack: so as Geomerics read it ("Reconstructing Diffuse Lighting from
    // Spherical Harmonic Data"), by v = L1 / 3 L0, from nothing for light
    // from everywhere to one for light from a single direction. The light
    // gathered is turned for a normal n by that reading at n over that at n0.
    // So a face turned towards the crack, or towards a sunlit wall across the
    // slot, or down into an undercut over the bright sand, each gets more of
    // the light from that side, and a face turned away less. (Where a point's
    // rays met only the backs of surfaces, buried, it is left unturned.)
    turned(normal, strength) {
      // (The light's level, for the reading at n0 to be the light gathered, and v
      // times it are worked out at the vertices: four numbers where the light's
      // direction and the normal were seven; what is carried from the vertices to
      // the pixels is much of what the walls cost. Times the level, so that
      // between two points lit from different sides the brighter has the more
      // say: v by itself, as at first, went to nothing between them, its light
      // to light from everywhere, and zigzags ran along the coarse triangles.)
      const reading = (v, n) => {
        const reach = v.length().max(1e-4), q = dot(v, n).div(reach).mul(.5).add(.5).max(1e-4), p = reach.mul(2).add(1), a = reach.oneMinus().div(reach.add(1));
        return a.add(a.oneMinus().mul(p.add(1)).mul(pow(q, p)));
      };
      const n0 = bakedNormal.div(bakedNormal.length().max(1e-4)), d = lightDirection;
      const M = d.w.max(1e-6), along = dot(d.xyz, n0), up = along.div(M).sub(2 / 3).mul(18).clamp(-1.5, 1.5);
      const l1 = d.xyz.sub(n0.mul(along)).mul(4).div(M).add(n0.mul(up)), l0 = up.mul(-2 / 3).add(1).max(.08);
      const trust = smoothstep(.15, .5, M.mul(Math.PI).div(dot(gatheredLight, REC709).max(1e-6)));
      const full = l1.div(l0.mul(3)), v = full.mul(full.length().max(1e-4).reciprocal().mul(full.length().min(.85))).mul(trust).mul(strength).toVar();
      const level = dot(gatheredLight, REC709).add(1e-3).div(reading(v, n0).max(.05)).toVar();
      const lobe = varying(vec4(v.mul(level), level)), levelHere = lobe.w.max(1e-6);
      return node.mul(reading(lobe.xyz.div(levelHere), normal).mul(levelHere).div(dot(gathered, REC709).add(1e-3)).clamp(.25, 3));
    },
    // A buffer's contents, for inspecting the light (walls first, then the
    // sand from point 2 × walls).
    async peek(name) { return { data: new Float32Array(await renderer.getArrayBufferAsync(buffers[name])), walls: 2 * WALL, points: POINTS }; },
    // Builds the BVH (most of a second on the main thread); the passes run
    // in step().
    start() {
      started = performance.now();
      skyScale.value = (only === 'sun' ? 0 : sky.scale) * Math.PI;
      build();
      jobs = schedule(); done = 0; state = 'baking';
      total = (BOUNCES + SAMPLES) * CHUNKS;
    },
    // (A piece of it, or so many: each a millisecond or so of the GPU's once the
    // walk goes.)
    step(pieces = 1) {
      for (let n = 0; n < pieces && (state === 'baking' || state === 'refining'); n++) {
        const was = state, next = jobs.next();
        if (next.done) { state = 'done'; refined = performance.now(); } else if (next.value !== 'waiting') done++;
        if (was === 'baking') break;
      }
    },
    setStrength(value) { strength = value; if (raysDone > 0) scale.value = value; }
  };
}

// A tangent and bitangent round a unit vector, "Building an Orthonormal
// Basis, Revisited" (Duff et al. 2017).
function orthonormalBasis(normal) {
  const sign = select(normal.z.greaterThanEqual(0), float(1), float(-1));
  const a = float(-1).div(sign.add(normal.z)), b = normal.x.mul(normal.y).mul(a);
  const tangent = vec3(normal.x.mul(normal.x).mul(a).mul(sign).add(1), b.mul(sign), normal.x.mul(sign).negate()).toVar();
  const bitangent = vec3(b, normal.y.mul(normal.y).mul(a).add(sign), normal.y.negate()).toVar();
  return [tangent, bitangent];
}
