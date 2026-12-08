import { ClampToEdgeWrapping, DataTexture, DoubleSide, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Matrix4, MeshBasicNodeMaterial, RedFormat, RGBAFormat, DataUtils, RepeatWrapping, StorageBufferAttribute, UnsignedByteType, Vector3, Vector4 } from 'three/webgpu';
import { Fn, If, Loop, abs, attribute, cameraPosition, cameraViewMatrix, cos, exp, faceDirection, float, instanceIndex, int, mix, mx_fractal_noise_float, mx_noise_float, mx_worley_noise_float, mx_worley_noise_vec2, mrt, normalGeometry, normalViewGeometry, packHalf2x16, positionGeometry, positionWorld, smoothstep, storage, texture, uint, uniform, uniformArray, unpackHalf2x16, uv, uvec4, varying, varyingProperty, vec2, vec3, vec4, vertexIndex } from 'three/tsl';
import { bump } from './bump.js';
import { SPAN } from './veins.js';
import { MM } from './plants.js';
import { interiorOf } from './cocoons.js';
import { TILE, UNIT } from './silkmap.js';
import { MOST_RIPPLES } from './wet.js';

// Everything is lit by the cocoons (glow.js) and the night, so the materials
// are unlit ones whose colour is the light they send to the eye, worked out
// here from their normal (bumped in the shader where the detail is finer than
// the mesh), their albedo and glow.surfaceLight().
const worldNormal = nView => vec4(nView, 0).mul(cameraViewMatrix).xyz.normalize();
const toEye = () => cameraPosition.sub(positionWorld).normalize();
// Glowing moss where the texture has it, not the mesh (glow.js), `amount`
// of it: its shoots' tips, points a millimetre or so apart, alight; seen from
// farther than they can be told apart, their mean. (Worked out only where
// there is moss: everywhere, the floor's cells took 2 ms a frame.)
const mossGlow = (glow, tint, amount) => {
  const light = vec3(0).toVar();
  If(amount.greaterThan(.002), () => {
    const far = positionWorld.sub(cameraPosition).length(), near = smoothstep(1.2, .45, far).toVar();
    const tips = float(.22).toVar();
    If(near.greaterThan(0), () => { tips.assign(mix(tips, smoothstep(.5, .12, mx_worley_noise_float(positionWorld.div(1.4 * MM))).mul(1.2), near)); });
    light.assign(glow.mossTint(tint).mul(glow.moss.mul(amount).mul(tips).mul(glow.mossPulse(tint))));
  });
  return light;
};

export function unlitMaterial(name, options) {
  const material = new MeshBasicNodeMaterial(options);
  material.name = name;
  return material;
}

// The veins' raster (veins.js) as a texture: red, their relief; green, the
// finest veins' net; blue, the cushions' bulge; alpha, the blade's mottling.
export function createVeinTexture(raster) {
  const { size } = raster, data = new Uint16Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = DataUtils.toHalfFloat(raster.relief[i]); data[i * 4 + 1] = DataUtils.toHalfFloat(raster.net[i]);
    data[i * 4 + 2] = DataUtils.toHalfFloat(raster.puff[i]); data[i * 4 + 3] = DataUtils.toHalfFloat(raster.mottle[i]);
  }
  const map = new DataTexture(data, size, size, RGBAFormat, HalfFloatType);
  map.magFilter = LinearFilter; map.minFilter = LinearMipmapLinearFilter; map.generateMipmaps = true; map.anisotropy = 8;
  map.name = 'Mulberry veins';
  map.needsUpdate = true;
  return map;
}
const veinUV = p => vec2(p.x.sub(SPAN.x[0]).div(SPAN.x[1] - SPAN.x[0]), p.y.sub(SPAN.y[0]).div(SPAN.y[1] - SPAN.y[0]));

