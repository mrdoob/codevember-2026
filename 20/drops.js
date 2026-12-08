import { BufferAttribute, BufferGeometry, CustomBlending, Matrix4, Mesh, MeshBasicNodeMaterial, OneFactor, OneMinusSrcAlphaFactor, StorageBufferAttribute } from 'three/webgpu';
import { Continue, Discard, Fn, If, Loop, attribute, cameraFar, cameraNear, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cameraWorldMatrix, cross, exp, float, instanceIndex, max, min, mrt, normalize, positionWorld, reflect, refract, screenUV, select, sqrt, storage, uint, uniform, varyingProperty, vec2, vec3, vec4, viewZToPerspectiveDepth, viewportDepthTexture, viewportSharedTexture } from 'three/tsl';
import { packDew } from './dew.js';

// The dew (dew.js), drawn: each drop a square facing the camera over its
// bound, in whose pixels the drop is traced exactly (a sphere, flattened a
// little along its axis, cut by the surface it stands on):
//   where the line from the eye meets it, and the normal there;
//   Fresnel's reflectance for water (n = 1.333), unpolarised;
//   reflected, the glowing cocoons (spheres of their light, glow.js) where
//          the reflected line meets one, else the night above or, below, the
//          leaf round it;
//   refracted into it, the line goes on to the leaf under it, which is seen
//          there (the picture as drawn so far, copied as the drops are
//          drawn: the leaf under a drop is in it, the drop is not), or, in a
//          drop that is a whole sphere, out through its far side, refracted
//          again (or, past the critical angle, reflected inside), to a
//          cocoon or what is behind;
//   on the leaf under it, the light of each cocoon focused by the drop: rays
//          from the middle of the cocoon refracted at 24 points over the
//          drop (turned a little each frame), each carrying the light
//          falling on its share of the drop, gathered where they reach the
//          leaf, each spread as a Gaussian as wide as the points are apart
//          and the cocoon's size blurs it (0.6 w / √24 and 0.3 R sin α, in
//          quadrature: so it came within a sixth of tracing millions of rays
//          from all over the cocoon, two to three times as bright at the
//          brightest, where at first, the two widths added, it was barely
//          brighter at all); against the light that would reach it without
//          the drop (glow.js): bright where they converge, darker round it.
// (The focusing worked out only for a drop FOCUS_PIXELS or more across on
// screen, where its bright spot can be told from the rest of it, and only
// for the cocoons lit at the time, not the embers, a thirtieth as bright:
// across a smaller drop the spot and the darker ring round it average out.
// At first every drop, of every cocoon: 288 rays a pixel for twelve cocoons,
// and a fifth of the frame for the dew, nearly all of it under a pixel or
// two.)
// A drop smaller than a pixel is drawn a pixel across and as transparent as
// it is smaller (its coverage), its shape traced inside as if it were that
// large; the antialiasing makes a steady point of it.
// What it reflects is made SPARKLE times as bright as Fresnel's says (and
// as much less of what is seen through it, up to all of it reflected): at
// Fresnel's own, a drop under the cocoons showed only a thin arc of their
// light at its far edge, and through it the leaf, much as the leaf round it
// is, and the dew hardly showed. (An exaggeration, for the look.)
const WATER = 1.333, SAMPLES = 24, FOCUS_PIXELS = 5, SPARKLE = 3;

