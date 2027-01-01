import { BackSide, BoxGeometry, BufferGeometry, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, LatheGeometry, Matrix4, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector2 } from 'three/webgpu';
import { Fn, Loop, abs, asin, atan, cameraPosition, cross, dFdx, dFdy, dot, exp, float, floor, fract, fwidth, hash, interleavedGradientNoise, max, min, mix, mx_noise_float, normalWorldGeometry, normalize, positionWorld, pow, reflector, screenCoordinate, select, sign, smoothstep, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { ARCH, BAY, COLUMN, RIB, SPRING, VAULT } from './room.js';

// The cistern: stone columns, brick vaults, black water and the damp air
// between. Lit by light.js alone. The bays are drawn in a block that moves
// with the camera, a whole bay at a time.
const ACROSS = 11, DEEP = 15, BEHIND = 3, STEPS = 18;

// A groin vault over a bay: each point as high as the higher of its two
// barrels, open in an arch to each side. In four triangles, along the groins,
// so those stay sharp.
function vaultGeometry(n = 12) {
  const position = [], normal = [], index = [];
  for (let side = 0; side < 4; side++) {
    const base = position.length / 3;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
      // From the bay's middle (u = 0) out to its side; across, from groin to
      // groin, round the barrel.
      const u = i / n * VAULT, a = (j / n * 2 - 1) * Math.asin(u / VAULT), v = Math.sin(a) * VAULT, y = SPRING + Math.cos(a) * VAULT;
      const turn = (x, z) => side === 0 ? [x, z] : side === 1 ? [-z, x] : side === 2 ? [-x, -z] : [z, -x];
      const [x, z] = turn(u, v), [nx, nz] = turn(0, -Math.sin(a));
      position.push(x, y, z); normal.push(nx, -Math.cos(a), nz);
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const p = base + i * (n + 1) + j; index.push(p, p + 1, p + n + 1, p + 1, p + n + 2, p + n + 1); }
  }
  return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(position, 3)).setAttribute('normal', new Float32BufferAttribute(normal, 3)).setIndex(index);
}
// An arch between two bays, across x: its underside and its two faces.
function archGeometry(n = 28) {
  const position = [], normal = [], index = [];
  const strip = (p, q, nor) => {
    const base = position.length / 3;
    for (let i = 0; i <= n; i++) { const a = i / n * Math.PI; position.push(...p(a), ...q(a)); normal.push(...nor(a), ...nor(a)); }
    for (let i = 0; i < n; i++) { const b = base + i * 2; index.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
  };
  const at = (r, a, z) => [Math.cos(a) * r, SPRING + Math.sin(a) * r, z];
  strip(a => at(ARCH, a, -RIB / 2), a => at(ARCH, a, RIB / 2), a => [-Math.cos(a), -Math.sin(a), 0]);
  for (const z of [-1, 1]) strip(a => at(ARCH, a, z * RIB / 2), a => at(VAULT + .02, a, z * RIB / 2), () => [0, 0, z]);
  return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(position, 3)).setAttribute('normal', new Float32BufferAttribute(normal, 3)).setIndex(index);
}