// A mulberry leaf's upper face, dark green and quilted, the veins sunk into
// it and paler; its underside, paler still, the veins standing out.
export function createLeafMaterial(veins, glow) {
  const material = unlitMaterial('Mulberry leaf', { side: DoubleSide });
  material.colorNode = Fn(() => {
    const plane = uv(), v = texture(veins, veinUV(plane)).toVar(), tone = attribute('tone', 'float');
    const top = faceDirection.mul(.5).add(.5).toVar();
    const mottle = v.a.mul(2).sub(1).mul(.75);
    const age = tone.mul(.5).add(.5).add(mottle.mul(.2)).clamp(0, 1);
    // (Fallen, plants.js: yellowing from between the veins out, then brown.)
    const dry = smoothstep(1, 2, tone.add(mottle.mul(.15))).toVar();
    // The veins: their softened relief (their sharp line alone would vanish
    // into the mipmaps a little way off), and the finest net, fainter.
    const vein = v.r.mul(1.4).min(1).max(v.g.mul(.2));
    // From young (lighter, yellower) to old (darker, bluer), leaf by leaf.
    const yellowing = mix(vec3(.3, .25, .06), vec3(.16, .095, .045), smoothstep(.45, .9, dry));
    const upper = mix(mix(vec3(.056, .1, .03), vec3(.022, .06, .026), age), yellowing, smoothstep(0, .35, dry)), lower = mix(vec3(.1, .14, .07), yellowing.mul(1.15), smoothstep(0, .35, dry));
    const veinTop = mix(vec3(.14, .16, .07), yellowing.mul(1.3), smoothstep(0, .5, dry)), veinUnder = mix(vec3(.17, .2, .11), yellowing.mul(1.4), smoothstep(0, .5, dry));
    const albedo = mix(mix(lower, upper, top), mix(veinUnder, veinTop, top), vein.mul(.8)).mul(mottle.mul(.18).add(1));
    // The relief finer than the mesh (metres): the veins sunk on top, the
    // net between the areoles, the cushions' bulge between the veins (the
    // mesh has it too, but only at its vertices, half a millimetre apart:
    // this rounds it between them).
    const height = v.r.mul(-.12 * MM).sub(v.g.mul(.008 * MM)).add(v.b.mul(.3 * MM));
    const n = worldNormal(bump(height.mul(mix(float(-1), float(1), top)), 1, normalViewGeometry.mul(faceDirection))).toVar();
    // The upper face's cuticle is waxy and glossy; the underside is matte.
    return glow.mist(glow.surfaceLight(positionWorld, n, toEye(), { albedo: albedo.toVar(), roughness: mix(float(.7), float(.42).add(mottle.mul(.05)), top).toVar(), f0: float(.045) }), positionWorld);
  })();
  return material;
}

// The puddles (wet.js) as a texture: how far in from the edge, eight bits.
export function createPuddleTexture({ data, size }) {
  const map = new DataTexture(data, size, size, RedFormat, UnsignedByteType);
  map.magFilter = map.minFilter = LinearFilter; map.wrapS = map.wrapT = ClampToEdgeWrapping; map.generateMipmaps = false;
  map.name = 'Puddles';
  map.needsUpdate = true;
  return map;
}

