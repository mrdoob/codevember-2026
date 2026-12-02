import { Matrix4, MeshLambertNodeMaterial, Vector4 } from 'three/webgpu';
import { Fn, If, abs, atan, attribute, cameraPosition, cameraViewMatrix, cos, cross, dFdx, dFdy, dot, exp, exp2, float, floor, fract, fwidth, log2, mix, mrt, mx_noise_float, mx_noise_vec3, normalWorldGeometry, normalize, positionWorld, sin, smoothstep, step, texture, uniform, uniformArray, vec2, vec3, vec4 } from 'three/tsl';
import { FLOOD, LAMINA, SEAM, SETS, seamUnder, sunDirection } from './canyon.js';
import { createNoiseNode } from './noise-gpu.js';
import { createNoiseVolume } from './noise-volume.js';
import { PERIOD, ribs, strata } from './strata.js';
const grainNoise = createNoiseNode(7), volume = createNoiseVolume(11);

const TAU = Math.PI * 2;
// Navajo sandstone, linear albedo: iron-stained grains, orange to salmon
// to rust, a few beds paler. The floor's sand is the same rock, ground fine
// and packed: it stands a little darker than the walls beside it, though it
// faces the sky. (The colours are the photographs': through a camera's
// response, their bright, middling and dark rock stand as one, two and three
// bounces off rock of this green and blue to its red.)
// (Plain arrays: vec3() of a three.js Color does not give its components.)
export const ROCK = {
  orange: [.55, .39, .27], rust: [.45, .285, .195], pale: [.68, .55, .41], red: [.46, .185, .14], mud: [.62, .46, .31], sand: [.48, .355, .255],
  // The walls' mean, for the light bounced off them (bake.js).
  mean: [.54, .38, .262]
};
export const look = {
  bands: uniform(1), relief: uniform(1), laminae: uniform(1), ribs: uniform(1), turn: uniform(1)
};

// How far each pixel has moved on the screen since the last frame, for the
// antialiasing, for what stands still in the world: from the point it shows,
// which every vertex carries anyway. (three's own carries where the vertex was
// and is as well, and multiplies out three pairs of matrices at every pixel.)
const seen = uniform(new Matrix4()), seenBefore = uniform(new Matrix4());
const still = (() => {
  const now = seen.mul(vec4(positionWorld, 1)), before = seenBefore.mul(vec4(positionWorld, 1));
  return now.xy.div(now.w).sub(before.xy.div(before.w));
})();
// And for what moves, by how far since the last frame.
export const moving = step => { const now = seen.mul(vec4(positionWorld, 1)), before = seenBefore.mul(vec4(positionWorld.sub(step), 1)); return now.xy.div(now.w).sub(before.xy.div(before.w)); };
// Every frame, before it is drawn (with the camera unjittered).
export function followCamera(camera) {
  seenBefore.value.copy(seen.value);
  seen.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
}

// Worked out only where it shows, and 0 elsewhere: `make`, of `given` (taken
// before the branch, so that what they are made of is too), where `shows`.
export const where = (shows, given, zero, make) => Fn(() => {
  const held = given.map(node => node.toVar()), result = zero.toVar();
  If(shows, () => { result.assign(make(...held)); });
  return result;
})().toVar();

// The lamina field of canyon.js (setAt()), on the GPU: the set a point lies in,
// how far above its base and under its top it is (metres), its colour, the level
// of the lamina the point lies on, and the gradients of that and of the stack.
// The sets of laminae (canyon.js, SETS), by number from SETS.from.
const each = make => uniformArray(SETS.list.map((set, n) => new Vector4(...make(set, n + SETS.from))));
const bases = each(({ offset, wave }) => [offset * LAMINA.bedHeight, ...wave]), dips = each(({ dip, shift }) => [...dip, shift, 0]), kinds = each(({ red, tone }, i) => [red, tone, seamUnder(i) ? 1 : 0, 0]);
const ofSet = (array, i) => array.element(i.sub(SETS.from).clamp(0, SETS.list.length - 1).toInt());
export function laminaField(p) {
  let w = p.x.mul(LAMINA.tilt[0]).add(p.z.mul(LAMINA.tilt[1])), grad = vec3(LAMINA.tilt[0], 1, LAMINA.tilt[1]);
  for (const [kx, kz, phase, amplitude] of LAMINA.warp) {
    const a = p.x.mul(kx).add(p.z.mul(kz)).add(phase);
    w = w.add(sin(a).mul(amplitude));
    grad = grad.add(vec3(kx, 0, kz).mul(cos(a).mul(amplitude)));
  }
  const ell = p.y.add(w).toVar(), ripple = p.x.mul(2.1).sub(p.z.mul(1.7)).toVar();
  const base = i => { const b = ofSet(bases, i).toVar(); return i.mul(LAMINA.bedHeight).add(b.x).add(sin(p.x.mul(b.y).add(p.z.mul(b.z)).add(b.w)).mul(SETS.swell)).add(sin(ripple.add(i.mul(3.1))).mul(SETS.ripple)); };
  // The set the point lies in, its base and its top.
  const i = floor(ell.div(LAMINA.bedHeight)).toVar(), k = i.sub(step(ell, base(i))).add(step(base(i.add(1)), ell)).toVar();
  const above = ell.sub(base(k)).toVar(), under = base(k.add(1)).sub(ell).toVar();
  const own = ofSet(dips, k).toVar(), across = vec3(own.x, 0, own.y);
  // Its colour, running into the next one's over a hand or two either side of
  // where they meet (changing there at a stroke, it looked painted).
  const kind = ofSet(kinds, k).toVar(), over = ofSet(kinds, k.add(1)).toVar(), beside = mix(ofSet(kinds, k.sub(1)), over, step(under, above)).toVar();
  const colour = mix(kind, beside, exp(above.min(under).mul(-1 / .09)).mul(.5)).toVar();
  return { ell, k, above, under, tone: colour.y, red: colour.x, seam: over.z, lamina: ell.add(dot(p, across)).add(own.z), dip: grad.add(across).toVar(), grad };
}

