import { BufferAttribute, BufferGeometry, AddEquation, CustomBlending, IndirectStorageBufferAttribute, Matrix4, Mesh, MeshBasicNodeMaterial, OneFactor, Scene, StorageBufferAttribute, Vector2, Vector3 } from 'three/webgpu';
import { Fn, If, Loop, atomicAdd, atomicStore, exp, float, hash, instanceIndex, ivec2, max, perspectiveDepthToViewZ, screenCoordinate, select, sin, smoothstep, storage, uint, uniform, varyingProperty, vec2, vec3, vec4, vertexIndex } from 'three/tsl';
import { LOOP } from './timeline.js';
import { MIST } from './glow.js';

// Spores in the air, as in day 16's grove: the moss's, from its capsules, and
// motes of dust, floating over the clearing, each catching the cocoons'
// light (glow.js) as it passes them; and one in GLOWING of them glowing
// itself, a spore of the glowing moss. COUNT of them, in a box BOX across
// and LOW to HIGH over the floor (the glowing ones in its lower half), about
// the middle.
//   float    the air is still: each wanders about where it is, a centimetre
//            or two over half a minute and less over a few seconds (a few
//            sines, each a whole number of times round a loop), and half of
//            them sink, half rise, once through the box a loop (2.5 mm/s,
//            about a spore of 10 μm's terminal speed, by Stokes's law),
//            going out at the top or the floor and in at the other.
//            Everything a function of the loop's time, as the rest is: no
//            state, and a loop later each is where it was. (Carried by the
//            gusts, as at first, 40 cm in the strongest, they swept across
//            the view.)
//   light    each cocoon's light on it (a sphere of its radiance, glow.js:
//            L π (R / d)², unless another cocoon is in the way), scattered
//            to the eye as a spore scatters it, mostly forward
//            (Henyey–Greenstein, g 0.6), by its cross-section; dimmed by the
//            mist on its way. Drawn BRIGHT times as bright as a mote of
//            0.1 mm would be (a spore of 10 μm scatters a hundredth of that:
//            as they are, they would not show, as they do not to the eye
//            until a light beside them picks them out; drawn so, as day 16's
//            were, they glitter round the pile), times `gain` (settings.js,
//            Spore light), each a little brighter or dimmer as it turns.
//   glow     the glowing ones, the moss's colour where they are, brighter
//            over the moss where it is glowing now (glow.mossPulse), each
//            swelling and fading slowly: SHINE cd at most, a soft green
//            point in focus, a faint disc out of it.
//   near     dimmer the nearer the lens, to a tenth within 4 cm of it:
//            there they are large discs, out of focus, in front of the
//            pile (as bright as their light made them, as at first, they
//            hung over it as a haze of blots).
//   drawn   after the lens's blur (lens.js), as a point of light is out of
//            focus: its light spread evenly over its circle of confusion
//            (as the blur's, post-processing.js), a pixel and a half across
//            at least, so that one in focus is not lost between pixels
//            (in focus, not a speck that flickers as it crosses them), and
//            hidden where what is drawn there is nearer; and before the
//            glare, which spreads a bright one's light a little round it.
//            Each worked out once a frame, in a compute pass, and those that
//            show listed for the draw (as the moss's instances are,
//            vegetation.js), a few thousand of them: those that would add less
//            than a tenth of the night's light to any pixel, or are out of
//            view, are not drawn at all. (Worked out at each corner of each,
//            in the draw itself, as at first, they took 1.25 ms a frame.)
export const COUNT = 1 << 17, BOX = 1.2, LOW = .002, HIGH = .3, BRIGHT = 40, GLOWING = 12, SHINE = 6e-5, MOST_SHOWN = 1 << 15;
const TAU = Math.PI * 2, DISC = .55, FAINT = .75;