// The soil: fine and sandy, dark brown, wet: grains a fraction of a
// millimetre, a few pale specks of quartz among them, here and there a
// pebble, patches a little darker or paler; damp all over, glossy where it
// is wetter, and darker and glossier still round the puddles (wet.js). In
// the puddles, the water: flat and smooth, the soil under it darker, rings
// running over it from where a drip fell (`ripples`, set each frame: x, z,
// seconds since, strength), each a train of waves going out at 6 cm/s,
// 3 mm apart, fading over half a second.
// (Dry, with no gloss, as at first, the cocoons' light only lit it.)
export function createGroundMaterial(glow, { puddles = null, extent = 1.2 } = {}) {
  const material = unlitMaterial('Soil');
  const ripples = uniformArray(new Array(MOST_RIPPLES).fill(0).map(() => new Vector4()), 'vec4');
  material.ripples = ripples;
  material.colorNode = Fn(() => {
    const p = positionWorld.xz.div(MM);
    // (The soil near the pile, and the floor out under the trees, each worked
    // out only where it shows, a dozen noises a pixel between them: at
    // first both everywhere.)
    const q = positionWorld.xz, away = smoothstep(.38, .75, q.length()).toVar();
    const ground = vec3(0).toVar(), grain = float(0).toVar(), pebbles = float(0).toVar(), mossy = float(0).toVar();
    If(away.lessThan(1), () => {
      const patches = mx_fractal_noise_float(p.mul(.025).add(1.3), 2).mul(.5).add(.5);
      // The grains: value in noise a third of a millimetre across, and finer.
      grain.assign(mx_noise_float(p.mul(3.1).add(vec2(4.2, 1.7))).mul(.65).add(mx_noise_float(p.mul(7.3).add(vec2(.3, 8.1))).mul(.35)));
      // Pale specks: a grain in twenty or so, where a third noise runs high.
      const specks = smoothstep(.58, .78, mx_noise_float(p.mul(2.2).add(vec2(9.4, 2.6)))).mul(smoothstep(.1, .4, grain));
      // Pebbles: one cell in five or so of a few millimetres, small in it.
      const cell = mx_worley_noise_vec2(p.mul(.22).add(vec2(3.3, 5.2))).x;
      pebbles.assign(smoothstep(.2, .1, cell).mul(smoothstep(.45, .6, mx_noise_float(vec3(p.mul(.22), 9.1)).mul(.5).add(.5))));
      const soil = mix(vec3(.17, .135, .1), vec3(.26, .21, .16), patches).mul(grain.mul(.32).add(1));
      ground.assign(mix(mix(soil, vec3(.46, .42, .36), specks), vec3(.29, .25, .2).mul(grain.mul(.2).add(.9)), pebbles));
    });
    // Out under the trees (forest.js), the floor: last year's leaves, brown,
    // lying a few centimetres across (cells of a pattern), darker where they
    // are rotting, and moss in patches.
    If(away.greaterThan(0), () => {
      const leafCell = mx_worley_noise_vec2(q.mul(28).add(vec2(1.7, 9.2))), leafTone = mx_noise_float(q.mul(9).add(3.1)).mul(.5).add(.5);
      const litter = mix(vec3(.09, .06, .04), vec3(.2, .12, .065), leafTone).mul(smoothstep(.0, .3, leafCell.y.sub(leafCell.x)).mul(.4).add(.6));
      mossy.assign(smoothstep(.15, .45, mx_fractal_noise_float(q.mul(1.6).add(7.7), 3)));
      ground.assign(mix(ground, mix(litter, vec3(.04, .075, .025), mossy.mul(.8)), away));
    });
    // How wet: in a puddle (`water`), round one (`margin`), and in patches.
    const inside = puddles ? texture(puddles, q.div(extent).add(.5)).level(0).r.mul(1.5).sub(.5) : float(-1);
    const water = smoothstep(0, .07, inside).toVar(), margin = smoothstep(-.4, 0, inside).toVar();
    const damp = smoothstep(-.2, .5, mx_noise_float(q.mul(14).add(2.3))).max(margin).toVar();
    const albedo = ground.mul(mix(float(.82), float(.55), damp)).mul(mix(float(1), float(.6), water));
    const glowing = mossGlow(glow, q, mossy.mul(away).mul(.6).mul(water.oneMinus()));
    // Heights in metres: the grains, and the pebbles proud, rounded (where
    // they are a pixel or more across: farther, they would only shimmer).
    const fine = smoothstep(.9, .45, positionWorld.sub(cameraPosition).length()).mul(away.oneMinus());
    const height = grain.mul(.05 * MM).add(pebbles.sqrt().mul(.45 * MM)).mul(fine);
    const n = worldNormal(bump(height, 1, normalViewGeometry)).toVar();
    // The water's face: level, but for the rings.
    const slope = vec2(0).toVar();
    If(water.greaterThan(0), () => {
      Loop({ start: 0, end: MOST_RIPPLES, type: 'int', name: 'ri' }, ({ ri: i }) => {
        const r = ripples.element(i), d = q.sub(r.xy), far = d.length().max(1e-5), front = far.sub(r.z.mul(.06));
        const train = exp(front.div(4 * MM).pow2().negate()).mul(exp(r.z.div(-.5))).mul(r.w);
        slope.addAssign(d.div(far).mul(train.mul(cos(front.mul(Math.PI * 2 / (3 * MM)))).mul(.22)));
      });
    });
    const surface = mix(n, vec3(slope.x.negate(), 1, slope.y.negate()).normalize(), water).normalize().toVar();
    const roughness = mix(mix(float(.62), float(.3), damp), float(.42), away.mul(margin.oneMinus())).mul(water.oneMinus()).add(water.mul(.035));
    return glow.mist(glow.surfaceLight(positionWorld, surface, toEye(), { albedo: albedo.toVar(), roughness: roughness.toVar(), f0: float(.02) }).add(glowing), positionWorld);
  })();
  return material;
}

