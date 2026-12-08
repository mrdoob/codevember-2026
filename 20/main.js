import { Color, Mesh, NoToneMapping, PerspectiveCamera, PlaneGeometry, Scene, Vector2, Vector3 } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createDisplayOutput, createDisplayRenderer } from './display-output.js';
import { rasterVeins } from './veins.js';
import { MM, buildLeaves, groundHeight, scatterLeaves } from './plants.js';
import { placeCocoons, buildShells, silkOf } from './cocoons.js';
import { buildFloss } from './floss.js';
import { createGlow, FUNGUS_GLOW, GLOW_COLOR, HAZE, MOSS_GLOW, NIGHT } from './glow.js';
import { createBarkMaterial, createGroundMaterial, createLeafMaterial, createPuddleTexture, createShellMaterial, createSilkTexture, createVeinTexture } from './materials.js';
import { CLEAR, buildFloor, buildTrees, placeTrees, rootPath, terrainHeight, trunkRadius } from './forest.js';
import { weaveSilkAside } from './silkmap.js';
import { createSilk } from './silk.js';
import { buildUndergrowth, surfaceOf } from './undergrowth.js';
import { placePuddles, rasterPuddles, ripplesAt, scheduleDrips, settle, wetAt } from './wet.js';
import { createSpores } from './spores.js';
import { createVegetation } from './vegetation.js';
import { beadThreads, placeDew } from './dew.js';
import { createDrops } from './drops.js';
import { kelvinToLinear } from './exposure.js';
import { createPostProcessing } from './post-processing.js';
import { createSettings, createSettingsPanel } from './settings.js';
import { createSoundscape } from './soundscape.js';
import { LOOP, ORBIT, fovFor, glowAt, kelvinAt, poseAt, unposed, viewAt } from './timeline.js';
import { breezeAt } from './wind.js';

const params = new URLSearchParams(location.search);
const nextFrame = () => new Promise(requestAnimationFrame);
const smooth = x => { const f = Math.min(1, Math.max(0, x)); return f * f * (3 - 2 * f); };
// A cocoon at its full glow: the mean radiance of its shell (cd/m²), about
// what a small warm lamp inside a shell of silk gives. (At 2,600, as at
// first, the lit shells were blanks of white, their silk lost.)
const GLOW = 1300;

