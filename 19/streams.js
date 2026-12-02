import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, Matrix4, Mesh, MeshBasicNodeMaterial, Sphere, Vector3 } from 'three/webgpu';
import { attribute, cameraPosition, exp, float, mix, mrt, mx_noise_float, output, smoothstep, texture, uniform, varying, vec2, vec3, vec4 } from 'three/tsl';
import { BEAMS, LENGTH, apart, centre, depth, floorHeight, sunDirection, walkingCentre, wrap } from './canyon.js';
import { locate } from './viewer.js';
import { ROCK } from './materials.js';

// Sand falling from above: wherever sand drifts to the lip of the crack or
// of a ledge, it pours over in thin streams that fan out as they fall, a
// centimetre or so across where they leave the rock and a hand's width or
// more by the time they reach the floor. Seen in the shade they are faint
// pale threads; where one falls through a beam it catches the sun and
// glows (as in the photographs, where the guides throw it up to show the
// light). In each beam one or two fall through the sunlit column a few
// metres up; a few more fall in the shade along the slot, off the walking
// line.
//
// Each is a ribbon turned to face the camera about its vertical axis, from
// where it leaves the rock (the highest point straight above the sand that
// is still in the slot: the rim, or the underside of an overhang) down to
// the sand. Its light: sand grains scattering the sun where the shadow map
// says it reaches, forwards more than back (as the dust does), and a
// little of the light from above everywhere; added to the frame, as thin
// streams of grains hide little behind them. Five threads to a stream,
// spreading as they fall; the grains streak downwards at about the speed
// such fine sand falls at (a couple of metres a second, held back by the
// air), in dashes, and the flow comes and goes.
const SEGMENTS = 64, FALL = 2.4, SAND = new Color(...ROCK.sand);

// The highest point straight above (t, u) that is still inside the slot,
// climbing from the sand in steps of 20 cm, and the sand under it.
function column(t, u, slot) {
  const s = {}, bottom = floorHeight(t, u), top = depth(t) - .15;
  let y = bottom + .3;
  for (; y < top; y += .2) {
    slot(t, y, s);
    if (u < s.centre - s.left + .03 || u > s.centre + s.right - .03) break;
  }
  return { bottom, top: Math.min(y, top) };
}
function random(seed) { return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; }

function sources(slot) {
  const out = [], next = random(7), c = {};
  const k = 1 / sunDirection.y;
  for (const beam of BEAMS) {
    // Through the main beam (and now and then a smaller one), crossing it
    // three to seven metres up.
    centre(beam.floorT, c);
    beam.lines.forEach(({ dt, size }, i) => {
      if (i > 0 && next() < .5) return;
      const h = 3 + 4 * next(), x0 = beam.x + c.tx * dt, z0 = beam.z + c.tz * dt;
      const x = x0 + sunDirection.x * h * k + (next() - .5) * .3 * size, z = z0 + sunDirection.z * h * k + (next() - .5) * .3 * size;
      const at = locate({ x, z }, beam.floorT), { bottom, top } = column(at.t, at.u, slot);
      if (top - bottom > 4) out.push({ x, z, top, bottom, seed: next() * 100, flow: .8 + .4 * next() });
    });
  }
  // In the shade: every 15 m or so round the loop, away from the beams,
  // near one wall, off the walking line, where the sand has far enough to
  // fall.
  for (let i = 0; i < 10; i++) {
    const t = wrap((i + next()) * LENGTH / 10);
    if (BEAMS.some(beam => apart(beam.floorT, t) < 6)) continue;
    const s = slot(t, 1, {}), walk = walkingCentre(t);
    let best = null;
    for (const side of [-1, 1]) for (const f of [.15, .3]) {
      const u = side < 0 ? s.centre - s.left + f : s.centre + s.right - f;
      if (Math.abs(u - walk) < .6) continue;
      const col = column(t, u, slot);
      if (col.top - col.bottom > 8 && (!best || col.top > best.top)) best = { u, ...col };
    }
    if (!best) continue;
    centre(t, c);
    out.push({ x: c.x + c.nx * best.u, z: c.z + c.nz * best.u, top: best.top, bottom: best.bottom, seed: next() * 100, flow: .5 + .4 * next() });
  }
  return out;
}