export function createCistern(light) {
  const haze = uniform(.03), wet = uniform(1), turn = uniform(0);

  // The air on the way from the camera to `x`: what the pulses light as they
  // cross it. (In the water's mirror the camera is under it; the air there
  // is the air above, the other way up.)
  const air = (eye, x, steps = STEPS) => {
    const view = x.sub(eye).toVar(), sum = vec3(0).toVar(), start = fract(interleavedGradientNoise(screenCoordinate.xy).add(turn)).toVar(), far = view.length().toVar();
    Loop(steps, ({ i }) => {
      // (Closer together near the camera.)
      const t = float(i).add(start).div(steps).toVar(), s = t.mul(t.mul(.6).add(.4)), dense = t.mul(1.2).add(.4);
      const p = eye.add(view.mul(s)).toVar(); p.y.assign(abs(p.y));
      // (Its step, in the time light takes over it.)
      const l = light.arriving(p, 0, dense.mul(far).div(steps).div(light.speed).mul(1.8).clamp(.02, .2));
      sum.addAssign(l.power.mul(light.visible(p, l.position, { rows: 3, soft: 2 })).mul(dense).div(l.far.mul(l.far).add(.5)));
    });
    return { through: exp(far.mul(haze).mul(-.8)).toVar(), color: sum.mul(far.mul(haze).div(steps)).mul(.55).toVar() };
  };

  const stone = kind => Fn(() => {
    const x = positionWorld.toVar(), g = normalize(normalWorldGeometry).toVar(), eye = cameraPosition, view = normalize(eye.sub(x)).toVar();
    const foot = max(fwidth(x.x).add(fwidth(x.y)).add(fwidth(x.z)), .001).toVar();
    // Along and up the courses: bricks 24 by 7 cm in the vaults and arches,
    // drums in the columns.
    const local = fract(x.xz.div(BAY)).sub(.5).mul(BAY).toVar();
    let course, tone;
    if (kind === 'column') {
      const v = x.y.div(.92), f = fract(v).sub(.5).abs();
      course = smoothstep(0, foot.add(.012), float(.5).sub(f).mul(.92)).oneMinus();
      tone = hash(floor(v).add(floor(x.x.div(BAY)).mul(17)).add(floor(x.z.div(BAY)).mul(131)).add(9000));
    } else {
      const barrelX = abs(g.x).greaterThan(abs(g.z));
      const arc = select(barrelX, asin(local.x.div(VAULT).clamp(-1, 1)), asin(local.y.div(VAULT).clamp(-1, 1))).mul(VAULT);
      const face = abs(g.y).lessThan(.02), ring = atan(x.y.sub(SPRING), select(barrelX, local.y, local.x)).mul(VAULT);
      const p = select(face, vec2(vec2(select(barrelX, local.y, local.x), x.y.sub(SPRING)).length(), ring), vec2(select(barrelX, x.z, x.x), arc)).div(vec2(.26, .082)).toVar();
      p.x.addAssign(floor(p.y).mul(.5));
      const f = fract(p).sub(.5).abs().toVar(), edge = min(float(.5).sub(f.x).mul(.26), float(.5).sub(f.y).mul(.082));
      course = smoothstep(.002, foot.mul(.7).add(.009), edge).oneMinus().mul(min(1, float(.03).div(foot)));
      const id = floor(p);
      tone = hash(id.x.add(id.y.mul(97)).add(40000)).sub(.5).mul(min(1, float(.05).div(foot))).add(.5);
    }
    const rough = mx_noise_float(x.mul(kind === 'column' ? vec3(5, 2, 5) : vec3(3))).mul(.6).add(mx_noise_float(x.mul(19)).mul(.4)).toVar();
    const fine = mx_noise_float(x.mul(70)).mul(smoothstep(.03, .006, foot)).toVar();
    const height = rough.mul(.008).add(fine.mul(.0016)).sub(course.mul(.008)).toVar();
    // The normal, tipped by the height's slope on screen.
    const dx = dFdx(x).toVar(), dy = dFdy(x).toVar(), r1 = cross(dy, g).toVar(), r2 = cross(g, dx).toVar(), det = dot(dx, r1).toVar();
    const slope = r1.mul(dFdx(height)).add(r2.mul(dFdy(height))).mul(sign(det));
    const n = normalize(abs(det).max(1e-9).mul(g).sub(slope.mul(smoothstep(.12, .02, foot)))).toVar();
    // Darker and greener near the water, a pale line where it once stood.
    const damp = smoothstep(1.1, .05, x.y.add(rough.mul(.35))).toVar(), lime = smoothstep(.1, 0, abs(x.y.sub(1.18).add(rough.mul(.12)))).mul(.35);
    const base = (kind === 'column' ? vec3(.5, .46, .4) : vec3(.46, .32, .25)).toVar();
    const albedo = base.mul(tone.sub(.5).mul(.45).add(1)).mul(rough.mul(.55).add(1)).mul(course.mul(.6).oneMinus()).toVar();
    if (kind === 'column') albedo.assign(mix(albedo.add(lime.mul(.3)), albedo.mul(vec3(.42, .5, .42)), damp));
    const { diffuse, specular } = light.on(x, n, view, kind !== 'column');
    // Shut in: the vaults' corners, the columns' tops.
    const open = kind === 'column' ? smoothstep(SPRING + .3, SPRING - 1, x.y).mul(.5).add(.5) : smoothstep(SPRING - .1, SPRING + 1.4, x.y).mul(.6).add(.4);
    const seen = diffuse.mul(albedo).mul(open).add(specular.mul(kind === 'column' ? damp.mul(.5).add(.16) : .08).mul(wet));
    const { through, color } = air(eye, x);
    return vec4(seen.mul(through).add(color), 1);
  })();
  const material = kind => { const m = new MeshBasicNodeMaterial({ side: DoubleSide }); m.name = kind; m.colorNode = stone(kind); return m; };

  const group = new Group(), block = new Group();
  group.add(block);
  const parts = [];
  // Each in two shapes, near and far (coarser: triangles smaller than a pixel
  // cost more than they show).
  const repeat = (geometries, mat, name, places) => geometries.forEach((geometry, far) => {
    const mesh = new InstancedMesh(geometry, mat, places.length);
    parts.push({ mesh, far: !!far, places: places.map(([x, z, turn = 0]) => ({ x, z, matrix: new Matrix4().makeRotationY(turn).setPosition(x, 0, z) })) });
    mesh.name = name; mesh.frustumCulled = false; mesh.renderOrder = ['Columns', 'Slabs', 'Arches', 'Vaults'].indexOf(name) + far * 4; block.add(mesh);
  });
  const bays = [], corners = [], arches = [];
  for (let i = -(ACROSS - 1) / 2; i <= (ACROSS - 1) / 2; i++) for (let j = -DEEP; j < BEHIND; j++) {
    const x = i * BAY, z = j * BAY;
    bays.push([x, z]); corners.push([x + BAY / 2, z + BAY / 2]);
    arches.push([x, z + BAY / 2], [x + BAY / 2, z, Math.PI / 2]);
  }
  // (Nearest first, and what hides most first: nothing hidden is shaded.)
  for (const places of [bays, corners, arches]) places.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
  const masonry = material('vault'), pillar = material('column');
  repeat([vaultGeometry(), vaultGeometry(5)], masonry, 'Vaults', bays);
  repeat([archGeometry(), archGeometry(12)], masonry, 'Arches', arches);
  // A column, turned: its base just out of the water, a slight swelling, a
  // cushion of a capital under a square slab.
  const profile = [[.36, -.6], [.36, .1], [.34, .14], [.3, .17], [.31, .22], [.27, .28], [COLUMN, .34], [COLUMN + .006, 1.3], [COLUMN - .02, 2.9], [.25, 2.94], [.265, 2.97], [.25, 3], [.245, 3.04], [.27, 3.16], [.33, 3.3], [.385, 3.4], [.385, 3.45]];
  const turned = (points, n) => new LatheGeometry(points.map(p => new Vector2(...p)), n);
  repeat([turned(profile, 36), turned([0, 1, 4, 6, 8, 10, 13, 15, 16].map(i => profile[i]), 16)], pillar, 'Columns', corners);
  const slab = new BoxGeometry(.72, SPRING - 3.45 + .02, .72); slab.translate(0, (SPRING + 3.45) / 2 + .01, 0);
  repeat([slab, slab], pillar, 'Slabs', corners);

  // Beyond the last bays, only the air.
  const beyond = new MeshBasicNodeMaterial({ side: BackSide });
  beyond.name = 'Beyond'; beyond.colorNode = Fn(() => vec4(air(cameraPosition, positionWorld).color, 1))();
  const end = new Mesh(new BoxGeometry(ACROSS * BAY, 14, (DEEP + BEHIND) * BAY), beyond);
  end.position.z = -(DEEP - BEHIND + 1) * BAY / 2; end.name = 'Beyond'; end.renderOrder = 9;
  block.add(end);

  // ---- The water: a black mirror. ----
  const reflection = reflector({ resolutionScale: .6, bounces: false, samples: 4 });
  reflection.target.rotateX(-Math.PI / 2);
  const calm = reflection.uvNode, water = new MeshBasicNodeMaterial();
  water.name = 'Water';
  const tilt = Fn(() => {
    const x = positionWorld, far = x.sub(cameraPosition).length();
    return light.ripples(x.xz).slope.mul(vec2(-1, 1)).mul(smoothstep(0, 3, far)).div(far.mul(.12).add(1));
  })();
  reflection.uvNode = calm.add(tilt);
  water.colorNode = Fn(() => {
    const x = positionWorld.toVar(), eye = cameraPosition, view = eye.sub(x).toVar(), far = view.length().toVar();
    const { slope } = light.ripples(x.xz), n = normalize(vec3(slope.x.negate(), 1, slope.y.negate())).toVar(), v = view.div(far).toVar();
    const fresnel = pow(dot(n, v).max(0).oneMinus(), 4).mul(.62).add(.3).clamp(0, .95).toVar();
    const { color } = air(eye, x, 8);
    // The lamp's rings on the water itself, faint, in what floats in it.
    const l = light.arriving(x), murk = l.power.mul(light.visible(x, l.position)).mul(abs(l.way.y).div(l.far).add(.05)).div(l.far.mul(l.far).add(.12)).mul(vec3(.012, .02, .02));
    return vec4(reflection.rgb.mul(fresnel).add(color.mul(fresnel.oneMinus())).add(murk), 1);
  })();
  const sheet = new Mesh(new PlaneGeometry(ACROSS * BAY, (DEEP + BEHIND) * BAY), water);
  sheet.rotation.x = -Math.PI / 2; sheet.position.z = -(DEEP - BEHIND + 1) * BAY / 2; sheet.name = 'Water'; sheet.renderOrder = 8;
  block.add(sheet); group.add(reflection.target);

  let frame = 0;
  return {
    group, haze, wet, water: sheet,
    // The block to where the camera is, with only what stands in its view (the
    // mirror's is as wide).
    follow(camera) {
      // (The haze's grain, another every frame, so the eye evens it out.)
      turn.value = frame++ * .61803 % 1;
      const { x, z } = camera.position, e = camera.matrixWorld.elements, bx = Math.round(x / BAY) * BAY, bz = Math.round(z / BAY) * BAY;
      block.position.set(bx, 0, bz);
      // (Turned up or down, a view is wider on the ground: the pitch's share.)
      const length = Math.hypot(e[8], e[10]), fx = -e[8] / length, fz = -e[10] / length;
      const wide = Math.tan(camera.fov * Math.PI / 360) * camera.aspect / Math.max(.3, length - Math.abs(e[9]) * Math.tan(camera.fov * Math.PI / 360)), margin = BAY * .75 * Math.hypot(1, wide);
      for (const { mesh, far, places } of parts) {
        let count = 0;
        for (const place of places) {
          const dx = place.x + bx - x, dz = place.z + bz - z, ahead = dx * fx + dz * fz, aside = Math.abs(dx * fz - dz * fx);
          if (Math.hypot(dx, dz) > 11 === far && ahead > -BAY * .75 && aside < Math.max(0, ahead) * wide + margin) mesh.setMatrixAt(count++, place.matrix);
        }
        mesh.count = count; mesh.instanceMatrix.needsUpdate = true;
      }
    }
  };
}
