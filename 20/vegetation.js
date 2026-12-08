import { BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, DataUtils, DoubleSide, Frustum, HalfFloatType, IndirectStorageBufferAttribute, LinearFilter, Matrix4, Mesh, RedFormat, StorageBufferAttribute, Vector3, Vector4 } from 'three/webgpu';
import { Fn, If, Loop, atomicAdd, atomicStore, cameraPosition, cross, exp, float, fract, instanceIndex, int, max, mix, mrt, mx_noise_float, normalize, positionWorld, select, smoothstep, storage, texture, uint, uniform, uniformArray, uvec3, uvec4, varyingProperty, vec3, vec4, vertexIndex } from 'three/tsl';
import { MAX_TRIANGLES } from './meshlets.js';
import { ORGAN } from './undergrowth.js';
import { MM } from './plants.js';
import { unlitMaterial } from './materials.js';

// The undergrowth (undergrowth.js), drawn from its meshlets, the GPU
// choosing which:
//   prepare  once, at the start (a compute pass over the entries, every
//            meshlet of every instance): how much of each cocoon's light the
//            meshlet sees from its middle (from the top of the moss turf
//            there, if it is in it): past the other cocoons, the leaves (the
//            height field, as the ground's is, glow.js) and the turf itself
//            (its top as a height field, the light dimmed as it goes through
//            it, by Beer and Lambert); packed into two words (glow.packSeen).
//   cull     each frame (a compute pass over the entries): each meshlet's
//            bound against the view's six planes, and its level of detail
//            (a moss tuft whole, or with half or a quarter of its leaves,
//            larger, as it is farther off) against its distance; those
//            in view listed, their count kept in the draw's own arguments
//            (an atomic add), so the CPU never knows it; and for each, how
//            brightly its moss glows now, and its tint (glow.js), worked out
//            at its middle, once (three noises a pixel, as at first, were a
//            fifth of the undergrowth's time).
//   draw     one indirect draw, an instance for each listed meshlet, of
//            MAX_TRIANGLES triangles each (meshlets.js); the vertex shader
//            reads the triangle's vertex from the storage buffers and turns
//            it by its instance; the fragment shader dims each light by how
//            deep in the turf the pixel is, along the way to the light, and
//            lights it as the leaves are lit (glow.surfaceLight), with the
//            light through a leaf's other face as well (a moss leaf is a
//            single layer of cells), but by the cocoons as one light, all
//            but the sporophytes (`asOne`: lit by each, one by one, the rest
//            looked no different, and took twice as long; the setae and
//            capsules nearest the cocoons, lit as one, had bright rims).
// ?meshlets colours each meshlet its own colour.
const KAPPA = .9 / MM, KAPPA_SKY = .45 / MM;

