import { BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, DataUtils, DoubleSide, Frustum, Group, HalfFloatType, IndirectStorageBufferAttribute, LinearFilter, Matrix4, Mesh, RedFormat, StorageBufferAttribute, Vector3, Vector4 } from 'three/webgpu';
import { Fn, If, Loop, atomicAdd, atomicStore, cameraPosition, cross, exp, float, instanceIndex, int, max, mix, mrt, mx_noise_float, normalize, positionWorld, select, smoothstep, storage, texture, uint, uniform, uniformArray, uvec3, uvec4, varyingProperty, vec3, vec4, vertexIndex } from 'three/tsl';
import { ORGAN } from './undergrowth.js';
import { MM } from './plants.js';
import { unlitMaterial } from './materials.js';

// The undergrowth (undergrowth.js), drawn as instances of its prototypes,
// the GPU choosing which:
//   prepare  once, at the start (a compute pass over the instances): how
//            much of each cocoon's light the instance sees from its middle
//            (from the top of the moss turf there, if it is in it): past the
//            other cocoons, the leaves (the height field, as the ground's
//            is, glow.js) and the turf itself (its top as a height field,
//            the light dimmed as it goes through it, by Beer and Lambert);
//            packed into two words (glow.packSeen).
//   cull     each frame (a compute pass over the instances): each one's
//            bound against the view's six planes, and its level of detail
//            (a moss tuft whole, or with half or a quarter of its leaves,
//            larger, as it is farther off: each a prototype of its own,
//            placed at every tuft) against its distance; those in view
//            listed, each prototype's in a run of the list of its own, their
//            count kept in its draw's own arguments (an atomic add), so the
//            CPU never knows it; and for each, how brightly its moss glows
//            now, and its tint (glow.js), worked out at its middle, once
//            (three noises a pixel, as at first, were a fifth of the
//            undergrowth's time).
//   draw     one indexed, indirect draw a prototype, an instance for each
//            listed; the vertex shader reads the vertex from the storage
//            buffers and turns it by its instance; the fragment shader dims
//            each light by how deep in the turf the pixel is, along the way
//            to the light, and lights it as the leaves are lit
//            (glow.surfaceLight), with the light through a leaf's other face
//            as well (a moss leaf is a single layer of cells), but by the
//            cocoons as one light, all but the sporophytes (`asOne`: lit by
//            each, one by one, the rest looked no different, and took twice
//            as long; the setae and capsules nearest the cocoons, lit as
//            one, had bright rims).
// (Drawn from meshlets, as at first, a cluster of up to 128 triangles an
// instance and every corner of every triangle a vertex of its own, as
// WebGPU has no mesh shaders, the vertex shader ran 3.6 times for each
// vertex there was.)
const KAPPA = .9 / MM, KAPPA_SKY = .45 / MM;

