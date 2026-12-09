import { BoxGeometry, BufferGeometry, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, HemisphereLight, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, PMREMGenerator, PlaneGeometry, RectAreaLight, RectAreaLightNode, Scene, Vector3 } from 'three/webgpu';
import { float, length, mix, normalWorldGeometry, normalize, pmremTexture, uniform, uv, vec3 } from 'three/tsl';
import { RectAreaLightTexturesLib } from 'three/addons/lights/RectAreaLightTexturesLib.js';

// A photographic studio round the bolt, built as a room and rendered once,
// from where the bolt floats, into a prefiltered environment (PMREM) that
// lights the metal and is mirrored in it, and is, blurred, the background
// behind (`createBackground`): what lights the bolt is what is seen behind
// it. It stands still in the world, laid out for a camera at +Z: turning the
// view walks round it. Its lights glow (brightest in their middles), each
// with an area light of its mean radiance lighting the room from it:
//   cyc     a white cyclorama behind the bolt, a U in plan, its corners
//           rounded, curving down into the floor and out towards the bolt:
//           behind it, seen from the front, nothing but white;
//   key     overhead, a big softbox let into the ceiling between two light
//           grey beams that arch down into the walls (main.js keeps the lens
//           above 25° under the bolt, never looking up into it);
//   panels  on the black walls either side, two framed softboxes each, a
//           little over the bolt, a small white one and a large gelled one
//           towards the open side: the catch-lights in every edge;
//   behind  the black walls and floor round the front, two round lights in
//           the ceiling over the camera's side;
//   flags   two black flags standing in the cyc, two tall strip lights on
//           the open side, and white and black cards on the floor, so no
//           wide stretch of the room is one tone;
//   floor   grey, a little glossy.
// All white but four: the panels towards the open side and the strips are
// gelled, graded yellow to orange on the left and orange to red on the
// right, accents in the metal (the catch-lights along its edges, the faces
// turned to them) in a studio otherwise lit white.
// Radiances are relative: the camera's exposure sets where white falls.
// Distances in metres; the bolt floats at CENTER, 67 cm over the floor.
export const CENTER = new Vector3(0, .07, 0);
const FLOOR = -.6, CEILING = 2.1;
const ROOM = { x: 2.6, back: -2.6, front: 2.8 };
// The cyc's inner face in plan: a straight back, a quarter circle each side
// into straight sides, out to `reach`; its cove's radius; how far out its
// floor runs.
const CYC = { half: 1.1, corner: .9, back: -2.3, reach: -1, cove: .6, floor: -.35 };
// The key's face falls off steeply from a hot middle (to about half at its
// edges' middles): even, it mirrored in a flat as one flat white, as
// bright as anything in the picture and with nothing across it for the
// metal's texture to show in; falling off, a flat turned to it shows a
// gradient, as a studio's graduated softboxes give metal.
const KEY = { size: [3, 2.4], at: [0, CEILING - .03, -.2], radiance: 2.6, fall: .9 };
// The lights' colours: white, and the gels', by side (-1 left, 1 right),
// each a gradient along its light's long side, yellow to orange on the
// left, orange to red on the right; every colour as bright as white
// (luminance 1).
const hue = (r, g, b) => { const y = .2126 * r + .7152 * g + .0722 * b; return [r / y, g / y, b / y]; };
const WHITE = [1, .99, .98];
const GEL = { [-1]: [hue(1, .8, .14), hue(1, .45, .05)], [1]: [hue(1, .4, .04), hue(1, .12, .03)] };

// Materials, by what they are (linear colours).
const standard = (c, roughness = .9, metalness = 0) => new MeshStandardNodeMaterial({ color: new Color(...c), roughness, metalness, side: DoubleSide });
const M = {
  cyc: standard([.7, .7, .7], .9),
  floor: standard([.1, .1, .1], .4),
  black: standard([.012, .012, .014], .3),
  ceiling: standard([.01, .01, .01], 1),
  beam: standard([.45, .45, .46], .7),
  frame: standard([.5, .5, .5], .6),
  flag: standard([.008, .008, .009], 1),
  card: standard([.8, .8, .8], .95)
};
// A glowing face: its radiance, brightest in its middle; its colour one
// tint, or a pair graded from one to the other along uv's `along`.
const graded = tint => Array.isArray(tint[0]);
const glowing = (radiance, fall = .2, tint = WHITE, along = 'x') => {
  const m = new MeshBasicNodeMaterial({ side: DoubleSide });
  const colour = graded(tint) ? mix(vec3(...tint[0]), vec3(...tint[1]), uv()[along]) : vec3(...tint);
  m.colorNode = colour.mul(radiance).mul(float(1).sub(length(uv().sub(.5)).mul(fall)));
  return m;
};