export function createVegetation(undergrowth, glow, { debug = false } = {}) {
  const { library, canopy, canopySize, canopyExtent } = undergrowth;
  const packed = library.pack(), E = packed.entryCount;
  const read = (array, size, type, count) => storage(new StorageBufferAttribute(array, size), type, count).toReadOnly();
  const V = read(packed.vertices, 4, 'vec4', packed.vertices.length / 4);
  const A = read(packed.attributes, 1, 'uint', packed.attributes.length);
  const T = read(packed.triangles, 1, 'uint', packed.triangles.length);
  const M = read(packed.meshlets, 4, 'uvec4', packed.meshlets.length / 4);
  const S = read(packed.spheres, 4, 'vec4', packed.spheres.length / 4);
  const X = read(packed.transforms, 4, 'vec4', packed.transforms.length / 4);
  const entries = read(packed.entries, 2, 'uvec2', E);
  // (Each meshlet's light, two words, and its moss's glow now, cull.)
  const seenBuffer = new StorageBufferAttribute(new Uint32Array(E * 4), 4), seen = storage(seenBuffer, 'uvec4', E);
  const listBuffer = new StorageBufferAttribute(new Uint32Array(E), 1), list = storage(listBuffer, 'uint', E);
  const args = new IndirectStorageBufferAttribute(new Uint32Array([MAX_TRIANGLES * 3, 0, 0, 0]), 4);
  const drawArgs = storage(args, 'uint', 4).toAtomic();

  // The turf's top (millimetres, half floats).
  const halves = new Uint16Array(canopy.length);
  for (let i = 0; i < canopy.length; i++) halves[i] = DataUtils.toHalfFloat(canopy[i] * 1e3);
  const canopyMap = new DataTexture(halves, canopySize, canopySize, RedFormat, HalfFloatType);
  canopyMap.name = 'Moss canopy';
  canopyMap.magFilter = canopyMap.minFilter = LinearFilter; canopyMap.wrapS = canopyMap.wrapT = ClampToEdgeWrapping; canopyMap.generateMipmaps = false;
  canopyMap.needsUpdate = true;
  const canopyAt = xz => texture(canopyMap, xz.add(canopyExtent / 2).div(canopyExtent)).level(0).r.mul(1e-3);

  // A vector turned by a quaternion.
  const turn = (q, v) => v.add(cross(q.xyz, cross(q.xyz, v).add(v.mul(q.w))).mul(2));
  // An entry's instance and meshlet, and the meshlet's bound in the world.
  const boundOf = e => {
    const place = X.element(e.x.mul(2)).toVar(), q = X.element(e.x.mul(2).add(1)).toVar(), s = S.element(e.y).toVar();
    return { centre: turn(q, s.xyz).mul(place.w).add(place.xyz), radius: s.w.mul(place.w), origin: place.xyz };
  };

  // ---- prepare ----
  const N = glow.count;
  // How much of light k gets through the turf on its way from p.
  const throughTurf = (p, k, steps = 10) => {
    const toLight = glow.nearest(k, p).xyz.sub(p), far = toLight.length(), u = toLight.div(far);
    const depth = float(0).toVar();
    Loop({ start: 0, end: steps, type: 'int', name: 'ti' }, ({ ti: i }) => {
      const t = float(i).add(.5).div(steps).pow(2).mul(far.min(.08)), q = p.add(u.mul(t));
      depth.addAssign(canopyAt(q.xz).sub(q.y).max(0).mul(far.min(.08).div(steps)).mul(float(i).add(.5).mul(2 / steps)));
    });
    return exp(depth.mul(-KAPPA));
  };
  const prepare = Fn(() => {
    If(instanceIndex.lessThan(uint(E)), () => {
      const { centre } = boundOf(entries.element(instanceIndex));
      const p = vec3(centre.x, max(centre.y, canopyAt(centre.xz).add(.2 * MM)), centre.z).toVar();
      const words = glow.packSeen(k => glow.unblocked(p, k, int(-1)).mul(glow.pastLeaves(p, k, float(.5), 16)).mul(throughTurf(p, k)));
      seen.element(instanceIndex).assign(uvec4(words[0], words[1], 0, 0));
    });
  })().compute(E);

  // ---- cull ----
  // (The bonnets' meshlets, which pulse on their own, fungusPulse: one run
  // of them, as they were added.)
  const bonnets = library.prototypes.filter(p => p.name === 'bonnet');
  if (bonnets.some((p, i) => i && p.firstMeshlet !== bonnets[i - 1].firstMeshlet + bonnets[i - 1].meshlets.length)) throw new Error('the bonnets are not together');
  const fungi = bonnets.length ? [bonnets[0].firstMeshlet, bonnets.at(-1).firstMeshlet + bonnets.at(-1).meshlets.length] : [0, 0];
  const planes = uniformArray(new Array(6).fill(0).map(() => new Vector4()), 'vec4'), eye = uniform(new Vector3());
  const reset = Fn(() => { atomicStore(drawArgs.element(1), uint(0)); })().compute(1);
  const cull = Fn(() => {
    If(instanceIndex.lessThan(uint(E)), () => {
      const e = entries.element(instanceIndex).toVar();
      const { centre, radius, origin } = boundOf(e);
      const c = centre.toVar(), r = radius.toVar();
      const inside = float(1).toVar();
      for (let i = 0; i < 6; i++) { const plane = planes.element(i); inside.mulAssign(select(plane.xyz.dot(c).add(plane.w).greaterThan(r.negate()), float(1), float(0))); }
      const band = M.element(e.y).w, distance = origin.sub(eye).length().mul(1e3);
      const near = float(band.bitAnd(uint(65535))), far = float(band.shiftRight(uint(16)));
      If(inside.greaterThan(.5).and(distance.greaterThanEqual(near)).and(distance.lessThan(far)), () => {
        const slot = atomicAdd(drawArgs.element(1), uint(1));
        list.element(slot).assign(instanceIndex);
        // How brightly the moss glows there now, and its tint (glow.js), at
        // the meshlet's middle, eight bits each: once a meshlet, not three
        // noises for every pixel of it. (A bonnet's, its own pulse, where it
        // stands: all its meshlets together.)
        const fungal = e.y.greaterThanEqual(uint(fungi[0])).and(e.y.lessThan(uint(fungi[1])));
        const level = select(fungal, glow.fungusPulse(origin), glow.mossPulse(c.xz));
        const pulse = uint(level.div(2.2).clamp(0, 1).mul(255).add(.5)), tint = uint(glow.tintAmount(c.xz).clamp(0, 1).mul(255).add(.5));
        seen.element(instanceIndex).z.assign(pulse.bitOr(tint.shiftLeft(uint(8))));
      });
    });
  })().compute(E);

  // ---- draw ----
  // (As little passed from the vertices to the pixels as can be: on a tiled
  // GPU every vertex's outputs are written out to memory for the whole
  // frame, and here every triangle has three vertices of its own. With the
  // light, the motion and the depth in the turf passed as well, twenty
  // numbers a vertex, and the moss in two levels of detail, a low view over
  // the moss peaked 110 MB higher in the GPU process as it started, and was
  // once stopped for it. Now its normal and `t`, the meshlet's light as it
  // comes from `prepare` and its organ, as integers, not interpolated, and
  // its motion on screen (two numbers: the camera's motion, which three
  // works out from a position attribute these meshes do not use); the turf is worked out for each pixel, from where it
  // is.)
  const vNormal = varyingProperty('vec4', 'vNormal'), vFlat = varyingProperty('uvec3', 'vFlat'), vMotion = varyingProperty('vec2', 'vMotion');
  const vDebug = debug ? varyingProperty('vec3', 'vDebug') : null;
  const viewProjection = uniform(new Matrix4()), previousViewProjection = uniform(new Matrix4());
  const decodeNormal = word => {
    const u = float(word.bitAnd(uint(4095))).div(4095).mul(2).sub(1), w = float(word.shiftRight(uint(12)).bitAnd(uint(4095))).div(4095).mul(2).sub(1);
    const y = float(1).sub(u.abs()).sub(w.abs());
    const sign = f => select(f.greaterThanEqual(0), float(1), float(-1));
    const fu = select(y.lessThan(0), w.abs().oneMinus().mul(sign(u)), u), fw = select(y.lessThan(0), u.abs().oneMinus().mul(sign(w)), w);
    return normalize(vec3(fu, y, fw));
  };
  const material = unlitMaterial('Undergrowth', { side: DoubleSide });
  material.positionNode = Fn(() => {
    const entry = list.element(instanceIndex).toVar();
    const e = entries.element(entry).toVar(), m = M.element(e.y).toVar();
    const tri = vertexIndex.div(uint(3)).toVar(), corner = vertexIndex.mod(uint(3));
    const word = T.element(m.y.add(tri.min(m.z.sub(uint(1)))));
    // Past the meshlet's last triangle: all three corners its first vertex,
    // a triangle of no size, which draws nothing.
    const local = select(tri.lessThan(m.z), word.shiftRight(corner.mul(uint(8))).bitAnd(uint(255)), uint(0));
    const index = m.x.add(local).toVar();
    const vertex = V.element(index).toVar(), attributes = A.element(index).toVar();
    const place = X.element(e.x.mul(2)).toVar(), q = X.element(e.x.mul(2).add(1)).toVar();
    vNormal.assign(vec4(turn(q, decodeNormal(attributes)), vertex.w));
    const words = seen.element(entry);
    vFlat.assign(uvec3(words.x, words.y, attributes.shiftRight(uint(24)).bitOr(words.z.shiftLeft(uint(8)))));
    if (debug) {
      const h = fract(float(entry).mul(.6180339887));
      vDebug.assign(vec3(h, fract(h.add(.33)), fract(h.add(.67))).mul(.8).add(.1));
    }
    // Its motion on screen, for the antialiasing.
    const p = turn(q, vertex.xyz).mul(place.w).add(place.xyz).toVar();
    const a = viewProjection.mul(vec4(p, 1)), b = previousViewProjection.mul(vec4(p, 1));
    vMotion.assign(a.xy.div(a.w).sub(b.xy.div(b.w)));
    return p;
  })();

  material.colorNode = Fn(() => {
    const p = positionWorld.toVar();
    // How deep in the turf: the light from each cocoon slants through it.
    const depth = canopyAt(p.xz).sub(p.y).max(0).toVar();
    if (debug) return vDebug.mul(exp(depth.mul(-KAPPA_SKY)).mul(.6).add(.4)).mul(30);
    const flat = vFlat.toVar(), kind = flat.z.bitAnd(uint(15)), tone = float(flat.z.shiftRight(uint(4)).bitAnd(uint(15))).div(15), t = vNormal.w;
    const pulse = float(flat.z.shiftRight(uint(8)).bitAnd(uint(255))).mul(2.2 / 255), tint = glow.tintOf(float(flat.z.shiftRight(uint(16)).bitAnd(uint(255))).div(255));
    const v = cameraPosition.sub(p).normalize().toVar(), raw = vNormal.xyz.normalize();
    // Lit on the face towards the eye; the other face's light comes through.
    const n = select(raw.dot(v).lessThan(0), raw.negate(), raw).toVar();
    const is = k => select(kind.equal(uint(k)), float(1), float(0));
    // Albedo, transmittance and roughness, organ by organ (all wet: the moss
    // darker for it, and its leaves glossy with the water on them).
    const mossGreen = mix(vec3(.042, .105, .019), vec3(.072, .064, .026), tone.pow(1.5)).mul(mix(float(1), float(1.25), t));
    const seta = mix(vec3(.13, .035, .015), vec3(.3, .16, .035), t.pow(.7)).mul(mix(float(1), float(.75), tone));
    const capsuleBody = mix(vec3(.09, .17, .045), vec3(.26, .11, .03), tone);
    const capsule = mix(mix(capsuleBody.mul(.6), capsuleBody, smoothstep(.1, .45, t)), vec3(.3, .07, .03), smoothstep(.84, .88, t));
    // The bonnets (herbs.js): the cap grey-brown at its middle, pale and
    // thin at its margin; the gills white; the stem pale above, browner at
    // its foot. Wood sorrel: green above, purplish under (the face away
    // from the eye is the underside where the normal is turned to it).
    const under = raw.dot(v).lessThan(0);
    // Faint rings round the cap's top, from its middle out, as it grew (a
    // few, by `tone` each its own; none at the very middle): darker, in its
    // colour and in its glow.
    const zones = t.add(mx_noise_float(p.mul(900)).mul(.07)).mul(4.5).add(tone.mul(3.1)).mul(2 * Math.PI).sin().mul(.5).add(.5).pow(3).mul(smoothstep(.1, .3, t)).toVar();
    const cap = mix(vec3(.17, .13, .09), vec3(.5, .46, .38), smoothstep(.1, .75, t)).mul(tone.mul(.3).add(.85)).mul(zones.mul(-.14).add(1));
    const stipe = mix(vec3(.16, .12, .08), vec3(.42, .4, .34), smoothstep(0, .5, t));
    const sorrelLeaf = select(under, vec3(.13, .075, .1), mix(vec3(.07, .16, .035), vec3(.1, .2, .05), t)).mul(tone.mul(.25).add(.88));
    const albedo = mossGreen.mul(is(ORGAN.mossLeaf)).add(vec3(.08, .045, .02).mul(is(ORGAN.mossStem))).add(seta.mul(is(ORGAN.seta)))
      .add(capsule.mul(is(ORGAN.capsule))).add(cap.mul(is(ORGAN.cap))).add(vec3(.6, .58, .5).mul(is(ORGAN.gill))).add(stipe.mul(is(ORGAN.stipe)))
      .add(sorrelLeaf.mul(is(ORGAN.sorrelLeaf))).add(vec3(.12, .08, .05).mul(is(ORGAN.sorrelStalk))).toVar();
    const transmit = albedo.mul(vec3(1.2, 1.6, .9)).mul(is(ORGAN.mossLeaf).mul(1.4).add(is(ORGAN.capsule).mul(tone.oneMinus())).add(is(ORGAN.seta).mul(.5)).add(is(ORGAN.sorrelLeaf).mul(1.2)))
      .add(albedo.mul(is(ORGAN.cap).mul(t.mul(.6).add(.3)).add(is(ORGAN.gill).mul(.8)).add(is(ORGAN.stipe).mul(.4)))).toVar();
    // (All wet: the cap's slimy skin glossiest.)
    const roughness = float(.2).sub(is(ORGAN.capsule).mul(.06)).sub(is(ORGAN.seta).mul(.04)).add(is(ORGAN.gill).mul(.4)).add(is(ORGAN.stipe).mul(.15)).add(is(ORGAN.sorrelLeaf).mul(.06)).toVar();
    // Each light as the meshlet sees it (prepare), less the turf above.
    const unpacked = glow.unpackSeen(flat.x, flat.y);
    const seenOf = i => {
      const toLight = glow.nearest(i, p).xyz.sub(p);
      return unpacked(i).mul(exp(depth.mul(-KAPPA).div(toLight.y.div(toLight.length()).max(.15))));
    };
    // Its glow (glow.js): the moss's growing tips, the upper leaves of each
    // shoot towards their tips, here and there, now and then.
    const young = tone.oneMinus().pow(3), tipward = smoothstep(.15, 1, t).mul(.75).add(.25);
    const glowing = tint.mul(glow.moss.mul(is(ORGAN.mossLeaf)).mul(young).mul(tipward).mul(pulse)).toVar();
    // The bonnets' (glow.js): the whole cap alight, most at its thin
    // margin, the gills as much, the stem faintly near the top; pale green;
    // pulsing (the meshlet's `pulse` is its own, cull).
    const fungal = is(ORGAN.gill).add(is(ORGAN.cap).mul(t.mul(.55).add(.45)).mul(zones.mul(-.16).add(1))).add(is(ORGAN.stipe).mul(t.pow(2).mul(.3)));
    If(fungal.greaterThan(0), () => { glowing.assign(vec3(.55, 1, .6).mul(glow.fungus.mul(fungal).mul(pulse))); });
    return glow.mist(glow.surfaceLight(p, n, v, { albedo, roughness, f0: float(.04), seen: seenOf, transmit, occlusion: exp(depth.mul(-KAPPA_SKY)), asOne: is(ORGAN.capsule).add(is(ORGAN.seta)).oneMinus() }).add(glowing), p);
  })();
  // Its motion on screen, for the antialiasing (temporal.js).
  material.mrtNode = mrt({ velocity: vMotion });

  const geometry = new BufferGeometry();
  // (three counts vertices by a position attribute; the shader reads its own.)
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(MAX_TRIANGLES * 9), 3));
  geometry.setIndirect(args);
  const mesh = new Mesh(geometry, material);
  mesh.name = 'Undergrowth';
  mesh.frustumCulled = false;

  const frustum = new Frustum(), matrix = new Matrix4();
  let first = true;
  return {
    mesh, prepare, entries: E, counts: library.counts, statics: [V, A, T, M, S, X, entries, seen, list].map(s => s.value),
    // Each frame, before drawing: cull for `camera` (unjittered), and keep
    // its matrices for the motion.
    update(renderer, camera) {
      matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      previousViewProjection.value.copy(first ? matrix : viewProjection.value);
      viewProjection.value.copy(matrix);
      first = false;
      frustum.setFromProjectionMatrix(matrix, renderer.coordinateSystem);
      frustum.planes.forEach((plane, i) => planes.array[i].set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant));
      eye.value.copy(camera.position);
      renderer.compute(reset);
      renderer.compute(cull);
    },
    // How many meshlets the last cull let through (read back from the GPU).
    async drawn(renderer) { return new Uint32Array(await renderer.getArrayBufferAsync(args))[1]; }
  };
}
