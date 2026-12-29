import { HalfFloatType, LinearFilter, Storage3DTexture, Vector4 } from 'three/webgpu';
import { Break, Fn, If, Loop, PI, abs, cos, dot, exp, float, fract, instanceIndex, int, max, min, mix, select, sin, smoothstep, sqrt, storageTexture3D, texture3D, textureStore, uniform, uniformArray, uvec3, vec3, vec4 } from 'three/tsl';
import { BALLS, COLUMN, COLUMNS, HALF, HEIGHT, LIGHT } from './room.js';
import { COLORS, LEGS } from './path.js';

// The room's light, travelling slowly. A point is lit by the light as it was
// when what reaches it now set out: `arriving` finds that moment exactly,
// from the legs of the flight (path.js). What the walls send back is gathered
// in a grid of probes (`gather`), each ray looking as far into the past as it
// is long, so the first echo of every flash comes as late as it should; the
// later ones follow from the probes themselves, a frame behind.
const GRID = [12, 7, 18], PROBES = GRID[0] * GRID[1] * GRID[2], RAYS = 72;
const ROOM = vec3(HALF[0], HEIGHT / 2, HALF[2]), MIDDLE = vec3(0, HEIGHT / 2, 0);

// The columns, then the balls: middle and radius. A column is a ball seen
// from above, its heights left out (`maskOf`).
const THINGS = COLUMNS.length + BALLS.length;
const maskOf = i => vec3(1, select(i.lessThan(COLUMNS.length), 0, 1), 1);

