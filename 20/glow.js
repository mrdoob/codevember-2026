import { LOOP } from './timeline.js';
import { silkOf } from './cocoons.js';
import { DataTexture, DataUtils, HalfFloatType, LinearFilter, ClampToEdgeWrapping, RedFormat, StorageTexture, Vector3, Vector4 } from 'three/webgpu';
import { Fn, If, Loop, acos, asin, atan, cameraPosition, cross, positionWorldDirection, cos, exp, exp2, float, fract, instanceIndex, int, max, min, mix, mx_noise_float, reflect, sin, screenCoordinate, select, smoothstep, sqrt, texture, textureStore, uint, uniform, uniformArray, uvec2, vec2, vec3, vec4 } from 'three/tsl';

// The light of the cocoons. Each glows from inside (a warm lamp in it, its
// light scattered through the silk): to whatever is round it, it is a
// glowing body the shape of the cocoon, a capsule light along its length
// (cocoons.js: as long, as wide, as bright all round as a sphere of the same
// volume), of radiance L (cd/m²) set each frame (timeline.js), turning as the
// cocoon does. What it lights (`capsule`):
//   E = L · (F(θ, σ) · (1 − sin β) + Λ · n)
// with F a sphere's form factor times π, the sphere of its ends' radius at
// the nearest point of its straight middle, as seen at angle θ from the
// surface's normal n, σ its angular radius (Frostbite's
// illuminanceSphereOrDisk, Lagarde and de Rousiers 2014: π sin²σ cos θ when
// wholly above the horizon, less as it sinks under it), standing for its
// ends, as much of it as it is seen end on (β, from its axis); and Λ the
// light of its length, a line as wide as it is round, as a vector (towards
// its axis, r [l/(ρ²+l²) + atan(l/ρ)/ρ], and along it, −r ρ [1/(ρ²+l²)],
// each from one end to the other, l along it from the point nearest p, ρ
// from p to it), as long as its straight middle and the ends' share seen
// from the side (π r/4 more either way): so that far off it shows π r² +
// 4 r e from the side and π r² end on, as the capsule does, and close by its
// side as much as a cylinder's π L r/ρ. (Against the light summed over a
// capsule's surface, within a tenth nearly everywhere round it, a fifth at
// most; the sphere, as at first, was two thirds too bright off its ends.)
// Less what is in the way:
//   the other cocoons, each a disc over the light's disc as seen from there
//          (the share of it covered, by how far apart their middles are,
//          smoothed over their angular radii);
//   leaves  their height over the ground (plants.js), drawn into a texture
//          once, marched through from the point to the light: each step a
//          soft test, its width the light's own across at that distance, so
//          that a leaf's edge throws a shadow sharp near it and soft away
//          from it, as a broad light's does.
// Nothing moves but the light's strength, so both are worked out once, at the
// start (`bake`), over the ground and the leaves on it (the top of the height
// field, seen from above): for each cocoon, how much of it each point sees,
// eight bits in a texture, half a millimetre a texel; the leaves and the soil
// read that. The cocoons' own shells are lit by each other worked out as
// they are drawn.
// The rest of the night: a faint light from all round (NIGHT, the sky's and
// the glow's own thrown back by what is out of view; much more than a real
// night's, as a long exposure would show it; bluer than the camera's
// balance, as the sky's is, so the soil far from the glows is grey, not
// brown), and the cocoons' light thrown back off the soil and leaves near
// them. (Their light softened, carried on to the trees and the plants round
// them as though it fell off over a couple of metres, washed the whole
// clearing warm: the cocoons glow alone in the dark.)
// And the mist: the still, humid night that brings the dew cools the air
// over the ground until some of its water condenses in it too (radiation
// fog), a mist of droplets a few micrometres across: it dims whatever is
// behind it by exp(−MIST d) over d metres. MIST, 0.14 a metre: thin at the
// cocoons (3% at 20 cm), a trunk 10 m off a quarter as dark as it is, 15 m
// off an eighth, sinking into the haze. (At 0.2, as at first, a tenth at
// 10 m, a twentieth at 15: past 9 m the wood was lost.)
// It scatters light too: out among the trees, the moonlight that comes down
// through the canopy's gaps, scattered towards the eye by the mist, a dim
// blue-green haze (HAZE cd/m² at the brightest, settings.js, Distant haze),
// brightest low over the floor, and more so two ways round (where the
// canopy is open; half as bright the other ways, so that the wood shows all
// round: a quarter, as at first, and it was lost there), so that trunk behind trunk stands paler against it, and
// paler, as far as it goes: the depth of the wood. Not in the clearing,
// whose air the leaves keep warmer, clear for half a metre (HAZE_CLEAR):
// lit by the night's light and everywhere, as at first, it stood as a wall
// of blue behind the trees, and grey over the pile.
export const HAZE = 100, HAZE_CLEAR = .5, HAZE_TINT = [.3, .86, .74];
export const GLOW_COLOR = [1, .96, .88], MOST_COCOONS = 16;
export const NIGHT = [17, 20, 26], MIST = .14;
// The moss's glow, as day 16's: its growing tips alight, lime to mint, as
// the luminous fungi that live in moss and rotting wood glow (their light's
// peak at 520 to 530 nm), MOSS_GLOW cd/m² at the brightest (settings.js,
// Moss glow): a tenth of a lit cocoon's shell, three times an ember's. (A
// fungus's own glow is far fainter: a photograph shows it only over half a
// minute; drawn so, it is as a long exposure would show it beside the
// cocoons.)
export const MOSS_GLOW = 120;
// The bonnets' glow (herbs.js), as Mycena chlorophos's: the whole cap and
// its gills, pale green (530 nm), FUNGUS_GLOW cd/m² at the brightest
// (settings.js, Mushroom glow), half a lit cocoon's, so that each small cap
// is a point of light. (At 260, its gills alone, it did not show.) Each
// pulses (`fungusPulse`): it swells and fades, BEATS times a loop (every 4
// s), from a tenth of that to its full light and back, its rhythm drifting a
// little faster and slower; each tuft in its own time, a cap in it a little
// after the next, so that the swell runs through the tuft. (Wandering with
// the moss's glow, as at first, it hardly changed.)
export const FUNGUS_GLOW = 650;
const BEATS = 30;
// Where it glows wanders: patches of it, 4 to 8 cm across, brighten and
// fade over a few seconds, here, then there (`mossPulse`), from a fifth of
// MOSS_GLOW to twice it; two noises in space and the loop's time, the time
// going round a circle in each (of radius PULSE_TURN), so that it comes back
// exactly a loop later.
const PULSE_SIZE = .055, PULSE_TURN = 2.6;
// Seen from FAR metres from the middle of the pile and more, the cocoons
// light what is there as one light would (`group`, set each frame, main.js):
// their light all in one sphere at their middle (weighted by how bright each
// is), as wide as they are spread about it, and as much of it seen from there
// as of each, weighted so; what each lights is worked out alone nearer in, and
// on water at any distance (smooth, it mirrors each), the two blended over
// FAR_BLEND. (Twelve lights to one over the floor and the trunks behind the
// pile, the half of the picture farthest from them; out there, a few percent
// off, and under the lens's blur.) The undergrowth is lit so at any distance
// (`asOne`), all but its sporophytes: it starts beyond the leaves, 4 cm and
// more from the cocoons, and lit by each it looked no different, but for
// bright rims, lit so, on the setae and capsules nearest them.
const FAR = .24, FAR_BLEND = .06;

