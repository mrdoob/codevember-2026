import { ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, Matrix4, Node, NodeMaterial, NodeUpdateType, QuadMesh, RedFormat, RendererUtils, RenderTarget, RepeatWrapping, Vector2 } from 'three/webgpu';
import { Break, Fn, If, Loop, abs, atan, clamp, context, cos, dot, float, fract, frameId, mrt, property, screenCoordinate, sin, getViewPosition, isBackgroundDepth, length, max, min, mix, normalize, passTexture, perspectiveDepthToViewZ, pmremTexture, projectionDepth, reference, screenSize, select, smoothstep, sqrt, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { SPEC, threadField, threadProfiles } from './fastener.js';

// The reflections of the pair in itself, ray traced: each pixel of metal
// (once, in a pass of its own over the pre-pass's depth, normals and
// roughness, as three's SSR works; traced in the materials themselves, the
// thread's pixel-sized triangles shaded most pixels several times over)
// sends its mirror ray (a cone as wide as its roughness spreads it, every
// edge it grazes soft, so nothing in it aliases) through the parts as they
// are, described exactly as distance functions in millimetres (the hex
// prisms and their chamfer cones, the head's bearing face, the threads as
// helices of the very profiles fastener.js rolls), and where it meets one, the light that part sends back along it:
// its own reflection (Fresnel of its metal's colour) of what its mirror ray
// meets in turn, a second part or, at last, the studio. So the thread's
// roots show the flank opposite as the flank reflects them (dark inside a
// groove, gold deeper gold), the nut's flats the thread, the head's face
// the nut; screen-space reflections, which can only reuse each surface's
// colour as the camera saw it, light up every concave crease instead. The
// result is the reflected light and its coverage, for three's materials to
// put in place of the studio's (builtinIndirectSpecular contract: radiance ×
// coverage, coverage).
//
// Three passes: the trace, then a smoothing of it, and the parts' ambient
// occlusion (below). The smoothing, first, as wide as the roughness spreads
// the reflection: one ray a pixel finds one point of the part it meets, so
// a rough surface would mirror its neighbour sharp, only its edges softened
// by the cone; so the trace also writes how far, on screen, the reflection
// should spread (the roughness's cone over the distance to what it met,
// seen from the camera at that reflected image's distance), and the
// smoothing gathers over that far. And over a pixel at least: a thread's
// crest is narrower than a pixel at most distances, and mirrors the studio
// while the flanks either side mirror each other: traced once a pixel, the
// crests and the edges of what is reflected come out a pixel in or out,
// flickering as TRAA's jitter moves them, and TRAA, which keeps its history
// only within what the pixel's neighbours show, lets them through. The
// smoothing (a 5 × 5 Gaussian) never crosses an edge in depth (the nut
// against the thread behind it).
const quad = new QuadMesh(), size = new Vector2();
let state;
class TraceNode extends Node {
  static get type() { return 'TraceNode'; }
  constructor(traceFn, filterFn, occlusionFn) {
    super('vec4');
    this.updateBeforeType = NodeUpdateType.FRAME;
    this.traceFn = traceFn; this.filterFn = filterFn; this.occlusionFn = occlusionFn;
    this.raw = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType, count: 2 });
    this.raw.textures[0].name = 'Reflections (traced)';
    this.raw.textures[1].name = 'Reflections (spread)';
    this.raw.textures[1].format = RedFormat;
    this.target = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType });
    this.target.texture.name = 'Reflections';
    this.material = new NodeMaterial();
    this.material.name = 'Reflections';
    this.filter = new NodeMaterial();
    this.filter.name = 'Reflections (smoothed)';
    this.shut = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType, format: RedFormat });
    this.shut.texture.name = 'Occlusion';
    this.occlusion = new NodeMaterial();
    this.occlusion.name = 'Occlusion';
    this.textureNode = passTexture(this, this.target.texture);
    this.occlusionNode = passTexture(this, this.shut.texture);
    this.built = false;
  }
  updateBefore({ renderer }) {
    state = RendererUtils.resetRendererState(renderer, state);
    renderer.getDrawingBufferSize(size);
    this.raw.setSize(size.x, size.y);
    this.target.setSize(size.x, size.y);
    this.shut.setSize(size.x, size.y);
    renderer.setMRT(null);
    for (const [target, material] of [[this.raw, this.material], [this.target, this.filter], [this.shut, this.occlusion]]) {
      renderer.setClearColor(target === this.shut ? 0xffffff : 0, target === this.shut ? 1 : 0);
      renderer.setRenderTarget(target);
      quad.material = material;
      quad.name = material.name;
      quad.render(renderer);
    }
    RendererUtils.restoreRendererState(renderer, state);
  }
  setup(builder) {
    if (!this.built) {
      this.built = true;
      for (const [material, fn] of [[this.material, this.traceFn], [this.filter, () => this.filterFn(texture(this.raw.textures[0]), texture(this.raw.textures[1]))], [this.occlusion, this.occlusionFn]]) {
        material.contextNode = context(builder.getSharedContext());
        material.fragmentNode = fn();
        material.needsUpdate = true;
      }
    }
    return this.textureNode;
  }
  dispose() { for (const o of [this.raw, this.target, this.shut, this.material, this.filter, this.occlusion]) o.dispose(); }
}