// The stratigraphic column (strata.js) read at a level of the rock, over so
// many metres of it to a pixel: slope, tone, pale line, height.
const column = strata(), ribbed = ribs();
const atLevel = (ell, pixel, from = column) => texture(from.texture, vec2(ell.div(PERIOD), .5)).level(log2(pixel.mul(column.texels / PERIOD * .55).max(.35)));

// The sandstone: colour and relief from the beds and laminae, light from the
// bake through `lightMapNode`.
export function createSandstone() {
  // (Lambert: sandstone's highlight, at .93 rough, is next to nothing, and
  // working it out took a normal and a view direction from every vertex.)
  const material = new MeshLambertNodeMaterial();
  material.name = 'Sandstone';
  material.mrtNode = mrt({ velocity: still });
  const p = positionWorld;
  const { ell, above, under, tone: setTone, red, seam, lamina, dip, grad } = laminaField(p);
  // (How much of the laminae's level a pixel spans: theirs by their own gradient,
  // as from one set to the next it jumps.)
  const spread = fwidth(ell).max(1e-5), pixel = abs(dot(dFdx(p), dip)).add(abs(dot(dFdy(p), dip))).max(1e-5).toVar(), footprint = fwidth(p).length().max(1e-5).toVar();
  // The laminae, wavering a little as they were laid (together: no line
  // nears another), each coming and going along its length.
  // (The broad noises come four to a read of a small 3D texture,
  // noise-volume.js: worked out, they were most of what a frame cost.)
  const broad = volume(p.mul(.8)).toVar(), mid = volume(p.mul(1.45).add(3.3)).toVar(), wide = volume(p.mul(vec3(.21, .29, .21)).add(5.7)).toVar();
  const level = lamina.add(broad.x.mul(.03)).add(volume(p.mul(2.6).add(7.9)).x.mul(.0025)).toVar();
  // (In round patches: drawn out along the beds, as at first, they broke the
  // lines into streaks, and the rock looked brushed.)
  const along = mid.x, comes = mix(smoothstep(-.75, .15, along), float(.8), smoothstep(.012, .05, pixel));
  const fine = atLevel(level, pixel).toVar();
  // And the same column at nine times its size, for the beds' ledges and
  // bands, a hand or two tall, which swell and taper out along them.
  const coarse = atLevel(level.div(9).add(1.7), pixel.div(9)).toVar();
  const lens = smoothstep(-.35, .35, broad.y);
  // The ribs the beds stand out in (strata.js), each swelling and tapering out
  // along itself.
  // (And uneven a hand's breadth at a time, as grains and flakes have come off
  // them: their edges wander a few millimetres, together.)
  const ragged = volume(p.mul(6.3).add(1.9)).toVar(), rib = atLevel(level.add(ragged.z.mul(.0035)), pixel, ribbed).toVar();
  // And the same at five times their size, for the beds' swells and ledges.
  const swell = atLevel(level.div(5).add(2.3), pixel.div(5), ribbed).toVar();
  // On walls seen edge-on the laminae show less (in perspective they would
  // fan out in speed lines).
  const edgeOn = smoothstep(.1, .6, abs(dot(normalWorldGeometry, cameraPosition.sub(p).normalize()))).mul(.85).add(.15);
  // And whole stretches of a wall are plain, scoured or dusted smooth, with the
  // laminae strong in others: on every face alike they looked brushed on.
  const stretch = smoothstep(-.25, .4, wide.x.add(broad.z.mul(.35)));
  // How weathered the rock is: not at all where every flood reaches and scours
  // it, wholly where none does (canyon.js, FLOOD), the line between wavering
  // as the water's surface does from bend to bend. Scoured, it is smooth, its
  // laminae worn nearly level with one another; weathered, they stand out in
  // ribs, its grain roughens, and its iron-cemented knots stand proud.
  const weathered = p.y.add(wide.z.mul(1.6)).add(broad.w.mul(.5)).sub(FLOOD.least).div(FLOOD.range).clamp(0, 1).sqrt().toVar();
  // (Scoured rock keeps its ribs, worn down; weathered, they are at their
  // deepest.)
  const ribbing = smoothstep(-.4, .45, mid.z.add(broad.w.mul(.6)).add(wide.y.mul(.5))).mul(.85).add(.15).mul(edgeOn.mul(.5).add(.5)).mul(weathered.mul(.5).add(.9)).mul(ragged.y.mul(.9).add(ragged.x.mul(.5)).add(1).clamp(.35, 1.6)).mul(look.ribs).toVar();
  const swelling = lens.mul(.7).add(.3).mul(edgeOn.mul(.6).add(.4)).mul(weathered.mul(.4).add(.8)).mul(look.ribs);
  const showing = comes.mul(edgeOn).mul(stretch.mul(.8).add(.2)).mul(look.laminae).mul(weathered.mul(.5).add(.95));

  // Colour: the beds', the bands' and the laminae's; mottled in round
  // blotches; and the rock's own grain, a speckle of half a centimetre or so
  // (fading as a pixel outgrows it).
  // (And redder in some sets than others, here and there, and along some of the
  // bands, where more of the iron stayed.)
  const iron = red.add(smoothstep(.05, .5, wide.z.add(mid.w.mul(.3))).mul(.2)).add(smoothstep(.1, .5, coarse.g).mul(lens).mul(.28)).clamp(0, .8).mul(look.bands);
  const base = mix(mix(mix(vec3(...ROCK.orange), vec3(...ROCK.rust), setTone.mul(.32).mul(look.bands)), vec3(...ROCK.pale), smoothstep(.7, 1, setTone).mul(.36).mul(look.bands)), vec3(...ROCK.red), iron);
  const sandpaper = where(footprint.lessThan(.014), [p], vec4(0), p => grainNoise(p.mul(110)));
  const grain = sandpaper.x.mul(.07).mul(smoothstep(.003, .012, footprint).oneMinus());
  const blotch = mid.y, mottle = blotch.mul(.035);
  const tone = base.mul(coarse.g.mul(.12).mul(lens.mul(.7).add(.3)).mul(look.bands).add(fine.g.mul(.1).mul(showing)).add(mottle).add(grain).add(1));
  // Pits: holes where a nodule weathered out, a few millimetres across and
  // here and there a centimetre or two, measured across the surface; shown
  // only while one spans a few pixels (one a pixel or two across reads as a
  // speck of dirt on the screen).
  const pits = (size, share, least, most, seed) => {
    const found = where(footprint.lessThan(most * .5), [p, normalWorldGeometry, footprint], vec4(0), (p, n, footprint) => {
      const cell = floor(p.div(size).add(seed)), h = hash31(cell), at = hash33(cell.add(19.7)).mul(.6).add(.2).add(cell.sub(seed)).mul(size);
      const off = p.sub(at), flat = off.sub(n.mul(dot(off, n)));
      const radius = h.mul(most - least).add(least), reach = flat.length().div(radius);
      const pit = step(1 - share, fract(h.mul(7.31))).mul(smoothstep(.45, 1, reach).oneMinus()).mul(smoothstep(.2, .5, footprint.div(radius)).oneMinus());
      return vec4(flat.div(radius).mul(pit), pit);
    });
    return { pit: found.w, slope: found.xyz };
  };
  const small = pits(.06, .2, .002, .0055, 0), large = pits(.31, .3, .005, .013, 7);
  // The knots: in patches, and more the more weathered, a centimetre or two
  // across, two to a hand's breadth, leaning out of the rock.
  const knotty = smoothstep(-.06, .26, wide.w.add(weathered.mul(.22)).add(mid.z.mul(.25)).sub(.05)).toVar();
  const knots = (size, share, least, most, seed) => {
    const found = where(knotty.greaterThan(.01).and(footprint.lessThan(most * 1.3)), [p, normalWorldGeometry, footprint, knotty], vec4(0), (p, n, footprint, knotty) => {
      const cell = floor(p.div(size).add(seed)), h = hash31(cell), at = hash33(cell.add(43.1)).mul(.5).add(.25).add(cell.sub(seed)).mul(size);
      const off = p.sub(at), flat = off.sub(n.mul(dot(off, n)));
      const radius = h.mul(most - least).add(least), reach = flat.length().div(radius);
      const knot = step(float(1).sub(knotty.mul(share)), fract(h.mul(9.17))).mul(smoothstep(.35, 1, reach).oneMinus()).mul(smoothstep(.5, 1.5, footprint.div(radius)).oneMinus());
      return vec4(flat.div(radius).mul(knot), knot);
    });
    return { knot: found.w, slope: found.xyz };
  };
  const knotA = knots(.025, 1, .003, .0072, 3), knotB = knots(.043, .8, .006, .0125, 11);
  const proud = knotA.slope.add(knotB.slope).mul(-2.1), proudTone = knotA.knot.max(knotB.knot);
  // The floods' mud, dried in pale golden runs down the walls here and there;
  // and their sand, left in dry patches wherever the rock looks up.
  const muddy = smoothstep(.05, .5, wide.y).toVar();
  // And where the floods seldom reach, the dark skin of iron and manganese that
  // builds on the rock where rain runs down it: the same runs, the other way.
  const skin = smoothstep(.45, .85, weathered).mul(smoothstep(.1, .5, wide.x.negate().add(broad.x.mul(.3)))).toVar();
  const runs = where(muddy.max(skin).greaterThan(0), [p], float(0), p => mx_noise_float(p.mul(vec3(4, .11, 4)).add(11)));
  // The seams: silty, crumbling rock under some beds' bases, and the crack it
  // has parted along, under the bed that stands over it: a centimetre or three
  // of dark, wandering and closing here and there.
  const seamed = seam.mul(smoothstep(.12, .2, under)).mul(smoothstep(SEAM.height + .1, SEAM.height - .08, under)).toVar();
  const wander = broad.x.mul(.04).add(mid.x.mul(.03)).add(ragged.x.mul(.028)), gapes = smoothstep(.02, .4, mid.w.add(broad.y.mul(.4)).add(ragged.y.mul(.6))).mul(.0105).add(.0005).toVar();
  const off = under.sub(SEAM.crack).add(wander).div(gapes.max(spread.mul(1.2))), crack = exp(off.mul(off).negate()).mul(gapes.div(gapes.max(spread.mul(1.2)))).mul(seamed);
  // And where any two sets meet, the parting between them: a few millimetres,
  // open here and closed there, the upper one's edge standing over it.
  const gap = smoothstep(-.4, .4, mid.z.add(broad.x.mul(.5))).mul(.005).add(.0025).max(spread.mul(.8)).toVar(), apart = above.min(under).div(gap), parting = exp(apart.mul(apart).negate()).mul(smoothstep(-.3, .35, broad.z.add(mid.x.mul(.5))).mul(.85).add(.15)).mul(float(.006).div(gap).min(1)).toVar();
  // Where it has been cut under, along some metres of it and not others, the rock
  // below slopes back into a notch, and the set over it stands out in a lip: the
  // notch in its shade, the lip's edge catching the light.
  const cut = smoothstep(-.2, .4, wide.y.add(broad.w.mul(.5)).add(red.mul(.2))).mul(edgeOn.mul(.5).add(.5)), notch = exp(under.mul(-1 / .075)).mul(cut).toVar(), lip = exp(above.mul(-1 / .02)).mul(cut);
  const run = smoothstep(.15, .6, runs).mul(muddy), stain = smoothstep(-.1, .6, runs.negate()).mul(skin);
  const up = normalWorldGeometry.y, dusted = smoothstep(.46, .78, up.add(blotch.mul(.16)).add(sandpaper.x.mul(.05).mul(smoothstep(.003, .012, footprint).oneMinus())));
  const lined = mix(tone, vec3(...ROCK.pale).mul(1.3), fine.b.mul(1.5).min(1).mul(showing).mul(.4));
  const grooved = lined.mul(fine.a.sub(.3).clamp(-1, .6).mul(.13).mul(showing).add(1)).mul(small.pit.mul(.3).add(large.pit.mul(.4)).oneMinus());
  const muddied = mix(grooved.mul(rib.g.mul(ribbing).mul(.46).add(swell.g.mul(swelling).mul(.42)).oneMinus()), vec3(...ROCK.mud).mul(grain.mul(2).add(1)), run.mul(.38)).mul(mix(vec3(1), vec3(.58, .52, .5), stain.mul(.6))).mul(proudTone.mul(.1).add(1)).mul(crack.mul(.36).add(parting.mul(.34)).add(notch.mul(.26)).oneMinus());
  material.colorNode = mix(muddied, vec3(...ROCK.sand).mul(.92).mul(grain.add(1)), dusted.mul(.8));

  // Relief: the laminae's grooves and the beds' ledges, along the field's
  // gradient; the pits; and the grain, the surface's sandpaper roughness, a
  // centimetre or less across (the noise's own gradient: one evaluation gives
  // the colour's grain and the bump's).
  const clean = dusted.oneMinus();
  const slope = fine.r.mul(1.2).mul(showing).add(rib.r.mul(ribbing)).add(swell.r.mul(swelling)).add(coarse.r.mul(weathered.mul(.4).add(.4)).mul(lens).mul(stretch.mul(.5).add(.5)).mul(edgeOn.mul(.6).add(.4)).mul(look.bands)).mul(clean).mul(look.relief);
  const n = normalWorldGeometry;
  const roughness = sandpaper.yzw.mul(weathered.mul(.012).add(knotty.mul(.02)).add(seamed.mul(.03)).add(.015)).mul(smoothstep(.004, .014, footprint).oneMinus());
  // And in between, the unevenness of a scoured face, a hand across and less.
  const uneven = where(footprint.lessThan(.07), [vec3(p.x.mul(4), lamina.mul(15), p.z.mul(4))], vec4(0), q => grainNoise(q)).yzw.mul(vec3(.004, .0055, .004)).mul(weathered.mul(.8).add(seamed.mul(2.5)).add(.9)).mul(smoothstep(.02, .07, footprint).oneMinus());
  const g = dip.mul(slope).add(grad.mul(off.mul(crack).mul(.65).add(parting.mul(.36)).sub(notch.mul(.42)).add(lip.mul(.34)))).add(uneven).add(small.slope.mul(1.2)).add(large.slope.mul(1.1)).add(proud).add(roughness).mul(look.relief);
  const bumped = n.sub(g.sub(n.mul(dot(g, n)))).normalize();
  material.normalNode = cameraViewMatrix.mul(vec4(bumped, 0)).xyz.normalize();
  // The bake's light is turned by the whole relief, the fine laminae with the
  // mesh's own forms (bake.js, turned()): in the shade, which is nearly all of
  // the slot, there is no other light, and the laminae's relief, lit from the
  // crack, is most of what the rock looks like close to.
  material.userData.normal = bumped;
  return material;
}

