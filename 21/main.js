import { Color, Frustum, Group, Matrix4, Mesh, NoToneMapping, PerspectiveCamera, Quaternion, Ray, Scene, Sphere, Vector2, Vector3 } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createDisplayOutput, createDisplayRenderer } from './display-output.js';
import { MM, SPEC, buildBolt, buildHead, buildNut, buildShank, random } from './fastener.js';
import { FINISHES, createFinishMaterial, markingOf, pickSet } from './finishes.js';
import { CENTER, createBackground, createEnvironment } from './studio.js';
import { createScrew } from './screw.js';
import { createPostProcessing } from './post-processing.js';
import { createReflections } from './reflections.js';
import { createSettings, createSettingsPanel } from './settings.js';
import { createSoundscape } from './soundscape.js';

const params = new URLSearchParams(location.search);
const nextFrame = () => new Promise(requestAnimationFrame);
const smooth = x => { const f = Math.min(1, Math.max(0, x)); return f * f * (3 - 2 * f); };
// A macro lens's narrow view: 20° tall, and in narrow windows at least 26°
// across, for the pair lies mostly across the picture; in portrait, as tall
// as in a square window (kept 26° across, a phone's view stood back so far
// the pair was small in the middle of it).
const fovFor = aspect => aspect >= 1.3 ? 20 : 2 * Math.atan(Math.tan(10 * Math.PI / 180) * 1.3 / Math.max(1, aspect)) * 180 / Math.PI;
// The bolts' lengths (mm, from under the head to the end): ISO 4017's for
// M16, up to 50.
const LENGTHS = [35, 40, 45, 50];
// The pair's masses (kg): the bolt's head, and its shank's a millimetre
// (steel over the thread's section, 163 mm²); the nut, its middle of mass
// 6.5 mm up from its face.
const HEAD_MASS = .0336, SHANK_MASS = .00128, NUT_MASS = .032;
const boltMass = length => HEAD_MASS + SHANK_MASS * length;
// (The bolt's middle of mass, m up from its head's end.)
const boltMiddle = length => (HEAD_MASS * SPEC.k / 2 + SHANK_MASS * length * (SPEC.k + length / 2)) / boltMass(length) * MM;
// Where a new nut goes on (m from the head's end): from 10 mm over the
// bearing face to the nut's height and 6 mm short of the end; `at` 0 to 1.
const startOn = (length, at) => (SPEC.k + 10 + at * (length - 29)) * MM;

