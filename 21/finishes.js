import { Color, HalfFloatType, Matrix4, MeshPhysicalNodeMaterial, NearestFilter, Node, NodeMaterial, NodeUpdateType, QuadMesh, RenderTarget, RendererUtils, RGFormat, UnsignedByteType, Vector2 } from 'three/webgpu';
import { abs, atan, attribute, context, cos, dFdx, dFdy, dot, float, floor, Fn, getViewPosition, hash, If, isBackgroundDepth, length, max, min, mix, mrt, mx_noise_float, mx_noise_vec3, normalize, normalViewGeometry, packNormalToOctahedral, passTexture, projectionDepth, property, reference, screenCoordinate, screenSize, select, smoothstep, uniform, unpackOctahedralToNormal, uv, vec2, vec3, vec4 } from 'three/tsl';
import { SURFACE } from './fastener.js';

// Finishes, as bolts and nuts are sold in: each a metal's
// reflectance at normal incidence (linear Rec. 709, from measured optical
// constants where there are some), a roughness, how anisotropic the
// machining or brushing leaves it, and what lies on it: a chromate or oxide
// film (thin-film interference, three's iridescence), an oil film or lacquer
// (a clear coat), tarnish. And:
//   mark      the strength class forged on a bolt's head (ISO 898-1, 3506);
//   scratches how scratched it is from handling (0 to 1);
//   peel      how uneven its surface is (a plating's orange peel 1, else .5);
//   peelScale how much finer than a millimetre its unevenness is (chrome's,
//             levelled by the plating, 50: microsurface);
//   bare      the metal a scratch through its coating shows.
export const FINISHES = {
  'Zinc plated': { metal: 'steel', mark: '8.8', color: [.68, .70, .73], roughness: .15, anisotropy: .3, iridescence: .15, ior: 1.5, thickness: [130, 190], scratches: .5, peel: 1 },
  'Yellow zinc': { metal: 'steel', mark: '8.8', color: [.80, .70, .38], roughness: .17, anisotropy: .25, iridescence: .55, ior: 1.5, thickness: [260, 420], scratches: .5, peel: 1, bare: [.76, .78, .8] },
  'Brushed stainless': { metal: 'steel', mark: 'A2-70', color: [.60, .59, .57], roughness: .26, anisotropy: .8, brushed: 1, scratches: .35 },
  'Polished stainless': { metal: 'steel', mark: 'A4-80', color: [.61, .60, .58], roughness: .07, anisotropy: .3, scratches: .6 },
  'Chrome': { metal: 'steel', mark: '8.8', color: [.63, .64, .65], roughness: .03, anisotropy: 0, scratches: .45, peel: 1, peelScale: 50 },
  'Brass': { metal: 'brass', color: [.90, .71, .37], roughness: .18, anisotropy: .35, tarnish: .55, tarnishColor: [.42, .27, .11], scratches: .6 },
  'Gold': { metal: 'brass', color: [1, .76, .34], roughness: .06, anisotropy: .15, scratches: .4, peel: .7 },
  'Copper': { metal: 'brass', color: [.95, .60, .47], roughness: .15, anisotropy: .35, tarnish: .65, tarnishColor: [.5, .22, .13], scratches: .6 },
  'Silicon bronze': { metal: 'brass', color: [.80, .52, .30], roughness: .22, anisotropy: .3, tarnish: .45, tarnishColor: [.33, .2, .1], scratches: .5 },
  'Black oxide': { metal: 'steel', mark: '10.9', color: [.06, .06, .065], roughness: .42, anisotropy: .35, clearcoat: .9, coatRoughness: .1, scratches: .6, peel: .5, bare: [.5, .5, .51] },
  'Oiled steel': { metal: 'steel', mark: '8.8', color: [.53, .54, .55], roughness: .3, anisotropy: .45, clearcoat: .45, coatRoughness: .14, brushed: .3, scratches: .7 },
  'Anodized titanium': { metal: 'titanium', mark: 'GR5', color: [.54, .50, .46], roughness: .14, anisotropy: .3, iridescence: 1, ior: 2.4, thickness: 'titanium', scratches: .45, bare: [.54, .5, .46] },
  'Anodized aluminium': { metal: 'aluminium', color: 'anodized', roughness: .28, anisotropy: .45, clearcoat: .7, coatRoughness: .22, brushed: .5, scratches: .5, bare: [.91, .92, .92] }
};
// The marking on a bolt's head in a finish: its class, if it has one, over
// the maker's mark.
export const markingOf = name => [FINISHES[name].mark ?? null, 'CV'];
export const FINISH_NAMES = Object.keys(FINISHES);
// Anodized titanium's colours by the oxide's thickness (nm), as the voltage
// sets it: bronze, purple, blue, pale blue, gold.
const TITANIUM = [55, 95, 125, 160, 210];
const DYES = [[.55, .045, .035], [.04, .13, .55], [.035, .035, .04], [.3, .05, .42], [.62, .32, .03], [.05, .32, .12]];