// The sand: the rock ground fine and paler, trodden by the day's visitors
// into overlapping footprints and low hummocks, rippled by the wind in
// patches. Its bump is a height field (prints and hummocks) plus the
// ripples' own slope, each faded as a pixel outgrows it.
//
// And grains. The Navajo sandstone's sand is fine and well rounded, about
// 0.3 mm (GRAIN): mostly quartz coated orange with iron oxide, a tenth or
// so clear or white quartz, a few dark grains. A pixel of the walk's view
// covers a few millimetres of it, dozens of grains, and shows their mix: a
// fine grain of colour, strong close to and fading with distance, as more
// grains share each pixel. So the sand is cut into cells the size of the
// pixel's footprint on it (powers of two of the grain, blended between the
// two nearest, fixed to the sand), each with the colour of one grain drawn
// from the mix, pulled towards the mean by the square root of the grains
// it holds: the spread of the mean of that many; and they lie in clumps a
// few millimetres across, of a kind together and packed unevenly. Closer
// than a grain to a pixel (sinking down to the sand), the grains
// themselves: round, shaded as the little spheres they are, with the dark
// gaps between them.
//
// And it glints, as the sand does in Journey (John Edwards, "Sand
// Rendering in Journey", GDC 2013): quartz grains with broken faces, each a
// tiny mirror tilted at random, flashing where one reflects the bright crack
// overhead towards the eye. The glints are much smaller than a pixel: the
// sand is cut into cells a fraction of the pixel they fall in (a power of
// two of millimetres, blended between the two nearest, so as many near as
// far), each with a facet at a random place in it; each pixel
// adds up the flashes of the glints inside its own footprint on the sand,
// each by its share of the pixel. A dust of pinpoints, fixed to the sand
// (point-sampling glints that small would leave them to the
// antialiasing's jitter, flickering on and off). Their facets are tilted
// up to 35° or so, and flash only within four degrees or so, so that they
// twinkle as the walk moves on. Faintly: wind-blown grains are frosted,
// and in the shade a glint is a little of the crack's light, not the
// sun's. They catch the crack through userData.glint, which main.js lights
// with the bake. (Not the sun's own highlight: the sunlit patches are
// white for the camera anyway.)
const PRINT_CELL = .42, GRAIN = .0003;
// The grains' colours, as factors of the sand's: coated quartz, varying;
// clear and white quartz; dark grains. Each a share of the grains.
const GRAINS = { white: [1.25, 1.55, 1.75], whiteShare: .14, dark: [.32, .3, .3], darkShare: .06, spread: .6, clumps: [.003, .009] };
const GRAIN_MEAN = GRAINS.white.map((w, i) => GRAINS.whiteShare * w + GRAINS.darkShare * GRAINS.dark[i] + (1 - GRAINS.whiteShare - GRAINS.darkShare));
const GLITTER = { smallest: .00045, perPixel: 1.37, sharpness: 250, gain: .09 };
const hash2 = c => fract(sin(vec2(dot(c, vec2(127.1, 311.7)), dot(c, vec2(269.5, 183.3)))).mul(43758.5453));
// A hash without sin (Hoskins), for cells counted in millimetres across the
// canyon: sin of arguments that large loses its precision on GPUs.
const hash22 = c => {
  const q = fract(vec3(c.x, c.y, c.x).mul(vec3(.1031, .103, .0973))), r = q.add(dot(q, vec3(q.y, q.z, q.x).add(33.33)));
  return fract(vec2(r.x.add(r.y).mul(r.z), r.x.add(r.z).mul(r.y)));
};
// One and three numbers from a 3D cell (Hoskins).
const hash31 = c => { const q = fract(c.mul(.1031)), r = q.add(dot(q, vec3(q.z, q.y, q.x).add(31.32))); return fract(r.x.add(r.y).mul(r.z)); };
const hash33 = c => { const q = fract(c.mul(vec3(.1031, .103, .0973))), r = q.add(dot(q, vec3(q.y, q.x, q.z).add(33.33))); return fract(vec3(r.x.add(r.y).mul(r.z), r.x.add(r.z).mul(r.y), r.y.add(r.z).mul(r.x))); };
// And four numbers from one cell.
const hash42 = c => {
  const q = fract(vec4(c.x, c.y, c.x, c.y).mul(vec4(.1031, .103, .0973, .1099))), r = q.add(dot(q, q.wzxy.add(33.33)));
  return fract(r.xxyz.add(r.yzzw).mul(r.zywx));
};
// One layer of footprints, on a grid turned by `angle`: one to a cell (most
// cells), jittered, heading round the loop (the slot winds round the
// origin) give or take 50°, either way; a soft dish a few millimetres to a
// centimetre deep, half filled in where older, with a faint rim of the sand
// pushed out, narrower at the arch. Small enough within its cell to need no
// neighbours. Three layers overlap into the churned floor of a path walked
// by thousands a day, rather than prints one by one.
function prints(xz, angle, offset) {
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const g = vec2(xz.x.mul(ca).sub(xz.y.mul(sa)), xz.x.mul(sa).add(xz.y.mul(ca))).div(PRINT_CELL).add(offset);
  const cell = floor(g), f = fract(g);
  const h = hash2(cell), k = hash2(cell.add(17.31));
  const heading = atan(xz.y, xz.x).add(Math.PI / 2).add(k.x.sub(.5).mul(1.75)).sub(angle);
  const local = f.sub(h.sub(.5).mul(.18).add(.5)).mul(PRINT_CELL);
  const c = cos(heading), s = sin(heading);
  const along = local.x.mul(c).add(local.y.mul(s)), across = local.y.mul(c).sub(local.x.mul(s));
  const size = k.y.mul(.2).add(.9);
  const arch = along.div(.035), waist = exp(arch.mul(arch).negate()).mul(.25).oneMinus();
  const r = vec2(along.div(size.mul(.12)), across.div(size.mul(.048).mul(waist))).length();
  const depth = h.x.mul(h.x).mul(.007).add(.0025).mul(step(.12, h.y));
  const dish = smoothstep(0, 1, r).oneMinus(), rim = smoothstep(.8, 1.05, r).mul(smoothstep(1.05, 1.3, r).oneMinus());
  return depth.mul(rim.mul(.2).sub(dish));
}
const trodden = xz => prints(xz, 0, vec2(0, 0)).add(prints(xz, .64, vec2(.43, .71))).add(prints(xz, -1.1, vec2(.19, .37)).mul(.6));
const hummocks = xz => mx_noise_float(vec3(xz.x, 0, xz.y).mul(1.1)).mul(.03).add(mx_noise_float(vec3(xz.x, 3.1, xz.y).mul(3.7)).mul(.008));
// The light in the slot comes from above, and more from the sunward side,
// where the rim is sunlit: lying nearly level, the prints would hardly
// show under light from straight above.
const SKYWARD = (() => { const h = Math.hypot(sunDirection.x, sunDirection.z); return [sunDirection.x / h * .6, 1, sunDirection.z / h * .6]; })();

