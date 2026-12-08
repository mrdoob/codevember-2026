import { BufferAttribute, BufferGeometry, DoubleSide, Matrix4, Mesh, MeshBasicNodeMaterial, StorageBufferAttribute, Vector3 } from 'three/webgpu';
import { Fn, If, Loop, attribute, float, instanceIndex, int, max, min, mix, mrt, normalize, packHalf2x16, positionView, select, sqrt, step, storage, uint, uniform, unpackHalf2x16, uvec2, uvec4, varyingProperty, vec2, vec3, vec4 } from 'three/tsl';
import { KIND } from './floss.js';

// The floss, drawn: every point of every thread (floss.js), read from storage
// buffers, in strips of sixteen points to an instance, each a ribbon facing
// the camera; each thread goes to nothing at its ends, which hides the jumps
// from one to the next. A thread is tens of micrometres wide, about a pixel
// or less: it is drawn at least a pixel wide and as transparent as it is
// narrower than that (its coverage), over what is behind it, and the
// antialiasing (temporal.js), which jitters the view a fraction of a pixel
// each frame and keeps the average, makes a steady line of it (drawn as thin
// as it is, the jitter caught it at some pixels only, and it came out
// dotted). The light it throws forward from the glowing shell behind it
// (glow.fibreLight) makes it a line of light.
// The cocoons float (timeline.js), and each point goes with what holds it
// (floss.holdCode, glow.held): on a shell, with its cocoon; along a thread
// across the air, between the shell it leaves and the one or the leaf it
// goes to, so that the thread stretches. They move by millimetres, so how
// much of each cocoon's light every point sees past the others is worked out
// once, at the start, as they lay (`prepare`, a compute pass), packed in two
// words (glow.packSeen).
// (There are close to a million points, and everything kept for each is
// packed as tightly as it will go: 48 bytes a point in all. At 80, the
// browser held more than 1.3 GB as it started, each buffer in it three
// times over for a moment: the array, the copy on its way to the GPU, and
// the GPU's own.)
const CHUNK = 16;