// The surface pass's textures (createSurfacePass sets them), which the
// materials read back in the picture.
const surfaceTextures = { normal: null, roughness: null, surface: null };

// The surface of a part at a point: the shading normal (in the part's
// frame), the roughness, how scratched (0 to 1), how tarnished (0 to 1), the
// drawn lines (0 to 1), the film's thickness (0 to 1, from thinnest to
// thickest). From the point and its normal in the part's frame
// (mm), which surface it is, how far it moves from one pixel to the next
// across and down (mm), and the part's finish (its uniforms, `u`).
function surfaceOf({ P, N, kind, dPdx, dPdy, u }) {
  // (How much a function changes from one pixel to the next, its gradient
  // `g` given: as a GPU's fwidth.)
  const fw = g => abs(dot(g, dPdx)).add(abs(dot(g, dPdy)));
  const is = k => float(1).sub(abs(kind.sub(k))).saturate();
  const k = kind.round();
  // Millimetres, in the part's own frame; the angle about its axis.
  P = P.toVar(); N = N.toVar();
  const rho = length(P.xz).max(1e-4).toVar(), alpha = atan(P.z.negate(), P.x).toVar();
  const radial = vec3(P.x.div(rho), 0, P.z.div(rho));
  const seed = u.seed;
  // A cell's random numbers (0 to 1), the `k`th of them. (Three's hash()
  // takes an unsigned integer, dropping fractions and clamping negatives to
  // 0: each number from the cell's whole index, kept positive, its own
  // multiple apart.)
  const cellRandom = (g, salt) => {
    const base = dot(g, vec3(1, 57, 113)).add(seed.mul(1013)).add(salt * 7919 + 50000);
    return k => hash(base.add(k * 104729));
  };

  // ---- Machining marks, as slopes of the surface (gradients of a height
  // in mm per mm), faded out where a pixel is wider than them (their slopes
  // are then the roughness) ----
  // Turned faces and chamfers: the tool's feed, a groove every 0.12 mm, its
  // depth wandering with chatter.
  // (Every layer below is worked out only where it shows: on its surfaces,
  // for the finishes that have it, where a pixel can see it. Most of the
  // picture is thread, which needs few of them.)
  const feed = .12, turnedMask = is(SURFACE.FACE).add(is(SURFACE.CONE)).add(is(SURFACE.END));
  const ringVisible = smoothstep(1.2, 3, float(feed).div(fw(radial).max(1e-6)));
  const ringAmount = ringVisible.mul(turnedMask).mul(u.detail);
  const ringSlope = Fn(() => {
    const slope = float(0).toVar();
    If(ringAmount.greaterThan(0), () => {
      const ringPhase = rho.div(feed).add(mx_noise_float(vec3(rho.mul(2.2), seed, 0)).mul(1.5));
      const chatter = mx_noise_float(vec3(rho.mul(5), alpha.mul(3), seed.add(1))).mul(.5).add(.6);
      slope.assign(cos(ringPhase.mul(Math.PI * 2)).mul(chatter).mul(.05).mul(ringAmount));
    });
    return slope;
  })();
  // Brushing and forging: streaks along a direction, across a coordinate c
  // (mm): round turned faces, down the flats, round the shank.
  const across = vec3(N.z.negate(), 0, N.x).add(vec3(1e-4, 0, 0)).normalize();
  const c = select(k.equal(SURFACE.FLAT), dot(P.xz, vec2(N.z.negate(), N.x)),
    select(k.lessThan(.5).or(k.equal(SURFACE.CONE)).or(k.equal(SURFACE.END)), rho, P.y));
  const along = select(k.equal(SURFACE.FLAT), P.y, alpha.mul(rho));
  const dir = select(k.equal(SURFACE.FLAT), across, select(k.lessThan(.5).or(k.equal(SURFACE.CONE)).or(k.equal(SURFACE.END)), radial, vec3(0, 1, 0)));
  const streak = (f, stretch, s) => {
    const q = vec3(c.mul(f), along.mul(f / stretch), seed.add(s));
    const e = .25;
    return mx_noise_float(q.add(vec3(e, 0, 0))).sub(mx_noise_float(q.sub(vec3(e, 0, 0)))).div(e * 2 / f);
  };
  const fineVisible = smoothstep(1, 3, float(1 / 40).div(fw(dir).max(1e-6)));
  const coarseVisible = smoothstep(1, 3, float(1 / 6).div(fw(dir).max(1e-6)));
  // (Forged flats: faint lines down them; brushing: many, everywhere.)
  const brushAmount = u.brushed.add(is(SURFACE.FLAT).mul(.35)).mul(u.detail);
  const streakSlope = Fn(() => {
    const slope = float(0).toVar();
    If(brushAmount.mul(fineVisible).greaterThan(0), () => { slope.addAssign(streak(40, 60, 3).mul(.004).mul(fineVisible)); });
    If(brushAmount.mul(coarseVisible).greaterThan(0), () => { slope.addAssign(streak(6, 30, 5).mul(.006).mul(coarseVisible)); });
    return slope.mul(brushAmount);
  })();
  // Forged flats and pressed faces are not quite flat: a gentle waviness.
  const waveAmount = is(SURFACE.FLAT).add(is(SURFACE.FACE).mul(.4)).add(is(SURFACE.MARK).mul(.7)).mul(u.detail);
  const wave = Fn(() => {
    const slope = vec3(0).toVar();
    If(waveAmount.greaterThan(0), () => { slope.assign(mx_noise_vec3(P.mul(.18).add(seed)).mul(.012).mul(waveAmount)); });
    return slope;
  })();

  // ---- Scratches, from handling, the bin, a spanner: fine lines cut into
  // the surface, each where a thin slab meets it (a plane through a point,
  // ending a millimetre or a few from it), so they follow any shape. Wider
  // than a pixel, a V groove; finer, a line of rougher metal (or, through a
  // coating, of the bare metal under it) ----
  // (One scratch to a cell, kept inside it; three sizes of cell, each
  // offset, so no grid shows.)
  // (Worked out only where they are: past the cell's test, which most
  // cells fail, and the slab's, which most pixels fail; how far the
  // distance to the slab changes across a pixel from the position's, the
  // slab being fixed in a cell.)
  const scratchLayer = (size, salt, width) => Fn(() => {
    const result = vec4(0).toVar();
    const g = floor(P.div(size).add(salt * .37));
    const H = cellRandom(g, salt);
    const present = smoothstep(.02, 0, H(0).sub(u.scratches.mul(.9)));
    If(present.greaterThan(0), () => {
      const half = float(size * .5).mul(mix(float(.45), float(.9), H(1)));
      const r3 = vec3(H(2), H(3), H(4));
      const center = g.add(.5).sub(salt * .37).mul(size).add(r3.sub(.5).mul(float(size).sub(half.mul(2)).max(0)));
      const m = normalize(vec3(H(5), H(6), H(7)).sub(.5).add(1e-3));
      const w = float(width).mul(mix(float(.4), float(1.6), H(8).pow(2)));
      const rel = P.sub(center), dist = dot(rel, m);
      const fw = abs(dot(dPdx, m)).add(abs(dot(dPdy, m))).max(1e-5);
      If(abs(dist).lessThan(w.add(fw)), () => {
        const inPlane = length(rel.sub(m.mul(dist)));
        const taper = float(1).sub(smoothstep(half.mul(.5), half, inPlane)).mul(present);
        const band = float(1).sub(smoothstep(w, w.add(fw), abs(dist)));
        const cover = band.mul(min(float(1), w.mul(2).div(fw))).mul(taper);
        const resolved = smoothstep(.6, 1.6, w.div(fw));
        const slope = m.sub(N.mul(dot(m, N))).mul(select(dist.greaterThan(0), float(1), float(-1))).mul(band.mul(resolved).mul(taper).mul(.5));
        result.assign(vec4(slope, cover));
      });
    });
    return result;
  })();
  const longScratches = scratchLayer(7, 0, .03), midScratches = scratchLayer(4.3, 1, .02), fineScratches = scratchLayer(2.3, 2, .012);
  const scratched = max(max(longScratches.w, midScratches.w), fineScratches.w.mul(.8)).mul(u.detail);

  // ---- Tarnish, smudges ----
  const blotch = mx_noise_float(P.mul(.09).add(seed.mul(3.1))).mul(.6).add(mx_noise_float(P.mul(.35).add(seed)).mul(.4)).mul(.5).add(.5);
  // Tarnish: a film over all of it, thicker in broad, soft zones (where the
  // air or a hand reached it more; tens of millimetres across, never spots).
  const tarnished = Fn(() => {
    const film = float(0).toVar();
    If(u.tarnish.greaterThan(0), () => {
      const zones = mx_noise_float(P.mul(.045).add(seed.mul(2.3).add(17))).mul(.5).add(.5);
      film.assign(mix(float(.35), float(1), smoothstep(.2, .85, zones)).mul(u.tarnish).mul(.75));
    });
    return film;
  })();
  const smudge = smoothstep(.55, .85, mx_noise_float(P.mul(.12).add(seed.mul(1.7).add(9))).mul(.5).add(.5));
  // The sheen uneven, as the making left it: bands along the same lines as
  // the streaks (down a forged flat, the die's wear; round a turned face,
  // the tool's chatter), a few tenths of a millimetre to a millimetre
  // across, and a slower wandering over everything; seen at a distance,
  // where the marks themselves are finer than a pixel, the reflections
  // break up as on real metal instead of mirroring the studio evenly.
  const banded = mx_noise_float(vec3(c.mul(2.2), along.mul(.15), seed.add(11))).mul(.6)
    .add(mx_noise_float(vec3(c.mul(.7), along.mul(.08), seed.add(13))).mul(.4));
  const uneven = float(1).add(banded.mul(float(.14).add(is(SURFACE.FLAT).mul(.06)))).add(mx_noise_float(P.mul(.3).add(seed.mul(2.3))).mul(.08)).mul(u.detail).add(float(1).sub(u.detail));

  // ---- Drawn lines ----
  // Hex bar is drawn through a die, which scores its flats with fine lines
  // along it, a few hundredths of a millimetre apart and deep: bands of a
  // slightly different sheen and reflectance, seen even where the light on a
  // flat is even (as a slope would not be); faded where a pixel is wider.
  // (Straight down the bar, as the die left them: let them wander along it
  // faster than over tens of millimetres and they close into loops, a
  // wood's grain.)
  // (Worked out only where they show.)
  const linesSeen = smoothstep(1, 3, float(1 / 14).div(fw(dir).max(1e-6))).mul(is(SURFACE.FLAT).add(u.brushed.mul(.6))).mul(u.detail);
  const scored = Fn(() => {
    const lines = float(0).toVar();
    If(linesSeen.greaterThan(0), () => {
      lines.assign(mx_noise_float(vec3(c.mul(14), along.mul(.02), seed.add(21))).mul(.6).add(mx_noise_float(vec3(c.mul(40), along.mul(.03), seed.add(23))).mul(.4)).mul(linesSeen));
    });
    return lines;
  })();

  // ---- The surface's unevenness ----
  // No surface is quite flat: a plating's orange peel, a forging's or a
  // rolling's skin, a soft waving over a millimetre or so and a finer one
  // over a few tenths, seen in a mirror finish as the reflection's wobble
  // (the finer faded where a pixel is wider than it); the sheen, too, a
  // little uneven (below). Chrome's, fifty times finer: its plating levels
  // the metal under it, so what is left is the surface's microstructure,
  // finer than a pixel but in a macro shot, its roughness.
  const footprint = length(abs(dPdx).add(abs(dPdy))).max(1e-5);
  // And a grain finer still, a few hundredths of a millimetre (the
  // plating's crystals, the metal's own), seen close; further, finer than a
  // pixel, a little more roughness instead.
  // (Each worked out only where a pixel can see it: the finer, only close.)
  // (Faint, a third of a degree at most: any more, and a mirror finish
  // turned to a gradient in the studio showed it as blotches, a dirty
  // camouflage, not metal.)
  const seen = (near, far, size = footprint) => float(1).sub(smoothstep(near, far, size));
  const peelFootprint = footprint.mul(u.peelScale);
  const peelSeen = seen(.1, .3, peelFootprint), finerSeen = seen(.03, .08, peelFootprint), grainSeen = seen(.008, .025);
  const peel = Fn(() => {
    const sum = vec3(0).toVar();
    If(peelSeen.greaterThan(0), () => {
      sum.addAssign(mx_noise_vec3(P.mul(u.peelScale.mul(.9)).add(seed.add(31))).mul(.006).mul(peelSeen));
      If(finerSeen.greaterThan(0), () => {
        sum.addAssign(mx_noise_vec3(P.mul(u.peelScale.mul(3.5)).add(seed.add(37))).mul(.0027).mul(finerSeen));
      });
    });
    If(grainSeen.greaterThan(0), () => {
      sum.addAssign(mx_noise_vec3(P.mul(16).add(seed.add(41))).mul(.0047).mul(grainSeen));
    });
    return sum.mul(u.peel).mul(u.detail);
  })();
  const grainRough = float(1).sub(grainSeen).mul(.02).add(float(1).sub(finerSeen).mul(.01)).mul(u.peel).mul(u.detail);

  const slope = radial.mul(ringSlope).add(dir.mul(streakSlope)).add(wave).add(peel).add(longScratches.xyz.add(midScratches.xyz).add(fineScratches.xyz).mul(u.detail));
  const bent = N.sub(slope.sub(N.mul(dot(N, slope)))).normalize();

  // ---- Per surface: how the making left it ----
  // (Rolled threads are burnished smooth; tapped ones rougher; the bolt's
  // end, cut.)
  const roughScale = float(1).add(is(SURFACE.FLAT).mul(.12)).add(is(SURFACE.THREAD).mul(.1))
    .add(is(SURFACE.TAPPED).mul(.4)).add(is(SURFACE.END).mul(.9)).add(is(SURFACE.MARK).mul(.4));
  const roughness = mix(u.roughness.mul(roughScale).mul(uneven).mul(smudge.mul(.35).add(1)).mul(scored.mul(.35).add(1)).mul(blotch.sub(.5).mul(u.peel).mul(.6).add(1)).add(tarnished.mul(.12)).add(grainRough), float(.6), scratched.mul(.85)).clamp(.02, 1);

  // The film (chromate, oxide), thicker and thinner in broad patches.
  const film = float(.5).toVar();
  If(u.iridescence.greaterThan(0), () => {
    film.assign(mx_noise_float(P.mul(.11).add(seed.mul(5))).mul(.5).add(.5).mul(.7).add(mx_noise_float(P.mul(.5).add(seed)).mul(.15).add(.15)));
  });

  return { bent, roughness, scratched, tarnished: tarnished.clamp(0, 1), scored: scored.max(0), film: film.clamp(0, 1) };
}