export function createGlow(cocoons, field) {
  const N = cocoons.length;
  const spheres = uniformArray(cocoons.map(c => new Vector4(c.centre[0], c.centre[1], c.centre[2], c.radius)), 'vec4');
  // Where each floats (timeline.poseAt; set each frame, `pose`): four
  // each, its turn about its middle now (a quaternion), its move now (m),
  // and the two the frame before. The lights go with them; what was worked
  // out once at the start (what each point sees of each, the bakes) is as
  // they lay.
  const poses = uniformArray(cocoons.flatMap(() => [new Vector4(0, 0, 0, 1), new Vector4(), new Vector4(0, 0, 0, 1), new Vector4()]), 'vec4');
  const pivots = uniformArray(cocoons.map(c => new Vector4(c.centre[0], c.centre[1], c.centre[2], 0)), 'vec4');
  const rotate = (q, v) => v.add(cross(q.xyz, cross(q.xyz, v).add(v.mul(q.w))).mul(2));
  // Each as a light (cocoons.js): its straight middle's half (the way along
  // its length, metres, as it is turned now: `pose`) and its ends' radius.
  const along = cocoons.map(c => [c.R[0] * c.capsule.straight, c.R[1] * c.capsule.straight, c.R[2] * c.capsule.straight]);
  const axes = uniformArray(cocoons.map((c, i) => new Vector4(...along[i], c.capsule.round)), 'vec4');
  // Capsule k's light at p (the top of this file): the nearest point of its
  // straight middle (`centre`, of the sphere of its ends, `radius`), how
  // much of that sphere counts (`ends`, 1 − sin β), and its length's, on a
  // surface facing n (`line(n)`, Λ · n) and at most (`facing`, |Λ|).
  // (The arctangents' difference as one, so that it holds as ρ goes to
  // nothing, off its ends.)
  // (Only where it is, for what needs only that: the shadows.)
  const nearest = (k, p) => {
    const s = spheres.element(k), e = axes.element(k), t = p.sub(s.xyz).dot(e.xyz).div(e.xyz.dot(e.xyz).max(1e-14)).clamp(-1, 1);
    return vec4(s.xyz.add(e.xyz.mul(t)), e.w);
  };
  const capsule = (k, p) => {
    const s = spheres.element(k), e = axes.element(k), half = sqrt(e.xyz.dot(e.xyz).max(1e-14)).toVar(), way = e.xyz.div(half).toVar();
    const rel = p.sub(s.xyz).toVar(), foot = rel.dot(way).toVar();
    const centre = s.xyz.add(way.mul(foot.clamp(half.negate(), half))).toVar();
    const across = way.mul(foot).sub(rel).toVar(), off = across.length().toVar(), rho = off.max(1e-6).toVar(), r2 = rho.mul(rho);
    const sinB = off.div(p.sub(centre).length().max(1e-9)).min(1);
    const reach = half.add(e.w.mul(Math.PI / 4)), l2 = reach.sub(foot).toVar(), l1 = reach.negate().sub(foot).toVar();
    const D2 = r2.add(l2.mul(l2)), D1 = r2.add(l1.mul(l1));
    const P = l2.div(D2).sub(l1.div(D1)).add(atan(rho.mul(l2.sub(l1)), r2.add(l1.mul(l2))).div(rho));
    const Q = D2.reciprocal().sub(D1.reciprocal());
    const vector = across.div(off.max(1e-9)).mul(e.w.mul(P)).sub(way.mul(e.w.mul(rho).mul(Q))).toVar();
    return { centre, radius: e.w, ends: sinB.oneMinus(), line: n => vector.dot(n).max(0), facing: vector.length(), start: s.xyz.sub(e.xyz), length: e.xyz.mul(2), half };
  };
  // A point p of cocoon k as it lay, where it is now (`then`: the frame
  // before); a way (a normal) of it, as it is turned.
  const slot = (k, then) => int(k).mul(4).add(then ? 2 : 0);
  const posed = (k, p, then = false) => { const c = pivots.element(k).xyz; return rotate(poses.element(slot(k, then)), p.sub(c)).add(c).add(poses.element(slot(k, then).add(1)).xyz); };
  const turned = (k, v, then = false) => rotate(poses.element(slot(k, then)), v);
  // Where a point held by them (the floss, silk.js; its beads, drops.js) is
  // now, from where it lay, p, and its word (floss.holdCode): with cocoon a,
  // or b, or the ground (where it lay), or between, `s` of the way from a's
  // place for it to b's.
  const held = (code, p, then = false) => {
    const s = float(code.shiftRight(uint(9)).bitAnd(uint(255))).div(255);
    const to = select(code.shiftRight(uint(8)).bitAnd(uint(1)).equal(uint(1)), p, posed(code.shiftRight(uint(4)).bitAnd(uint(15)), p, then));
    return mix(posed(code.bitAnd(uint(15)), p, then), to, s);
  };
  const rest = cocoons.map(c => c.centre);
  const radiance = uniformArray(cocoons.map(() => new Vector4()), 'vec4');
  // Each one's silk, its tint (cocoons.SILK): its shell's and its floss's.
  const silk = uniformArray(cocoons.map(c => new Vector4(...silkOf(c.spec), 0)), 'vec4');
  // The night's radiance from all round (cd/m²); and how much of the cocoons'
  // light comes back off what is round them.
  const sky = uniform(new Vector3(...NIGHT)), bounce = uniform(.035);
  // (A cocoon's sheen is left out while it is an ember, under `sheenFrom` of
  // its full light: a thirtieth as bright as when lit, it does not show, and
  // most of them are embers at any time; the same for every pixel, so
  // skipping it costs nothing.)
  const sheenFrom = uniform(.06);
  const middle = new Vector3();
  for (const c of cocoons) middle.add(new Vector3(...c.centre).divideScalar(N));
  const far = uniform(FAR), group = uniform(new Vector4()), groupRadiance = uniform(new Vector3()), shares = uniformArray(cocoons.map(() => 0), 'float');

  const frame = uniform(0);
  // The moss's glow (cd/m²), and its colour at a place on the floor (or the
  // bark: x, z, and its height), patch by patch.
  const moss = uniform(MOSS_GLOW), fungus = uniform(FUNGUS_GLOW), time = uniform(0), haze = uniform(HAZE);
  // (Lime to mint, by `tintAmount` 0 to 1.)
  const tintAmount = q => smoothstep(-.35, .45, mx_noise_float(q.mul(9).add(4.2))), tintOf = f => mix(vec3(.5, 1, .14), vec3(.22, 1, .5), f);
  const mossTint = q => tintOf(tintAmount(q));
  // How brightly the moss at q glows now, of MOSS_GLOW (a fifth to twice).
  const mossPulse = q => {
    const turn = time.mul(Math.PI * 2 / LOOP), at = q.div(PULSE_SIZE);
    const n = mx_noise_float(vec3(at, cos(turn).mul(PULSE_TURN))).add(mx_noise_float(vec3(at.add(vec2(5.2, 1.3)), sin(turn).mul(PULSE_TURN))));
    return smoothstep(0, .6, n.mul(.75)).pow(1.5).mul(2).add(.18);
  };
  // How brightly a bonnet standing at q (its foot) glows now, of FUNGUS_GLOW.
  // (Its time: a noise 2 cm across, the same for a tuft but for a little
  // more for each cap, its own.)
  const fungusPulse = q => {
    const f = time.div(LOOP), own = fract(sin(q.dot(vec3(127.1, 311.7, 74.7))).mul(43758.5453));
    const phase = mx_noise_float(q.mul(45)).mul(6).add(own.mul(.9)).toVar();
    const beat = sin(f.mul(Math.PI * 2 * BEATS).add(phase).add(sin(f.mul(Math.PI * 6).add(phase.mul(1.7))).mul(1.6)));
    return beat.mul(.5).add(.5).pow(2).mul(1.5).add(.12);
  };

  // The height field as a texture (millimetres, half floats).
  const halves = new Uint16Array(field.data.length);
  let top = 0;
  for (let i = 0; i < field.data.length; i++) { halves[i] = DataUtils.toHalfFloat(field.data[i] * 1000); top = Math.max(top, field.data[i]); }
  const heights = new DataTexture(halves, field.size, field.size, RedFormat, HalfFloatType);
  heights.name = 'Leaf heights';
  heights.magFilter = heights.minFilter = LinearFilter; heights.wrapS = heights.wrapT = ClampToEdgeWrapping; heights.generateMipmaps = false;
  heights.needsUpdate = true;
  const TOP = top + .0005, origin = -field.extent / 2, span = field.extent;
  const heightAt = xz => texture(heights, xz.sub(origin).div(span)).level(0).r.mul(.001);

  // A number in [0, 1) for each pixel, changing every frame (interleaved
  // gradient noise): the antialiasing averages what is sampled with it.
  const jitter = () => fract(float(52.9829189).mul(fract(screenCoordinate.xy.add(frame.mul(5.588238)).dot(vec2(.06711056, .00583715)))));

  // (The costlier partial case worked out only where the horizon cuts the
  // light.)
  const sphereForm = (cosTheta, sin2) => {
    const form = sin2.mul(Math.PI).mul(cosTheta.max(0)).toVar();
    If(cosTheta.mul(cosTheta).lessThanEqual(sin2), () => {
      const sinTheta = sqrt(cosTheta.mul(cosTheta).oneMinus().max(1e-6));
      const x = sqrt(sin2.reciprocal().sub(1).max(0));
      const y = x.negate().mul(cosTheta.div(sinTheta)).clamp(-1, 1);
      const s = sinTheta.mul(sqrt(y.mul(y).oneMinus().max(0)));
      form.assign(cosTheta.mul(acos(y)).sub(x.mul(s)).mul(sin2).add(atan(s.div(x.max(1e-5)))).max(0));
    });
    return form;
  };

  // How much of light k is seen from p past the other cocoons (not `skip`).
  const unblocked = (p, k, skip) => {
    const light = nearest(k, p).toVar(), toLight = light.xyz.sub(p), far = toLight.length(), u = toLight.div(far);
    const a = asin(light.w.div(far).min(1));
    const seen = float(1).toVar();
    // (Each loop its own variable: nested, they would all be `i`.)
    Loop({ start: 0, end: N, type: 'int', name: 'oi' }, ({ oi: i }) => {
      const s = spheres.element(i), to = s.xyz.sub(p), near = to.length();
      // (The occluder a little smaller than its light: an ellipsoid, not a ball.)
      const b = asin(s.w.mul(.9).div(near).min(1));
      const apart = acos(to.div(near).dot(u).clamp(-1, 1));
      const covered = smoothstep(a.add(b), a.sub(b).abs(), apart).mul(b.mul(b).div(a.mul(a).max(1e-6)).min(1));
      const counts = select(i.equal(k).or(i.equal(skip)), float(0), select(near.lessThan(far), float(1), float(0)));
      seen.mulAssign(covered.mul(counts).oneMinus());
    });
    return seen;
  };

  // The way the light comes from at p: towards each light (but `skip`), by
  // how bright it looks from there. For shading what is finer than where the
  // light itself is worked out (the shells' silk, materials.js).
  const lightDirection = (p, skip) => {
    const sum = vec3(0, 1e-6, 0).toVar();
    Loop({ start: 0, end: N, type: 'int', name: 'di' }, ({ di: i }) => {
      const light = nearest(i, p).toVar(), toLight = light.xyz.sub(p), d2 = toLight.dot(toLight);
      const weight = radiance.element(i).xyz.dot(vec3(.2126, .7152, .0722)).mul(light.w.mul(light.w).div(d2)).mul(select(i.equal(skip), float(0), float(1)));
      sum.addAssign(toLight.div(sqrt(d2)).mul(weight));
    });
    return sum.normalize();
  };

  // How much of light k reaches p past the leaves: `steps` along the way,
  // spaced closer near p (where the shadow is sharpest).
  const pastLeaves = (p, k, noise = float(.5), STEPS = 12) => {
    const light = nearest(k, p).toVar(), toLight = light.xyz.sub(p), far = toLight.length();
    const end = float(TOP).sub(p.y).div(toLight.y.max(1e-4)).clamp(0, 1), start = float(.5e-3).div(far);
    const seen = float(1).toVar();
    Loop({ start: 0, end: STEPS, type: 'int', name: 'si' }, ({ si: i }) => {
      const f = float(i).add(noise).div(STEPS), t = mix(start, end.max(start), f.mul(f));
      const q = p.add(toLight.mul(t)), width = light.w.mul(t).add(.12e-3);
      seen.assign(min(seen, smoothstep(width.negate(), width, q.y.sub(heightAt(q.xz)).add(.1e-3))));
    });
    return seen;
  };

  // How much of each cocoon's light a point sees (0 to 1), packed into two
  // 32-bit words, for what keeps it point by point (the shells, the floss,
  // the moss): as many bits for each as two words hold for them all, eight
  // at most (five for twelve cocoons, 31 steps: enough for light that
  // only dims a thread or a tuft; the buffers no larger than for eight).
  if (N > MOST_COCOONS) throw new Error(`glow.js packs the light of up to ${MOST_COCOONS} cocoons`);
  const PER_WORD = Math.ceil(N / 2), BITS = Math.min(8, Math.floor(32 / PER_WORD)), FULL = (1 << BITS) - 1;
  // (`valueOf(k)`, for each cocoon k in a loop: written out once in the
  // shader, not once for each, as at first, which made the startup's shaders
  // long, and the browser's memory as it compiled them large.)
  const packSeen = valueOf => {
    const w0 = uint(0).toVar(), w1 = uint(0).toVar();
    Loop({ start: 0, end: N, type: 'int', name: 'pk' }, ({ pk: k }) => {
      const q = uint(valueOf(k).clamp(0, 1).mul(FULL).add(.5)).toVar();
      const second = k.greaterThanEqual(int(PER_WORD)), shift = uint(select(second, k.sub(int(PER_WORD)), k)).mul(uint(BITS));
      If(second, () => { w1.assign(w1.bitOr(q.shiftLeft(shift))); }).Else(() => { w0.assign(w0.bitOr(q.shiftLeft(shift))); });
    });
    return [w0, w1];
  };
  const unpackSeen = (w0, w1) => i => {
    const second = i.greaterThanEqual(int(PER_WORD)), slot = select(second, i.sub(int(PER_WORD)), i);
    return float(select(second, w1, w0).shiftRight(uint(slot).mul(uint(BITS))).bitAnd(uint(FULL))).div(FULL);
  };

  // The bake: BAKE² texels over BAKE_EXTENT metres about the middle, in bands
  // of rows (each its own short job on the GPU, shorter the more cocoons),
  // the cocoons' visibility four to a texture.
  const BAKE = 1280, BAKE_EXTENT = .6, BAND = N > 8 ? 64 : 128, bakeOrigin = -BAKE_EXTENT / 2, MAPS = Math.ceil(N / 4);
  const seenMaps = Array.from({ length: MAPS }, (_, i) => {
    const map = new StorageTexture(BAKE, BAKE);
    map.name = `Cocoon light seen ${i}`;
    map.magFilter = map.minFilter = LinearFilter; map.generateMipmaps = false; map.wrapS = map.wrapT = ClampToEdgeWrapping;
    return map;
  });
  const bandStart = uniform(0, 'uint');
  const bakeBand = Fn(() => {
    const x = instanceIndex.mod(uint(BAKE)), y = instanceIndex.div(uint(BAKE)).add(bandStart);
    If(y.lessThan(uint(BAKE)), () => {
      const xz = vec2(float(x), float(y)).add(.5).div(BAKE).mul(BAKE_EXTENT).add(bakeOrigin);
      const p = vec3(xz.x, heightAt(xz), xz.y).toVar();
      const values = seenMaps.map(() => vec4(1).toVar());
      Loop({ start: 0, end: N, type: 'int', name: 'bk' }, ({ bk: k }) => {
        const v = unblocked(p, k, int(-1)).mul(pastLeaves(p, k, float(.5), 28)).toVar();
        let chain = If(k.lessThan(int(4)), () => { values[0].element(k).assign(v); });
        for (let m = 1; m < MAPS; m++) chain = chain.ElseIf(k.lessThan(int(m * 4 + 4)), () => { values[m].element(k.sub(int(m * 4))).assign(v); });
      });
      seenMaps.forEach((map, m) => textureStore(map, uvec2(x, y), values[m]).toWriteOnly());
    });
  })().compute(BAKE * BAND);
  // (Once: then let go of, as the other startup passes are, main.js.)
  function bake(renderer) {
    for (let row = 0; row < BAKE; row += BAND) { bandStart.value = row; renderer.compute(bakeBand); }
    bakeBand.dispose();
  }
  // What the bake says of p, for each light: a read of each texture, outside
  // the loop.
  function bakedSeen(p) {
    const at = p.xz.sub(bakeOrigin).div(BAKE_EXTENT).toVar();
    const maps = seenMaps.map(map => texture(map, at).level(0).toVar());
    // (Past its edge, 30 cm out, all of every light: little reaches there.)
    const off = at.sub(.5).abs(), outside = smoothstep(.46, .5, max(off.x, off.y)).toVar();
    return i => {
      let v = maps[MAPS - 1].element(i.bitAnd(int(3)));
      for (let m = MAPS - 2; m >= 0; m--) v = select(i.lessThan(int((m + 1) * 4)), maps[m].element(i.bitAnd(int(3))), v);
      return mix(v, float(1), outside);
    };
  }

  // Light off a surface at p (world), facing n, seen along v (towards the
  // eye): diffuse of `albedo`, and a sheen (GGX, of `roughness`, `f0`) off
  // the representative point of each light (Karis 2013). `skip`: the cocoon
  // the surface belongs to (its own light is not counted); `baked`: read
  // what each light is seen from the bake (the ground and the leaves), else
  // work out what the other cocoons hide of it; `seen(i)`: or as given;
  // `specular`: whether to add the sheen. A thin leaf (`transmit`, its
  // transmittance) also lets through, diffusely, the light falling on its
  // other face; and `occlusion` dims what comes from all round (the night's
  // and the glows' thrown back), inside a turf of moss. `asOne`: how much
  // the cocoons are one light there (0 to 1), in place of how far it is.
  function surfaceLight(p, n, v, { albedo, roughness = float(.8), f0 = float(.03), skip = int(-1), baked = true, seen = null, specular: sheen = true, transmit = null, occlusion = null, asOne = null }) {
    const diffuse = vec3(0).toVar(), specular = vec3(0).toVar(), around = vec3(0).toVar(), through = vec3(0).toVar();
    const a = roughness.mul(roughness).max(.03).toVar(), a2 = a.mul(a).toVar();
    const r = reflect(v.negate(), n).toVar(), nv = n.dot(v).max(1e-4).toVar();
    const seenOf = seen ?? (baked ? bakedSeen(p) : i => unblocked(p, i, skip));
    // One light (a sphere at `centre`, of `radius`, radiance L; or a
    // capsule's, `capsule`: that sphere, as much of it counted as its
    // `ends`, and its length's light), seen `seen` of it, its share `w` of
    // the whole.
    const lightBy = (centre, radius, L, seen, w, capsule = null) => {
      const toLight = centre.sub(p), d2 = toLight.dot(toLight), d = sqrt(d2), l = toLight.div(d);
      const sin2 = radius.mul(radius).div(d2).min(1), nl = n.dot(l);
      const ends = capsule ? capsule.ends : float(1), line = m => capsule ? capsule.line(m) : float(0);
      diffuse.addAssign(L.mul(sphereForm(nl, sin2).mul(ends).add(line(n))).mul(seen).mul(w));
      if (transmit) through.addAssign(L.mul(sphereForm(nl.negate(), sin2).mul(ends).add(line(n.negate()))).mul(seen).mul(w));
      const facing = sin2.mul(Math.PI).mul(ends).add(capsule ? capsule.facing : float(0));
      around.addAssign(L.mul(facing).mul(w));
      return { toLight, d, facing };
    };
    // Its sheen: off the representative point (the point of a capsule's
    // straight middle nearest the reflected ray, `capsule`, then the
    // sphere's round it), the lobe widened by the light's size, its width
    // and, for a capsule, its length (Karis 2013).
    const sheenBy = ({ toLight: nearest, d: near, facing }, radius, L, seen, w, capsule = null) => {
      let toLight = nearest, d = near, lineNorm = float(1);
      if (capsule) {
        const L0 = capsule.start.sub(p), Ld = capsule.length, rL = r.dot(Ld);
        const t = r.dot(L0).mul(rL).sub(L0.dot(Ld)).div(Ld.dot(Ld).sub(rL.mul(rL)).max(1e-12)).clamp(0, 1);
        toLight = L0.add(Ld.mul(t)).toVar(); d = toLight.length().toVar();
        lineNorm = a.div(a.add(capsule.half.div(d)).min(1));
      }
      const toRay = r.mul(toLight.dot(r)).sub(toLight);
      const closest = toLight.add(toRay.mul(radius.div(toRay.length().max(1e-6)).min(1))), ls = closest.normalize();
      const h = ls.add(v).normalize(), nh = n.dot(h).max(0), nl = n.dot(ls).max(0), vh = v.dot(h).max(0);
      const widened = a.add(radius.div(d.mul(2))).min(1), norm = a.div(widened).pow2().mul(lineNorm);
      const D = a2.div(nh.mul(nh).mul(a2.sub(1)).add(1).pow2().mul(Math.PI));
      const G = float(.5).div(nl.mul(sqrt(nv.mul(nv).mul(a2.oneMinus()).add(a2))).add(nv.mul(sqrt(nl.mul(nl).mul(a2.oneMinus()).add(a2)))).max(1e-5));
      const F = f0.add(f0.oneMinus().mul(vh.oneMinus().pow(5)));
      specular.addAssign(L.mul(facing).mul(nl).mul(D.mul(G).mul(F).mul(norm)).mul(seen).mul(w));
    };
    // How far it is from the pile (FAR): the lights one by one, or as one.
    const whole = (asOne ?? smoothstep(far, far.add(FAR_BLEND), p.sub(vec3(middle.x, middle.y, middle.z)).length())).mul(smoothstep(.1, .16, roughness)).toVar();
    If(whole.lessThan(1), () => {
      const each = whole.oneMinus();
      Loop({ start: 0, end: N, type: 'int', name: 'li' }, ({ li: i }) => {
        const light = capsule(i, p), L = radiance.element(i).xyz, seen = seenOf(i).toVar();
        const w = select(i.equal(skip), float(0), each);
        const at = lightBy(light.centre, light.radius, L, seen, w, light);
        if (sheen) If(radiance.element(i).w.greaterThanEqual(sheenFrom), () => { sheenBy(at, light.radius, L, seen, w, light); });
      });
    });
    If(whole.greaterThan(0), () => {
      const seen = float(0).toVar();
      Loop({ start: 0, end: N, type: 'int', name: 'gi' }, ({ gi: i }) => { seen.addAssign(shares.element(i).mul(seenOf(i))); });
      const at = lightBy(group.xyz, group.w, groupRadiance, seen, whole);
      if (sheen) sheenBy(at, group.w, groupRadiance, seen, whole);
    });
    let indirect = around.mul(bounce).add(sky.mul(Math.PI).mul(n.y.mul(.5).add(.5)));
    if (occlusion) indirect = indirect.mul(occlusion);
    if (sheen) {
      // The night's light off the gloss: what a surround of even radiance
      // gives back, the specular lobe's directional albedo (Karis 2014's fit
      // of the split sum's scale and bias), more from above.
      const c = roughness.mul(vec4(-1, -.0275, -.572, .022)).add(vec4(1, .0425, 1.04, -.04));
      const a004 = min(c.x.mul(c.x), exp2(nv.mul(-9.28))).mul(c.x).add(c.y);
      const scale = a004.mul(-1.04).add(c.z), bias = a004.mul(1.04).add(c.w);
      specular.addAssign(sky.mul(f0.mul(scale).add(bias)).mul(r.y.mul(.5).add(.5)));
    }
    const light = diffuse.add(indirect).mul(albedo).mul(1 / Math.PI).add(specular);
    return transmit ? light.add(through.mul(transmit).mul(1 / Math.PI)) : light;
  }

  // Light off a fibre at p along t, seen along v: Marschner et al.'s (2003)
  // reflection off its surface (R) and the light through it thrown forward
  // (TT), and the light scattered inside it (a Lambertian cylinder, Kajiya
  // and Kay 1989); each light a broad one, its lobes widened by its angular
  // radius, so that a thread close to a glowing shell is lit from half its
  // sky. `seen(i)`: how much of light i the fibre sees past the other cocoons
  // (worked out here unless given).
  const FIBRE = { rShift: -.09, rWidth: .16, ttWidth: .22, ttSpread: .9 };
  const gauss = (x, w) => exp(x.div(w).pow2().mul(-.5)).div(w.mul(Math.sqrt(2 * Math.PI)));
  function fibreLight(p, t, v, { albedo, through, reflectance, seen = i => unblocked(p, i, int(-1)) }) {
    const total = vec3(0).toVar(), around = vec3(0).toVar();
    const tv = t.dot(v).clamp(-1, 1).toVar(), sinV = sqrt(tv.mul(tv).oneMinus().max(0)).toVar(), vp = v.sub(t.mul(tv)).normalize().toVar();
    const asinV = asin(tv).toVar();
    Loop({ start: 0, end: N, type: 'int', name: 'li' }, ({ li: i }) => {
      const light = capsule(i, p), L = radiance.element(i).xyz;
      const toLight = light.centre.sub(p), d = toLight.length(), l = toLight.div(d);
      const sinB = light.radius.div(d).min(1), b = asin(sinB), facing = sinB.mul(sinB).mul(Math.PI).mul(light.ends).add(light.facing), E = L.mul(facing).mul(seen(i));
      const tl = t.dot(l).clamp(-1, 1), sinL = sqrt(tl.mul(tl).oneMinus().max(0));
      const halfAngle = asin(tl).add(asinV).mul(.5);
      const lp = l.sub(t.mul(tl)).normalize(), cosPhi = lp.dot(vp).clamp(-1, 1), phi = acos(cosPhi);
      const widen = w => sqrt(b.mul(b).add(w * w));
      const R = gauss(halfAngle.sub(FIBRE.rShift), widen(FIBRE.rWidth)).mul(sqrt(cosPhi.add(1).mul(.5))).mul(reflectance.mul(.25));
      const TT = gauss(halfAngle.sub(-FIBRE.rShift * .5), widen(FIBRE.ttWidth)).mul(gauss(phi.sub(Math.PI), widen(FIBRE.ttSpread))).mul(through);
      total.addAssign(E.mul(sinL.mul(.6).add(.4)).mul(R.add(albedo.mul(TT.mul(albedo).add(1 / Math.PI)).mul(sinV.mul(.3).add(.7)))));
      around.addAssign(L.mul(facing));
    });
    return total.add(around.mul(bounce).add(sky.mul(Math.PI)).mul(albedo).mul(1 / Math.PI));
  }

  // The haze's light along a way from the eye, from far off.
  const tintScale = 1 / (HAZE_TINT[0] * .2126 + HAZE_TINT[1] * .7152 + HAZE_TINT[2] * .0722);
  const hazeAlong = dir => {
    const open = sin(atan(dir.x, dir.z).mul(2).add(1.1)).mul(.5).add(.5).pow(2).mul(.55).add(.45);
    const low = mix(float(1), float(.3), smoothstep(0, .45, dir.y));
    return vec3(...HAZE_TINT.map(c => c * tintScale)).mul(haze.mul(open).mul(low));
  };
  // What is seen of light leaving p, through the mist on its way to the eye:
  // dimmed, and the haze's added past the clearing.
  const mist = (light, p) => {
    const d = p.sub(cameraPosition), far = d.length();
    const hazy = exp(far.sub(HAZE_CLEAR).max(0).mul(-MIST)).oneMinus();
    return light.mul(exp(far.mul(-MIST))).add(hazeAlong(d.div(far)).mul(hazy));
  };
  // What lies past everything: the haze, all of it.
  const background = () => hazeAlong(positionWorldDirection);

  return {
    count: N, spheres, posed, turned, held, radiance, silk, sky, bounce, sheenFrom, frame, heights, seenMaps, top: TOP, mist, moss, fungus, mossTint, tintAmount, tintOf, mossPulse, fungusPulse, time, group, far, haze, background,
    sphereForm, capsule, nearest, unblocked, pastLeaves, bakedSeen, packSeen, unpackSeen, surfaceLight, fibreLight, lightDirection, jitter, bake,
    // Set each cocoon's radiance (linear RGB, cd/m²), at `level` of its full
    // light.
    set(index, r, g, b, level = 1) { radiance.array[index].set(r, g, b, level); },
    // Each cocoon where it floats, `list[i]` (timeline.poseAt), its light
    // with it. (The first time, the frame before the same.)
    pose(list, first = false) {
      list.forEach(({ turn, move }, i) => {
        const [now, moved, was, wasMoved] = poses.array.slice(i * 4, i * 4 + 4);
        was.copy(now); wasMoved.copy(moved);
        now.set(turn[0], turn[1], turn[2], turn[3]); moved.set(move[0], move[1], move[2], 0);
        if (first) { was.copy(now); wasMoved.copy(moved); }
        spheres.array[i].set(rest[i][0] + move[0], rest[i][1] + move[1], rest[i][2] + move[2], spheres.array[i].w);
        // (Its length turned with it: v + 2 q × (q × v + w v).)
        const [x, y, z] = along[i], [qx, qy, qz, qw] = turn;
        const cx = qy * z - qz * y + qw * x, cy = qz * x - qx * z + qw * y, cz = qx * y - qy * x + qw * z;
        axes.array[i].set(x + 2 * (qy * cz - qz * cy), y + 2 * (qz * cx - qx * cz), z + 2 * (qx * cy - qy * cx), axes.array[i].w);
      });
    },
    // Then, the lights as one (FAR): at the middle of their light, its
    // radius their spread about it (each weighted by its light, L r²), its
    // radiance such that it sends out all of theirs.
    gather() {
      let total = 0;
      const c = group.value.set(0, 0, 0, 0), sum = groupRadiance.value.set(0, 0, 0);
      cocoons.forEach((cocoon, i) => {
        const L = radiance.array[i], r2 = cocoon.radius ** 2, w = (L.x * .2126 + L.y * .7152 + L.z * .0722) * r2;
        shares.array[i] = w; total += w;
        const at = spheres.array[i];
        c.x += at.x * w; c.y += at.y * w; c.z += at.z * w;
        sum.x += L.x * r2; sum.y += L.y * r2; sum.z += L.z * r2;
      });
      total = Math.max(total, 1e-9);
      c.x /= total; c.y /= total; c.z /= total;
      let spread = 0;
      cocoons.forEach((cocoon, i) => { const at = spheres.array[i]; shares.array[i] /= total; spread += shares.array[i] * ((at.x - c.x) ** 2 + (at.y - c.y) ** 2 + (at.z - c.z) ** 2 + cocoon.radius ** 2); });
      c.w = Math.sqrt(spread);
      sum.multiplyScalar(1 / (c.w * c.w));
    },
    dispose() { heights.dispose(); for (const map of seenMaps) map.dispose(); }
  };
}