// `slot`: the walls as worn (canyon-geometry.js, wornSlot()).
export function createStreams(sun, settings, slot) {
  const list = sources(slot), rows = SEGMENTS + 1, count = list.length * rows * 2;
  const stream = new Float32Array(count * 4), place = new Float32Array(count * 4), index = [];
  list.forEach((s, n) => {
    for (let r = 0; r < rows; r++) for (let side = 0; side < 2; side++) {
      const i = (n * rows + r) * 2 + side;
      stream.set([s.x, s.z, s.top, s.bottom], i * 4);
      place.set([side * 2 - 1, r / SEGMENTS, s.seed, s.flow], i * 4);
    }
    for (let r = 0; r < SEGMENTS; r++) { const a = (n * rows + r) * 2; index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('stream', new BufferAttribute(stream, 4));
  geometry.setAttribute('place', new BufferAttribute(place, 4));
  geometry.setIndex(index);
  geometry.boundingSphere = new Sphere(new Vector3(), 1e4);

  const time = uniform(0), shadowMatrix = uniform(new Matrix4()), toSun = uniform(new Vector3()), sunlight = uniform(new Color()), skylight = uniform(new Color());
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, fog: false });
  material.name = 'Sand streams';
  const s = attribute('stream', 'vec4'), pl = attribute('place', 'vec4');
  const fallen = pl.y.mul(s.z.sub(s.w));
  // The spread of a stream (one sigma), metres, by how far it has fallen.
  const spread = d => d.max(0).pow(.75).mul(.014).add(.005);
  const half = spread(s.z.sub(s.w)).mul(3.5).add(.03);
  // Turned to the camera about the vertical.
  const toCamera = cameraPosition.xz.sub(s.xy), across2 = vec2(toCamera.y.negate(), toCamera.x).normalize();
  const world = vec3(s.x, mix(s.z, s.w, pl.y), s.y).add(vec3(across2.x, 0, across2.y).mul(pl.x.mul(half)));
  material.positionNode = world;
  const vWorld = varying(world), vAcross = varying(pl.x.mul(half)), vFallen = varying(fallen);
  const seed = varying(pl.z), flow = varying(pl.w);

  material.colorNode = (() => {
    const d = vFallen, sigma = spread(d), a = vAcross;
    // Five threads, wandering apart as they fall, each broken into
    // dashes of grains streaking down.
    let threads = float(0);
    for (let k = 0; k < 5; k++) {
      const wander = mx_noise_float(vec3(d.mul(.35), seed.add(k * 7.1), time.mul(.05))).mul(sigma.mul(1.4));
      const offset = float((k - 2) * .55).mul(sigma).add(wander), width = sigma.mul(.3).add(.0012);
      const dashes = smoothstep(-.2, .45, mx_noise_float(vec3(seed.add(k * 3.3), d.sub(time.mul(FALL)).mul(.9), k * 1.7)));
      threads = threads.add(exp(a.sub(offset).div(width).pow(2).negate()).mul(dashes).mul([1, .8, .65, .5, .4][k]));
    }
    const haze = exp(a.div(sigma.mul(1.5)).pow(2).negate()).mul(.12);
    // Grains streaking down; the flow comes and goes.
    const streak = mx_noise_float(vec3(a.mul(70), d.sub(time.mul(FALL)).mul(2.5), seed)).mul(.45).add(.6).max(0);
    // (A change in the flow at the lip reaches each point as long after as
    // the sand takes to fall there.)
    const pulse = smoothstep(-.35, .35, mx_noise_float(vec3(time.sub(d.div(FALL)).mul(.11), seed, 0)));
    const thinning = smoothstep(0, .4, d).mul(.6).add(.4).mul(float(1).div(sigma.div(.004).sqrt()));
    const cover = threads.add(haze).mul(streak).mul(pulse).mul(thinning).mul(flow).mul(.055);
    // Sun where the shadow map lets it through, scattered forwards.
    const sc = shadowMatrix.mul(vec4(vWorld, 1)).xyz;
    const lit = texture(sun.shadow.map.depthTexture, vec2(sc.x, sc.y.oneMinus())).compare(sc.z);
    const view = cameraPosition.sub(vWorld).normalize(), cosine = view.dot(toSun).negate();
    const g = .35, phase = float((1 - g * g) / (4 * Math.PI)).div(float(1 + g * g).sub(cosine.mul(2 * g)).pow(1.5)).mul(.8).add(.2 / (4 * Math.PI));
    return sunlight.mul(lit).mul(phase).add(skylight).mul(vec3(...SAND.toArray())).mul(cover);
  })();
  material.opacityNode = float(1);
  // (Adding nothing to how far the rock behind has moved: added to the frame's
  // every target, as it was at first, its own fall went into the rock's motion,
  // and the antialiasing, following that, made the rock behind it jitter.)
  material.mrtNode = mrt({ output, velocity: vec2(0) });

  const mesh = new Mesh(geometry, material);
  mesh.name = 'Sand streams';
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return {
    mesh, count: list.length,
    update(elapsed) {
      time.value = elapsed;
      shadowMatrix.value.copy(sun.shadow.matrix);
      toSun.value.copy(sun.position).sub(sun.target.position).normalize();
      sunlight.value.copy(sun.color).multiplyScalar(sun.intensity * settings.sun);
      // A little of the light from above, as bright as the shade's bounce
      // light about (a hundredth of the sun), ten times over: streams in
      // the shade are seen against darker rock, lit from the crack.
      skylight.value.copy(sun.color).multiplyScalar(sun.intensity * settings.sun * .01 * 10 / (4 * Math.PI));
    }
  };
}