// The silk's surface, close to (silkmap.js), as a texture that tiles: red,
// the baves' relief; green, how much silk there is.
export function createSilkTexture({ size, data }) {
  const map = new DataTexture(data, size, size, RGBAFormat);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter; map.minFilter = LinearMipmapLinearFilter; map.generateMipmaps = true; map.anisotropy = 8;
  map.name = 'Cocoon silk';
  map.needsUpdate = true;
  return map;
}

// The shells: each glowing with its lamp's light scattered out through the
// silk, more where it is thin and close to the lamp, less (and warmer, the
// silk taking more of the blue) where it is thick and towards the outline,
// where the light crosses it slantwise; the pupa inside throwing its shadow
// on the shell. And lit from outside by the others. Over it all the last
// layers of the silk itself, bave by bave (`silk`, silkmap.js): where more
// of it lies, less of the glow comes through; and its relief turns both the
// glow and the light from outside.
export function createShellMaterial(glow, cocoons, silk, geometry) {
  // What is smooth over a shell is worked out at its vertices, a third of a
  // millimetre apart, a pixel or two, in compute passes over them, once each
  // (drawn, the vertex shader runs again for a vertex shared by the
  // triangles round it, and the light from the other cocoons, done there,
  // was a third of the frame's time):
  //   bake   once, at the start (main.js): what the vertex sees of every
  //          other cocoon's light past the rest (glow.unblocked: a test
  //          against each cocoon, an arcsine and an arccosine in each),
  //          packed as the floss's is (glow.packSeen, silk.js); and the silk's
  //          unevenness there (below). (As they lay: they float by
  //          millimetres, timeline.js.)
  //   light  each frame (main.js): the light from the other cocoons, and the
  //          way it mostly comes from, as half floats, where it floats now.
  const count = geometry.attributes.position.count;
  const floats = (name, size) => storage(new StorageBufferAttribute(geometry.attributes[name].array, 1), 'float', count * size).toReadOnly();
  const P = floats('position', 3), N3 = floats('normal', 3), X = floats('local', 3), owner = floats('cocoon', 1);
  const vec3At = (B, i) => { const j = i.mul(3); return vec3(B.element(j), B.element(j.add(1)), B.element(j.add(2))); };
  const S = storage(new StorageBufferAttribute(new Uint32Array(count * 4), 4), 'uvec4', count);
  const lit = storage(new StorageBufferAttribute(new Uint32Array(count * 4), 4), 'uvec4', count);
  const seenAt = words => glow.unpackSeen(words.x, words.y);
  const bake = Fn(() => {
    If(instanceIndex.lessThan(uint(count)), () => {
      const p = vec3At(P, instanceIndex).toVar(), own = int(owner.element(instanceIndex).add(.5)).toVar();
      const words = glow.packSeen(k => glow.unblocked(p, k, own));
      // The silk's thickness, unevenly laid (about 1): blotches, and the
      // loops of the outer layers in clumps, a millimetre or more across.
      const q = vec3At(X, instanceIndex).mul(vec3(18, 10.5, 10.3)).add(float(own).mul(17)).toVar();
      const warp = vec3(mx_noise_float(q.mul(.45)), mx_noise_float(q.mul(.45).add(7)), mx_noise_float(q.mul(.45).add(13))).mul(1.6);
      const coarse = vec2(mx_noise_float(q.mul(1.1).add(warp)), mx_fractal_noise_float(q.mul(.32), 3));
      S.element(instanceIndex).assign(uvec4(words[0], words[1], packHalf2x16(coarse), uint(0)));
    });
  })().compute(count);
  const eye = uniform(new Vector3());
  // (Half the vertices lit afresh each frame, in turn, a block of 64 at a
  // time, as the floss's are, silk.js: the glows change over seconds, the
  // view slowly. All of them the first time.)
  const turn = uniform(2, 'uint');
  const shine = Fn(() => {
    If(instanceIndex.lessThan(uint(count)).and(instanceIndex.shiftRight(uint(6)).bitAnd(uint(1)).equal(turn).or(turn.equal(uint(2)))), () => {
      const own = int(owner.element(instanceIndex).add(.5)).toVar();
      const p = glow.posed(own, vec3At(P, instanceIndex)).toVar(), n = glow.turned(own, vec3At(N3, instanceIndex)).toVar();
      const outside = glow.surfaceLight(p, n, eye.sub(p).normalize(), { albedo: vec3(.78, .74, .64).mul(glow.silk.element(own).xyz), roughness: float(.88), f0: float(.02), skip: own, seen: seenAt(S.element(instanceIndex)) }).toVar();
      const from = glow.lightDirection(p, own).toVar();
      lit.element(instanceIndex).assign(uvec4(packHalf2x16(outside.xy), packHalf2x16(vec2(outside.z, from.x)), packHalf2x16(from.yz), uint(0)));
    });
  })().compute(count);
  const interiors = cocoons.map(interiorOf);
  const lamps = uniformArray(interiors.map(i => new Vector4(...i.light, 0)), 'vec4');
  const pupae = uniformArray(interiors.map(i => new Vector4(...i.pupa, i.pupaRadius)), 'vec4');
  const material = unlitMaterial('Cocoon shell');
  // Each shell where its cocoon floats now (glow.posed), its normal turned
  // with it; and its motion on screen, for the antialiasing (temporal.js),
  // from where it was the frame before (three's own takes the previous place
  // from the position attribute, where it lay).
  const viewProjection = uniform(new Matrix4()), previousViewProjection = uniform(new Matrix4());
  const vMotion = varyingProperty('vec2', 'vMotion'), vNormal = varyingProperty('vec3', 'vTurned');
  material.positionNode = Fn(() => {
    const k = attribute('cocoon', 'float').add(.5).toInt().toVar();
    const now = glow.posed(k, positionGeometry).toVar();
    vNormal.assign(glow.turned(k, normalGeometry));
    const a = viewProjection.mul(vec4(now, 1)), b = previousViewProjection.mul(vec4(glow.posed(k, positionGeometry, true), 1));
    vMotion.assign(a.xy.div(a.w).sub(b.xy.div(b.w)));
    return now;
  })();
  material.mrtNode = mrt({ velocity: vMotion });
  material.colorNode = Fn(() => {
    const k = attribute('cocoon', 'float').add(.5).toInt(), x = attribute('local', 'vec3');
    const L = glow.radiance.element(k).xyz, lamp = lamps.element(k).xyz, pupa = pupae.element(k);
    const v = toEye().toVar(), geometric = vNormal.normalize().toVar();
    // The silk, read three ways in space, where the shell lay (it goes with
    // it as it floats), each by how squarely the shell faced it.
    const w = normalGeometry.normalize().abs().pow(vec3(4)).toVar(), p = positionGeometry.div(TILE);
    const fibres = texture(silk, p.zy).mul(w.x).add(texture(silk, p.xz.add(.37)).mul(w.y)).add(texture(silk, p.xy.add(.71)).mul(w.z)).div(w.x.add(w.y).add(w.z)).toVar();
    // Its relief (metres): the baves, and the shell's own lumps, finer than
    // the mesh's wrinkles.
    const q = x.mul(vec3(18, 10.5, 10.3)).add(float(k).mul(17));
    const lumps = mx_noise_float(q.mul(.9)).mul(.6).add(mx_noise_float(q.mul(1.9)).mul(.5)).add(mx_noise_float(q.mul(4.1)).mul(.25));
    const height = fibres.r.sub(.5).mul(2 * UNIT).add(lumps.mul(.06 * MM));
    const n = worldNormal(bump(height, 1, cameraViewMatrix.mul(vec4(geometric, 0)).xyz.normalize())).toVar(), mu = n.dot(v).clamp(0, 1);
    // The silk's thickness, unevenly laid (about 1): blotches, the loops of
    // the outer layers in clumps (from the bake), and the baves over them.
    const coarse = varying(unpackHalf2x16(S.element(vertexIndex).z));
    const loops = abs(coarse.x).oneMinus().pow(7), blotch = coarse.y;
    const thick = float(1).add(blotch.mul(.5)).add(loops.mul(.5)).add(fibres.g.sub(.5).mul(.9));
    const kappa = vec3(.7, .95, 1.5);
    const through = exp(kappa.mul(thick.sub(1)).mul(-1.1));
    const limb = mix(float(.22), float(1), mu.pow(.7)).mul(exp(kappa.mul(-.2).mul(mu.max(.12).reciprocal().sub(1))));
    // Nearer the lamp, brighter.
    const toLamp = x.sub(lamp), near = toLamp.dot(toLamp).add(.6).reciprocal().mul(1.25);
    // The pupa's shadow: where the line from the lamp passes through it
    // (softened: the light inside is scattered about as well).
    const along = toLamp.normalize(), reach = toLamp.length();
    const closest = lamp.add(along.mul(pupa.xyz.sub(lamp).dot(along).clamp(0, reach)));
    const shade = smoothstep(pupa.w, pupa.w.mul(.45), closest.sub(pupa.xyz).length()).mul(.62).oneMinus();
    const emitted = L.mul(through).mul(limb).mul(near).mul(shade).mul(2.3);
    // The light from the others (from `light`), with the way it mostly comes
    // from; the silk's relief turns it here (a wrapped cosine's ratio), its
    // hollows see less of it, and where more silk lies more of it comes back.
    const shone = varying(Fn(() => { const w = lit.element(vertexIndex).toVar(); return vec4(unpackHalf2x16(w.x), unpackHalf2x16(w.y)); })());
    const fromYZ = varying(unpackHalf2x16(lit.element(vertexIndex).z));
    const outside = shone.xyz, from = vec3(shone.w, fromYZ).normalize();
    const turned = n.dot(from).mul(.5).add(.5).div(geometric.dot(from).mul(.5).add(.5).max(.05)).clamp(.4, 1.7);
    const hollows = fibres.r.smoothstep(.3, .65).mul(.4).add(.72);
    const silkier = fibres.g.mul(.6).add(.7).mul(blotch.mul(.25).add(1)).mul(loops.mul(.2).add(.92));
    return emitted.add(outside.mul(turned).mul(hollows).mul(silkier));
  })();
  material.bake = bake;
  material.statics = [P, N3, X, owner, S, lit].map(s => s.value);
  let first = true;
  const matrix = new Matrix4();
  material.light = (renderer, camera) => {
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    previousViewProjection.value.copy(first ? matrix : viewProjection.value);
    viewProjection.value.copy(matrix);
    eye.value.copy(camera.position);
    turn.value = first ? 2 : turn.value === 0 ? 1 : 0;
    first = false;
    renderer.compute(shine);
  };
  return material;
}