// The stones: what the floods have brought, darker than the walls they came from,
// stained and weathered to brown and nearly black, each its own shade (`tone`, in
// its geometry); the bigger, the nearer the rock's own colour, and dusted.
export function createStone() {
  const material = new MeshLambertNodeMaterial();
  material.name = 'Stones';
  material.mrtNode = mrt({ velocity: still });
  const p = positionWorld, n = normalWorldGeometry, footprint = fwidth(p).length().max(1e-5), tone = attribute('tone', 'float');
  const speck = where(footprint.lessThan(.012), [p], vec4(0), p => grainNoise(p.mul(140)));
  const own = mix(vec3(...STONE.dark), vec3(...STONE.brown), tone.clamp(0, 1)), big = mix(own, vec3(...STONE.rock), tone.sub(1).clamp(0, 1));
  const dust = smoothstep(.55, .95, n.y).mul(tone.mul(.16).add(.03)).min(.4);
  material.colorNode = mix(big.mul(speck.x.mul(.22).add(1)), vec3(...ROCK.sand), dust);
  const bumped = n.sub(speck.yzw.mul(.012).mul(smoothstep(.003, .012, footprint).oneMinus())).normalize();
  material.normalNode = cameraViewMatrix.mul(vec4(bumped, 0)).xyz.normalize();
  material.userData.normal = bumped;
  return material;
}
const STONE = { dark: [.035, .026, .023], brown: [.125, .074, .052], rock: [.25, .155, .105] };