export async function startExperiment() {
  const canvas = document.querySelector('canvas'), status = document.querySelector('#status');
  const statusText = status.querySelector('.text'), statusLine = status.querySelector('.line');
  const showStatus = (text, progress = null) => { status.hidden = false; statusText.textContent = text; if (progress !== null) statusLine.style.setProperty('--progress', progress); };
  if (!navigator.gpu) throw new Error('This experiment needs a WebGPU-capable browser.');
  const renderer = await createDisplayRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  const displayOutput = createDisplayOutput(renderer);
  window.addEventListener('pagehide', () => displayOutput.dispose(), { once: true });
  renderer.toneMapping = NoToneMapping;
  renderer.setClearColor(new Color(0, 0, 0), 1);
  // (?clean: no text over the picture, for stills.)
  if (params.has('clean')) document.body.classList.add('ui-hidden');
  const number = (name, fallback = null) => { const v = parseFloat(params.get(name)); return Number.isFinite(v) ? v : fallback; };
  const settings = createSettings();
  const scene = new Scene();
  // A macro lens's view, 27°; out to the mist past the trees.
  const camera = new PerspectiveCamera(fovFor(innerWidth / innerHeight), innerWidth / innerHeight, .01, 30);

  // ---- The leaves, the cocoons on them, their floss ----
  showStatus('Laying the leaves…', .1);
  await nextFrame();
  // (The shells' silk is woven meanwhile, off the main thread.)
  const woven = weaveSilkAside();
  const veins = rasterVeins();
  const { leaves, field } = buildLeaves(veins);
  // The trees round the clearing (forest.js; ?noforest: none, the soil alone
  // in the dark, as at first), and the leaves fallen round it, those near
  // the pile in their height field too (plants.js).
  const forest = !params.has('noforest'), trees = forest ? placeTrees() : [];
  const fallen = scatterLeaves(field, veins, forest ? { trees, foot: (tree, a) => trunkRadius(tree, a, 0), terrain: terrainHeight } : { reach: .5 });
  showStatus('Spinning the floss…', .5);
  await nextFrame();
  const cocoons = placeCocoons(field);
  // The puddles (wet.js; ?dry: none), where the leaves leave room.
  const terrain = forest ? terrainHeight : groundHeight, top = surfaceOf(field, fallen.litter);
  const puddles = params.has('dry') ? [] : placePuddles({ terrain, trees, foot: (tree, a) => trunkRadius(tree, a, 0), covered: (x, z) => top(x, z) > groundHeight(x, z) + .1 * MM });
  const drips = scheduleDrips(puddles);
  // (Each cocoon's share of it less the more there are, so that there is
  // as much of it in all as for eight: a million points.)
  let floss = buildFloss(cocoons, field, { amount: Math.min(1.5, Math.max(.1, number('amount', 1))) * Math.min(1, 8 / cocoons.length) });
  // The moss and the ferns round the leaves (?bare: none).
  const undergrowth = params.has('bare') ? null : buildUndergrowth(field, cocoons, { litter: fallen.litter, trees, terrain, wet: (x, z) => wetAt(puddles, x, z) });
  // The dew on them (?dry: none).
  const dew = params.has('dry') ? [] : [...placeDew(field, cocoons, undergrowth), ...beadThreads(floss, cocoons)];
  showStatus('Lighting the lamps…', .8);
  await nextFrame();

  // ---- Light (glow.js) and materials ----
  const glow = createGlow(cocoons, field);
  glow.bake(renderer);
  // (Past everything, the haze among the trees, glow.js.)
  if (forest) scene.backgroundNode = glow.background();
  const veinTexture = createVeinTexture(veins);
  const leafMaterial = createLeafMaterial(veinTexture, glow);
  for (const geometry of leaves) { const m = new Mesh(geometry, leafMaterial); m.name = 'Leaf'; scene.add(m); }
  for (const geometry of fallen.leaves) { const m = new Mesh(geometry, leafMaterial); m.name = 'Fallen leaves'; scene.add(m); }
  // The soil, a metre across, a little uneven; the floor beyond it and the
  // trees round, sinking into the dark (forest.js, the mist: glow.js).
  const groundGeometry = new PlaneGeometry(1.2, 1.2, 300, 300).rotateX(-Math.PI / 2);
  const gp = groundGeometry.attributes.position;
  for (let i = 0; i < gp.count; i++) gp.setY(i, settle(puddles, gp.getX(i), gp.getZ(i), terrain(gp.getX(i), gp.getZ(i))));
  groundGeometry.computeVertexNormals();
  const groundMaterial = createGroundMaterial(glow, { puddles: puddles.length ? createPuddleTexture(rasterPuddles(puddles, { extent: 1.2 })) : null, extent: 1.2 });
  const ground = new Mesh(groundGeometry, groundMaterial);
  ground.name = 'Soil';
  scene.add(ground);
  if (forest) {
    const floor = new Mesh(buildFloor(), groundMaterial);
    floor.name = 'Forest floor';
    // (Each tree its own mesh, so that those out of view are not drawn: in
    // one, as at first, all 610,000 triangles were, every frame.)
    const barkMaterial = createBarkMaterial(glow);
    scene.add(floor);
    for (const tree of trees) { const trunk = new Mesh(buildTrees([tree]), barkMaterial); trunk.name = 'Trees'; scene.add(trunk); }
  }
  const shellGeometry = buildShells(cocoons), shellMaterial = createShellMaterial(glow, cocoons, createSilkTexture(await woven), shellGeometry);
  renderer.compute(shellMaterial.bake);
  shellMaterial.bake.dispose();
  const shells = new Mesh(shellGeometry, shellMaterial);
  shells.name = 'Cocoons';
  // (Its bound as they lay, and as far as they float, timeline.js.)
  shellGeometry.computeBoundingSphere();
  shellGeometry.boundingSphere.radius += .03;
  shellGeometry.computeBoundingBox();
  shellGeometry.boundingBox.expandByScalar(.03);
  scene.add(shells);
  // (The floss's own arrays are let go once it is drawn: only the count is
  // kept.)
  const silk = createSilk(floss, glow), points = floss.count;
  floss = null;
  renderer.compute(silk.prepare);
  silk.prepare.dispose();
  scene.add(silk.mesh);
  const vegetation = undergrowth ? createVegetation(undergrowth, glow) : null;
  if (vegetation) { renderer.compute(vegetation.prepare); vegetation.prepare.dispose(); scene.add(vegetation.mesh); }
  const drops = dew.length ? createDrops(dew, glow) : null;
  if (drops) scene.add(drops.mesh);
  const cocoonPositions = cocoons.map(c => new Vector3(...c.centre));

  // ---- Time: the loop's clock (timeline.js) ----
  // ?t= starts the loop at a second of it; ?hold= holds it there.
  let time = ((number('t', 0) % LOOP) + LOOP) % LOOP;
  if (params.has('hold')) settings.paused = true;
  // (?ev=: another exposure, EV100, for looking into the dark.)
  settings.ev100 = number('ev', settings.ev100);
  const levels = new Array(cocoons.length).fill(0), color = new Color();
  // Where each floats (timeline.js), the lights going with them (glow.js).
  const poses = cocoons.map(() => ({ turn: [0, 0, 0, 1], move: [0, 0, 0] }));
  let floated = false;
  function lightCocoons() {
    cocoons.forEach((c, i) => poseAt(time, cocoons, i, poses[i]));
    glow.pose(poses, !floated);
    floated = true;
    cocoons.forEach((c, i) => {
      const level = glowAt(time, c.spec.order, cocoons.length);
      levels[i] = level;
      kelvinToLinear(kelvinAt(level), color);
      // Through its own silk (cocoons.SILK), as bright as through the cream.
      const t = silkOf(c.spec), r = color.r * GLOW_COLOR[0], g = color.g * GLOW_COLOR[1], b = color.b * GLOW_COLOR[2];
      const L = GLOW * level * settings.glow * (.2126 * r + .7152 * g + .0722 * b) / (.2126 * r * t[0] + .7152 * g * t[1] + .0722 * b * t[2]);
      glow.set(i, r * t[0] * L, g * t[1] * L, b * t[2] * L, level);
    });
    glow.gather();
  }

  // ---- The camera: the orbit, or whoever takes over ----
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = .08;
  // (Out to a metre, among the trees, `keepClear`.)
  controls.minDistance = .09; controls.maxDistance = forest ? 1 : .26;
  controls.maxPolarAngle = Math.PI * .47;
  controls.zoomSpeed = .6; controls.rotateSpeed = .6;
  // The visitor's view is held while they move it, and for IDLE ms after
  // they let it go; then the camera goes on round from there, about the
  // point it looks at, at the orbit's pace (once round a loop, the same
  // way), easing into it over EASE ms. (A view given by ?cam=, or by a
  // script through `manual`, is held until it is let go of; then the camera
  // eases back on to the orbit itself, `backToOrbit`.)
  const IDLE = 5000, EASE = 2500;
  let manual = false, blend = null, idleSince = null;
  const orbitPosition = new Vector3(), orbitTarget = new Vector3();
  // Only a drag or the wheel takes the view: a click (as for the sound)
  // moves nothing and leaves the camera going round. (The controls' own
  // updates each frame, `placeCamera`, are not the visitor's.)
  let pressing = false, moved = false, updating = false;
  controls.addEventListener('start', () => { pressing = true; moved = false; });
  controls.addEventListener('change', () => { if (!pressing || updating) return; moved = true; manual = true; blend = null; idleSince = null; });
  controls.addEventListener('end', () => { if (moved) idleSince = performance.now(); pressing = false; });
  // (?cam=x,y,z: a fixed view, looking at the cocoons.)
  if (params.has('cam')) { manual = true; camera.position.set(...params.get('cam').split(',').map(Number)); controls.target.set(...(params.get('look') ?? '0,.016,0').split(',').map(Number)); controls.update(); }
  function backToOrbit() {
    if (!manual) return;
    manual = false; idleSince = null;
    blend = { from: camera.position.clone(), target: controls.target.clone(), start: performance.now() };
  }
  // Out past the clearing (forest.js, from 29 cm), the camera is kept out of
  // the trunks, brought in short of the first in its way from the pile (4 cm
  // from its bark), and over the floor and the roots (3 cm). (The wheel took
  // it no farther than 26 cm, as at first, where the trunks' feet begin.)
  const roots = trees.flatMap(tree => tree.roots.map(root => rootPath(tree, root, 24)));
  function keepClear(eye, aim) {
    const dx = eye.x - aim.x, dz = eye.z - aim.z, out = Math.hypot(dx, dz);
    if (!forest || Math.hypot(eye.x, eye.z) < CLEAR - .04) return;
    let reach = out;
    for (const tree of trees) {
      const ox = tree.at[0] - aim.x, oz = tree.at[1] - aim.z, along = (ox * dx + oz * dz) / out, across = Math.abs(ox * dz - oz * dx) / out;
      if (along < 0 || along > out + 1) continue;
      const R = trunkRadius(tree, Math.atan2(-oz, -ox), Math.max(0, eye.y - terrainHeight(tree.at[0], tree.at[1]))) + .04;
      if (across < R) reach = Math.min(reach, along - Math.sqrt(R * R - across * across));
    }
    if (reach < out) eye.sub(aim).multiplyScalar(Math.max(.09, reach) / out).add(aim);
    let floor = terrainHeight(eye.x, eye.z) + .03;
    for (const path of roots) for (const { p, rr } of path) if (Math.hypot(eye.x - p[0], eye.z - p[2]) < rr + .03) floor = Math.max(floor, p[1] + rr + .03);
    eye.y = Math.max(eye.y, floor);
  }
  function placeCamera(dt = null) {
    if (manual) {
      const going = idleSince === null || settings.paused ? 0 : smooth((performance.now() - idleSince - IDLE) / EASE);
      controls.autoRotate = going > 0;
      controls.autoRotateSpeed = -60 / LOOP * settings.speed * going;
      updating = true; controls.update(dt); updating = false;
      keepClear(camera.position, controls.target);
      return;
    }
    viewAt(time, orbitPosition, orbitTarget, camera.aspect);
    if (blend) {
      const f = smooth((performance.now() - blend.start) / 2500);
      orbitPosition.lerpVectors(blend.from, orbitPosition, f);
      orbitTarget.lerpVectors(blend.target, orbitTarget, f);
      if (f >= 1) blend = null;
    }
    camera.position.copy(orbitPosition);
    controls.target.copy(orbitTarget);
    camera.lookAt(orbitTarget);
  }
  // Focused as a camera focuses with an area of points in the middle of its
  // frame: on the cocoon that most of them see (each point's line meeting the
  // nearest of the cocoons, as ellipsoids, first), at the nearest of those
  // points, where the line meets its shell (its own shape, cocoons.js,
  // marched along in half millimetres from a little before the ellipsoid,
  // then halved down to a few micrometres): on the front of the cocoon in
  // the middle of the view. (12 mm in front of the middle of the pile, as at
  // first, was right from afar, but close up it was inside the nearest
  // cocoons, whose fronts went soft; on the cocoon whose middle was nearest
  // the middle of the view, it was as often one half hidden behind others.)
  // The focus is turned to it smoothly, in a fifth of a second or so, as a
  // lens's is. (Each cocoon where it floats now: the line from the camera
  // taken back as the cocoon is, `unposed`, against it as it lay.) (The area round the middle of the cluster, which the camera
  // aims a little over, timeline.js.)
  const AREA = [], middle = new Vector3(...ORBIT.target), aim = new Vector3();
  for (let j = -2; j <= 2; j++) for (let i = -3; i <= 3; i++) AREA.push([i * .06, j * .06]);
  const forward = new Vector3(), right = new Vector3(), up = new Vector3(), ray = new Vector3();
  const from = [0, 0, 0], local = [0, 0, 0], along = [0, 0, 0], o = [0, 0, 0], d = [0, 0, 0], way = [0, 0, 0];
  const votes = new Array(cocoons.length), back = [0, 0, 0];
  const inside = (c, t) => { for (let j = 0; j < 3; j++) along[j] = from[j] + way[j] * t; return c.level(c.toLocal(unposed(c, poses[c.index], along, back), local)) <= 1; };
  // Where a line from the camera meets a cocoon's ellipsoid (m along it).
  function meet(c, direction) {
    c.toLocal(unposed(c, poses[c.index], from, back), o);
    for (let j = 0; j < 3; j++) along[j] = from[j] + direction.getComponent(j);
    c.toLocal(unposed(c, poses[c.index], along, back), d);
    for (let j = 0; j < 3; j++) { d[j] = (d[j] - o[j]) / c.half[j]; o[j] /= c.half[j]; }
    const a = d[0] * d[0] + d[1] * d[1] + d[2] * d[2], b = o[0] * d[0] + o[1] * d[1] + o[2] * d[2], q = o[0] * o[0] + o[1] * o[1] + o[2] * o[2] - 1.1;
    const disc = b * b - a * q;
    if (disc < 0) return Infinity;
    const t = (-b - Math.sqrt(disc)) / a;
    return t > 0 ? t : Infinity;
  }
  function focusDistance() {
    camera.getWorldDirection(forward);
    right.setFromMatrixColumn(camera.matrixWorld, 0); up.setFromMatrixColumn(camera.matrixWorld, 1);
    camera.position.toArray(from);
    aim.copy(middle).sub(camera.position).normalize();
    const span = 2 * Math.tan(camera.fov * Math.PI / 360);
    votes.fill(null);
    for (const [x, y] of AREA) {
      ray.copy(aim).addScaledVector(right, x * span).addScaledVector(up, y * span).normalize();
      let hit = -1, near = Infinity;
      cocoons.forEach((c, i) => { const t = meet(c, ray); if (t < near) { near = t; hit = i; } });
      if (hit < 0) continue;
      const v = votes[hit] ?? (votes[hit] = { count: 0, t: Infinity, way: [0, 0, 0] });
      v.count++;
      if (near * ray.dot(forward) < v.t) { v.t = near * ray.dot(forward); ray.toArray(v.way); v.along = near; }
    }
    let best = -1;
    votes.forEach((v, i) => { if (v && (best < 0 || v.count > votes[best].count)) best = i; });
    if (best < 0) return controls.target.clone().sub(camera.position).dot(forward) - .012;
    const c = cocoons[best], v = votes[best];
    way[0] = v.way[0]; way[1] = v.way[1]; way[2] = v.way[2];
    let t = Math.max(0, v.along - .003);
    const end = v.along + .02;
    while (t < end && !inside(c, t)) t += .0005;
    if (t >= end) return v.t;
    let out = Math.max(0, t - .0005);
    for (let k = 0; k < 7; k++) { const m = (out + t) / 2; if (inside(c, m)) t = m; else out = m; }
    return t * (way[0] * forward.x + way[1] * forward.y + way[2] * forward.z);
  }
  let focus = null, fixedFocus = null;

  // ---- The picture (post-processing.js), settings, sound ----
  // The spores in the air (spores.js; ?nospores: none), drawn over the
  // lens's blur.
  let spores = null;
  const post = createPostProcessing(renderer, scene, camera, { settings, displayOutput, after: params.has('nospores') ? null : r => spores.draw(r) });
  if (!params.has('nospores')) spores = createSpores(glow, post.depth, post.lens);
  const size = new Vector2();
  const performanceInfo = { fps: '—', strands: `${points.toLocaleString()}` };
  const pixelRatio = () => Math.min(number('dpr', settings.resolution), devicePixelRatio, renderer.backend.device.limits.maxTextureDimension2D / Math.max(innerWidth, innerHeight));
  let samples = [], windowStart = performance.now();
  function resize() {
    camera.aspect = innerWidth / innerHeight;
    camera.fov = fovFor(camera.aspect);
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(innerWidth, innerHeight);
    silk.setView(camera.fov, renderer.getDrawingBufferSize(size).y);
    drops?.setView(camera.fov, renderer.getDrawingBufferSize(size).y);
    samples = []; windowStart = performance.now();
  }
  function apply() {
    glow.sky.value.set(...NIGHT).multiplyScalar(settings.sky);
    glow.bounce.value = .035 * settings.bounce;
    glow.moss.value = MOSS_GLOW * settings.moss;
    glow.fungus.value = FUNGUS_GLOW * settings.fungus;
    glow.haze.value = HAZE * settings.haze;
    if (spores) spores.gain.value = settings.spores;
    post.apply();
  }
  const soundscape = createSoundscape({ count: cocoons.length });
  soundscape.setEnabled(settings.sound);
  const listen = () => soundscape.start();
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, listen, { capture: true });
  const panel = createSettingsPanel(settings, { sound: on => soundscape.setEnabled(on), resolution: resize, changed: apply }, performanceInfo, displayOutput);
  resize();
  window.addEventListener('resize', resize);
  apply();

  // ---- Keys ----
  window.addEventListener('keydown', e => {
    if (/INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'Space') { e.preventDefault(); settings.paused = !settings.paused; }
    else if (e.code === 'KeyH') document.body.classList.toggle('ui-hidden');
    else if (e.code === 'KeyM') { settings.sound = !settings.sound; soundscape.setEnabled(settings.sound); }
  });
  let last = 0;
  document.addEventListener('visibilitychange', () => { last = 0; samples = []; if (document.hidden) soundscape.suspend(); else soundscape.resume(); });
  renderer.onDeviceLost = info => showStatus(`Graphics device lost: ${info.message}. Reload to restart.`);

  // ---- Each frame ----
  let frameCount = 0;
  const rippleValues = new Float32Array(groundMaterial.ripples.array.length * 4);
  function advance(dt) {
    if (!settings.paused) time = (time + dt * settings.speed) % LOOP;
    lightCocoons();
  }
  function render(dt) {
    placeCamera(dt);
    camera.updateMatrixWorld();
    // (?focus=: a fixed focus distance, metres, for stills; or one a script
    // sets, `focus`.)
    const wanted = fixedFocus ?? number('focus') ?? focusDistance();
    focus = focus === null ? wanted : focus + (wanted - focus) * (1 - Math.exp(-(dt ?? 1 / 60) / .2));
    post.setFocus(focus, renderer.getDrawingBufferSize(size).y);
    glow.frame.value = frameCount++ % 64;
    silk.light(renderer, camera);
    shellMaterial.light(renderer, camera);
    vegetation?.update(renderer, camera);
    drops?.update(camera);
    glow.time.value = time;
    ripplesAt(drips, time, rippleValues);
    groundMaterial.ripples.array.forEach((v, i) => v.fromArray(rippleValues, i * 4));
    spores?.update(renderer, time, camera);
    post.render(dt);
  }
  const metrics = { fps: 0, frameMs: 0 };
  // Full garbage collections, every few seconds. three draws each pass with
  // its own command buffer, a few dozen a frame, and each holds a little
  // memory in the GPU process for as long as the small object that stands
  // for it in the page lives. Those objects go only in a full collection,
  // which the browser runs as the page's own memory grows, and that hardly
  // grows: measured headless on day 20's first version, the GPU process gained
  // 1.6 to 3 MB a second, steadily, for as long as it was watched. So the page
  // holds six buffers of 24 MB, replacing the oldest each second: never
  // written to, they take no memory (their pages are never touched), but
  // they are memory held outside the JavaScript heap that ages, and the
  // browser collects in full to see to it. With them the GPU process holds
  // level.
  let lastSweep = 0;
  const ballast = [];
  const sweep = now => { if (now - lastSweep > 1000) { lastSweep = now; ballast.push(new ArrayBuffer(24 << 20)); if (ballast.length > 6) ballast.shift(); } };
  advance(0);
  status.hidden = true;
  const api = window.cocoon = {
    renderer, scene, camera, controls, settings, post, soundscape, metrics, displayOutput, glow, cocoons, leaves, field, silk, vegetation, drops, spores, trees, puddles,
    advance, render, resize, apply, levels,
    get time() { return time; }, set time(value) { time = ((value % LOOP) + LOOP) % LOOP; },
    get manual() { return manual; }, set manual(value) { if (value) { manual = true; idleSince = null; } else backToOrbit(); },
    get driven() { return driven; }, set driven(value) { driven = !!value; last = 0; },
    // The focus (m along the view): as the lens has it now; a fixed one, from
    // now on (null: the page's own again); and where the page would turn it.
    get focus() { return focus; }, set focus(value) { fixedFocus = value; if (value !== null) focus = value; }, focusDistance,
    gui: panel.gui, ready: false,
    inspect() { return { fps: metrics.fps, frameMs: metrics.frameMs, viewport: [innerWidth, innerHeight], pixelRatio: renderer.getPixelRatio(), points, time, levels: [...levels], adapter: renderer.backend.device.adapterInfo }; }
  };
  // The meshes that never change (the trees, the shells, the leaves, the
  // soil), and the buffers of the floss, the shells, the undergrowth and the
  // dew: once each is on the GPU (a mesh when it is first in view), its
  // arrays here are let go of, 70 MB of the page's memory and more (another
  // 80 with all the floss). (Their counts and bounds are kept; what is drawn
  // never needs them again, and nothing is written to them from here. Asked
  // for again, as three's devtools asks, the bounds stay as they were: worked
  // out afresh from the empty arrays, as at first, they were NaN.)
  let drawn = 0;
  const onGPU = a => renderer.backend.has(a) && renderer.backend.get(a).buffer !== undefined;
  const statics = [...silk.statics, ...shellMaterial.statics, ...(vegetation?.statics ?? []), ...(drops?.statics ?? [])];
  const letGo = () => {
    for (const object of scene.children) {
      if (!/^(Trees|Cocoons|Leaf|Fallen leaves|Soil|Forest floor)$/.test(object.name)) continue;
      const g = object.geometry, all = [...Object.values(g.attributes), g.index].filter(Boolean);
      // (Drawn once its positions are up; any attribute its material does
      // not read is never sent.)
      if (!g.attributes.position.array.length || !onGPU(g.attributes.position)) continue;
      g.boundingSphere ?? g.computeBoundingSphere();
      g.boundingBox ?? g.computeBoundingBox();
      for (const a of all) a.array = new a.array.constructor(0);
      g.computeBoundingBox = g.computeBoundingSphere = () => {};
    }
    for (const a of statics) if (a.array.length && onGPU(a)) a.array = new a.array.constructor(0);
  };
  // (`driven`: a script draws the frames itself, scripts/capture-video.js;
  // the page's own loop then draws none.)
  let driven = false;
  function frame(now) {
    requestAnimationFrame(frame);
    sweep(now);
    if (document.hidden || driven) { last = 0; return; }
    const raw = last ? (now - last) / 1000 : 1 / 60, dt = Math.min(raw, .1); last = now;
    advance(dt); render(dt);
    if (++drawn % 120 === 3) letGo();
    soundscape.update(camera, cocoons.map((c, i) => ({ position: cocoonPositions[i], level: levels[i] })), breezeAt(time, camera.position.x, camera.position.z));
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