export function createSilk(floss, glow) {
  const { points, extra, held, count } = floss;
  // (Each point's fourth number, its cocoon, is what holds it now, its word
  // as a float: under 2^24, exact.)
  for (let i = 0; i < count; i++) points[i * 4 + 3] = held[i];
  const P = storage(new StorageBufferAttribute(points, 4), 'vec4', count).toReadOnly();
  // A point where it is now (`then`: the frame before).
  const placed = k => { const q = P.element(k).toVar(), code = uint(q.w).toVar(); return { at: glow.held(code, q.xyz), then: () => glow.held(code, q.xyz, true) }; };
  // What the drawing needs of each point besides its place, in a word: its
  // kind (with 8 where a thread starts; bits 0 to 3), its width (whole
  // micrometres; 4 to 11) and its random number (to 1/256; 12 to 19).
  const packed = new Uint32Array(count);
  for (let i = 0; i < count; i++) packed[i] = extra[i * 4 + 1] | Math.min(255, Math.round(extra[i * 4 + 2] * 1e6)) << 4 | Math.min(255, Math.floor(extra[i * 4 + 3] * 256)) << 12;
  const E = storage(new StorageBufferAttribute(packed, 1), 'uint', count).toReadOnly();
  const kindOf = word => word.bitAnd(uint(7)), startsAt = word => float(word.bitAnd(uint(8))).div(8);
  const V = storage(new StorageBufferAttribute(new Uint32Array(count * 2), 2), 'uvec2', count);
  const prepare = Fn(() => {
    If(instanceIndex.lessThan(uint(count)), () => {
      const p = P.element(instanceIndex).xyz.toVar();
      const words = glow.packSeen(k => glow.unblocked(p, k, int(-1)));
      V.element(instanceIndex).assign(uvec2(words[0], words[1]));
    });
  })().compute(count);

  // One strip: CHUNK + 1 points, two sides each.
  const corners = new Float32Array((CHUNK + 1) * 2 * 2), index = [];
  for (let k = 0; k <= CHUNK; k++) for (let side = 0; side < 2; side++) corners.set([k, side * 2 - 1], (k * 2 + side) * 2);
  for (let k = 0; k < CHUNK; k++) { const a = k * 2; index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const geometry = new BufferGeometry();
  geometry.setAttribute('corner', new BufferAttribute(corners, 2));
  // (three wants a position attribute to count vertices by.)
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(corners.length / 2 * 3), 3));
  geometry.setIndex(index);

  const last = count - 1;
  // (As few varyings as can be: on a tiled GPU each is written out and read
  // back for every vertex, and there are over a million.)
  const vShade = varyingProperty('vec4', 'vShade'), vMotion = varyingProperty('vec2', 'vMotion');
  // How wide a pixel is, per metre away (set as the view changes).
  const pixelAngle = uniform(1e-3);
  const material = new MeshBasicNodeMaterial({ side: DoubleSide });
  material.name = 'Floss';
  // Marked for the antialiasing (temporal.js), with its motion on screen
  // (`M`, below). (three's own motion takes the previous place from the
  // geometry's position attribute, which here is nothing; it sent each
  // thread's history off to wherever the origin was, the history was thrown
  // away, and every frame's jitter showed: the threads blinked.)
  const viewProjection = uniform(new Matrix4()), previousViewProjection = uniform(new Matrix4());
  // And, summed over the threads at each pixel, how much of it they cover and
  // at what depth (post-processing.js), for the blur of the lens (lens.js).
  material.mrtNode = mrt({ silk: float(1), velocity: vMotion, floss: vec4(positionView.z.negate().mul(vShade.w), vShade.w, 0, 0) });
  // Each point's light, and its side of the strip, worked out once a frame
  // for every point (`shade`, a compute pass), not at both sides of the
  // strip, as half floats, two to a word:
  //   Q  the thread's colour there (red and green; blue and how much of the
  //      width it is drawn it covers); and the way across it, facing the
  //      camera, as long as half that width, a pixel at least (millimetres:
  //      x and y; z), none where it is not drawn (from a thread's last
  //      point to the next one's first, and behind the shells);
  //   M  its motion on screen since the last frame, through the camera's
  //      unjittered matrices (in normalised device coordinates).
  const eyePosition = uniform(new Vector3()), turn = uniform(0, 'int');
  const Q = storage(new StorageBufferAttribute(new Uint32Array(count * 4), 4), 'uvec4', count);
  const M = storage(new StorageBufferAttribute(new Uint32Array(count), 1), 'uint', count);
  const shade = Fn(() => {
    If(instanceIndex.lessThan(uint(count)), () => {
      const k = instanceIndex.toInt().toVar();
      const point = placed(k), p = point.at.toVar(), word = E.element(k).toVar();
      const before = placed(max(k.sub(int(1)), int(0))).at, after = placed(min(k.add(int(1)), int(last))).at;
      const tangent = normalize(after.sub(before).add(vec3(0, 1e-9, 0))).toVar();
      const toEye = eyePosition.sub(p).toVar();
      // Hidden from the camera by a shell (each a sphere a little smaller than
      // it), it is not drawn: half the coat lies behind its cocoon, and its
      // triangles, too thin to cost much in pixels, cost as many as any.
      const far = toEye.length().toVar(), seenFrom = float(1).toVar();
      Loop({ start: 0, end: glow.count, type: 'int', name: 'hi' }, ({ hi: h }) => {
        const sphere = glow.spheres.element(h), oc = eyePosition.sub(sphere.xyz), b = oc.dot(toEye).div(far).negate();
        const disc = b.mul(b).sub(oc.dot(oc)).add(sphere.w.mul(sphere.w).mul(.72));
        const t = b.sub(sqrt(disc.max(0)));
        seenFrom.mulAssign(select(disc.greaterThan(0).and(t.greaterThan(0)).and(t.lessThan(far.sub(.5e-3))), float(0), float(1)));
      });
      const shown = startsAt(word).oneMinus().mul(startsAt(E.element(min(k.add(int(1)), int(last)))).oneMinus()).mul(seenFrom);
      const thread = float(word.shiftRight(uint(4)).bitAnd(uint(255))).mul(1e-6).mul(shown), width = max(thread, pixelAngle.mul(toEye.length()).mul(shown));
      const side = normalize(tangent.cross(toEye)).mul(width.mul(.5e3)).toVar();
      const now = viewProjection.mul(vec4(p, 1)), then = previousViewProjection.mul(vec4(point.then(), 1));
      M.element(k).assign(packHalf2x16(now.xy.div(now.w).sub(then.xy.div(then.w))));
      const cover = thread.div(width.max(1e-9)).toVar();
      // (Behind a shell, no light: it is not drawn, and the light is most of
      // the work.)
      const was = Q.element(k).toVar();
      Q.element(k).assign(uvec4(0, 0, 0, 0));
      If(seenFrom.greaterThan(0), () => {
        // Raw silk, cream (tinted as its cocoon's, the first that holds it,
        // cocoons.SILK), a little uneven; the dark fibres brown and dense.
        const dark = select(kindOf(word).equal(uint(KIND.dark)), float(1), float(0)), random = float(word.shiftRight(uint(12)).bitAnd(uint(255))).div(255);
        const own = uint(P.element(k).w).bitAnd(uint(15));
        const albedo = mix(vec3(.86, .8, .66).mul(random.mul(.12).add(.94)).mul(glow.silk.element(own).xyz), vec3(.11, .065, .03), dark);
        const vis = V.element(k).toVar();
        const seen = glow.unpackSeen(vis.x, vis.y);
        // Half the points lit afresh each frame, in turn, a block of 64 at a
        // time (the glows change over seconds, the view slowly; a block as
        // wide as the GPU runs together, so that all of it does the same);
        // the others keep their light from the frame before, unless they
        // had none (hidden then).
        const light = vec3(unpackHalf2x16(was.x), unpackHalf2x16(was.y).x).toVar();
        If(k.shiftRight(int(6)).bitAnd(int(1)).equal(turn).or(was.y.equal(uint(0))), () => {
          light.assign(glow.fibreLight(p, tangent, normalize(eyePosition.sub(p)), { albedo, through: mix(float(2.2), float(.03), dark), reflectance: mix(float(.06), float(.04), dark), seen }));
        });
        Q.element(k).assign(uvec4(packHalf2x16(light.xy), packHalf2x16(vec2(light.z, cover)), packHalf2x16(side.xy), packHalf2x16(vec2(side.z, 0))));
      });
    });
  })().compute(count);
  material.positionNode = Fn(() => {
    const corner = attribute('corner', 'vec2');
    const i = instanceIndex.toInt().mul(CHUNK).add(corner.x.toInt()).toVar();
    const k = min(i, int(last)).toVar(), inside = step(float(i), float(last));
    const q = Q.element(k).toVar();
    vShade.assign(vec4(unpackHalf2x16(q.x), unpackHalf2x16(q.y)));
    vMotion.assign(unpackHalf2x16(M.element(k)));
    return placed(k).at.add(vec3(unpackHalf2x16(q.z), unpackHalf2x16(q.w).x).mul(corner.y.mul(inside).mul(1e-3)));
  })();
  material.colorNode = vShade.xyz;
  material.opacityNode = vShade.w;
  material.transparent = true;
  material.depthWrite = false;

  const mesh = new Mesh(geometry, material);
  mesh.name = 'Floss';
  mesh.frustumCulled = false;
  mesh.count = Math.ceil(count / CHUNK);
  // For a view of `fov` degrees (vertical) drawn `height` pixels high.
  const setView = (fov, height) => { pixelAngle.value = 2 * Math.tan(fov * Math.PI / 360) / height; };
  // Each frame, before drawing: light the threads as seen from `camera`, and
  // keep its matrices, this frame's and the last's.
  let first = true;
  const light = (renderer, camera) => {
    camera.updateMatrixWorld();
    eyePosition.value.copy(camera.position);
    previousViewProjection.value.copy(viewProjection.value);
    viewProjection.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (first) { previousViewProjection.value.copy(viewProjection.value); first = false; }
    turn.value ^= 1;
    renderer.compute(shade);
  };
  // (`statics`: its buffers, whose arrays here main.js lets go of once they
  // are on the GPU.)
  return { mesh, count, prepare, setView, light, statics: [P, E, V, Q, M].map(s => s.value) };
}