export async function startExperiment() {
  const canvas = document.querySelector('canvas'), status = document.querySelector('#status');
  const statusText = status.querySelector('.text'), statusLine = status.querySelector('.line');
  const label = document.querySelector('#finish');
  const showStatus = (text, progress = null) => { status.hidden = false; statusText.textContent = text; if (progress !== null) statusLine.style.setProperty('--progress', progress); };
  if (!navigator.gpu) throw new Error('This experiment needs a WebGPU-capable browser.');
  const renderer = await createDisplayRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  const displayOutput = createDisplayOutput(renderer);
  window.addEventListener('pagehide', () => displayOutput.dispose(), { once: true });
  renderer.toneMapping = NoToneMapping;
  renderer.setClearColor(new Color(0, 0, 0), 1);
  if (params.has('clean')) document.body.classList.add('ui-hidden');
  const number = (name, fallback = null) => { const v = parseFloat(params.get(name)); return Number.isFinite(v) ? v : fallback; };
  const settings = createSettings();
  const scene = new Scene();
  const camera = new PerspectiveCamera(fovFor(innerWidth / innerHeight), innerWidth / innerHeight, .01, 8);

  // ---- Finishes (finishes.js): a pair picked at random, or ?bolt=&nut= ----
  const parts = { bolt: createFinishMaterial(0), nut: createFinishMaterial(1) };
  const chosen = pickSet();
  for (const key of Object.keys(parts)) { const named = params.get(key); if (named && FINISHES[named]) chosen[key] = named; }
  const finishes = { ...chosen };

  // ---- The parts (fastener.js), the bolt's head marked for its finish ----
  showStatus('Rolling the thread…', .2);
  await nextFrame();
  let marking = markingOf(finishes.bolt);
  // (Its length, any of LENGTHS, or ?length= for every pair.)
  const pinned = LENGTHS.includes(number('length')) ? number('length') : null;
  let length = pinned ?? LENGTHS[Math.floor(Math.random() * LENGTHS.length)];
  const bolt = buildBolt({ ...SPEC, length }, { marking }), nutGeometry = buildNut();
  showStatus('Lighting the studio…', .6);
  await nextFrame();
  // The studio (studio.js): its light, and itself behind, out of focus.
  scene.environment = createEnvironment(renderer);
  const background = createBackground(scene.environment);
  scene.backgroundNode = background.node;

  // The pair floats, tilted: its axis (the bolt's, head to end) leaning down
  // and to the right, its end towards the camera, as a product shot holds it.
  const assembly = new Group();
  assembly.name = 'Pair';
  const axis = new Vector3(...(params.get('axis') ?? '.74,-.5,.45').split(',').map(Number)).normalize();
  const tilt = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), axis);
  assembly.position.copy(CENTER);
  scene.add(assembly);
  const boltGroup = new Group();
  boltGroup.name = 'Bolt';
  const head = new Mesh(bolt.head, parts.bolt.material), shank = new Mesh(bolt.shank, parts.bolt.material);
  head.name = 'Head'; shank.name = 'Shank';
  boltGroup.add(head, shank);
  const nut = new Mesh(nutGeometry, parts.nut.material);
  nut.name = 'Nut';
  assembly.add(boltGroup, nut);

  // ---- The thread (screw.js) ----
  let top = (SPEC.k + length) * MM, mass = boltMass(length), middle = boltMiddle(length);
  // (The nut comes down on the head's bearing face, and leaves the thread
  // with the bolt's end a millimetre into its countersink; the first, half
  // way along.)
  const height = number('height');
  const screw = createScrew({ pitch: SPEC.p * MM, seat: SPEC.k * MM, end: top - 1 * MM, height: height !== null ? height * MM : startOn(length, .5) });
  // Where the bolt is along the axis (its head's end, m from the pair's
  // middle): free, wherever keeps their middle of mass in the middle.
  const balanced = y => -(mass * middle + NUT_MASS * (y + .0065)) / (mass + NUT_MASS);
  let slide = balanced(screw.position);
  // Together on the thread, falling apart off its end, or a new pair
  // arriving (below).
  let phase = 'together';

  // ---- The camera: a slow turntable, or the visitor's view ----
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = .08;
  controls.minDistance = .1; controls.maxDistance = .6;
  // (No lower than 25° under the pair: past that the lens would look up
  // into the key light.)
  controls.maxPolarAngle = Math.PI * (115 / 180);
  controls.zoomSpeed = .7; controls.rotateSpeed = .5; controls.enablePan = false;
  controls.target.copy(CENTER);
  // (From 25° above, as metal is photographed, and from the studio's open
  // side, its backdrop behind the lens: the faces turned to the lens mirror
  // the white cyclorama and the softbox above, against the darker room.)
  camera.position.copy(CENTER).add(new Vector3(...(params.get('cam') ?? '-.027,.094,-.2').split(',').map(Number)));
  controls.update();
  // Left alone, the view turns about the pair once in 100 s (the studio
  // with it: the pair turns under the lights); moved, or the pair pulled, it
  // holds for IDLE ms, then eases back into turning.
  const IDLE = 5000, EASE = 2500;
  let idleSince = -Infinity, pressing = false, updating = false;
  // As a pair comes apart, the view goes round to another side of the
  // studio for the next (`turnView`, `orbitLeft`): by how much (rad, about
  // the vertical; 0, staying) and how far it has gone; from the new pair's
  // coming, what it had left to go (rad) and how fast it was going (rad/s).
  const orbit = { by: 0, done: 0, left: 0, speed: 0 };
  controls.addEventListener('start', () => { pressing = true; });
  controls.addEventListener('change', () => { if (pressing && !updating) { idleSince = Infinity; orbit.by = orbit.done = 0; } });
  controls.addEventListener('end', () => { pressing = false; if (idleSince === Infinity) idleSince = performance.now(); });

  // ---- Pulling the nut or the bolt with the pointer ----
  // What is under the pointer, the nut or the bolt, as cylinders round them
  // in the pair's frame (a ray against half a million triangles would be
  // slow).
  const ray = new Ray(), inverse = new Matrix4(), ndc = new Vector3();
  function pick(x, y) {
    // (Arriving too: the pair can be taken as it floats in.)
    if (phase === 'falling') return null;
    const rect = canvas.getBoundingClientRect();
    ndc.set((x - rect.left) / rect.width * 2 - 1, -(y - rect.top) / rect.height * 2 + 1, .5);
    ray.origin.setFromMatrixPosition(camera.matrixWorld);
    ray.direction.copy(ndc).unproject(camera).sub(ray.origin).normalize();
    inverse.copy(assembly.matrixWorld).invert();
    ray.applyMatrix4(inverse);
    const o = ray.origin, d = ray.direction.normalize();
    const n0 = slide + screw.position;
    const shapes = [
      { part: 'nut', r: 13.4 * MM, from: n0, to: n0 + SPEC.nut.m * MM },
      { part: 'bolt', r: 13.4 * MM, from: slide, to: slide + SPEC.k * MM },
      { part: 'bolt', r: 8.4 * MM, from: slide + SPEC.k * MM, to: slide + top }
    ];
    let best = null;
    for (const s of shapes) {
      const a = d.x * d.x + d.z * d.z, b = o.x * d.x + o.z * d.z, c = o.x * o.x + o.z * o.z - s.r * s.r;
      const hits = [], disc = b * b - a * c;
      if (disc >= 0 && a > 1e-12) for (const t of [(-b - Math.sqrt(disc)) / a, (-b + Math.sqrt(disc)) / a]) { const yy = o.y + d.y * t; if (t > 0 && yy >= s.from && yy <= s.to) hits.push(t); }
      for (const yy of [s.from, s.to]) { const t = (yy - o.y) / d.y; if (t > 0) { const px = o.x + d.x * t, pz = o.z + d.z * t; if (px * px + pz * pz <= s.r * s.r) hits.push(t); } }
      for (const t of hits) if (!best || t < best.t) best = { ...s, t, along: o.y + d.y * t };
    }
    return best;
  }
  // Which way, and how far (per pixel), the pointer pulls along the axis
  // where it holds it.
  const p0 = new Vector3(), p1 = new Vector3();
  function axisOnScreen(along) {
    assembly.updateMatrixWorld();
    p0.set(0, along, 0).applyMatrix4(assembly.matrixWorld).project(camera);
    p1.set(0, along + .005, 0).applyMatrix4(assembly.matrixWorld).project(camera);
    const s = new Vector2((p1.x - p0.x) * canvas.clientWidth / 2, -(p1.y - p0.y) * canvas.clientHeight / 2).divideScalar(.005);
    // (Seen end on, the axis is short on screen: pulled no faster than as if
    // it were foreshortened to a quarter.)
    const across = canvas.clientHeight / (2 * Math.tan(camera.fov * Math.PI / 360) * camera.position.distanceTo(CENTER));
    const length = Math.max(s.length(), .25 * across);
    return s.lengthSq() > 1e-6 ? s.normalize().divideScalar(length) : new Vector2(0, 0);
  }
  // Taking hold of a part (`along`: where, m along the axis in the pair's
  // frame) and letting go, at `now` (ms): the pointer's clock, or a
  // recording's (scripts/capture-video.js, its hand pulling with
  // screw.drag).
  let held = null;
  function hold(part, along, now = performance.now()) {
    controls.enabled = false;
    held = { part, along };
    screw.grab(part, now);
    idleSince = Infinity;
  }
  function letGo(now = performance.now()) {
    if (!held) return;
    screw.release(now);
    held = null;
    controls.enabled = true;
    idleSince = performance.now();
  }
  canvas.addEventListener('pointerdown', e => {
    soundscape.start();
    if (held || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const hit = pick(e.clientX, e.clientY);
    if (!hit) return;
    canvas.setPointerCapture(e.pointerId);
    hold(hit.part, hit.along);
    Object.assign(held, { id: e.pointerId, x: e.clientX, y: e.clientY });
    canvas.style.cursor = 'grabbing';
  }, { capture: true });
  canvas.addEventListener('pointermove', e => {
    if (held && e.pointerId === held.id) {
      const dx = e.clientX - held.x, dy = e.clientY - held.y;
      held.x = e.clientX; held.y = e.clientY;
      const s = axisOnScreen(held.along);
      screw.drag(dx * s.x + dy * s.y);
    } else if (!held && e.pointerType === 'mouse' && !e.buttons) canvas.style.cursor = pick(e.clientX, e.clientY) ? 'grab' : '';
  });
  const letGoOf = e => {
    if (!held || e.pointerId !== held.id) return;
    letGo();
    canvas.style.cursor = pick(e.clientX, e.clientY) ? 'grab' : '';
  };
  canvas.addEventListener('pointerup', letGoOf);
  canvas.addEventListener('pointercancel', letGoOf);

  // ---- The picture, settings, sound ----
  // The pair's reflections in itself, traced (reflections.js).
  const reflections = buffers => createReflections({ parts, environment: scene.environment, ...buffers });
  const post = createPostProcessing(renderer, scene, camera, { settings, displayOutput, reflections, parts });
  const triangles = [bolt.head, bolt.shank, nutGeometry].reduce((n, g) => n + g.index.count / 3, 0);
  const performanceInfo = { fps: '—', triangles: Math.round(triangles).toLocaleString() };
  const pixelRatio = () => Math.min(number('dpr', settings.resolution), devicePixelRatio, renderer.backend.device.limits.maxTextureDimension2D / Math.max(innerWidth, innerHeight));
  let samples = [], windowStart = performance.now();
  function resize() {
    camera.aspect = innerWidth / innerHeight;
    camera.fov = fovFor(camera.aspect);
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(innerWidth, innerHeight);
    samples = []; windowStart = performance.now();
  }
  const soundscape = createSoundscape();
  soundscape.setEnabled(settings.sound);
  window.addEventListener('keydown', () => soundscape.start(), { capture: true });
  // (Parts in one finish are drawn alike: one dye, one oxide, for each shuffle.)
  let draw = Math.floor(Math.random() * 1e6);
  const named = name => [...name].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);
  function setFinishes() {
    for (const key of Object.keys(parts)) parts[key].set(finishes[key], random(named(finishes[key]) + draw));
    // (Plain, coated or filmed: finishes.js.)
    head.material = shank.material = parts.bolt.material; nut.material = parts.nut.material;
    // (A new class, a new head.)
    const next = markingOf(finishes.bolt);
    if (next.join() !== marking.join()) { marking = next; const old = head.geometry; head.geometry = buildHead(SPEC, { marking }); old.dispose(); }
    soundscape.setMetals({ bolt: FINISHES[finishes.bolt].metal, nut: FINISHES[finishes.nut].metal });
    // (Two finishes, in two parts: a narrow screen breaks it at the comma.)
    const { bolt: b, nut: n } = finishes, part = text => Object.assign(document.createElement('span'), { textContent: text });
    label.replaceChildren(...(b === n ? [b] : [part(`${n} nut,`), ' ', part(`${b} bolt`)]));
  }
  const actions = {
    sound: on => soundscape.setEnabled(on), resolution: resize, finish: setFinishes,
    changed: () => { post.apply(); background.blur.value = settings.backgroundBlur; },
    shuffle() { draw++; Object.assign(finishes, pickSet()); setFinishes(); }
  };
  label.addEventListener('click', () => actions.shuffle());
  const panel = createSettingsPanel(settings, finishes, actions, performanceInfo, displayOutput);
  setFinishes();
  // Each of the finishes' three materials compiled now, drawn once in each,
  // so that no finish, coming in later, waits for its shader.
  for (let i = 0; i < 3; i++) { head.material = shank.material = parts.bolt.variants[i]; nut.material = parts.nut.variants[i]; render(0); }
  head.material = shank.material = parts.bolt.material; nut.material = parts.nut.material;
  resize();
  window.addEventListener('resize', resize);
  actions.changed();

  window.addEventListener('keydown', e => {
    if (/INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'KeyN') actions.shuffle();
    else if (e.code === 'KeyH') document.body.classList.toggle('ui-hidden');
    else if (e.code === 'KeyM') { settings.sound = !settings.sound; soundscape.setEnabled(settings.sound); }
  });
  let last = 0;
  document.addEventListener('visibilitychange', () => { last = 0; samples = []; if (document.hidden) soundscape.suspend(); else soundscape.resume(); });
  renderer.onDeviceLost = info => showStatus(`Graphics device lost: ${info.message}. Reload to restart.`);

  // ---- Coming apart ----
  // Off the end of the thread, nothing holds the two up any more: they fall,
  // still spinning as they were, the bolt turning its heavy head down into
  // the fall (as anything heavier at one end does, the air dragging on the
  // rest), the nut, popping off the bolt's end as the last flank springs
  // free, tipping the other way; once both are out of the picture, a new
  // pair, in new finishes, floats down into its place, turning into its
  // tilt as it slows; the view, as they part, goes round to another side
  // of the studio (phase: together, falling, arriving).
  // (Gravity at a tenth: at the full 9.8 m/s², at this scale, they would
  // leave the picture in a seventh of a second.)
  const FALL = 9.8 / 10, TURN = Math.PI * 2, UP = new Vector3(0, 1, 0);
  // Arriving: let down from above, already coming, on a spring a little
  // under critically damped (ζ .7, ω 3.4 rad/s): past its place by a
  // fifteenth of the way at a second, and softly back, settled by ARRIVE
  // (what is left of the way, 1 to 0).
  const ARRIVE = 2.6, ZETA = .7, OMEGA = 3.4, THROWN = 2.2;
  // (Such a spring's way home at `t` from `x0` away, going at `v0`, damped
  // by `zeta`, made to settle by ARRIVE.)
  const spring = (x0, v0, t, zeta) => {
    const a = zeta * OMEGA, b = OMEGA * Math.sqrt(1 - zeta * zeta);
    return Math.exp(-a * t) * (x0 * Math.cos(b * t) + (v0 + a * x0) / b * Math.sin(b * t)) * (1 - smooth((t - ARRIVE + .8) / .8));
  };
  const arrival = t => spring(1, -THROWN, t, ZETA);
  // The view's way round to its new side, what it has left (rad): setting
  // off as the pair parts, from rest, gathering speed (critically damped,
  // at LEAD, 2.5/s: a third of the way gone as the new pair comes, after a usual
  // fall); from then on, on the pair's spring, a little less damped (ζ
  // .55): past its new side by about a tenth of the way at a second, as the
  // pair comes down past its place, and back, settling as the pair does.
  const LEAD = 2.5, ORBIT_ZETA = .55;
  const orbitLeft = () => {
    if (phase === 'falling') { const k = LEAD * phaseTime; return orbit.by * (1 + k) * Math.exp(-k); }
    return spring(orbit.left, orbit.speed, phaseTime, ORBIT_ZETA);
  };
  let phaseTime = 0, rise = 0, swing = 0;
  const swingAxis = new Vector3(), entering = new Quaternion();
  // Each part falling: its middle of mass (in the pair's frame, m) and its
  // speed; its turning: a spin about its own axis and a tumble.
  const bodies = [
    { part: boltGroup, middle: new Vector3(0, middle, 0), p: new Vector3(), v: new Vector3(), spin: 0, tumble: new Vector3() },
    { part: nut, middle: new Vector3(0, .0065, 0), p: new Vector3(), v: new Vector3(), spin: 0, tumble: new Vector3() }
  ];
  // (How hard the head turns down, 1/s², and the air's damping of it, 1/s.)
  const LEAN = 9, DRAG = .8;
  const gravity = new Vector3(), down = new Vector3(), headward = new Vector3(), lean = new Vector3();
  const turned = new Quaternion(), offset = new Vector3();
  const frustum = new Frustum(), seen = new Matrix4(), sphere = new Sphere();
  function comeApart() {
    phase = 'falling'; phaseTime = 0;
    if (held) { held = null; controls.enabled = true; canvas.style.cursor = ''; idleSince = performance.now(); }
    // Along the axis: the nut leaving as fast as the thread carried it, or
    // at least 4 cm/s, the bolt back the other way, their momentum kept.
    const along = Math.max(.04, screw.pitch * screw.slip / TURN), share = NUT_MASS / (NUT_MASS + mass);
    const [b, n] = bodies;
    b.p.set(0, slide, 0).add(b.middle); b.v.set(0, -along * share, 0); b.spin = screw.bolt.velocity;
    n.p.set(0, slide + screw.position, 0).add(n.middle); n.v.set(0, along * (1 - share), 0); n.spin = screw.nut.velocity;
    // (Down, in the pair's frame, held still while they fall.)
    gravity.set(0, -FALL, 0).applyQuaternion(turned.copy(assembly.quaternion).invert());
    down.copy(gravity).normalize();
    // The way the head turns down: about the axis across the bolt and the
    // fall (any, if the head already points down); the nut, the other way.
    lean.crossVectors(headward.set(0, -1, 0), down);
    if (lean.lengthSq() < 1e-6) lean.set(1, 0, 0);
    lean.normalize();
    b.tumble.copy(lean).multiplyScalar(.3);
    n.tumble.copy(lean).multiplyScalar(-(1.2 + Math.random() * .6));
    turnView();
  }
  // The view going round to another side of the room for the next pair, 60
  // to 180° either way, to where it sees the bolt from the side (its axis
  // at least 40° off the line of sight: end on, only the head shows).
  function turnView() {
    const look = new Vector3();
    let best = Infinity;
    for (let i = 0; i < 16; i++) {
      const by = (Math.random() < .5 ? -1 : 1) * (60 + Math.random() * 120) * Math.PI / 180;
      const along = Math.abs(look.copy(CENTER).sub(camera.position).applyAxisAngle(UP, by).normalize().dot(axis));
      if (along < best) { best = along; orbit.by = by; }
      if (along < .766) break;
    }
    orbit.done = 0;
  }
  function fall(dt) {
    const b = bodies[0];
    headward.set(0, -1, 0).applyQuaternion(b.part.quaternion);
    b.tumble.addScaledVector(lean.crossVectors(headward, down), LEAN * dt).multiplyScalar(Math.exp(-DRAG * dt));
    for (const body of bodies) {
      body.v.addScaledVector(gravity, dt);
      body.p.addScaledVector(body.v, dt);
      const q = body.part.quaternion;
      q.premultiply(turned.setFromAxisAngle(offset.copy(body.tumble).normalize(), body.tumble.length() * dt));
      q.multiply(turned.setFromAxisAngle(UP, body.spin * dt));
      body.part.position.copy(body.p).sub(offset.copy(body.middle).applyQuaternion(q));
    }
  }
  // Whether either part is still in the picture.
  function inView() {
    camera.updateMatrixWorld(); assembly.updateMatrixWorld();
    frustum.setFromProjectionMatrix(seen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    return bodies.some((body, i) => frustum.intersectsSphere(sphere.set(assembly.localToWorld(offset.copy(body.p)), i ? .016 : top / 2 + .008)));
  }
  // The next pair's finishes (and dye, `draw`) and its nut's place (m), if
  // a recording chose them (`upcoming`); else at random.
  let upcoming = null;
  function newPair() {
    const chosen = upcoming;
    upcoming = null;
    if (chosen) { draw = chosen.draw ?? draw + 1; Object.assign(finishes, { bolt: chosen.bolt, nut: chosen.nut }); setFinishes(); }
    else actions.shuffle();
    // Another length, now and then (out of view, the shank built anew).
    const next = pinned ?? LENGTHS[Math.floor(Math.random() * LENGTHS.length)];
    if (next !== length) {
      length = next;
      const old = shank.geometry;
      shank.geometry = buildShank({ ...SPEC, length }).shank;
      old.dispose();
      top = (SPEC.k + length) * MM; mass = boltMass(length); middle = boltMiddle(length);
      bodies[0].middle.y = middle;
    }
    assemble(chosen?.height ?? startOn(length, Math.random()));
    // The pair as the last was in the room; the view, going round to its
    // new side, handed to its spring (what it has left, how fast it goes).
    const k = LEAD * phaseTime;
    orbit.left = orbit.by ? orbitLeft() : 0;
    orbit.speed = orbit.by ? -orbit.by * LEAD * k * Math.exp(-k) : 0;
    // From above the picture, however far the view stands, turned 30 to 40°
    // out of its tilt, about an axis between the line of sight (where the
    // view is going) and the picture's horizontal.
    rise = 2.5 * camera.position.distanceTo(CENTER) * Math.tan(camera.fov * Math.PI / 360) + .05;
    const sight = offset.copy(CENTER).sub(camera.position).applyAxisAngle(UP, orbit.left).normalize(), across = new Vector3().crossVectors(sight, UP).normalize();
    swingAxis.copy(sight).addScaledVector(across, Math.random() < .5 ? .7 : -.7).normalize();
    swing = (Math.random() < .5 ? -1 : 1) * (30 + Math.random() * 10) * Math.PI / 180;
    phase = 'arriving'; phaseTime = 0;
  }
  // The pair put together, still, the nut at `y` (m from the head's end),
  // where it balances.
  function assemble(y) {
    screw.reset(y, top - 1 * MM);
    slide = balanced(screw.position);
    for (const body of bodies) { body.part.position.set(0, 0, 0); body.part.rotation.set(0, 0, 0); }
  }
  // For a recording: a pair in the given finishes (and dye, `draw`),
  // together and in its place, the nut still at `height` (m), the float's
  // clock at `time` (s).
  function stage({ bolt: b, nut: n, height: y, draw: d = draw, time = clock }) {
    held = null; controls.enabled = true;
    draw = d; Object.assign(finishes, { bolt: b, nut: n }); setFinishes();
    assemble(y); nutAt = slide + screw.position;
    phase = 'together'; phaseTime = 0; rise = 0; orbit.by = orbit.done = 0;
    clock = time; place(0);
  }

  // ---- Each frame ----
  let clock = 0, nutAt = slide + screw.position;
  const sway = new Quaternion(), swayAxis = new Vector3();
  function place(dt) {
    if (phase === 'falling') { fall(dt); return; }
    // Held by the nut, the bolt stays put along the axis; held by the bolt,
    // the nut does; let go, the pair drifts back to balance about its middle.
    const y = screw.position;
    if (held?.part === 'bolt') slide = nutAt - y;
    else if (!held) slide = balanced(y) + (slide - balanced(y)) * Math.exp(-dt / 1.2);
    nutAt = slide + y;
    boltGroup.position.y = slide;
    boltGroup.rotation.y = screw.bolt.angle;
    nut.position.y = slide + y;
    nut.rotation.y = screw.nut.angle;
    // Floating: a slow rise and fall, a slow sway; arriving, coming down
    // from above, slowing into its place.
    clock += dt;
    const left = phase === 'arriving' ? arrival(phaseTime) : 0;
    assembly.position.set(CENTER.x, CENTER.y + .0012 * Math.sin(clock * .7) + rise * left, CENTER.z);
    swayAxis.set(Math.sin(clock * .23), 0, Math.cos(clock * .31)).normalize();
    sway.setFromAxisAngle(swayAxis, .025 * Math.sin(clock * .41));
    entering.setFromAxisAngle(swingAxis, swing * left);
    assembly.quaternion.copy(entering).multiply(sway).multiply(tilt);
  }
  function advance(dt) {
    phaseTime += dt;
    if (phase !== 'falling') {
      screw.friction = settings.friction;
      screw.step(dt);
      for (const event of screw.events) soundscape.event(event);
      screw.events.length = 0;
    }
    if (phase === 'arriving' && phaseTime >= ARRIVE) phase = 'together';
    if (phase !== 'falling' && screw.off) comeApart();
    else if (phase === 'falling' && ((phaseTime > .3 && !inView()) || phaseTime > 3)) newPair();
    const apart = phase === 'falling';
    soundscape.update(apart ? 0 : screw.slip, apart ? 0 : screw.load, !apart && (screw.tight > 0 || screw.position <= screw.seat + 1e-6));
    place(dt);
  }
  function render(dt) {
    const going = settings.turntable && !pressing && !held ? smooth((performance.now() - idleSince - IDLE) / EASE) : 0;
    controls.autoRotate = going > 0;
    controls.autoRotateSpeed = .6 * going;
    // Going round to the new side, on top of the turntable (given up if the
    // visitor turns the view); there, the turntable taking up from it,
    // eased in, if it was waiting.
    if (orbit.by) {
      const done = orbit.by - orbitLeft();
      camera.position.sub(controls.target).applyAxisAngle(camera.up, done - orbit.done).add(controls.target);
      orbit.done = done;
      if (phase === 'together') { orbit.by = orbit.done = 0; idleSince = Math.min(idleSince, performance.now() - IDLE); }
    }
    updating = true; controls.update(dt); updating = false;
    post.traced?.update({ assembly, boltGroup, nut, length });
    post.surface.update({ camera, boltGroup, nut });
    post.render();
  }
  const metrics = { fps: 0, frameMs: 0 };
  // Full garbage collections, every few seconds (as day 20): three submits
  // each pass as its own command buffer, which holds a little memory in the
  // GPU process until the page collects in full; six buffers of 24 MB,
  // never written to, the oldest replaced each second, see to it.
  let lastSweep = 0;
  const ballast = [];
  const sweep = now => { if (now - lastSweep > 1000) { lastSweep = now; ballast.push(new ArrayBuffer(24 << 20)); if (ballast.length > 6) ballast.shift(); } };
  place(0);
  status.hidden = true;
  let driven = false;
  const api = window.bolt = {
    renderer, scene, camera, controls, settings, post, soundscape, metrics, displayOutput, screw, parts, finishes, nut, boltGroup, assembly, background, orbit, newPair,
    get length() { return length; },
    get phase() { return phase; },
    advance, render, resize, place, setFinishes, actions, pick, hold, letGo, stage,
    get held() { return held; },
    get upcoming() { return upcoming; }, set upcoming(next) { upcoming = next; },
    get driven() { return driven; }, set driven(value) { driven = !!value; last = 0; },
    gui: panel.gui, ready: false,
    inspect() { return { fps: metrics.fps, frameMs: metrics.frameMs, viewport: [innerWidth, innerHeight], pixelRatio: renderer.getPixelRatio(), position: screw.position, finishes: { ...finishes }, adapter: renderer.backend.device.adapterInfo }; }
  };
  function frame(now) {
    requestAnimationFrame(frame);
    sweep(now);
    if (document.hidden || driven) { last = 0; return; }
    const raw = last ? (now - last) / 1000 : 1 / 60, dt = Math.min(raw, .05); last = now;
    advance(dt); render(dt);
    if (raw > 0) samples.push(raw * 1000);
    if (now - windowStart > 2000 && samples.length > 10) {
      const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
      metrics.frameMs = mean; metrics.fps = 1000 / mean;
      performanceInfo.fps = `${metrics.fps.toFixed(1)} at ${renderer.getPixelRatio().toFixed(2)}×`;
      samples = []; windowStart = now;
    }
    api.ready = true;
  }
  requestAnimationFrame(frame);
  return api;
}
