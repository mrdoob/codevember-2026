import { Vector3, Vector4 } from 'three/webgpu';
import { Break, If, Loop, abs, cos, dot, exp, float, floor, fract, int, max, min, mix, normalize, pow, select, sin, smoothstep, sqrt, uniform, uniformArray, vec2, vec3, vec4 } from 'three/tsl';
import { ARCH, BAY, COLUMN, LIGHT, SPRING } from './room.js';
import { HOPS } from './path.js';

// Light that takes its time. A point is lit by the lamp as it was when what
// reaches it now set out; `arriving` finds that moment from the hops of the
// flight (path.js). What the lamp sends from each touch of the water is a
// train of short pulses, each its own colour, each weaker: spheres of light
// growing through the cistern, rings where they cross the stone. The water
// mirrors them, and that is their first echo; the vaults' own glow is the
// next.
export const TOUCHES = 6;
const STOPS = [[.06, .75, 1], [.05, .35, 1], [.3, .14, 1], [1, .1, .55], [1, .14, .08], [1, .42, .08], [1, .8, .55]];

export function createLight(path) {
  const four = n => uniformArray(Array.from({ length: n }, () => new Vector4()), 'vec4');
  const from = four(HOPS), motion = four(HOPS), hues = four(HOPS), touches = four(TOUCHES);
  const palette = uniformArray(STOPS.map(c => { const y = .2126 * c[0] + .7152 * c[1] + .0722 * c[2], k = (.35 / y) ** .55; return new Vector3(...c).multiplyScalar(k); }), 'vec3');
  const speed = uniform(8), gravity = uniform(4), steady = uniform(1), flash = uniform(1), decay = uniform(.5), gap = uniform(.25), width = uniform(.05), mirror = uniform(1), glow = uniform(1), tint = uniform(1), waves = uniform(1);

  const spectrum = hue => {
    const h = fract(hue).mul(STOPS.length).toVar(), i = int(floor(h)).toVar();
    // (Pale, by `tint`: a colour cast more than a coloured light.)
    return mix(vec3(.62, .52, .42), mix(palette.element(i.mod(STOPS.length)), palette.element(i.add(1).mod(STOPS.length)), fract(h)), tint);
  };
  // The lamp's power `age` seconds after touching the water, in the colours
  // of the hop's hue on; `far`, how far it has come: the rings keep more of
  // themselves over distance than a lamp's light does.
  const pulses = (age, hue, far, blur) => {
    const n = age.div(gap).toVar(), ring = floor(n).toVar(), f = fract(n).mul(gap).toVar();
    // The pulse's mean over `blur` seconds: the haze, in steps longer than a
    // pulse, still gets all of it.
    const since = t => exp(max(t, 0).negate().div(width)).oneMinus().mul(width);
    const shape = since(f).sub(since(f.sub(blur))).div(blur);
    return spectrum(hue.add(ring.mul(.03))).mul(shape.mul(exp(ring.mul(gap).negate().div(decay))).mul(flash).mul(far.mul(far).mul(.05).add(1)));
  };
  // The light reaching `x` after a further way `late` (metres).
  function arriving(x, late = 0, blur = .012) {
    const clock = float(late).div(speed).negate().toVar(), hop = int(HOPS - 1).toVar();
    Loop(HOPS, ({ i }) => {
      const a = from.element(i);
      If(x.sub(a.xyz).length().lessThanEqual(speed.mul(clock.sub(a.w))), () => { hop.assign(i); Break(); });
    });
    const a = from.element(hop).toVar(), m = motion.element(hop).toVar(), hue = hues.element(hop).x, c = speed, T = clock.sub(a.w).toVar(), q = x.sub(a.xyz).toVar();
    // Along a straight line first, then bent to the arc by Newton's method.
    const A = c.mul(c).sub(dot(m.xyz, m.xyz)), B = c.mul(c).mul(T).sub(dot(q, m.xyz)).toVar(), K = c.mul(c).mul(T).mul(T).sub(dot(q, q));
    const age = B.sub(sqrt(max(0, B.mul(B).sub(A.mul(K))))).div(A).clamp(0, T.max(0)).toVar(), o = vec3(0).toVar(), far = float(0).toVar();
    const reach = () => { o.assign(q.sub(m.xyz.mul(age)).add(vec3(0, gravity.mul(age).mul(age).mul(.5), 0))); far.assign(o.length().max(1e-4)); };
    Loop(3, () => {
      reach();
      const v = m.xyz.sub(vec3(0, gravity.mul(age), 0));
      age.assign(age.sub(far.sub(c.mul(T.sub(age))).div(c.sub(dot(o, v).div(far)))).clamp(0, T.max(0)));
    });
    reach();
    // (m.w: how long it had been ringing when this hop began, in mid-air.)
    const power = vec3(1, .5, .2).mul(steady).add(pulses(age.add(m.w), hue, far, float(blur))).toVar();
    return { position: x.sub(o).toVar(), way: o.negate().toVar(), far, power };
  }

  // How much of the light at `p` gets to `x` between the columns (and under
  // the arches, for `arches`): the way there crosses the rows of columns one
  // at a time, along whichever axis it runs most, and passes near at most
  // one in each.
  function visible(x, p, { rows = 6, arches = false, soft = 1 } = {}) {
    const shade = float(1).toVar(), way = p.sub(x).toVar();
    const cross = (along, across, columns) => {
      const w = way[along].toVar(), step = select(w.lessThan(0), -1, 1).toVar(), first = floor(x[along].div(BAY).sub(.5).mul(step)).add(1).mul(step).add(.5).mul(BAY).toVar();
      const inverse = float(1).div(select(abs(w).lessThan(1e-4), 1e-4, w)).toVar();
      const lean = columns ? abs(w).div(vec2(way.x, way.z).length().max(1e-4)).toVar() : null;
      Loop(rows, ({ i }) => {
        const s = first.add(step.mul(BAY).mul(float(i))).sub(x[along]).mul(inverse).toVar();
        If(s.greaterThanEqual(1).or(s.lessThan(0)), () => { Break(); });
        const u = fract(x[across].add(way[across].mul(s)).div(BAY)).sub(.5).mul(BAY).toVar();
        const blur = float(LIGHT * soft).mul(s.div(s.oneMinus().max(.03))).clamp(.012, .5).toVar();
        // (u: from the middle of the bay; the columns stand at its ends.)
        if (columns) shade.mulAssign(select(way.xz.length().mul(s).greaterThan(COLUMN * 1.02), smoothstep(blur.negate(), blur, float(BAY / 2).sub(abs(u)).mul(lean).sub(COLUMN)), 1));
        if (arches) {
          const y = abs(x.y).add(way.y.mul(s)).sub(SPRING).toVar();
          shade.mulAssign(select(y.greaterThan(0).and(way.length().mul(s).greaterThan(.05)), smoothstep(blur, blur.negate(), vec2(u, y).length().sub(ARCH)), 1));
        }
      });
    };
    const alongX = abs(way.x).greaterThan(abs(way.z));
    If(alongX, () => { cross('x', 'z', true); }).Else(() => { cross('z', 'x', true); });
    if (arches) If(alongX, () => { cross('z', 'x', false); }).Else(() => { cross('x', 'z', false); });
    return shade;
  }

  // ---- The water: rings running out from where the lamp has touched it,
  // and a slow swell. Its slope at `w` (x, z), and how it bends.
  function ripples(w, far = float(0)) {
    const slope = vec2(0).toVar(), bend = float(0).toVar();
    Loop(TOUCHES, ({ i }) => {
      const t = touches.element(i).toVar(), o = w.sub(t.xy).toVar(), r = o.length().max(.02).toVar(), age = t.z;
      const front = r.sub(age.mul(1.35)).toVar(), k = float(15);
      const size = exp(front.mul(front).mul(-3.2).div(age.mul(.35).add(.25))).mul(exp(age.mul(-.42))).div(sqrt(r.add(.25))).mul(smoothstep(0, .1, age)).mul(waves).toVar();
      slope.addAssign(o.div(r).mul(cos(front.mul(k)).mul(size)));
      bend.addAssign(sin(front.mul(k)).mul(size));
    });
    const s = vec2(sin(w.y.mul(2.1).add(w.x.mul(1.3)).add(swell)), sin(w.x.mul(1.7).sub(w.y.mul(.9)).add(swell.mul(1.3)))).mul(.035).toVar();
    return { slope: slope.mul(.1).add(s.mul(.12)), bend };
  }
  const swell = uniform(0);

  // The light on `x`, normal `n`: from the lamp, from its image in the water
  // (its rings bent by the ripples into moving bands), and from the stone
  // all round, later still. `view`, towards the camera, for the wet stone's
  // gleam.
  function on(x, n, view, arches) {
    const lamp = arriving(x), l = lamp.way.div(lamp.far).toVar(), start = x.add(n.mul(.01)).toVar();
    const lit = visible(start, lamp.position, { arches }).toVar();
    const direct = lamp.power.mul(lit).div(lamp.far.mul(lamp.far).add(.05)).toVar();
    const facing = dot(n, l).max(0), h = normalize(l.add(view)), gleam = pow(dot(n, h).max(0), 48).mul(1.6).add(pow(dot(n, h).max(0), 10).mul(.12));
    // As seen from under the water, everything the other way up.
    const below = vec3(x.x, x.y.negate(), x.z).toVar(), image = arriving(below), m = image.way.mul(vec3(1, -1, 1)).div(image.far).toVar();
    const where = x.xz.add(image.way.xz.mul(x.y.div(x.y.add(image.position.y).max(.01)))).toVar();
    const { bend } = ripples(where), focus = bend.mul(min(x.y, 3)).mul(1.1), bands = exp(focus.mul(2.2)).min(5);
    const grazing = float(.12).add(pow(abs(m.y).oneMinus(), 3).mul(.6));
    const shown = visible(start, vec3(image.position.x, image.position.y.negate(), image.position.z)).toVar();
    const mirrored = image.power.mul(shown).mul(bands).mul(grazing).mul(mirror).div(image.far.mul(image.far).add(.05)).mul(dot(n, m).max(0));
    const later = arriving(x, 3.2), round = later.power.mul(dot(n, later.way.div(later.far)).mul(.35).add(.65)).div(later.far.mul(later.far).add(7)).mul(glow).mul(.16);
    return { diffuse: direct.mul(facing).add(mirrored).add(round), specular: direct.mul(gleam).mul(smoothstep(0, .1, facing)) };
  }

  return {
    arriving, visible, ripples, on, speed,
    update(settings) {
      // Times go over relative to now, so they keep their precision.
      path.hops.forEach((h, i) => {
        from.array[i].set(...h.from, h.start - path.time);
        motion.array[i].set(...h.velocity, h.age);
        hues.array[i].x = h.hue;
      });
      const wet = path.hops.filter(h => h.age === 0);
      touches.array.forEach((t, i) => wet[i] ? t.set(wet[i].from[0], wet[i].from[2], path.time - wet[i].start, 0) : t.set(0, 0, 99, 0));
      swell.value = path.time * .7 % (Math.PI * 200);
      gravity.value = path.gravity;
      speed.value = settings.lightSpeed; steady.value = settings.steady; flash.value = settings.flash; decay.value = settings.decay; gap.value = settings.gap; width.value = settings.width;
      glow.value = settings.echoes; tint.value = settings.tint; mirror.value = settings.echoes; waves.value = settings.ripples;
    }
  };
}