export function createLight(renderer, path) {
  const from = uniformArray(path.legs.map(() => new Vector4()), 'vec4');
  const motion = uniformArray(path.legs.map(() => new Vector4()), 'vec4');
  const colors = uniformArray(path.legs.map(() => new Vector4()), 'vec4');
  const things = uniformArray([...COLUMNS.map(([x, z]) => new Vector4(x, 0, z, COLUMN)), ...BALLS.map(([x, z, r]) => new Vector4(x, r, z, r))], 'vec4');
  const now = uniform(0), slowness = uniform(9), decay = uniform(.35), flash = uniform(9), steady = uniform(1), echoes = uniform(1);
  const blend = uniform(1), turn = uniform(0);

  // The light reaching `x` after a further way `late` (metres): where it
  // was, and how bright and what colour. At the front of a new leg the old
  // colour gives way to the new one over a few centimetres.
  function arriving(x, late = float(0)) {
    const clock = now.sub(late.div(slowness)).toVar(), leg = int(LEGS - 1).toVar();
    Loop(LEGS, ({ i }) => {
      const a = from.element(i);
      If(x.sub(a.xyz).length().lessThanEqual(slowness.mul(clock.sub(a.w))), () => { leg.assign(i); Break(); });
    });
    const a = from.element(leg).toVar(), m = motion.element(leg).toVar(), c = slowness, T = clock.sub(a.w).toVar(), q = x.sub(a.xyz).toVar();
    const A = c.mul(c).sub(dot(m.xyz, m.xyz)), B = c.mul(c).mul(T).sub(dot(q, m.xyz)).toVar(), K = c.mul(c).mul(T).mul(T).sub(dot(q, q));
    const age = B.sub(sqrt(max(0, B.mul(B).sub(A.mul(K))))).div(A).max(0).toVar();
    // (m.w is 1 for a leg begun in mid-air, by a click: no front to it.)
    const front = smoothstep(0, .05, age).toVar();
    const before = colors.element(min(leg.add(1), LEGS - 1)), own = colors.element(leg);
    const color = mix(before.rgb, own.rgb, front.max(m.w));
    // (A flash keeps more of itself over distance than a lamp would, so its
    // front still shows on the far wall.)
    const reach = age.negate().add(T).mul(c).mul(.35).add(1);
    const power = steady.add(flash.mul(reach).mul(own.w).mul(exp(age.negate().div(decay))).mul(front.max(m.w)));
    return { position: a.xyz.add(m.xyz.mul(age)).toVar(), power: color.mul(power).toVar() };
  }

  // How much of the light at `p` gets past the columns and balls to `x`,
  // with the penumbra of a lamp of LIGHT's radius (`soft`: more).
  function visible(x, p, soft = 1) {
    const shade = float(1).toVar(), way = p.sub(x).toVar();
    Loop(THINGS, ({ i }) => {
      const thing = things.element(i).toVar(), mask = maskOf(i).toVar(), flat = way.mul(mask).toVar(), o = thing.xyz.sub(x).mul(mask).toVar();
      const s = dot(o, flat).div(dot(flat, flat).max(1e-4)).toVar();
      const clear = flat.mul(s).sub(o).length().sub(thing.w), penumbra = float(LIGHT * soft).mul(s.div(s.oneMinus().max(.02))).clamp(.012, 1.2).toVar();
      shade.mulAssign(select(s.greaterThan(.002).and(s.lessThan(.998)), smoothstep(penumbra.negate(), penumbra, clear), 1));
    });
    return shade;
  }

  // Irradiance / pi of the light itself at `x` with normal `n`.
  function direct(x, n, late) {
    const light = arriving(x, late), way = light.position.sub(x).toVar(), d2 = dot(way, way).toVar();
    const facing = dot(n, way).div(sqrt(d2)).max(0);
    return { light, irradiance: light.power.mul(facing).mul(visible(x.add(n.mul(.004)), light.position)).div(d2.add(.06)) };
  }

  // The way from `o` along `d` to the first surface, and its normal and kind
  // (0 the room, 1 a column, 2 a ball).
  function trace(o, d) {
    const far = ROOM.sub(o.sub(MIDDLE).mul(d.sign())).div(abs(d).max(1e-5)).toVar();
    const distance = min(far.x, far.y, far.z).toVar(), kind = float(0).toVar();
    const normal = select(far.x.lessThanEqual(distance), vec3(1, 0, 0), select(far.y.lessThanEqual(distance), vec3(0, 1, 0), vec3(0, 0, 1))).mul(d.sign().negate()).toVar();
    Loop(THINGS, ({ i }) => {
      const thing = things.element(i).toVar(), mask = maskOf(i).toVar(), m = o.sub(thing.xyz).mul(mask).toVar(), e = d.mul(mask).toVar();
      const a = dot(e, e).max(1e-6).toVar(), b = dot(m, e).toVar(), q = b.mul(b).sub(a.mul(dot(m, m).sub(thing.w.mul(thing.w)))).toVar();
      const s = b.negate().sub(sqrt(q.max(0))).div(a).toVar();
      If(q.greaterThan(0).and(s.greaterThan(1e-3)).and(s.lessThan(distance)), () => {
        distance.assign(s); normal.assign(m.add(e.mul(s)).div(thing.w)); kind.assign(select(i.lessThan(COLUMNS.length), 1, 2));
      });
    });
    return { distance, normal, kind };
  }

  // ---- The probes: light from all round, in two bands of spherical
  // harmonics, a texture a colour. `kept` is read, `fresh` written.
  const volume = name => [0, 1, 2].map(i => {
    const t = new Storage3DTexture(...GRID);
    t.type = HalfFloatType; t.minFilter = t.magFilter = LinearFilter; t.name = `${name} ${'RGB'[i]}`; t.generateMipmaps = false;
    return t;
  });
  const kept = volume('Echoes'), fresh = volume('Echoes, new');
  const place = x => x.sub(MIDDLE).div(ROOM.mul(2)).add(.5).clamp(0, 1);
  // Irradiance / pi from the walls.
  function bounced(x, n) {
    const at = place(x.add(n.mul(.35))), weights = vec4(.282095, vec3(.325735).mul(n));
    return vec3(...kept.map(t => dot(texture3D(t, at, int(0)), weights))).max(0).mul(echoes);
  }
  const cell = () => uvec3(instanceIndex.mod(GRID[0]), instanceIndex.div(GRID[0]).mod(GRID[1]), instanceIndex.div(GRID[0] * GRID[1]));
  const gather = Fn(() => {
    const at = cell().toVar(), uvw = vec3(at).add(.5).div(vec3(...GRID)).toVar(), o = uvw.sub(.5).mul(ROOM.mul(2)).add(MIDDLE).toVar();
    const r = vec4(0).toVar(), g = vec4(0).toVar(), b = vec4(0).toVar();
    Loop(RAYS, ({ i }) => {
      // A spiral over the sphere, turned a little each frame.
      const k = float(i).add(fract(turn.mul(.7548777))), y = k.div(RAYS).mul(2).oneMinus().toVar(), a = float(i).mul(2.3999632).add(turn.mul(3.883222)).toVar(), s = sqrt(y.mul(y).oneMinus().max(0));
      const d = vec3(cos(a).mul(s), y, sin(a).mul(s)).toVar(), hit = trace(o, d), x = o.add(d.mul(hit.distance)).toVar();
      const light = direct(x, hit.normal, hit.distance).irradiance.add(bounced(x, hit.normal)).mul(select(hit.kind.equal(2), .75, .5)).toVar();
      const basis = vec4(.282095, d.mul(.488603)).toVar();
      r.addAssign(basis.mul(light.r)); g.addAssign(basis.mul(light.g)); b.addAssign(basis.mul(light.b));
    });
    [r, g, b].forEach((sum, i) => {
      const next = mix(texture3D(kept[i], uvw, int(0)), sum.mul(PI.mul(4 / RAYS)), blend);
      textureStore(storageTexture3D(fresh[i]).toWriteOnly(), at, next).toWriteOnly();
    });
  })().compute(PROBES).setName('Gather echoes');
  const keep = Fn(() => {
    const at = cell().toVar(), uvw = vec3(at).add(.5).div(vec3(...GRID));
    kept.forEach((t, i) => textureStore(storageTexture3D(t).toWriteOnly(), at, texture3D(fresh[i], uvw, int(0))).toWriteOnly());
  })().compute(PROBES).setName('Keep echoes');

  let frame = 0;
  return {
    now, flash, steady, echoes, arriving, visible, direct, trace, bounced,
    // The flight so far to the GPU, and the probes on by `dt`.
    update(dt, settings) {
      // Times are sent relative to now: floats keep their precision however
      // long the page has been open.
      path.legs.forEach((leg, i) => {
        from.array[i].set(...leg.from, leg.start - path.time);
        motion.array[i].set(...leg.velocity, leg.flash < 1 ? 1 : 0);
        colors.array[i].set(...COLORS[leg.color], leg.flash);
      });
      slowness.value = settings.lightSpeed; decay.value = path.decay = settings.decay;
      flash.value = settings.flash; echoes.value = settings.echoes;
      if (dt > 0) {
        blend.value = frame ? 1 - Math.exp(-dt / .09) : 1; turn.value = frame % 1024;
        frame++;
        renderer.compute(gather); renderer.compute(keep);
      }
    }
  };
}