// The trees' bark (forest.js), an old mulberry's: its ridges grey-brown,
// pale grey where weathered, in broad patches, darker down their rounded
// edges; crusts of pale lichen on them here and there, with sharp edges; the
// orange of the inner bark down the fissures between them (their relief is
// in the mesh), darker the deeper, as the fissure's walls hide more of the
// light from its bottom (no light here casts shadows: lit as brightly as
// the ridges, as at first, the fissures were stripes); wet from the rain,
// darker for it and glossy, the more so where water runs down it in
// streaks, and low on it; a film of green algae low on the damper side, and
// moss on the feet and over the roots, more on that side and up the
// fissures. (All one grey-brown, darkening into the fissures, as at first,
// the trunks looked like grey cloth.)
export function createBarkMaterial(glow) {
  const material = unlitMaterial('Bark');
  material.colorNode = Fn(() => {
    const b = attribute('bark', 'vec3'), groove = attribute('groove', 'float'), mossy = attribute('moss', 'float');
    const tone = mx_fractal_noise_float(vec3(b.x.mul(9), b.y.mul(3), b.z.mul(9)), 2).mul(.5).add(.5);
    const weathered = smoothstep(.35, .75, mx_fractal_noise_float(vec3(b.x.mul(2.2), b.y.mul(.9), b.z.mul(2.2)), 2).mul(.5).add(.5));
    const ridge = mix(mix(vec3(.17, .145, .12), vec3(.27, .235, .195), tone), mix(vec3(.3, .29, .27), vec3(.42, .41, .38), tone), weathered);
    const edge = mix(ridge, vec3(.15, .11, .08), smoothstep(.15, .4, groove)), inner = vec3(.36, .16, .055);
    const lichen = smoothstep(.62, .66, mx_fractal_noise_float(vec3(b.x.mul(13), b.y.mul(7), b.z.mul(13)), 3).mul(.5).add(.5)).mul(smoothstep(.3, .1, groove));
    const algae = mossy.mul(1.6).min(1).mul(smoothstep(.35, .7, mx_fractal_noise_float(vec3(b.x.mul(3), b.y.mul(1.5), b.z.mul(3)), 2).mul(.5).add(.5)));
    const moss = smoothstep(.45, .7, mossy.mul(.75).add(groove.mul(.25)).add(mx_noise_float(vec3(b.x.mul(16), b.y.mul(16), b.z.mul(16))).mul(.3)));
    const hidden = groove.pow(2).mul(.8).oneMinus();
    const bare = mix(mix(edge, inner, smoothstep(.45, .8, groove)), vec3(.5, .52, .44), lichen.mul(.85));
    // Where the water runs: streaks down it, and its foot.
    const runs = smoothstep(.58, .82, mx_noise_float(vec3(b.x.mul(70), b.y.mul(3.5), b.z.mul(70))).mul(.5).add(.5)).max(smoothstep(.35, 0, b.y).mul(.6)).toVar();
    const albedo = mix(mix(bare, vec3(.13, .17, .08), algae.mul(.6)), vec3(.035, .07, .022), moss).mul(hidden).mul(.85).mul(runs.mul(-.3).add(.85));
    const roughness = mix(mix(float(.5), float(.16), runs), float(.65), moss);
    // (The plates' fine cracks and scales, a few millimetres, as a bump;
    // only where they are a pixel or more across.)
    const fine = smoothstep(2.5, 1, positionWorld.sub(cameraPosition).length());
    const scales = mx_noise_float(vec3(b.x.mul(260), b.y.mul(90), b.z.mul(260))).abs().oneMinus().pow(3);
    const n = worldNormal(bump(scales.mul(1.5 * MM).mul(fine).mul(groove.oneMinus()), 1, normalViewGeometry)).toVar();
    // The moss glowing (glow.js), as on the floor.
    const glowing = mossGlow(glow, positionWorld.xz.add(positionWorld.y), moss.mul(.7));
    return glow.mist(glow.surfaceLight(positionWorld, n, toEye(), { albedo: albedo.toVar(), roughness: roughness.toVar(), f0: float(.03), seen: () => float(1) }).add(glowing), positionWorld);
  })();
  return material;
}