// `depth` is the pre-pass's; `normal` (view space) and `roughness` (its
// green) the surface pass's (finishes.js).
export function createReflections({ parts, environment, camera, depth, normal, roughness: surfaceRoughness }) {
  const { p, s, corner, k, dw, c, length: L } = SPEC;
  const prof = threadProfiles(SPEC);
  // The two profiles (radius by phase), less 6 mm, as half floats.
  const N = prof.N, data = new Uint16Array(N * 2);
  for (let i = 0; i < N; i++) { data[i] = DataUtils.toHalfFloat(prof.bolt[i] - 6); data[N + i] = DataUtils.toHalfFloat(prof.nut[i] - 6); }
  const profiles = new DataTexture(data, N, 2, RedFormat, HalfFloatType);
  profiles.wrapS = RepeatWrapping; profiles.wrapT = ClampToEdgeWrapping;
  profiles.minFilter = profiles.magFilter = LinearFilter; profiles.generateMipmaps = false;
  profiles.needsUpdate = true;
  const boltR = u => texture(profiles, vec2(u, .25)).level(0).r.add(6);
  const nutR = u => texture(profiles, vec2(u, .75)).level(0).r.add(6);
  // And each thread's true distance (mm, signed: less than 0 in the metal)
  // in the plane through the axis, by phase and radius from 4 to 11 mm (the
  // helix's lead, 3°, left out), for the occlusion, whose samples need it
  // right and not only safe (fastener.js).
  const field = threadField(prof, p), half = new Uint16Array(field.data.length);
  for (let i = 0; i < half.length; i++) half[i] = DataUtils.toHalfFloat(field.data[i]);
  const distances = new DataTexture(half, field.U, field.V * 2, RedFormat, HalfFloatType);
  distances.wrapS = RepeatWrapping; distances.wrapT = ClampToEdgeWrapping;
  distances.minFilter = distances.magFilter = LinearFilter; distances.generateMipmaps = false;
  distances.needsUpdate = true;
  const threadDistance = (row, u, rho) => {
    const t = clamp(rho.sub(field.from).div(field.to - field.from), 0, 1);
    return texture(distances, vec2(u, t.mul(field.V - 1).add(.5 + row * field.V).div(field.V * 2))).level(0).r;
  };

  // Where things are, each frame: world to the pair's frame and back; the
  // pair's frame to the bolt's and to the nut's (mm), wherever they are: on
  // each other, or falling apart.
  const toPair = uniform(new Matrix4()), fromPair = uniform(new Matrix4());
  const toBolt = uniform(new Matrix4()), toNut = uniform(new Matrix4());
  const enabled = uniform(1);
  // (The bolt's end, mm over the head's: its length changes, pair to pair.)
  const top = uniform(k + L), rEnd = prof.rootR - .2, blank = SPEC.d / 2 - .3248 * p;
  const runFrom = k + .3, runTo = k + 1.1, rf = dw / 2 * .975, rw = dw / 2;
  const { m, dw: ndw, cs } = SPEC.nut, nrf = ndw / 2, rcs = cs / 2;

  // A hexagon across flats `across`, corners rounded by `corner`, its flats
  // facing ±x and every 60° (fastener.js), as an exact distance (Quílez's).
  const hexagon = (x, z, across) => {
    const r = across / 2 - corner, q = vec2(abs(z), abs(x)).toVar();
    const kx = -.866025404, ky = .5, kz = .577350269;
    q.subAssign(vec2(kx, ky).mul(min(q.x.mul(kx).add(q.y.mul(ky)), 0).mul(2)));
    const e = q.sub(vec2(clamp(q.x, -kz * r, kz * r), r));
    return length(e).mul(select(e.y.lessThan(0), float(-1), float(1))).sub(corner);
  };
  // A chamfer cone at 30°: radius `from` at the face, growing √3 a mm in.
  const cone = (rho, from, depth) => rho.sub(from).mul(.5).sub(depth.mul(.8660254));
  // The thread's phase at a point (fastener.js: y = p (α/2π + u)).
  const phase = q => fract(q.y.div(p).sub(atan(q.z.negate(), q.x).div(Math.PI * 2)));
  // (Flanks slope √3 in radius over height: the radial gap overstates the
  // distance up to twice. Or, for the occlusion, the true distance.)
  const FLANK = .48;

  // The pair, distance and which part (0 the bolt, 1 the nut).
  // Away from a part, the distance to a cylinder round it stands in (it is
  // never more than the part's own): the threads' and hexes' are worked out
  // only within 0.4 mm of theirs.
  const NEAR = .4;
  const makeScene = exact => Fn(([q]) => {
    // (For the occlusion, worked out wherever a sample could reach.)
    const within = exact ? 2.6 : NEAR;
    const best = vec2(1e4, -1).toVar();
    const b = toBolt.mul(vec4(q, 1)).xyz.toVar();
    const rb = length(b.xz).toVar();
    // The head: a hex, its end chamfered, and the bearing face under it.
    const headBound = max(rb.sub(13.8), max(b.y.negate(), b.y.sub(k)));
    If(headBound.greaterThan(within), () => { best.assign(vec2(headBound, 0)); }).Else(() => {
      const head = max(max(hexagon(b.x, b.z, s), cone(rb, rf, b.y)), max(b.y.negate(), b.y.sub(k - c)));
      const face = max(rb.sub(rw), max(b.y.sub(k), float(k - c - .2).sub(b.y)));
      best.assign(vec2(min(head, face), 0));
    });
    // The shank: the thread running out into the blank by the head, the end
    // chamfered.
    const shankBound = max(rb.sub(SPEC.d / 2 + .05), max(float(k).sub(b.y), b.y.sub(top)));
    If(shankBound.lessThan(best.x), () => {
      If(shankBound.greaterThan(within), () => { best.assign(vec2(shankBound, 0)); }).Else(() => {
        const w = clamp(float(runTo).sub(b.y).div(runTo - runFrom), 0, 1);
        const run = w.mul(w).mul(w.mul(-2).add(3));
        const ends = max(b.y.sub(top), float(k - .1).sub(b.y));
        if (exact) {
          const thread = mix(threadDistance(0, phase(b), rb), rb.sub(blank), run);
          const chamfer = rb.sub(top.add(rEnd).sub(b.y)).mul(.7071068);
          best.assign(vec2(min(best.x, max(max(thread, chamfer), ends)), 0));
        } else {
          const radius = min(mix(boltR(phase(b)), float(blank), run), top.add(rEnd).sub(b.y));
          best.assign(vec2(min(best.x, max(rb.sub(radius).mul(FLANK), ends)), 0));
        }
      });
    });
    // The nut: a hex chamfered both ends, threaded through and countersunk.
    const n = toNut.mul(vec4(q, 1)).xyz.toVar();
    const rn = length(n.xz).toVar();
    const nutBound = max(rn.sub(13.8), max(n.y.negate(), n.y.sub(m)));
    If(nutBound.lessThan(best.x), () => {
      If(nutBound.greaterThan(within), () => { best.assign(vec2(nutBound, 1)); }).Else(() => {
        const outside = max(max(hexagon(n.x, n.z, s), max(cone(rn, nrf, n.y), cone(rn, nrf, float(m).sub(n.y)))), max(n.y.negate(), n.y.sub(m)));
        const bore = exact ? threadDistance(1, phase(n), rn) : nutR(phase(n)).sub(rn).mul(FLANK);
        const sink = float(rcs).sub(min(n.y, float(m).sub(n.y)).mul(1.7320508)).sub(rn).mul(.5);
        const nut = max(outside, max(bore, sink));
        If(nut.lessThan(best.x), () => { best.assign(vec2(nut, 1)); });
      });
    });
    return best;
  }, { q: 'vec3', return: 'vec2' });
  const scene = makeScene(false), sceneExact = makeScene(true);

  // Where a ray has left both parts for good: past where it leaves the
  // cylinder round each (in the part's own frame, from `from` to `to` along
  // it; 0 if it misses it).
  const leaving = (o, d, toPart, from, to) => {
    const lo = toPart.mul(vec4(o, 1)).xyz, ld = toPart.mul(vec4(d, 0)).xyz;
    const a = max(ld.x.mul(ld.x).add(ld.z.mul(ld.z)), 1e-8), h = lo.x.mul(ld.x).add(lo.z.mul(ld.z));
    const c2 = lo.x.mul(lo.x).add(lo.z.mul(lo.z)).sub(14.2 * 14.2), disc = h.mul(h).sub(a.mul(c2));
    const root = sqrt(max(disc, 0));
    const dy = select(abs(ld.y).lessThan(1e-6), float(1e-6), ld.y);
    const ta = float(from).sub(lo.y).div(dy), tb = float(to).sub(lo.y).div(dy);
    const enter = max(h.negate().sub(root).div(a), min(ta, tb)), leave = min(h.negate().add(root).div(a), max(ta, tb));
    return select(disc.greaterThanEqual(0).and(enter.lessThanEqual(leave)), leave, float(0));
  };
  const leaves = (o, d) => max(leaving(o, d, toBolt, -.5, top.add(.5)), leaving(o, d, toNut, -.5, m + .5));

  // Marches a cone (mm, the pair's frame; `cone` its half-angle, rad) until
  // it meets a part or leaves the pair: (t, what it met, -1 nothing, how
  // much of the cone the part covers). A ray met or missed would leave every
  // edge of a reflected part stepped, a pixel in or out; the cone, missing,
  // keeps where along it a part came nearest, as a fraction of its width
  // there (Quílez's soft shadows, with his estimate of the nearest approach
  // between two steps), and a part it grazed covers that much of it.
  const march = Fn(([o, d, cone]) => {
    const far = leaves(o, d);
    const t = float(.06).toVar(), id = float(-1).toVar(), cover = float(0).toVar();
    const nearest = float(1).toVar(), tNearest = float(0).toVar(), idNearest = float(-1).toVar(), last = float(1e5).toVar();
    const out = float(0).toVar(), idLast = float(-1).toVar();
    Loop(80, () => {
      const r = scene(o.add(d.mul(t)));
      If(r.x.lessThan(t.mul(.0006).add(.002)), () => { id.assign(r.y); cover.assign(1); Break(); });
      idLast.assign(r.y);
      // (Clear of the surface it leaves first.)
      If(t.greaterThan(.4), () => {
        const y = r.x.mul(r.x).div(last.mul(2)).min(r.x), side = sqrt(max(r.x.mul(r.x).sub(y.mul(y)), 0));
        const ratio = side.div(cone.mul(max(t.sub(y), .05)));
        If(ratio.lessThan(nearest), () => { nearest.assign(ratio); tNearest.assign(t); idNearest.assign(r.y); });
      });
      last.assign(r.x);
      t.addAssign(max(r.x, t.mul(.002).add(.004)));
      If(t.greaterThan(far), () => { out.assign(1); Break(); });
    });
    // (Still inside after every step, it was crawling along a flank: met.)
    If(cover.lessThan(.5).and(out.lessThan(.5)), () => { id.assign(idLast); cover.assign(1); });
    If(cover.lessThan(.5).and(idNearest.greaterThan(-.5)), () => {
      t.assign(tNearest); id.assign(idNearest);
      cover.assign(float(1).sub(smoothstep(0, 1, nearest)));
    });
    return vec3(t, id, cover);
  }, { o: 'vec3', d: 'vec3', cone: 'float', return: 'vec3' });
  // A GGX roughness and a cone of incoming directions (half-angle) as one
  // roughness, their spreads added (α² + (cone/2)²), for the studio's lookup.
  const widened = (rough, cone) => rough.mul(rough).pow(2).add(cone.mul(.5).pow(2)).sqrt().sqrt();

  const normalAt = q => {
    const e = .006;
    const a = vec3(1, -1, -1), b2 = vec3(-1, -1, 1), c2 = vec3(-1, 1, -1), d2v = vec3(1, 1, 1);
    return normalize(a.mul(scene(q.add(a.mul(e))).x).add(b2.mul(scene(q.add(b2.mul(e))).x)).add(c2.mul(scene(q.add(c2.mul(e))).x)).add(d2v.mul(scene(q.add(d2v.mul(e))).x)));
  };
  // A part's metal: its colour (F0) and roughness.
  const metal = id => {
    const pick = key => select(id.greaterThan(.5), parts.nut.uniforms[key], parts.bolt.uniforms[key]);
    return { f0: pick('color'), rough: pick('roughness') };
  };
  const fresnel = (f0, cosine) => f0.add(vec3(1).sub(f0).mul(float(1).sub(clamp(cosine, 0, 1)).pow(5)));
  // The studio along a direction of the pair's frame.
  const studio = (d, rough) => pmremTexture(environment, fromPair.mul(vec4(d, 0)).xyz, rough);
  const cameraWorld = uniform(new Matrix4()), projectionInverse = uniform(camera.projectionMatrixInverse);
  const near = reference('near', 'float', camera), far = reference('far', 'float', camera);

  // (How far this pixel's reflection spreads, px, out of the trace beside
  // its colour.)
  const spreadOut = property('float', 'spread');
  const trace = () => mrt({
    'Reflections (traced)': tracing(),
    'Reflections (spread)': vec4(spreadOut, 0, 0, 1)
  });
  const tracing = () => Fn(() => {
    const result = vec4(0).toVar();
    spreadOut.assign(0);
    const at = uv(), z = projectionDepth(depth.sample(at).r, near, far).toVar();
    isBackgroundDepth(z).discard();
    If(enabled.greaterThan(.5), () => {
      // From this pixel, in the pair's frame (mm).
      const view = getViewPosition(at, z, projectionInverse).toVar();
      const world = cameraWorld.mul(vec4(view, 1)).xyz;
      const n0 = normalize(cameraWorld.mul(vec4(normal.sample(at).xyz, 0)).xyz);
      const incident = normalize(cameraWorld.mul(vec4(view, 0)).xyz);
      // (Its roughness widened, by three, where the normal turns within the
      // pixel: a thread's crest at a distance.)
      const roughness = surfaceRoughness.sample(at).g;
      const nPair = normalize(toPair.mul(vec4(n0, 0)).xyz);
      // From a little off the surface: the mesh's rounded edges, knocks and
      // dents are finer than the distance functions, and a ray from a dent
      // would start inside them; pushed out if it still does.
      const o = toPair.mul(vec4(world, 1)).xyz.mul(1000).add(nPair.mul(.08)).toVar();
      o.addAssign(nPair.mul(max(scene(o).x.negate(), 0)));
      const d = normalize(toPair.mul(vec4(incident.sub(n0.mul(dot(incident, n0).mul(2))), 0)).xyz).toVar();
      // The mirror ray as a cone as wide as the roughness spreads it (about
      // GGX's width), or as the pixel does: where the normal turns across it
      // (a thread's crest, a few pixels round), the pixel sees every
      // direction it reflects, twice the turn; no narrower than a few
      // milliradians. (Its neighbours, half a turn each side: the turn
      // across one pixel, half the spread, the cone's half-angle.)
      const px = vec2(1).div(screenSize);
      const across = n => normal.sample(at.add(n)).xyz;
      const turn = max(length(across(vec2(px.x, 0)).sub(across(vec2(px.x.negate(), 0)))), length(across(vec2(0, px.y)).sub(across(vec2(0, px.y.negate()))))).mul(.5);
      const cone = max(max(roughness.mul(roughness).mul(2), turn.min(.3)), .004).toVar();
      const hit = march(o, d, cone).toVar();
      If(hit.y.greaterThan(-.5), () => {
        // (Where it only grazed, the nearest point of the part.)
        const near = o.add(d.mul(hit.x)).toVar();
        const n = normalAt(near).toVar();
        const q = near.sub(n.mul(scene(near).x.max(0))).toVar();
        const one = metal(hit.y);
        const d2 = d.sub(n.mul(dot(d, n).mul(2))).toVar();
        const cone2 = cone.add(one.rough.mul(one.rough).mul(2)).toVar();
        const light = studio(d2, widened(one.rough, cone)).toVar();
        // Its mirror ray, traced again (the flank across the groove), as
        // wide as both spread it.
        const hit2 = march(q.add(n.mul(.01)), d2, cone2).toVar();
        If(hit2.y.greaterThan(-.5), () => {
          const q2 = q.add(n.mul(.01)).add(d2.mul(hit2.x));
          const n2 = normalAt(q2).toVar();
          const two = metal(hit2.y);
          const d3 = d2.sub(n2.mul(dot(d2, n2).mul(2)));
          light.assign(mix(light, studio(d3, widened(two.rough, cone2)).mul(fresnel(two.f0, dot(d2.negate(), n2))), hit2.z));
        });
        result.assign(vec4(light.mul(fresnel(one.f0, dot(d.negate(), n))).mul(hit.z), hit.z));
        // Its spread on screen: the roughness's cone (2α) over the distance
        // to what it met, seen at the reflected image's distance (the
        // pixel's, and that), in pixels (the view's angle a pixel).
        const pixel = projectionInverse.element(1).y.mul(2).div(screenSize.y);
        spreadOut.assign(roughness.mul(roughness).mul(2).mul(hit.x).div(length(view).mul(1000).add(hit.x)).div(pixel).min(16));
      });
    });
    return result;
  })();
  // The smoothing: a 5 × 5 Gaussian (σ the spacing), each tap weighed down as
  // its depth departs from the pixel's (by more than about 1% of the
  // distance, out), and as it is bright (1 / (1 + luminance), Karis's
  // average: a glint brighter than a pixel can hold is not spread into a
  // blob).
  // Its kernel's spacing is the spread over two, at least a pixel; wider,
  // the kernel is turned at random each frame (interleaved gradient noise,
  // and a golden turn a frame), so its gaps move and TRAA fills them, and
  // each tap is weighed, too, by how nearly it faces the way the pixel does:
  // a neighbour turned θ away mirrors a direction 2θ away, within the lobe
  // only as far as the roughness spreads it (so the spread blurs what a flat
  // face mirrors, not a thread's crests into its flanks).
  const smooth = (raw, spread) => Fn(() => {
    const at = uv(), px = vec2(1).div(screenSize);
    const reach = spread.sample(at).r.div(2).max(1).toVar();
    const turn = fract(fract(dot(screenCoordinate.xy, vec2(.06711056, .00583715))).mul(52.9829189).add(float(frameId).mul(.618034))).mul(Math.PI * 2).mul(smoothstep(1, 1.5, reach)).toVar();
    const c = cos(turn), s = sin(turn);
    const viewZ = o => perspectiveDepthToViewZ(depth.sample(at.add(o)).r, near, far);
    const z = viewZ(vec2(0)).toVar();
    const n = normal.sample(at).xyz.toVar(), a = surfaceRoughness.sample(at).g.pow(2).toVar();
    const lobe = a.mul(a).add(.0004).toVar(), facing = smoothstep(1, 2, reach).toVar();
    isBackgroundDepth(projectionDepth(depth.sample(at).r, near, far)).discard();
    const sum = vec4(0).toVar(), weights = float(0).toVar();
    Loop({ start: -2, end: 3, type: 'int', condition: '<' }, ({ i }) => { const y = float(i); for (let x = -2; x <= 2; x++) {
      const o = vec2(c.mul(x).sub(s.mul(y)), s.mul(x).add(c.mul(y))).mul(reach).mul(px);
      const w = y.mul(y).add(x * x).mul(-.5).exp();
      const tap = raw.sample(at.add(o)).toVar();
      const zw = float(1).sub(smoothstep(z.abs().mul(.006), z.abs().mul(.015), viewZ(o).sub(z).abs()));
      const nw = mix(float(1), float(1).sub(dot(n, normal.sample(at.add(o)).xyz)).div(lobe).negate().exp(), facing);
      const kw = zw.mul(nw).mul(w).div(dot(tap.rgb, vec3(.2126, .7152, .0722)).add(1));
      sum.addAssign(tap.mul(kw));
      weights.addAssign(kw);
    } });
    return sum.div(weights.max(1e-4));
  })();
  // The parts' occlusion of each other and of themselves, from the same
  // distance functions, the threads' exact (the classic sampling out along
  // the normal: at each of a few distances, how much nearer than that a
  // part has closed in), over 0.15 to 2.5 mm: the thread's roots, the shank
  // under the head, the nut's face where it meets the shank, all as they
  // are, behind what the camera sees as much as in front, and without the
  // noise a screen-space estimate needs. As it is (no strength put on it),
  // a thread's root keeps 35 to 45% of its light, its flanks about 60%: a
  // little under what a 60° groove's opening lets in.
  const SAMPLES = [[.15, 1], [.35, .9], [.7, .75], [1.2, .6], [2, .45], [2.5, .35]];
  const reach = SAMPLES.reduce((a, [, w]) => a + w, 0);
  const occluding = uniform(1);
  const shutIn = () => Fn(() => {
    const at = uv(), z = projectionDepth(depth.sample(at).r, near, far).toVar();
    isBackgroundDepth(z).or(occluding.lessThan(.5)).discard();
    const view = getViewPosition(at, z, projectionInverse);
    const world = cameraWorld.mul(vec4(view, 1)).xyz;
    const n = normalize(toPair.mul(vec4(cameraWorld.mul(vec4(normal.sample(at).xyz, 0)).xyz, 0)).xyz).toVar();
    // (From the surface the distance functions see: out of a dent or a
    // rounded edge they don't have.)
    // (Twice: on a rounded edge the normal leaves the functions' sharp one
    // at a slant.)
    const o = toPair.mul(vec4(world, 1)).xyz.mul(1000).toVar();
    for (let i = 0; i < 2; i++) o.addAssign(n.mul(max(sceneExact(o).x.negate(), 0)));
    const shut = float(0).toVar();
    for (const [h, w] of SAMPLES) shut.addAssign(max(float(h).sub(sceneExact(o.add(n.mul(h))).x), 0).div(h).mul(w));
    return vec4(float(1).sub(shut.div(reach)).clamp(0, 1), 0, 0, 1);
  })();
  const traced = new TraceNode(trace, smooth, shutIn);

  return {
    node: traced, enabled,
    // For the materials: the reflected light (× coverage) and its coverage
    // at their pixel.
    sample: at => traced.textureNode.sample(at),
    // And their occlusion (1 open, 0 shut in; 1 everywhere when not
    // occluding).
    occlusion: at => traced.occlusionNode.sample(at).r, occluding,
    update({ assembly, boltGroup, nut, length = L }) {
      top.value = k + length;
      camera.updateMatrixWorld();
      cameraWorld.value.copy(camera.matrixWorld);
      assembly.updateMatrixWorld();
      fromPair.value.copy(assembly.matrixWorld);
      toPair.value.copy(assembly.matrixWorld).invert();
      // (Each part's matrix in the pair, inverted, its translation in mm.)
      for (const [to, part] of [[toBolt, boltGroup], [toNut, nut]]) {
        to.value.copy(part.matrix).invert();
        for (const i of [12, 13, 14]) to.value.elements[i] *= 1000;
      }
    }
  };
}