export function createSpores(glow, depth, lens, { count = COUNT } = {}) {
  const time = uniform(0), gain = uniform(1), pixelAngle = uniform(1e-3), resolution = uniform(new Vector2(1, 1));
  const projection = uniform(new Matrix4()), viewMatrix = uniform(new Matrix4()), eyeAt = uniform(new Vector3()), near = uniform(.01), far = uniform(100);
  const vCentre = varyingProperty('vec4', 'vSpore'), vLight = varyingProperty('vec3', 'vSporeLight');
  // Those shown this frame: where on the screen (pixels), their disc's
  // radius, their depth; their light in a pixel. And the draw's arguments,
  // their count among them.
  const shownBuffer = new StorageBufferAttribute(new Float32Array(MOST_SHOWN * 8), 4), listed = storage(shownBuffer, 'vec4', MOST_SHOWN * 2);
  const args = new IndirectStorageBufferAttribute(new Uint32Array([6, 0, 0, 0]), 4), drawArgs = storage(args, 'uint', 4).toAtomic();
  const reset = Fn(() => { atomicStore(drawArgs.element(1), uint(0)); })().compute(1);

  // Eddies: a few sines, each a whole number of times round a loop.
  const eddy = (s, r, amplitudes, cycles) => {
    let sum = float(0);
    amplitudes.forEach((amplitude, k) => { sum = sum.add(sin(s.mul(TAU * cycles[k] / LOOP).add(r(k).mul(TAU))).mul(amplitude)); });
    return sum;
  };

  const simulate = Fn(() => {
    const i = instanceIndex;
    const r = k => hash(i.add(uint(k * count)));
    const glowing = r(7).lessThan(1 / GLOWING).toVar();
    // Where it wanders about, and how high.
    const wx = r(0).sub(.5).mul(BOX).add(eddy(time, k => r(10 + k), [.012, .006, .003], [3, 8, 19]));
    const wz = r(1).sub(.5).mul(BOX).add(eddy(time, k => r(20 + k), [.012, .006, .003], [4, 9, 23]));
    // Sinking or rising, once through the box a loop, as it wanders.
    const span = float(HIGH - LOW).mul(select(glowing, float(.5), float(1))).toVar();
    const way = select(r(6).lessThan(.5), float(-1), float(1));
    const up = r(2).add(time.div(LOOP).mul(way)).add(eddy(time, k => r(30 + k), [.006, .003, .0015], [5, 13, 29]).div(span)).fract().toVar();
    const p = vec3(wx, up.mul(span).add(LOW), wz).toVar();
    // (Fading in and out at the top of the box and the floor.)
    const shown = smoothstep(0, .06, up).mul(smoothstep(1, .88, up)).toVar();

    // On the screen, and its disc there (full-resolution pixels): DISC of the
    // lens's blur, so that the motes are small points of light, not the
    // lens's wide soft discs; and each pixel of it as bright as the blur's
    // own would be, times FAINT, so that they are faint, the light behind
    // showing through. (At the blur's own size, as at first, the nearer ones
    // were blobs across the view; with all their light in the smaller disc,
    // as next, three times as bright, solid dots.)
    const view = viewMatrix.mul(vec4(p, 1)).toVar(), z = view.z.negate();
    const clip = projection.mul(view).toVar(), ndc = clip.xy.div(clip.w).toVar();
    const disc = lens.k.mul(2).mul(z.sub(lens.focus).abs()).div(z).min(lens.most * 2), whole = max(disc, .75).toVar(), radius = max(disc.mul(DISC), .75).toVar();
    const centre = vec2(ndc.x.mul(.5).add(.5).mul(resolution.x), ndc.y.mul(-.5).add(.5).mul(resolution.y)).toVar();
    const reach = radius.add(1.5);
    const inView = centre.x.greaterThan(reach.negate()).and(centre.y.greaterThan(reach.negate())).and(centre.x.lessThan(resolution.x.add(reach))).and(centre.y.lessThan(resolution.y.add(reach)));
    // Lit only if it is in front of the eye and in view: no other is drawn.
    // (Every one lit, as at first, 131,072 of them for the 1,300 or so
    // drawn, the spores took 2.0 ms a frame in a view of 1100 × 500, not 1.3.)
    If(z.greaterThan(near).and(inView), () => {
      // The cocoons' light on it, scattered towards the eye; past the other
      // cocoons (`shadowed`), or not.
      const toEye = eyeAt.sub(p).toVar(), D = toEye.length().toVar(), eye = toEye.div(D).toVar();
      const lit = shadowed => {
        const light = vec3(0).toVar();
        Loop({ start: 0, end: glow.count, type: 'int', name: shadowed ? 'sk' : 'uk' }, ({ [shadowed ? 'sk' : 'uk']: k }) => {
          const s = glow.capsule(k, p), toLight = s.centre.sub(p), d = toLight.length(), from = toLight.div(d).toVar();
          // (Inside a cocoon, it is not seen.)
          if (!shadowed) shown.mulAssign(smoothstep(s.radius, s.radius.mul(1.15), d));
          const seen = float(1).toVar();
          if (shadowed) Loop({ start: 0, end: glow.count, type: 'int', name: 'so' }, ({ so: j }) => {
            If(j.notEqual(k), () => {
              const o = glow.spheres.element(j), to = o.xyz.sub(p), t = to.dot(from).clamp(0, d.sub(s.radius)), off = to.sub(from.mul(t));
              seen.mulAssign(smoothstep(o.w.mul(.8), o.w.mul(1.05), off.length()));
            });
          });
          const cosine = from.dot(eye).negate(), g = .6;
          const phase = float(1 - g * g).div(float(1 + g * g).sub(cosine.mul(2 * g)).pow(1.5).mul(4 * Math.PI));
          light.addAssign(glow.radiance.element(k).xyz.mul(s.radius.mul(s.radius).div(d.mul(d)).min(1).mul(Math.PI).mul(s.ends).add(s.facing)).mul(phase).mul(seen));
        });
        return light;
      };
      // Its cross-section (m²): a mote of 0.1 mm, some larger, some smaller;
      // turning as it goes.
      const size = r(3).mul(2.2).sub(1.1).exp().toVar();
      const turning = sin(time.mul(TAU / LOOP).mul(r(4).mul(50).floor().add(40)).add(r(5).mul(TAU))).mul(.35).add(.65);
      const scatter = float(1.6e-8 * BRIGHT).mul(size).mul(turning).toVar();
      // Its own glow (cd), if it is one of the glowing ones.
      const own = vec3(0).toVar();
      If(glowing, () => {
        const swell = sin(time.mul(TAU / LOOP).mul(r(8).mul(9).floor().add(6)).add(r(9).mul(TAU))).mul(.4).add(.6);
        own.assign(glow.mossTint(p.xz).mul(glow.mossPulse(p.xz).mul(swell).mul(size.sqrt()).mul(SHINE)));
      });

      // Its light in a pixel, spread evenly over its disc (cd/m²). (The light
      // past the other cocoons worked out only for those that would show
      // without them, a few in a hundred.)
      const unshadowed = lit(false);
      const close = smoothstep(.04, .16, D).mul(.9).add(.1);
      const spread = gain.mul(FAINT).mul(shown).mul(close).mul(exp(D.mul(-MIST)))
        .div(D.mul(D).mul(pixelAngle.mul(pixelAngle)).mul(whole.mul(whole).add(1 / 12).mul(Math.PI))).toVar();
      const each = unshadowed.mul(scatter).add(own).mul(spread).toVar();
      const faint = () => each.dot(vec3(.2126, .7152, .0722)).lessThan(2);
      If(faint().not(), () => { each.assign(lit(true).mul(scatter).add(own).mul(spread)); });
      If(faint().not(), () => {
        const slot = atomicAdd(drawArgs.element(1), uint(1));
        If(slot.lessThan(uint(MOST_SHOWN)), () => {
          listed.element(slot.mul(2)).assign(vec4(centre, radius, z));
          listed.element(slot.mul(2).add(1)).assign(vec4(each, 0));
        });
      });
    });
  })().compute(count);

  const material = new MeshBasicNodeMaterial();
  material.name = 'Spores';
  material.vertexNode = Fn(() => {
    const a = listed.element(instanceIndex.mul(2)).toVar(), b = listed.element(instanceIndex.mul(2).add(1));
    vCentre.assign(a);
    vLight.assign(b.xyz);
    // Two triangles, a square round its disc.
    const c = vertexIndex.mod(uint(6)), right = c.equal(uint(1)).or(c.equal(uint(2))).or(c.equal(uint(4))), top = c.equal(uint(2)).or(c.equal(uint(4))).or(c.equal(uint(5)));
    const corner = vec2(select(right, float(1), float(-1)), select(top, float(1), float(-1)));
    const ndc = vec2(a.x.div(resolution.x).mul(2).sub(1), a.y.div(resolution.y).mul(-2).add(1));
    const out = vec4(ndc.add(corner.mul(a.z.add(1.5)).mul(2).div(resolution)), .5, 1).toVar();
    // (Past the most listed: none.)
    If(instanceIndex.greaterThanEqual(uint(MOST_SHOWN)), () => { out.assign(vec4(2, 2, 2, 1)); });
    return out;
  })();
  material.fragmentNode = Fn(() => {
    const c = vCentre, q = screenCoordinate.xy;
    const cover = c.z.add(.5).sub(q.sub(c.xy).length()).clamp(0, 1);
    const behind = perspectiveDepthToViewZ(depth.load(ivec2(q)).r, near, far).negate();
    const clear = smoothstep(c.w.mul(-.01), c.w.mul(.01), behind.sub(c.w));
    return vec4(vLight.mul(cover).mul(clear), 1);
  })();
  material.transparent = true;
  material.depthTest = false; material.depthWrite = false;
  material.blending = CustomBlending;
  material.blendSrc = material.blendDst = OneFactor; material.blendEquation = AddEquation;
  material.blendSrcAlpha = material.blendDstAlpha = OneFactor;

  const geometry = new BufferGeometry();
  // (three counts vertices by a position attribute; the shader makes its own.)
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(18), 3));
  geometry.setIndirect(args);
  const mesh = new Mesh(geometry, material);
  mesh.name = 'Spores';
  mesh.frustumCulled = false;
  const scene = new Scene();
  scene.add(mesh);
  const size = new Vector2();
  let camera = null;
  return {
    mesh, count, time, gain, simulate,
    // Each frame, before the picture: the loop's time, the camera (its
    // projection unjittered: drawn after the antialiasing).
    // (Its world matrix up to date.)
    update(renderer, t, cam) {
      camera = cam;
      time.value = t;
      projection.value.copy(cam.projectionMatrix);
      viewMatrix.value.copy(cam.matrixWorldInverse);
      eyeAt.value.setFromMatrixPosition(cam.matrixWorld);
      near.value = cam.near; far.value = cam.far;
      renderer.getDrawingBufferSize(size);
      resolution.value.copy(size);
      pixelAngle.value = 2 * Math.tan(cam.fov * Math.PI / 360) / size.y;
      renderer.compute(reset);
      renderer.compute(simulate);
    },
    // Drawn over the lens's blur (lens.js calls it, its target set).
    draw(renderer) { if (camera) renderer.render(scene, camera); },
    // How many were drawn last (read back from the GPU).
    async shown(renderer) { return new Uint32Array(await renderer.getArrayBufferAsync(args))[1]; },
    dispose() { geometry.dispose(); material.dispose(); }
  };
}