const mesh = (geometry, material, at = [0, 0, 0]) => {
  const m = new Mesh(geometry, material);
  m.position.set(...at);
  return m;
};
// A surface through rows of points (each row a polyline, all as long).
const grid = rows => {
  const p = [];
  for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < rows[j].length - 1; i++) {
    const a = rows[j][i], b = rows[j][i + 1], c = rows[j + 1][i], d = rows[j + 1][i + 1];
    p.push(...a, ...c, ...b, ...b, ...c, ...d);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(p, 3));
  g.computeVertexNormals();
  return g;
};
// A glowing face and the area light it is, facing `toward`.
// (A graded one graded along its long side, its light the gradient's
// middle; the light's radiance the face's mean, 1 - .38 fall.)
const softbox = (w, h, at, toward, radiance, fall, tint = WHITE) => {
  const face = mesh(new PlaneGeometry(w, h), glowing(radiance, fall, tint, w >= h ? 'x' : 'y'), at);
  face.lookAt(toward);
  const light = new RectAreaLight(new Color(...(graded(tint) ? tint[0].map((c, i) => (c + tint[1][i]) / 2) : tint)), radiance * (1 - .38 * fall), w, h);
  light.position.set(...at);
  light.lookAt(toward);
  return [face, light];
};

function buildStudio() {
  const scene = new Scene();
  const add = (...o) => scene.add(...o);
  const width = ROOM.x * 2, depth = ROOM.front - ROOM.back, height = CEILING - FLOOR, middle = (CEILING + FLOOR) / 2, along = (ROOM.front + ROOM.back) / 2;

  // The room: black walls and ceiling, the grey floor.
  const floor = mesh(new PlaneGeometry(width, depth), M.floor, [0, FLOOR, along]);
  floor.rotation.x = -Math.PI / 2;
  const ceiling = mesh(new PlaneGeometry(width, depth), M.ceiling, [0, CEILING, along]);
  ceiling.rotation.x = Math.PI / 2;
  const back = mesh(new PlaneGeometry(width, height), M.black, [0, middle, ROOM.back]);
  const front = mesh(new PlaneGeometry(width, height), M.black, [0, middle, ROOM.front]);
  const left = mesh(new PlaneGeometry(depth, height), M.black, [-ROOM.x, middle, along]);
  left.rotation.y = Math.PI / 2;
  const right = left.clone(); right.position.x = ROOM.x;
  add(floor, ceiling, back, front, left, right);
  // (What bounces round it: off the cyc, mostly.)
  add(new HemisphereLight(new Color(.95, .96, 1), new Color(1, .97, .94), .8));

  // The cyc: its plan, as points with the way into the room from each.
  const { half, corner, reach, cove } = CYC, side = half + corner, plan = [];
  const line = (x0, z0, x1, z1, nx, nz, n) => { for (let i = 0; i < n; i++) { const t = i / n; plan.push([x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, nx, nz]); } };
  const arc = (cx, cz, a0, a1, n) => { for (let i = 0; i < n; i++) { const a = a0 + (a1 - a0) * i / n; plan.push([cx + Math.cos(a) * corner, cz + Math.sin(a) * corner, -Math.cos(a), -Math.sin(a)]); } };
  line(-side, reach, -side, CYC.back + corner, 1, 0, 6);
  arc(-half, CYC.back + corner, Math.PI, Math.PI * 1.5, 16);
  line(-half, CYC.back, half, CYC.back, 0, 1, 6);
  arc(half, CYC.back + corner, Math.PI * 1.5, Math.PI * 2, 16);
  line(side, CYC.back + corner, side, reach, -1, 0, 6);
  plan.push([side, reach, -1, 0]);
  // Its section: down the wall from the ceiling, round the cove, out onto
  // the floor (a hair over it).
  const section = [[0, CEILING]];
  for (let i = 0; i <= 12; i++) { const a = i / 12 * Math.PI / 2; section.push([cove - Math.cos(a) * cove, FLOOR + .002 + cove - Math.sin(a) * cove]); }
  add(mesh(grid(section.map(([s, y]) => plan.map(([x, z, nx, nz]) => [x + nx * s, y, z + nz * s]))), M.cyc));
  // And its floor, inside the U and on, to just behind the bolt.
  const inside = mesh(new PlaneGeometry(side * 2, CYC.floor - CYC.back), M.cyc, [0, FLOOR + .002, (CYC.floor + CYC.back) / 2]);
  inside.rotation.x = -Math.PI / 2;
  add(inside);

  // The key, let into the ceiling, and its frame; the beams either side,
  // along the room, arching down into the walls at the back and the front.
  const [kw, kd] = KEY.size, [kx, , kz] = KEY.at;
  add(...softbox(kw, kd, KEY.at, new Vector3(kx, FLOOR, kz), KEY.radiance, KEY.fall));
  for (const [w, d, x, z] of [[kw + .5, .25, 0, kz - kd / 2 - .125], [kw + .5, .25, 0, kz + kd / 2 + .125], [.25, kd, -kw / 2 - .125, kz], [.25, kd, kw / 2 + .125, kz]]) {
    add(mesh(new BoxGeometry(w, .14, d), M.frame, [x, CEILING - .07, z]));
  }
  for (const s of [-1, 1]) {
    const x = s * (kw / 2 + .5), rows = [];
    for (const dx of [-.16, .16]) {
      const row = [];
      for (let i = 0; i <= 24; i++) {
        const z = ROOM.back + depth * i / 24, ends = Math.min(z - ROOM.back, ROOM.front - z);
        row.push([x + dx, CEILING - .25 - Math.max(0, .9 - ends) ** 2 * .9, z]);
      }
      rows.push(row);
    }
    add(mesh(grid(rows), M.beam));
  }

  // The panels on the side walls, framed, aimed at the bolt; the gelled
  // pair five times the size of the white and brighter, so that their
  // colour counts.
  for (const s of [-1, 1]) for (const z of [-.6, .9]) {
    const gelled = z > 0, [w, h] = gelled ? [1.8, 1.04] : [.8, .44];
    const at = [s * (ROOM.x - .06), 1.02, z];
    const frame = mesh(new BoxGeometry(w + .12, h + .12, .08), M.frame, at);
    frame.lookAt(CENTER);
    add(frame, ...softbox(w, h, [at[0] - s * .045, at[1], at[2]], CENTER, gelled ? 5 : 3, .1, gelled ? GEL[s] : WHITE));
  }

  // Flags, strips and cards, so that no wide stretch of the room is all
  // one tone (a hex's neighbouring flats mirror directions 120° apart; the
  // room half white cyc, half black wall, they would often mirror alike).
  // Two black flags (matte cloth on frames) stand in the cyc a little to
  // either side of its back, breaking its white into bands.
  for (const s of [-1, 1]) {
    const flag = mesh(new BoxGeometry(.9, 1.9, .03), M.flag, [s * 1.3, FLOOR + .95, -.95]);
    flag.lookAt(CENTER.x, FLOOR + .95, CENTER.z);
    add(flag);
  }
  // Two tall strip softboxes on the open side, a little to either side of
  // it, bright bars where the walls are black, gelled like the panels on
  // their side.
  for (const s of [-1, 1]) {
    const at = new Vector3(s * 1.4, .45, 1.7), toward = CENTER.clone().sub(at).normalize();
    const frame = mesh(new BoxGeometry(.38, 1.68, .08), M.frame, at.toArray());
    frame.lookAt(CENTER);
    add(frame, ...softbox(.3, 1.6, at.clone().addScaledVector(toward, .045).toArray(), CENTER, 3, .1, GEL[s]));
  }
  // And on the floor, which the flats mirror more than the walls (the lens
  // 25° over the pair, a flat standing up and turned to it mirrors the floor
  // about 1.4 m away on the lens's side): bounce cards, white on the left
  // and black on the right, one on the cyc's white floor, the bare floor
  // between (at their headings from the front, +z, towards +x).
  for (const [heading, card] of [[-35, M.card], [-100, M.card], [55, M.flag], [125, M.flag]]) {
    const a = heading * Math.PI / 180;
    const board = mesh(new PlaneGeometry(1.1, .8), card, [Math.sin(a) * 1.35, FLOOR + .004, Math.cos(a) * 1.35]);
    board.rotation.set(-Math.PI / 2, 0, a);
    add(board);
  }

  // Behind: two round lights in the ceiling, over the camera's side.
  for (const x of [-1.4, 1.4]) {
    const light = mesh(new CylinderGeometry(.3, .3, .02, 32), glowing(1.8, .3), [x, CEILING - .012, 2.1]);
    const rim = mesh(new CylinderGeometry(.36, .36, .03, 32, 1, true), M.frame, [x, CEILING - .015, 2.1]);
    const area = new RectAreaLight(new Color(...WHITE), 1.6, .5, .5);
    area.position.set(x, CEILING - .03, 2.1);
    area.lookAt(x, FLOOR, 2.1);
    add(light, rim, area);
  }
  return scene;
}

// The environment: the studio, sharp, seen from where the bolt floats.
export function createEnvironment(renderer, { size = 512 } = {}) {
  RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init());
  const scene = buildStudio();
  const pmrem = new PMREMGenerator(renderer);
  const target = pmrem.fromScene(scene, 0, .02, 20, { size, position: CENTER });
  pmrem.dispose();
  const materials = new Set();
  scene.traverse(o => { if (o.isMesh) { o.geometry.dispose(); [o.material].flat().forEach(m => materials.add(m)); } });
  materials.forEach(m => m.dispose());
  return target.texture;
}

// The background: the environment itself, blurred (`blur`, as a GGX
// roughness: the lens, focused on the bolt 20 cm off, blurs the room a metre
// or two away by several degrees).
export function createBackground(environment) {
  const blur = uniform(.15);
  return { node: pmremTexture(environment, normalize(normalWorldGeometry), blur), blur };
}