// The materials for one part (0 the bolt, 1 the nut), its finish set by
// uniforms (no shader is rebuilt when it changes; `variants` below). Its surface is worked
// out in the surface pass (below), once a pixel: in the pre-pass it gives
// only where it is (the depth), its normal as the mesh has it, which
// surface it is and which part; in the picture it reads back the surface
// pass's normal, roughness, scratches, tarnish, lines and film thickness at
// its own pixel
// (the two passes draw the same triangles with the same jitter, so a
// pixel's front surface is the same in both; one behind it, drawn before
// it, reads the front's, and is drawn over).
export function createFinishMaterial(part = 0) {
  const u = {
    color: uniform(new Color(.6, .6, .6)), roughness: uniform(.2), anisotropy: uniform(.3), brushed: uniform(0),
    clearcoat: uniform(0), coatRoughness: uniform(.1), iridescence: uniform(0), ior: uniform(1.6),
    thickness: uniform(new Vector2(200, 300)), tarnish: uniform(0), tarnishColor: uniform(new Color()),
    seed: uniform(0), detail: uniform(1), scratches: uniform(.5), peel: uniform(.5), peelScale: uniform(1), bare: uniform(new Color()), coated: uniform(0)
  };
  const kind = attribute('surface', 'float'), is = k => float(1).sub(abs(kind.sub(k))).saturate();
  const inPrePass = builder => builder.renderer.getMRT()?.has('geometry') === true;
  const here = screenCoordinate.xy;
  const stored = Fn(() => surfaceTextures.surface.load(here))();
  const film = Fn(builder => inPrePass(builder) ? float(.5) : surfaceTextures.roughness.load(here).x)();
  // Brushing and turning spread the highlight across their grooves: three's
  // anisotropy raises the roughness along the direction it is given, here
  // the tangent's other side (the tangent runs along the grooves).
  // (A turned end, whatever the finish, spreads its highlight across the
  // rings: the radial streak a lathe leaves.)
  // (None on the hex's flats: for reflections three bends the normal
  // towards the view, across the grooves, the more the stronger the
  // anisotropy (at .45 four fifths of the way); the flats' grooves all
  // run along the axis, so every flat bent alike and mirrored the same,
  // the hex one tone. Their brushing is in their normals, the streaks.)
  const anisotropy = mix(u.anisotropy, float(.7), is(SURFACE.END)).add(u.brushed.mul(.15)).clamp(0, .95).mul(float(1).sub(is(SURFACE.FLAT)));
  // Three of it: plain metal, under a clear coat (oil, lacquer, the
  // aluminium's sealed anodizing) and under a thin film (the zincs'
  // chromate, the titanium's oxide); no finish has both. (Each costs in
  // the picture, every pixel, whether used or not: the coat and the film,
  // left in every finish, cost four times what the rest of its lighting
  // does. The three are compiled at the start, main.js, so a finish never
  // waits for its shader.)
  const make = ({ coated = false, filmed = false } = {}) => {
    const material = new MeshPhysicalNodeMaterial({ metalness: 1 });
    material.name = 'Finish' + (coated ? ' (coated)' : filmed ? ' (filmed)' : '');
    material.mrtNode = mrt({ geometry: vec4(packNormalToOctahedral(normalViewGeometry), kind, part) });
    material.normalNode = Fn(builder => inPrePass(builder) ? normalViewGeometry : unpackOctahedralToNormal(surfaceTextures.normal.load(here).xy))();
    material.roughnessNode = Fn(builder => inPrePass(builder) ? u.roughness : stored.x)();
    material.colorNode = Fn(builder => inPrePass(builder) ? u.color
      : mix(mix(u.color, u.tarnishColor, stored.z), u.bare, stored.y.mul(u.coated)).mul(float(1).sub(stored.w.mul(.07))))();
    material.anisotropyNode = vec2(0, anisotropy);
    if (coated) { material.clearcoatNode = u.clearcoat; material.clearcoatRoughnessNode = u.coatRoughness; }
    if (filmed) {
      material.iridescenceNode = u.iridescence; material.iridescenceIORNode = u.ior;
      material.iridescenceThicknessNode = mix(u.thickness.x, u.thickness.y, film);
    }
    return material;
  };
  const variants = { plain: make(), coated: make({ coated: true }), filmed: make({ filmed: true }) };

  return {
    material: variants.plain, variants: Object.values(variants), uniforms: u, finish: null,
    set(name, random = Math.random) {
      const f = FINISHES[name];
      this.finish = name;
      this.material = f.clearcoat ? variants.coated : f.iridescence ? variants.filmed : variants.plain;
      const color = f.color === 'anodized' ? DYES[Math.floor(random() * DYES.length)] : f.color;
      u.color.value.setRGB(...color);
      u.roughness.value = f.roughness * (.9 + .2 * random());
      u.anisotropy.value = f.anisotropy ?? 0;
      u.brushed.value = f.brushed ?? 0;
      u.clearcoat.value = f.clearcoat ?? 0;
      u.coatRoughness.value = f.coatRoughness ?? .1;
      u.iridescence.value = f.iridescence ?? 0;
      u.ior.value = f.ior ?? 1.6;
      if (f.thickness === 'titanium') { const t = TITANIUM[Math.floor(random() * TITANIUM.length)]; u.thickness.value.set(t, t * 1.04); }
      else if (f.thickness) u.thickness.value.set(...f.thickness);
      u.tarnish.value = (f.tarnish ?? 0) * (.5 + random());
      u.tarnishColor.value.setRGB(...(f.tarnishColor ?? [0, 0, 0]));
      u.scratches.value = (f.scratches ?? .5) * (.6 + .8 * random());
      u.peel.value = f.peel ?? .5; u.peelScale.value = f.peelScale ?? 1;
      u.coated.value = f.bare ? 1 : 0;
      u.bare.value.setRGB(...(f.bare ?? color));
      u.seed.value = Math.floor(random() * 997);
      return f;
    }
  };
}