// `track`: what the ball has left in it (ball.js).
export function createSand({ track = null } = {}) {
  const material = new MeshLambertNodeMaterial();
  material.name = 'Sand';
  material.mrtNode = mrt({ velocity: still });
  const p = positionWorld, xz = p.xz;
  const pixel = fwidth(p).length().max(1e-5).toVar();
  // Prints and hummocks: the height field's slope along the surface, from
  // its differences between neighbouring pixels (Mikkelsen's surface
  // gradient), which costs one evaluation where world-space differences
  // took three: the prints span many pixels wherever they show at all.
  // (Trodden here and there; mostly the wind and the next flood have smoothed
  // it over.)
  const raised = where(pixel.lessThan(.06), [p], vec2(0), p => vec2(trodden(p.xz).mul(smoothstep(-.05, .5, mx_noise_float(p.mul(.3).add(23))).mul(.75).add(.12)), hummocks(p.xz)));
  const groove = track ? track(p) : { height: float(0), inside: float(0) };
  const footprints = raised.x.mul(groove.inside.oneMinus()).add(groove.height), height = footprints.add(raised.y);
  const dpdx = dFdx(p), dpdy = dFdy(p), dhdx = dFdx(height), dhdy = dFdy(height);
  const r1 = cross(dpdy, normalWorldGeometry), r2 = cross(normalWorldGeometry, dpdx), det = dot(dpdx, r1);
  const slope = r1.mul(dhdx).add(r2.mul(dhdy)).div(det.abs().max(1e-12).mul(det.lessThan(0).select(float(-1), float(1)))).mul(smoothstep(.02, .06, pixel).oneMinus());
  // Wind ripples 9 cm apart, in patches where nobody has walked.
  const warp = mx_noise_float(p.mul(.35)).mul(1.6);
  const ripple = p.x.mul(.8).add(p.z.mul(.6)).add(warp).mul(TAU / .09);
  const patches = smoothstep(.22, .6, mx_noise_float(p.mul(.22).add(7.7)));
  const rippleSlope = cos(ripple).mul(smoothstep(.35, 1.2, fwidth(ripple)).oneMinus()).mul(patches).mul(.14).mul(groove.inside.oneMinus());
  // The pixel's footprint on the sand: the parallelogram of its two
  // derivatives, and its side.
  const ex = dFdx(xz), ey = dFdy(xz), area = ex.x.mul(ey.y).sub(ex.y.mul(ey.x)).toVar(), footprint = area.abs().max(1e-12);
  const side = footprint.sqrt().toVar();
  // Grains, the mix of those in a cell the pixel's size.
  const grainColour = h => {
    const coated = vec3(1).add(vec3(1, .9, .75).mul(h.y.sub(.5).mul(GRAINS.spread)));
    return h.x.lessThan(GRAINS.darkShare).select(vec3(...GRAINS.dark), h.x.lessThan(GRAINS.darkShare + GRAINS.whiteShare).select(vec3(...GRAINS.white), coated)).div(vec3(...GRAIN_MEAN));
  };
  const grainLod = log2(side.div(GRAIN)).max(0), grainLevel = floor(grainLod);
  const mixed = l => {
    const cell = floor(xz.div(exp2(l).mul(GRAIN)));
    return grainColour(hash22(cell.add(vec2(l.mul(31.7), l.mul(11.3))))).sub(1).mul(exp2(l.negate())).add(1);
  };
  // And they lie in clumps, of a kind together, packed unevenly in pits and
  // crests: a patchiness of colour and of slope a few millimetres across,
  // which is what reads as grain from a step away. (The noise's level
  // component, no use as a slope, is the colour.)
  const clumping = GRAINS.clumps.map((size, i) => where(side.lessThan(size * 1.5), [p], vec3(0), p => mx_noise_vec3(p.mul(1 / size).add(i * 3.1))).mul(smoothstep(.5, 1.5, side.div(size)).oneMinus())).reduce((a, b) => a.add(b)).toVar();
  const clumps = clumping.y.mul(.16), packing = vec3(clumping.x, 0, clumping.z).mul(.12);
  const tint = mix(mixed(grainLevel), mixed(grainLevel.add(1)), fract(grainLod)).add(clumps).toVar();
  // Closer, the grains' shapes: a disc in each cell, a little off centre,
  // darker towards its edge, and the gaps between in shadow; the same on
  // average as their mix.
  const close = smoothstep(.7, 1.5, side.div(GRAIN)).oneMinus().toVar();
  const local = fract(xz.div(GRAIN)), centre = hash22(floor(xz.div(GRAIN)).add(5.1)).sub(.5).mul(.16).add(.5);
  const offset = local.sub(centre).div(.42), r = offset.length();
  const inside = smoothstep(.82, 1, r).oneMinus();
  const shape = mix(float(.55), r.mul(r).mul(.25).oneMinus(), inside).div(.73);
  const grainTilt = vec3(offset.x, 0, offset.y).mul(.7).mul(inside).mul(close);
  const n = normalWorldGeometry;
  const g = slope.add(vec3(.8, 0, .6).mul(rippleSlope)).add(grainTilt).add(packing);
  const bumped = n.sub(g.sub(n.mul(dot(g, n)))).normalize();
  material.colorNode = vec3(...ROCK.sand).mul(groove.inside.mul(.1).oneMinus()).mul(mx_noise_float(p.mul(1.7)).mul(.08).add(1)).mul(tint).mul(mix(float(1), shape, close));
  material.normalNode = cameraViewMatrix.mul(vec4(bumped, 0)).xyz.normalize();
  material.userData.normal = bumped;
  // The bake's light on the relief: the prints' slopes against light
  // from above and sunward, and their hollows a little shut in.
  const skyward = normalize(vec3(...SKYWARD));
  const facing = dot(bumped, skyward).div(dot(n, skyward).max(.2)).clamp(.7, 1.35);
  const hollow = footprints.mul(10).add(1).clamp(.8, 1.03);
  material.userData.relief = mix(float(1), facing.mul(hollow), smoothstep(.02, .06, pixel).oneMinus());
  // The glitter. A glint is in the pixel's footprint when its offset, taken
  // back into pixels, is within half a pixel each way. A facet to a cell,
  // cells about 1.4 to the footprint's side, at the two nearest powers of
  // two; the cells searched are those from the corner of the footprint's
  // bounding box, four by four of the finer (enough for a footprint three
  // cells across) and three by three of the coarser.
  const lod = log2(side.div(GLITTER.perPixel).max(GLITTER.smallest)), level = floor(lod), between = fract(lod);
  const reach = vec2(ex.x.abs().add(ey.x.abs()), ex.y.abs().add(ey.y.abs())).mul(.5), corner = xz.sub(reach).toVar();
  const perArea = float(1).div(area).toVar();
  // A facet that turns the view up into the crack.
  const towardsCrack = normalize(cameraPosition.sub(p).normalize().add(vec3(0, 1, 0))).toVar();
  const glitter = (offset, n) => {
    const l = level.add(offset), size = exp2(l), base = floor(corner.div(size)), salt = vec2(l.mul(17.3), l.mul(7.9));
    let sum = float(0);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const cell = base.add(vec2(i, j)), h = hash42(cell.add(salt));
      const d = cell.add(h.xy).mul(size).sub(xz);
      const u = ey.y.mul(d.x).sub(ey.x.mul(d.y)).mul(perArea), v = ex.x.mul(d.y).sub(ex.y.mul(d.x)).mul(perArea);
      const facet = normalize(bumped.add(vec3(h.z.sub(.5), 0, h.w.sub(.5)).mul(1.4)));
      sum = sum.add(step(u.abs(), .5).mul(step(v.abs(), .5)).mul(dot(facet, towardsCrack).max(0).pow(GLITTER.sharpness)));
    }
    return sum.mul(size.mul(size)).div(footprint);
  };
  // In the shade, as a weight of the bake's irradiance.
  material.userData.glint = mix(glitter(0, 4), glitter(1, 3), between).mul(GLITTER.gain);
  return material;
}