export function createVegetation(undergrowth, glow) {
  const { library, canopy, canopySize, canopyExtent } = undergrowth;
  const { prototypes, instances } = library, P = prototypes.length, I = instances.length;
  const packed = library.pack(), { runStart } = packed, vertexCount = packed.vertices.length / 4;
  // Each prototype's bound; and the distances it is drawn between, where its
  // run of the list starts, and whether it is a bonnet (which pulses on its
  // own, fungusPulse).
  const bounds = uniformArray(prototypes.map((p, k) => new Vector4().fromArray(packed.bounds, k * 4)), 'vec4');
  const bands = uniformArray(prototypes.map((p, k) => new Vector4(p.near, p.far, runStart[k], p.name === 'bonnet' ? 1 : 0)), 'vec4');

  const read = (array, size, type, count) => storage(new StorageBufferAttribute(array, size), type, count).toReadOnly();
  const V = read(packed.vertices, 4, 'vec4', vertexCount), A = read(packed.attributes, 1, 'uint', vertexCount);
  const X = read(packed.transforms, 4, 'vec4', I * 2), J = read(packed.prototypeOf, 1, 'uint', I);
  // (Each instance's light, two words, and its moss's glow now, cull.)
  const seen = storage(new StorageBufferAttribute(new Uint32Array(I * 4), 4), 'uvec4', I);
  const list = storage(new StorageBufferAttribute(new Uint32Array(I), 1), 'uint', I);
  // Each prototype's draw: its index count, its instances (cull), and three
  // naughts (its first index, base vertex and first instance).
  const argsArray = new Uint32Array(P * 5);
  prototypes.forEach(({ mesh }, k) => { argsArray[k * 5] = mesh.index.length; });
  const args = new IndirectStorageBufferAttribute(argsArray, 5), drawArgs = storage(args, 'uint', P * 5).toAtomic();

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
  // An instance's bound in the world.
  const boundOf = i => {
    const place = X.element(i.mul(2)).toVar(), q = X.element(i.mul(2).add(1)).toVar(), s = bounds.element(J.element(i)).toVar();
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
    If(instanceIndex.lessThan(uint(I)), () => {
      const { centre } = boundOf(instanceIndex);
      const p = vec3(centre.x, max(centre.y, canopyAt(centre.xz).add(.2 * MM)), centre.z).toVar();
      const words = glow.packSeen(k => glow.unblocked(p, k, int(-1)).mul(glow.pastLeaves(p, k, float(.5), 16)).mul(throughTurf(p, k)));
      seen.element(instanceIndex).assign(uvec4(words[0], words[1], 0, 0));
    });
  })().compute(I);

  // ---- cull ----
  const planes = uniformArray(new Array(6).fill(0).map(() => new Vector4()), 'vec4'), eye = uniform(new Vector3());
  const reset = Fn(() => { If(instanceIndex.lessThan(uint(P)), () => { atomicStore(drawArgs.element(instanceIndex.mul(5).add(1)), uint(0)); }); })().compute(P);
  const cull = Fn(() => {
    If(instanceIndex.lessThan(uint(I)), () => {
      const k = J.element(instanceIndex).toVar();
      const { centre, radius, origin } = boundOf(instanceIndex);
      const c = centre.toVar(), r = radius.toVar();
      const inside = float(1).toVar();
      for (let i = 0; i < 6; i++) { const plane = planes.element(i); inside.mulAssign(select(plane.xyz.dot(c).add(plane.w).greaterThan(r.negate()), float(1), float(0))); }
      const band = bands.element(k).toVar(), distance = origin.sub(eye).length();
      If(inside.greaterThan(.5).and(distance.greaterThanEqual(band.x)).and(distance.lessThan(band.y)), () => {
        const slot = atomicAdd(drawArgs.element(k.mul(5).add(1)), uint(1));
        list.element(uint(band.z).add(slot)).assign(instanceIndex);
        // How brightly the moss glows there now, and its tint (glow.js), at
        // the instance's middle, eight bits each: once an instance, not
        // three noises for every pixel of it. (A bonnet's, its own pulse.)
        const level = select(band.w.greaterThan(.5), glow.fungusPulse(origin), glow.mossPulse(c.xz));
        const pulse = uint(level.div(2.2).clamp(0, 1).mul(255).add(.5)), tint = uint(glow.tintAmount(c.xz).clamp(0, 1).mul(255).add(.5));
        seen.element(instanceIndex).z.assign(pulse.bitOr(tint.shiftLeft(uint(8))));
      });
    });
  })().compute(I);

  // ---- draw ----
  // (As little passed from the vertices to the pixels as can be: on a tiled
  // GPU every vertex's outputs are written out to memory for the whole
  // frame. With the light, the motion and the depth in the turf passed as
  // well, twenty numbers a vertex, and the moss in two levels of detail, a
  // low view over the moss peaked 110 MB higher in the GPU process as it
  // started, and was once stopped for it. Now its normal and `t`, the
  // instance's light as it comes from `prepare` and its organ, as integers,
  // not interpolated, and its motion on screen (two numbers: the camera's
  // motion, which three works out from a position attribute these meshes do
  // not use); the turf is worked out for each pixel, from where it is.)
  const vNormal = varyingProperty('vec4', 'vNormal'), vFlat = varyingProperty('uvec3', 'vFlat'), vMotion = varyingProperty('vec2', 'vMotion');
  const viewProjection = uniform(new Matrix4()), previousViewProjection = uniform(new Matrix4());
  const decodeNormal = word => {
    const u = float(word.bitAnd(uint(4095))).div(4095).mul(2).sub(1), w = float(word.shiftRight(uint(12)).bitAnd(uint(4095))).div(4095).mul(2).sub(1);
    const y = float(1).sub(u.abs()).sub(w.abs());
    const sign = f => select(f.greaterThanEqual(0), float(1), float(-1));
    const fu = select(y.lessThan(0), w.abs().oneMinus().mul(sign(u)), u), fw = select(y.lessThan(0), u.abs().oneMinus().mul(sign(w)), w);
    return normalize(vec3(fu, y, fw));
  };
  // Where the mesh's prototype's run of the list starts (each mesh its own).
  const start = uniform(0, 'uint').onObjectUpdate(({ object }) => object.userData.start);
  const material = unlitMaterial('Undergrowth', { side: DoubleSide });
  material.positionNode = Fn(() => {
    const entry = list.element(start.add(instanceIndex)).toVar();
    const vertex = V.element(vertexIndex).toVar(), attributes = A.element(vertexIndex).toVar();
    const place = X.element(entry.mul(2)).toVar(), q = X.element(entry.mul(2).add(1)).toVar();
    vNormal.assign(vec4(turn(q, decodeNormal(attributes)), vertex.w));
    const words = seen.element(entry);
    vFlat.assign(uvec3(words.x, words.y, attributes.shiftRight(uint(24)).bitOr(words.z.shiftLeft(uint(8)))));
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
    // Each light as the instance sees it (prepare), less the turf above.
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
    // pulsing (the instance's `pulse` is its own, cull).
    const fungal = is(ORGAN.gill).add(is(ORGAN.cap).mul(t.mul(.55).add(.45)).mul(zones.mul(-.16).add(1))).add(is(ORGAN.stipe).mul(t.pow(2).mul(.3)));
    If(fungal.greaterThan(0), () => { glowing.assign(vec3(.55, 1, .6).mul(glow.fungus.mul(fungal).mul(pulse))); });
    return glow.mist(glow.surfaceLight(p, n, v, { albedo, roughness, f0: float(.04), seen: seenOf, transmit, occlusion: exp(depth.mul(-KAPPA_SKY)), asOne: is(ORGAN.capsule).add(is(ORGAN.seta)).oneMinus() }).add(glowing), p);
  })();
  // Its motion on screen, for the antialiasing (temporal.js).
  material.mrtNode = mrt({ velocity: vMotion });

  // A mesh a prototype: its triangles, indices into all the vertices, and
  // its draw's arguments. (three wants a position attribute, as long as the
  // vertices are, should it bind it; the shader reads its own.)
  const group = new Group();
  group.name = 'Undergrowth';
  const position = new BufferAttribute(new Float32Array(vertexCount * 3), 3), indices = [];
  prototypes.forEach(({ name }, k) => {
    const index = new BufferAttribute(packed.indices[k], 1);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', position);
    geometry.setIndex(index);
    geometry.setIndirect(args, k * 5 * 4);
    const m = new Mesh(geometry, material);
    m.name = name;
    m.frustumCulled = false;
    m.userData.start = runStart[k];
    group.add(m);
    indices.push(index);
  });

  const frustum = new Frustum(), matrix = new Matrix4();
  let first = true;
  return {
    mesh: group, prepare, instances: I, counts: library.counts, statics: [...[V, A, X, J, seen, list].map(s => s.value), position, ...indices],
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
    // How many instances, and triangles, the last cull let through (read
    // back from the GPU).
    async drawn(renderer) {
      const a = new Uint32Array(await renderer.getArrayBufferAsync(args));
      let count = 0, triangles = 0;
      for (let k = 0; k < P; k++) { count += a[k * 5 + 1]; triangles += a[k * 5 + 1] * a[k * 5] / 3; }
      return { instances: count, triangles };
    }
  };
}