// A pair: the bolt's finish and the nut's, most often
// the same, now and then another, as a brass nut on a steel bolt.
export function pickSet(random = Math.random) {
  const pick = list => list[Math.floor(random() * list.length) % list.length];
  const bolt = pick(FINISH_NAMES);
  const nut = random() < .7 ? bolt : pick(FINISH_NAMES);
  return { bolt, nut };
}

// ---- The surface pass ----
// The finishes' surfaces, worked out once a pixel over the pre-pass, as
// three's SSR and the traced reflections are: drawn in the materials, the
// thread's triangles, a pixel or two across, had the GPU (shading in blocks
// of 2 × 2 pixels, a triangle at a time) work them out several times a
// pixel, in the pre-pass and again in the picture. Each pixel: where it is
// (from the depth), its part and surface and its normal (the pre-pass's
// `geometry`), in the part's frame (mm), and how far it moves to the next
// pixel across and down (the rays through them met with the surface's
// plane: what a GPU's derivatives give in the mesh, here exact even where
// the next pixel is another surface). It writes the shading normal (view
// space) and three's roughness (widened where the mesh's normal turns
// within a pixel, as three does in a material) for the reflections, beside
// the film's thickness, and the surface (surfaceOf) for the materials.
// (The film's noise, worked out in the picture, cost its lighting twice
// over.)
const quad = new QuadMesh(), drawing = new Vector2();
let rendererState;
class SurfaceNode extends Node {
  static get type() { return 'SurfaceNode'; }
  constructor(surfaceFn) {
    super('vec4');
    this.updateBeforeType = NodeUpdateType.FRAME;
    this.surfaceFn = surfaceFn;
    this.target = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType, count: 3, minFilter: NearestFilter, magFilter: NearestFilter });
    const [normal, roughness, surface] = this.target.textures;
    normal.name = 'Surface normal'; normal.format = RGFormat;
    roughness.name = 'Surface roughness'; roughness.format = RGFormat; roughness.type = UnsignedByteType;
    surface.name = 'Surface'; surface.type = UnsignedByteType;
    for (const t of this.target.textures) t.minFilter = t.magFilter = NearestFilter;
    this.material = new NodeMaterial();
    this.material.name = 'Surface';
    this.normalNode = passTexture(this, normal);
    this.roughnessNode = passTexture(this, roughness);
    this.surfaceNode = passTexture(this, surface);
    this.built = false;
  }
  updateBefore({ renderer }) {
    rendererState = RendererUtils.resetRendererState(renderer, rendererState);
    renderer.getDrawingBufferSize(drawing);
    this.target.setSize(drawing.x, drawing.y);
    renderer.setMRT(null);
    renderer.setClearColor(0, 0);
    renderer.setRenderTarget(this.target);
    quad.material = this.material;
    quad.name = 'Surface';
    quad.render(renderer);
    RendererUtils.restoreRendererState(renderer, rendererState);
  }
  setup(builder) {
    if (!this.built) {
      this.built = true;
      this.material.contextNode = context(builder.getSharedContext());
      this.material.fragmentNode = this.surfaceFn();
      this.material.needsUpdate = true;
    }
    return this.normalNode;
  }
  dispose() { this.target.dispose(); this.material.dispose(); }
}

