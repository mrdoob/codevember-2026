import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshBasicNodeMaterial, SphereGeometry } from 'three/webgpu';
import { Fn, If, Loop, abs, cameraPosition, dot, exp, float, floor, fract, fwidth, hash, interleavedGradientNoise, max, min, mx_noise_float, normalize, normalWorldGeometry, positionWorld, reflect, screenCoordinate, select, smoothstep, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { BALLS, COLUMN, COLUMNS, HALF, HEIGHT } from './room.js';

// Cast concrete, its shuttering's panels 1.8 by 0.9 m with the ties' holes,
// and a polished floor; the columns smooth, the balls white plaster. Every
// surface is lit by light.js, and seen through a little haze.
const STEPS = 24;

export function createRoom(light) {
  const haze = uniform(.015), gloss = uniform(1);

  // Albedo; `fine` where the screen's derivatives are there to smooth it by.
  function surface(x, n, kind, fine) {
    const footprint = fine ? max(fwidth(x.x).add(fwidth(x.y)).add(fwidth(x.z)), .002).toVar() : null;
    const wall = select(abs(n.y).greaterThan(.5), x.xz, select(abs(n.x).greaterThan(.5), x.zy, x.xy));
    const cloud = mx_noise_float(x.mul(.9)).mul(.5).add(mx_noise_float(x.mul(3.7)).mul(.25)).toVar();
    const grain = fine ? mx_noise_float(x.mul(24)).mul(.12) : float(0);
    const base = float(.46).mul(cloud.add(grain).mul(.4).add(1)).toVar();
    const size = vec2(1.8, .9), p = wall.div(size).toVar(), id = floor(p), f = fract(p).sub(.5).mul(size).toVar();
    const panel = hash(id.x.add(id.y.mul(31)).add(dot(n, vec3(311, 733, 97))).add(5000)).sub(.5).mul(.2).add(1);
    const edge = min(size.x.mul(.5).sub(abs(f.x)), size.y.mul(.5).sub(abs(f.y)));
    // The holes: two rows of three a panel.
    const h = vec2(abs(abs(f.x).sub(.3)).sub(.3).abs(), abs(f.y).sub(.225)).toVar();
    const w = fine ? footprint : float(.02);
    const joint = smoothstep(0, w.add(.006), edge).oneMinus().mul(min(1, float(.02).div(w))).mul(.65).oneMinus();
    const hole = smoothstep(float(.018).sub(w), float(.018).add(w), h.length()).oneMinus().mul(min(1, float(.02).div(w))).mul(.7).oneMinus();
    const inRoom = base.mul(panel).mul(select(n.y.greaterThan(.5), joint, joint.mul(hole)));
    return select(kind.greaterThan(1.5), vec3(.74, .73, .71), select(kind.greaterThan(.5), vec3(1, .985, .96).mul(base), vec3(1, .985, .96).mul(inRoom)));
  }
  // What stands on the floor shuts some of the walls' light out near it.
  function contact(x, n, kind) {
    const open = float(1).toVar();
    for (const [bx, bz, r] of BALLS) {
      const o = vec3(bx, r, bz).sub(x).toVar(), d2 = dot(o, o);
      open.mulAssign(select(kind.greaterThan(1.5), 1, dot(n, o).div(d2.sqrt()).max(0).mul(r * r).div(d2).clamp().oneMinus()));
    }
    // (The balls, near the floor.)
    return open.mul(select(kind.greaterThan(1.5), n.y.mul(.5).add(.5).mul(x.y.mul(1.2).clamp()).mul(.6).add(.4), 1));
  }
  function shade(x, n, kind, fine, late) {
    const { irradiance, light: seen } = light.direct(x, n, late);
    return { color: irradiance.add(light.bounced(x, n).mul(contact(x, n, kind))).mul(surface(x, n, kind, fine)), seen };
  }

  const looked = kind => Fn(() => {
    const x = positionWorld.toVar(), n = normalize(normalWorldGeometry).toVar(), eye = cameraPosition, view = x.sub(eye).toVar(), far = view.length().toVar(), d = view.div(far).toVar();
    const { color, seen } = shade(x, n, float(kind), true);
    const total = color.toVar();
    // The floor, polished: what it mirrors, a little uneven, and the lamp's
    // own long highlight.
    if (kind === 0) If(n.y.greaterThan(.5).and(x.y.lessThan(.01)).and(gloss.greaterThan(0)), () => {
      const uneven = vec3(mx_noise_float(x.mul(2.3)), 0, mx_noise_float(x.mul(2.3).add(17))).mul(.006);
      const m = normalize(n.add(uneven)).toVar(), r = reflect(d, m).toVar(), start = x.add(n.mul(.003)).toVar();
      const fresnel = float(.045).add(dot(d, n).add(1).clamp().pow(5).mul(.9)).toVar();
      const hit = light.trace(start, r), y = start.add(r.mul(hit.distance)).toVar();
      const mirrored = shade(y, hit.normal, hit.kind, false).color;
      const to = normalize(seen.position.sub(x)).toVar(), off = dot(to, r).oneMinus().max(0);
      const glint = seen.power.mul(light.visible(start, seen.position)).mul(exp(off.negate().mul(900)).mul(14).add(exp(off.negate().mul(60)).mul(.5)));
      total.addAssign(mirrored.add(glint).mul(fresnel).mul(gloss));
    });
    // The haze: light scattered on the way, its fronts crossing the air as
    // shells.
    const sum = vec3(0).toVar(), start = interleavedGradientNoise(screenCoordinate.xy).toVar();
    Loop(STEPS, ({ i }) => {
      const p = eye.add(view.mul(float(i).add(start).div(STEPS))).toVar(), l = light.arriving(p), o = l.position.sub(p).toVar();
      sum.addAssign(l.power.mul(light.visible(p, l.position, 2)).div(dot(o, o).add(.35)));
    });
    const through = exp(haze.mul(far).mul(-1));
    return vec4(total.mul(through).add(sum.mul(far.mul(haze).mul(.25 / STEPS))), 1);
  })();
  const material = (kind, name) => Object.assign(new MeshBasicNodeMaterial(), { name, colorNode: looked(kind) });

  const group = new Group();
  const add = (geometry, mat, name, x = 0, y = 0, z = 0) => { const mesh = new Mesh(geometry, mat); mesh.position.set(x, y, z); mesh.name = name; group.add(mesh); };
  // (Inside out: mirrored through its middle, its faces and normals turn in.)
  const box = new BoxGeometry(HALF[0] * 2, HEIGHT, HALF[2] * 2);
  box.scale(-1, -1, -1);
  box.attributes.normal.array.set(new BoxGeometry().attributes.normal.array);
  add(box, material(0, 'Concrete'), 'Room', 0, HEIGHT / 2, 0);
  const column = new CylinderGeometry(COLUMN, COLUMN, HEIGHT, 96, 1, true), smooth = material(1, 'Column'), plaster = material(2, 'Plaster');
  for (const [x, z] of COLUMNS) add(column, smooth, 'Column', x, HEIGHT / 2, z);
  for (const [x, z, r] of BALLS) add(new SphereGeometry(r, 128, 64), plaster, 'Ball', x, r, z);
  return { group, haze, gloss };
}