export function createDrops(drops, glow) {
  const count = drops.length;
  const D = storage(new StorageBufferAttribute(packDew(drops), 4), 'vec4', count * 3).toReadOnly();
  const geometry = new BufferGeometry();
  geometry.setAttribute('corner', new BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2));
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const pixelAngle = uniform(1e-3);
  const viewProjection = uniform(new Matrix4()), previousViewProjection = uniform(new Matrix4());
  const vDrop = varyingProperty('uint', 'vDrop'), vMotion = varyingProperty('vec2', 'vMotion');

  // A drop and its bound (the cap's, along its axis). (A bead on the floss
  // where the thread holding it is now, dew.js; `moved`, how far it moved
  // since the frame before.)
  const dropOf = i => {
    const a = D.element(i.mul(3)).toVar(), b = D.element(i.mul(3).add(1)), c = D.element(i.mul(3).add(2)).toVar();
    // (Posed only for those held: with a select, as at first, every drop was
    // worked out as a bead, twice, at every corner.)
    const held = c.z.greaterThan(.5), code = uint(c.z.sub(1).max(0)).toVar();
    const centre = a.xyz.toVar();
    If(held, () => { centre.assign(glow.held(code, a.xyz)); });
    const moved = () => { const before = a.xyz.toVar(); If(held, () => { before.assign(glow.held(code, a.xyz, true)); }); return centre.sub(before); };
    const R = a.w, axis = b.xyz, cos = b.w, squash = c.x, onLeaf = c.y;
    const lo = squash.mul(R).mul(cos), hi = squash.mul(R);
    const lateral = select(cos.lessThan(0), R, R.mul(sqrt(cos.mul(cos).oneMinus().max(0))));
    const middle = centre.add(axis.mul(lo.add(hi).mul(.5))), half = hi.sub(lo).mul(.5);
    const bound = sqrt(lateral.mul(lateral).add(half.mul(half)));
    // Drawn at least a pixel across: how much larger than it is.
    const grow = max(float(1), pixelAngle.mul(cameraPosition.sub(middle).length()).mul(.55).div(bound));
    // The square brought nearer the eye, each corner along its own line from
    // it, by this much: as near as the front of the drop, so that what hides
    // all of the drop hides its pixels before they are worked out, and
    // covering the pixels it covered. (The rest are tested in colorNode. With
    // the drop's own depth written instead, as at first, every pixel of every
    // square was worked out, hidden or not: 2.1 of the dew's 5 ms in a view
    // of 1100 × 500.)
    const nearer = bound.div(middle.sub(cameraPosition).dot(cameraWorldMatrix.element(2).xyz.negate())).oneMinus().max(.05);
    return { centre, R, axis, cos, squash, onLeaf, middle, bound, grow, nearer, moved };
  };

  const material = new MeshBasicNodeMaterial();
  material.name = 'Dew';
  material.positionNode = Fn(() => {
    const d = dropOf(instanceIndex), corner = attribute('corner', 'vec2');
    vDrop.assign(instanceIndex);
    const right = cameraWorldMatrix.element(0).xyz, up = cameraWorldMatrix.element(1).xyz;
    const p = d.middle.add(right.mul(corner.x).add(up.mul(corner.y)).mul(d.bound.mul(d.grow).mul(1.03))).toVar();
    const a = viewProjection.mul(vec4(p, 1)), b = previousViewProjection.mul(vec4(p.sub(d.moved()), 1));
    vMotion.assign(a.xy.div(a.w).sub(b.xy.div(b.w)));
    return cameraPosition.add(p.sub(cameraPosition).mul(d.nearer));
  })();

  // Along the axis scaled by 1 / squash (the drop a sphere in it).
  const unsquash = (v, axis, squash) => v.add(axis.mul(v.dot(axis).mul(squash.reciprocal().sub(1))));
  // Where a line meets a sphere (centre, radius) first, or -1.
  const meetSphere = (o, d, centre, radius) => {
    const oc = o.sub(centre), b = oc.dot(d), c = oc.dot(oc).sub(radius.mul(radius)), disc = b.mul(b).sub(c);
    const t = b.negate().sub(sqrt(disc.max(0)));
    return select(disc.greaterThan(0).and(t.greaterThan(0)), t, float(-1));
  };
  // Fresnel's reflectance at a water surface, unpolarised (cos of the angle
  // in air).
  const fresnel = cosI => {
    const c = cosI.clamp(0, 1), sin2t = c.mul(c).oneMinus().div(WATER * WATER), cosT = sqrt(sin2t.oneMinus().max(0));
    const rs = c.sub(cosT.mul(WATER)).div(c.add(cosT.mul(WATER))), rp = c.mul(WATER).sub(cosT).div(c.mul(WATER).add(cosT));
    return rs.mul(rs).add(rp.mul(rp)).mul(.5);
  };
  // What is seen along a line: the nearest glowing cocoon, else the night
  // above or `below` under the horizon. And whether a cocoon was met.
  const seenAlong = (o, d, below) => {
    const near = float(1e9).toVar(), light = vec3(0).toVar();
    Loop({ start: 0, end: glow.count, type: 'int', name: 'gi' }, ({ gi: k }) => {
      const s = glow.spheres.element(k), t = meetSphere(o, d, s.xyz, s.w.mul(.97));
      If(t.greaterThan(0).and(t.lessThan(near)), () => {
        near.assign(t);
        // Darker towards its outline, as the shells are (materials.js).
        const n = o.add(d.mul(t)).sub(s.xyz).normalize(), mu = n.dot(d).negate().clamp(0, 1);
        light.assign(glow.radiance.element(k).xyz.mul(mu.pow(.7).mul(.78).add(.22)));
      });
    });
    return { light: select(near.lessThan(1e8), light, select(d.y.greaterThan(0), glow.sky, below)), hit: near.lessThan(1e8) };
  };
  const toScreen = p => {
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(p, 1)), ndc = clip.xy.div(clip.w);
    return vec2(ndc.x.mul(.5).add(.5), ndc.y.mul(-.5).add(.5));
  };

  material.colorNode = Fn(() => {
    const d = dropOf(vDrop), { centre, R, axis, cos, squash } = d;
    // The line from the eye, through the pixel as if the drop were drawn
    // its own size (on the square where it was before it was brought nearer).
    const onSquare = cameraPosition.add(positionWorld.sub(cameraPosition).div(d.nearer));
    const virtual = d.middle.add(onSquare.sub(d.middle).div(d.grow));
    const o = cameraPosition, dir = virtual.sub(o).normalize().toVar();
    const oc = o.sub(centre), os = unsquash(oc, axis, squash), ds = unsquash(dir, axis, squash);
    const A = ds.dot(ds), B = os.dot(ds), C = os.dot(os).sub(R.mul(R)), disc = B.mul(B).sub(A.mul(C));
    If(disc.lessThan(0), () => { Discard(); });
    const t = B.negate().sub(sqrt(disc.max(0))).div(A);
    const h = oc.add(dir.mul(t)).toVar(), base = squash.mul(R).mul(cos).toVar();
    // Under the base: the leaf is in front of the drop there.
    If(t.lessThan(0).or(h.dot(axis).lessThan(base.sub(R.mul(1e-3)))), () => { Discard(); });
    // Hidden by what is in front of the drop itself (what is drawn so far,
    // its depth copied as the drops are drawn).
    const depth = viewZToPerspectiveDepth(cameraViewMatrix.mul(vec4(centre.add(h), 1)).z, cameraNear, cameraFar);
    If(depth.greaterThan(viewportDepthTexture(screenUV).x), () => { Discard(); });
    const N = normalize(unsquash(unsquash(h, axis, squash), axis, squash)).toVar(), hit = centre.add(h).toVar();
    const F = fresnel(N.dot(dir).negate());
    // Refracted in; then to the leaf under it, or out through its far side.
    const inside = refract(dir, N, 1 / WATER).toVar();
    const hs = unsquash(h, axis, squash), is = unsquash(inside, axis, squash);
    const a2 = is.dot(is), b2 = hs.dot(is), c2 = hs.dot(hs).sub(R.mul(R));
    const far = b2.negate().add(sqrt(b2.mul(b2).sub(a2.mul(c2)).max(0))).div(a2);
    const down = inside.dot(axis), toBase = select(down.lessThan(-1e-4), base.sub(h.dot(axis)).div(down.min(-1e-4)), float(1e9));
    const onBase = cos.greaterThan(-.99).and(toBase.lessThan(far)).toVar();
    const exit = h.add(inside.mul(far)), exitNormal = normalize(unsquash(unsquash(exit, axis, squash), axis, squash));
    const outward = refract(inside, exitNormal.negate(), WATER).toVar();
    const out = select(outward.dot(outward).greaterThan(.5), outward, reflect(inside, exitNormal.negate())).normalize().toVar();
    const ground = centre.add(h).add(inside.mul(toBase)).toVar();
    const exitWorld = centre.add(exit).toVar();
    // The one look at the picture behind: the leaf under it, or what is
    // beyond along the line out.
    const behindAt = select(onBase, ground, exitWorld.add(out.mul(R.mul(4).add(.004)))).toVar();
    const behind = viewportSharedTexture(toScreen(behindAt)).rgb.toVar();
    const through = seenAlong(exitWorld, out, behind);
    // The light focused on the leaf under it.
    const focus = float(1).toVar();
    const across = d.bound.mul(2).div(pixelAngle.mul(cameraPosition.sub(d.middle).length()));
    If(onBase.and(d.onLeaf.greaterThan(.5)).and(across.greaterThan(FOCUS_PIXELS)), () => {
      const e1 = normalize(cross(axis, select(axis.y.abs().lessThan(.9), vec3(0, 1, 0), vec3(1, 0, 0)))), e2 = cross(axis, e1);
      const seenAt = glow.bakedSeen(ground), lensed = float(0).toVar(), plain = float(0).toVar(), turn = glow.jitter().toVar();
      const width = R.mul(sqrt(cos.mul(cos).oneMinus().max(0))).toVar();
      Loop({ start: 0, end: glow.count, type: 'int', name: 'ci' }, ({ ci: k }) => {
        If(glow.radiance.element(k).w.lessThan(glow.sheenFrom), () => { Continue(); });
        const s = glow.capsule(k, centre), toLight = s.centre.sub(centre), far2 = toLight.dot(toLight), l = toLight.div(sqrt(far2));
        const sin2 = s.radius.mul(s.radius).div(far2).min(1), L = glow.radiance.element(k).xyz.dot(vec3(.2126, .7152, .0722)).mul(seenAt(k));
        plain.addAssign(L.mul(glow.sphereForm(axis.dot(l), sin2).mul(s.ends).add(s.line(axis))));
        const facing = sin2.mul(Math.PI).mul(s.ends).add(s.facing).toVar();
        // Spread by how finely it is sampled, and by the light's own size.
        const spread = sqrt(width.mul(.6 / Math.sqrt(SAMPLES)).pow(2).add(sqrt(sin2).mul(R).mul(.3).pow(2))), norm = spread.mul(spread).mul(2 * Math.PI).reciprocal();
        const share = R.mul(R).mul(cos.oneMinus()).mul(2 * Math.PI / SAMPLES);
        Loop({ start: 0, end: SAMPLES, type: 'int', name: 'cs' }, ({ cs: j }) => {
          const ca = float(1).sub(cos.oneMinus().mul(float(j).add(turn).div(SAMPLES))), sa = sqrt(ca.mul(ca).oneMinus().max(0)), phi = float(j).mul(2.39996323).add(turn.mul(2 * Math.PI));
          const m = e1.mul(phi.cos().mul(sa)).add(e2.mul(phi.sin().mul(sa))).add(axis.mul(ca));
          const S = m.mul(R).sub(axis.mul(m.dot(axis).mul(R).mul(squash.oneMinus()))), Ns = normalize(unsquash(unsquash(S, axis, squash), axis, squash));
          const cosI = Ns.dot(l);
          If(cosI.greaterThan(0), () => {
            const ray = refract(l.negate(), Ns, 1 / WATER), dn = ray.dot(axis);
            If(dn.lessThan(-1e-3), () => {
              const Q = S.add(ray.mul(base.sub(S.dot(axis)).div(dn))), gap = Q.sub(ground.sub(centre)), d2 = gap.dot(gap);
              lensed.addAssign(L.mul(facing).mul(cosI).mul(fresnel(cosI).oneMinus()).mul(share).mul(norm).mul(exp(d2.div(spread.mul(spread)).mul(-.5))));
            });
          });
        });
      });
      const around = glow.sky.dot(vec3(.2126, .7152, .0722)).mul(Math.PI);
      focus.assign(lensed.add(around).div(plain.add(around)).clamp(0, 30));
    });
    const transmitted = select(onBase, behind.mul(focus), through.light);
    const reflected = seenAlong(hit, reflect(dir, N), behind.mul(.8)).light;
    const coverage = d.grow.mul(d.grow).reciprocal(), shine = F.mul(SPARKLE).min(1);
    return reflected.mul(shine).add(transmitted.mul(shine.oneMinus())).mul(coverage);
  })();
  material.opacityNode = Fn(() => { const d = dropOf(vDrop); return d.grow.mul(d.grow).reciprocal(); })();
  material.mrtNode = mrt({ velocity: vMotion });
  material.transparent = true;
  material.depthWrite = false;
  material.blending = CustomBlending;
  material.blendSrc = OneFactor; material.blendDst = OneMinusSrcAlphaFactor;

  const mesh = new Mesh(geometry, material);
  mesh.name = 'Dew';
  mesh.frustumCulled = false;
  mesh.count = count;
  // (Before the floss: drawn after it, they would hide the threads in front
  // of them, which write no depth.)
  mesh.renderOrder = -1;
  const matrix = new Matrix4();
  let first = true;
  return {
    mesh, count, statics: [D.value],
    // For a view of `fov` degrees (vertical) drawn `height` pixels high.
    setView(fov, height) { pixelAngle.value = 2 * Math.tan(fov * Math.PI / 360) / height; },
    update(camera) {
      matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      previousViewProjection.value.copy(first ? matrix : viewProjection.value);
      viewProjection.value.copy(matrix);
      first = false;
    }
  };
}