// `parts`: the bolt's and the nut's finishes (createFinishMaterial);
// `depth` and `geometry`, the pre-pass's.
export function createSurfacePass({ parts, camera, depth, geometry }) {
  const near = reference('near', 'float', camera), far = reference('far', 'float', camera);
  const projectionInverse = uniform(camera.projectionMatrixInverse);
  // Each part's frame from the camera's (its translation in mm), and back.
  const toPart = [uniform(new Matrix4()), uniform(new Matrix4())], fromPart = [uniform(new Matrix4()), uniform(new Matrix4())];
  // (The normal is the Fn's result; the rest, set by it, beside it: three
  // takes the outputs of several targets only outside a Fn.)
  const roughnessOut = property('vec4', 'surfaceRoughness'), surfaceOut = property('vec4', 'surfaceOut');
  const node = new SurfaceNode(() => mrt({ 'Surface normal': Fn(() => {
    const at = uv(), z = projectionDepth(depth.sample(at).r, near, far).toVar();
    isBackgroundDepth(z).discard();
    const g = geometry.load(screenCoordinate.xy).toVar();
    const nut = g.w.greaterThan(.5);
    const into = (m, v, w) => select(nut, m[1].mul(vec4(v, w)).xyz, m[0].mul(vec4(v, w)).xyz);
    const view = getViewPosition(at, z, projectionInverse).toVar(), normal = unpackOctahedralToNormal(g.xy).toVar();
    // To the next pixel across and down: the ray through it (from the
    // camera, at the origin) met with the surface's plane.
    const plane = dot(view, normal);
    const step = offset => {
      const ray = getViewPosition(at.add(offset), z, projectionInverse);
      const facing = dot(ray, normal);
      return ray.mul(plane.div(select(facing.greaterThanEqual(0), facing.max(1e-7), facing.min(-1e-7)))).sub(view);
    };
    const pixel = vec2(1).div(screenSize);
    const across = step(vec2(pixel.x, 0)), down = step(vec2(0, pixel.y));
    // (Three's widening of the roughness where the mesh's normal turns
    // within a pixel, from its change to the neighbouring pixels in the
    // GPU's block, where they are the same surface: their depth where the
    // plane puts it.)
    const same = (d, expected) => abs(d.z.sub(expected.z)).lessThan(abs(expected.z).mul(.5).add(1e-5));
    const turnX = select(same(dFdx(view), across), abs(dFdx(normal)), vec3(0)), turnY = select(same(dFdy(view), down), abs(dFdy(normal)), vec3(0));
    const turn = max(turnX, turnY), widen = max(max(turn.x, turn.y), turn.z);
    // The part's finish.
    const u = {};
    for (const name of Object.keys(parts[0].uniforms)) u[name] = select(nut, parts[1].uniforms[name], parts[0].uniforms[name]);
    const s = surfaceOf({
      P: into(toPart, view.mul(1000), 1), N: normalize(into(toPart, normal, 0)), kind: g.z,
      dPdx: into(toPart, across.mul(1000), 0), dPdy: into(toPart, down.mul(1000), 0), u
    });
    const bent = normalize(into(fromPart, s.bent, 0));
    roughnessOut.assign(vec4(s.film, s.roughness.max(.0525).add(widen).min(1), 0, 1));
    surfaceOut.assign(vec4(s.roughness, s.scratched, s.tarnished, s.scored));
    return vec4(packNormalToOctahedral(bent), 0, 1);
  })(), 'Surface roughness': roughnessOut, 'Surface': surfaceOut }));
  surfaceTextures.normal = node.normalNode; surfaceTextures.roughness = node.roughnessNode; surfaceTextures.surface = node.surfaceNode;
  return {
    node, normal: node.normalNode, roughness: node.roughnessNode,
    // Each frame, before rendering: where the parts are.
    update({ camera, boltGroup, nut }) {
      camera.updateMatrixWorld();
      [boltGroup, nut].forEach((part, i) => {
        part.updateMatrixWorld();
        toPart[i].value.copy(part.matrixWorld).invert().multiply(camera.matrixWorld);
        fromPart[i].value.copy(toPart[i].value).invert();
        for (const k of [12, 13, 14]) toPart[i].value.elements[k] *= 1000;
      });
    }
  };
}
