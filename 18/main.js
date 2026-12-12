import { Box3, Color, CubeCamera, CubeRenderTarget, DoubleSide, FrontSide, HalfFloatType, Mesh, MeshBasicNodeMaterial, NoToneMapping, PerspectiveCamera, PMREMGenerator, Scene, Vector3 } from 'three/webgpu';
import { createDisplayOutput, createDisplayRenderer } from './display-output.js';
import { buildCathedral, pendulumAnchor, crossingAnchor, derived, NAVE, M, BOUNDS } from './cathedral.js';
import { createStone, createPlainStone, createFloor, createGlass, stainedGlass, createOak, createBrass, glassGlow, probe, crossingProbe, withProbe, floorReflection, weathering, stoneAlbedo, grisailleGlass } from './materials.js';
import { reflector, mrt, vec4, specularColorBlended, roughness } from 'three/tsl';
import { createFloorReflection } from './floor-reflection.js';
import { createTemporalFloorReflection } from './reflection-temporal.js';
import { bakeNoiseVolume } from './noise-volume.js';
import { createPendulum, CROSSING_SWING, loopTiming } from './pendulum.js';
import { createPostProcessing } from './post-processing.js';
import { createViewer, TOUR_PERIOD } from './viewer.js';
import { createSettings, createSettingsPanel } from './settings.js';
import { createFurnishings } from './furnishings.js';
import { createProbeBake } from './probebake.js';
import { createSoundscape } from './soundscape.js';
import { createSky, createSunTint, sunDirection } from './sky.js';

const nextFrame = () => new Promise(requestAnimationFrame);
// The grey of the surfaces in the view of the baked light alone (&view=light).
const BAKED_GREY = .2;
// How long the sun has to be still before the bake starts again, in ms.
const BAKE_DELAY = 300;
// How the light is made: the sun lit live, the bounce light baked into a
// grid of light probes (probebake.js; &probes= their spacing and &voxel= the
// voxels' size, in metres, &view=light to watch it come in), GTAO darkening
// the corners (settings.ao).
const params = new URLSearchParams(location.search);

export async function startExperiment() {
  const canvas = document.querySelector('canvas'), status = document.querySelector('#status');
  // The loading text in the corner, and the line under it, always shown,
  // filling with `progress` (0 to 1; left as it is when not given).
  const statusText = status.querySelector('.text'), statusLine = status.querySelector('.line');
  const showStatus = (text, progress = null) => {
    status.hidden = false;
    statusText.textContent = text;
    if (progress !== null) statusLine.style.setProperty('--progress', progress);
  };
  showStatus('Starting WebGPU…');
  if (!navigator.gpu) throw new Error('This experiment needs a WebGPU-capable browser.');
  const renderer = await createDisplayRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  const displayOutput = createDisplayOutput(renderer);
  window.addEventListener('pagehide', () => displayOutput.dispose(), { once: true });
  renderer.toneMapping = NoToneMapping;

  const settings = createSettings();
  // The tour and the pendulums come round together (pendulum.js): the
  // earth's spin a few percent off its setting, the tour a little off its
  // pace, so that left alone the page loops every few minutes.
  const loop = loopTiming(TOUR_PERIOD, settings);
  settings.earth = loop.earth;
  const scene = new Scene();
  scene.background = new Color(0);
  const camera = new PerspectiveCamera(45, innerWidth / innerHeight, .1, 140);

  showStatus('Raising the cathedral…');
  await nextFrame();
  // The procedural materials read a baked noise volume (noise-volume.js).
  bakeNoiseVolume(renderer);
  const parts = buildCathedral(), anchor = pendulumAnchor();
  const brass = withProbe(createBrass());
  // The floor mirrors the nave: a ReflectorNode renders the scene from the
  // camera mirrored in the floor plane (clipped at it) into a target with
  // mipmaps, read by the floor material (materials.js). It updates once a
  // frame, for the main camera; the reflection probe sees a copy of the
  // floor without it (`plainFloor`), or each of its six faces would render
  // the whole nave once more for its reflection.
  // The mirror's plane sits 2 mm below the floor, so that the undersides of
  // what stands on it (benches, bases, steps) are drawn, unlit, rather than
  // cut at the clipping plane: behind each foot the mirror otherwise sees up
  // through the floor into the stone, and the floor's blur, reading there,
  // drew a band of bright speckles along every bench.
  // Resolve subpixel coverage before building the blur mips. A narrow
  // sunlit edge can otherwise blink in and out of the entire reflection.
  const reflection = reflector({ resolutionScale: settings.reflectionScale, generateMipmaps: true, bounces: false, depth: true, samples: 4 });
  let reflectionFilter = createFloorReflection(reflection, { mode: 'baseline' });
  let post;
  reflection.target.rotateX(-Math.PI / 2);
  reflection.target.position.y = -.002;
  reflection.target.name = 'Floor mirror';
  scene.add(reflection.target);
  // Not for the pre-pass of normals (post-processing.js), which draws the
  // floor in its own material but reads none of its light: there the mirror
  // would render the nave for nothing (it tripled the frame's time). False
  // leaves the update due, for the lit pass that follows.
  // The mirror draws the stone plain (`plainStone`, materials.js): the
  // meshes wearing the stone change into it for the mirror's render alone.
  const mirror = reflection.reflector, mirrorUpdate = mirror.updateBefore.bind(mirror), stones = [];
  mirror.updateBefore = frame => {
    if (settings.reflections === false) return undefined;
    if (frame.renderer.getMRT() !== null) return false;
    for (const mesh of stones) if (mesh.material === materials.stone) mesh.material = materials.plainStone;
    try {
      // Nested rendering changes NodeFrame.camera; retain the receiving camera.
      const sourceCamera = frame.camera;
      const result = mirrorUpdate(frame);
      reflectionFilter?.update(frame.renderer, sourceCamera);
      return result;
    } finally {
      for (const mesh of stones) if (mesh.material === materials.plainStone) mesh.material = materials.stone;
    }
  };
  // The sky (sky.js), drawn into a cube map: the bake's daylight, and what
  // the glass glows with.
  const sky = createSky(renderer, settings);
  const materials = { stone: createStone(), plainStone: createPlainStone(), floor: createFloor(anchor, reflectionFilter), plainFloor: createFloor(anchor), glass: createGlass(glassGlow, sky.texture), planks: createOak('x'), panels: createOak('y'), brass };
  const add = (geometry, material, name) => {
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    mesh.matrixAutoUpdate = false; mesh.updateMatrix();
    scene.add(mesh);
    return mesh;
  };
  let floor;
  const plainFloor = render => { const shown = floor.material; if (shown === materials.floor) floor.material = materials.plainFloor; render(); floor.material = shown; };
  const baked = [
    ...parts.stone.map((g, i) => add(g, materials.stone, `Stone ${i}`)),
    floor = add(parts.floor, materials.floor, 'Floor'),
    add(parts.planks, materials.planks, 'Oak'), add(parts.panels, materials.panels, 'Oak panels')
  ];
  const glass = add(parts.glass, materials.glass, 'Glass');
  // The glass glows with the sky behind it (its transmission is in
  // materials.js), as bright as the light it lets onto the floor at
  // settings.glass 1; lower keeps the colour of the brightest panes, which
  // burn out to white at the interior's exposure.
  const updateGlass = () => { glassGlow.value = sky.intensity(settings.glass); };
  updateGlass();

  const furnishings = createFurnishings({ stone: materials.stone, brass, oak: materials.planks, oakPanels: materials.panels });
  scene.add(furnishings.group);
  baked.push(...furnishings.baked);
  scene.traverse(object => { if (object.material === materials.stone) stones.push(object); });
  // The bake's probes fill the building from the floor to just over the
  // vaults. Its light meets the stone, the floor and the wood, the chairs'
  // rush and the organ's pipes, not what is too fine for its voxels (the
  // iron of the choir gate would be a wall); the glass only closes the
  // windows, for the probes that count (probebake.js). The seeds are in the
  // nave, the crossing and the choir.
  const { meshes: fittings } = furnishings;
  if (params.has('rays')) settings.bakeRays = +params.get('rays');
  const bake = createProbeBake(renderer, {
    scene, solid: [...baked, fittings.rush, fittings.tin], seal: [glass], stage, settings,
    box: { min: [BOUNDS.min[0] + 1.5, 0, BOUNDS.min[2] + 1.5], max: [BOUNDS.max[0] - 1.5, derived.crown + 1, BOUNDS.max[2] - 2] },
    seeds: [[2, 20, anchor[2]], [2, 20, M], [2, 15, derived.choirEnd - 2 * M]],
    spacing: +(params.get('probes') ?? 2), voxel: +(params.get('voxel') ?? .3), bounces: +(params.get('bounces') ?? 3), layers: +(params.get('layers') ?? 4), tracery: params.has('tracery'),
    onDone({ seconds, stats }) {
      captureProbe();
      performanceInfo.bake = `${seconds.toFixed(1)} s, ${stats.probes.toLocaleString()} probes`;
      status.hidden = true;
    }
  });
  // Two: over the labyrinth in the nave, and in the crossing between the
  // transepts' portals, a quarter of a swing ahead of the first.
  const pendulum = createPendulum(anchor, settings);
  const crossing = createPendulum(crossingAnchor(), settings, CROSSING_SWING, crossingProbe);
  const pendulums = [pendulum, crossing];
  const balls = pendulums.map(({ ball }) => ball.position);
  for (const { group } of pendulums) scene.add(group);
  const triangles = scene.children.concat(furnishings.group.children).reduce((sum, o) => sum + (o.isMesh && !o.isInstancedMesh ? o.geometry.index.count / 3 : 0), 0);

  // The reflection probes: cube maps of the baked building, prefiltered by
  // roughness, box-projected onto its inside (materials.js). Taken again
  // whenever a bake finishes. The nave's, from the middle of its floor:
  // the baked materials take their reflections from it, the objects the bake
  // does not light (glass, brass) their ambient light too, and the nave's
  // ball mirrors it. Its box is the nave with its aisles, where the
  // reflections matter most. The crossing's is for the ball that hangs there
  // alone: seen from the nave's, 30 m off, the floor under that ball is a
  // texel or two at a grazing angle, and its lower half came out black. Its
  // box runs the building's length and the transept's.
  const pmrem = new PMREMGenerator(renderer);
  const reflectionProbe = (source, from, lo, hi) => {
    const target = new CubeRenderTarget(256, { type: HalfFloatType }), cube = new CubeCamera(.1, 140, target);
    cube.position.copy(from);
    const prefiltered = pmrem.fromCubemap(target.texture);
    source.texture = prefiltered.texture;
    source.centre.value.copy(from); source.min.value.copy(lo); source.max.value.copy(hi);
    return { target, cube, prefiltered };
  };
  const probes = [
    reflectionProbe(probe, new Vector3(0, 3, derived.centre(NAVE.pendulumBay)), new Vector3(-derived.outerFace, 0, derived.z0), new Vector3(derived.outerFace, derived.crown, derived.z1 + 2 * M)),
    reflectionProbe(crossingProbe, new Vector3(0, 3, M), new Vector3(-4 * M + NAVE.outerWall / 2, 0, derived.z0), new Vector3(4 * M - NAVE.outerWall / 2, derived.crown, derived.choirEnd + M))
  ];
  probe.intensity.value = settings.probe;
  scene.environment = probe.texture;
  function captureProbe() {
    const viewing = settings.bakedLight;
    settings.bakedLight = false; showBakedLight();
    for (const { group } of pendulums) group.visible = false;
    plainFloor(() => { for (const { cube } of probes) cube.update(renderer, scene); });
    for (const { group } of pendulums) group.visible = true;
    settings.bakedLight = viewing; showBakedLight();
    for (const { target, prefiltered } of probes) pmrem.fromCubemap(target.texture, prefiltered);
  }

  // The bake (probebake.js) feeds the diffuse light of the stone, floor,
  // pews and gilding. Baked surfaces take only specular light from the
  // probe; the floor its planar mirror instead.
  const performanceInfo = { fps: '—', triangles: Math.round(triangles).toLocaleString(), bake: '—', glass: '—' };
  // The sun, lit live: a static shadow map of everything that stands still,
  // coloured by the glass it passes (sky.js, createSunTint).
  renderer.shadowMap.enabled = true;
  // Both sides of everything go into the shadow map. By default three draws
  // only the faces turned from the light, so a wall's depth there was its
  // inside face, the very surface a bench or a colonnette touches: in such
  // corners the receiver and the caster were at one depth and the sun leaked
  // through in dashed lines.
  for (const mesh of [...baked, ...furnishings.solid]) { mesh.castShadow = mesh.receiveShadow = true; mesh.material.shadowSide = DoubleSide; }
  furnishings.group.traverse(object => { if (object.isMesh) object.receiveShadow = true; });
  const tint = createSunTint(glass, stainedGlass);
  tint.renderGlass(renderer);
  sky.sun.colorNode = sky.radiance.mul(tint.node);
  sky.sun.castShadow = true;
  Object.assign(sky.sun.shadow, { bias: -.0002, normalBias: .05, autoUpdate: false });
  // Each lighting setup (the view's, the floor mirror's nested one, the
  // reflection probe's) keeps its own copy of the sun's shadow map, but
  // three's flag to re-render them is one: the first to render clears it
  // for the rest. Hold it up for whole frames instead, then let the maps
  // stand (or the ball's six cube faces would each redraw the map).
  let shadowFrames = 0;
  Object.defineProperty(sky.sun.shadow, 'needsUpdate', {
    get: () => shadowFrames > 0,
    set: value => { if (value) shadowFrames = Math.max(shadowFrames, 2); }
  });
  scene.add(sky.group);
  // What the bake sees: everything that stands still, but not the ball or
  // the glass; the sky through the openings and the sun dimmed by what the
  // glass lets through on average (measured with each bake). In its own
  // materials (the bake reads their colours), not the view of the baked
  // light. Undone by the returned function.
  let throughGlass = .35, measuredGrisaille = null;
  function stage() {
    const shown = [...pendulums.map(({ group }) => group), glass].filter(object => object.visible), viewing = settings.bakedLight;
    const background = scene.background, backgroundIntensity = scene.backgroundIntensity;
    for (const object of shown) object.visible = false;
    settings.bakedLight = false; showBakedLight();
    sky.setSun(throughGlass);
    tint.enabled.value = 0;
    scene.background = settings.daylight > 0 ? sky.texture : null;
    scene.backgroundIntensity = sky.intensity(throughGlass);
    return () => {
      scene.background = background;
      scene.backgroundIntensity = backgroundIntensity;
      sky.setSun(1);
      tint.enabled.value = 1;
      for (const object of shown) object.visible = true;
      settings.bakedLight = viewing; showBakedLight();
    };
  }
  const building = new Box3(new Vector3(...BOUNDS.min), new Vector3(...BOUNDS.max));
  for (const material of [materials.stone, materials.plainStone, materials.floor, materials.plainFloor, materials.planks, materials.panels]) material.lightMapNode = bake.node;
  for (const material of [materials.stone, materials.plainStone, materials.planks, materials.panels]) withProbe(material);
  // The baked light alone (&view=light, or the panel): the baked surfaces
  // drawn grey, lit by nothing else, to watch the probes take their light.
  const bakedView = {
    front: bakedLightMaterial(bake.node, FrontSide), double: bakedLightMaterial(bake.node, DoubleSide),
    materials: new Map(baked.map(mesh => [mesh, mesh.material]))
  };
  // Keep independent material graphs so inactive experiments schedule no GPU
  // work. The developer comparison uses exactly the same baked scene/camera.
  const reflectionVariants = new Map([['baseline:{}', { material: materials.floor, filter: reflectionFilter }]]);
  function setReflectionMode(mode, options = {}) {
    if (!['baseline', 'fixed', 'pyramid', 'temporal', 'probe', 'ssr', 'ssr-stochastic', 'reference'].includes(mode)) throw new Error(`Unknown reflection mode: ${mode}`);
    const screenSpace = mode === 'ssr' || mode === 'ssr-stochastic';
    const key = `${mode}:${JSON.stringify(options)}`;
    if (!reflectionVariants.has(key)) {
      const filter = mode === 'probe' || screenSpace ? null : mode === 'temporal' ? createTemporalFloorReflection(reflection, options) : createFloorReflection(reflection, { ...options, mode });
      const material = mode === 'probe' ? withProbe(createFloor(anchor), floorReflection) : createFloor(anchor, filter);
      if (screenSpace) material.mrtNode = mrt({ floorSSR: vec4(specularColorBlended, roughness.add(1)) });
      material.lightMapNode = bake.node;
      reflectionVariants.set(key, { material, filter });
    }
    const variant = reflectionVariants.get(key);
    materials.floor = variant.material; reflectionFilter = variant.filter;
    reflectionFilter?.reset?.(); bakedView.materials.set(floor, materials.floor);
    floor.material = settings.bakedLight ? bakedView.front : materials.floor;
    settings.reflectionMethod = mode;
    post?.apply();
    return mode;
  }
  const reflectionMode = params.get('reflection') || 'temporal';
  setReflectionMode(reflectionMode, ['fixed', 'pyramid', 'temporal', 'reference'].includes(reflectionMode)
    ? { depthStrength: 1, distribution: 'ggx', ...(reflectionMode === 'fixed' ? { samples: 64 } : {}) }
    : {});
  settings.bakedLight = params.get('view') === 'light';
  function showBakedLight() {
    for (const [mesh, material] of bakedView.materials) mesh.material = !settings.bakedLight ? material : material.side === DoubleSide ? bakedView.double : bakedView.front;
  }
  showBakedLight();

  const viewer = createViewer(camera, canvas, { plan: parts, tour: settings.tour, tourRate: loop.tourSpeed });
  let simTime = 0;

  // Always the display's native pixel ratio, only capped so the drawing
  // buffer fits the GPU's largest texture.
  function resize() {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    const limit = renderer.backend.device.limits.maxTextureDimension2D / Math.max(innerWidth, innerHeight);
    renderer.setPixelRatio(Math.min(devicePixelRatio, limit));
    renderer.setSize(innerWidth, innerHeight);
    samples = []; windowStart = performance.now();
  }
  // Moving the window to a display with another pixel ratio.
  const watchPixelRatio = () => matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => { resize(); watchPixelRatio(); }, { once: true });
  watchPixelRatio();

  // The live sun's shadow camera, fitted round the building as seen from
  // the sun, and the colour the glass gives its light: rendered with each
  // bake (the sun may have moved; the building does not).
  const toSun = new Vector3(), corner = new Vector3(), low = new Vector3(), high = new Vector3();
  function fitSun() {
    const { sun } = sky, shadow = sun.shadow, cam = shadow.camera;
    sunDirection(settings, toSun);
    building.getCenter(sun.target.position);
    sun.position.copy(sun.target.position).addScaledVector(toSun, 200);
    sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
    // As three places it: at the light, looking at the target.
    cam.position.copy(sun.position); cam.lookAt(sun.target.position); cam.updateMatrixWorld();
    low.setScalar(Infinity); high.setScalar(-Infinity);
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? building.max.x : building.min.x, i & 2 ? building.max.y : building.min.y, i & 4 ? building.max.z : building.min.z).applyMatrix4(cam.matrixWorldInverse);
      low.min(corner); high.max(corner);
    }
    Object.assign(cam, { left: low.x, right: high.x, bottom: low.y, top: high.y, near: Math.max(.5, -high.z - 1), far: -low.z + 1 });
    cam.updateProjectionMatrix();
    shadow.mapSize.setScalar(settings.sunShadowSize);
    shadow.needsUpdate = true;
    tint.render(renderer, cam);
  }
  post = createPostProcessing(renderer, scene, camera, { settings, displayOutput });
  const metrics = { fps: 0, frameMs: 0, frames: 0, history: [] };
  let panel = null, samples = [], windowStart = performance.now(), last = 0, manual = false;

  // Each bake first measures the sky (its light at this elevation) and the
  // glass (what it lets through).
  async function startBake() {
    showStatus('Tracing the light…', 0);
    weathering.value = settings.weathering;
    for (const material of [materials.stone, materials.plainStone]) stoneAlbedo(settings.weathering, material.color);
    for (const material of [materials.floor, materials.plainFloor]) material.color.setRGB(.38, .37, .35).lerp(new Color(.2, .2, .19), settings.weathering);
    // The glass only changes with the grisaille.
    const measured = Promise.all([sky.update(), measuredGrisaille === settings.grisaille ? throughGlass : tint.measureGlass(renderer)]);
    // sky.update() has aimed the sun at full strength already: its shadow
    // map and the map of the windows go with it now, not once the
    // measurements are back, or the frames drawn meanwhile (the first ones,
    // at load) have the sun through every wall and no glass in its way.
    fitSun();
    const [, glassLight] = await measured;
    throughGlass = glassLight; measuredGrisaille = settings.grisaille;
    performanceInfo.glass = `${Math.round(throughGlass * 100)}% through the glass`;
    updateGlass();
    bake.start();
  }
  function apply() {
    updateGlass();
    weathering.value = settings.weathering;
    // The grisaille changes what the glass lets through.
    if (grisailleGlass.value !== settings.grisaille) { grisailleGlass.value = settings.grisaille; tint.renderGlass(renderer); }
    mirror.resolutionScale = settings.reflectionScale;
    floorReflection.value = settings.reflections ? 1 : 0;
    probe.intensity.value = settings.probe;
    showBakedLight();
    post.apply();
  }
  // Sound (soundscape.js): built on the first click, tap or key press, as
  // browsers require; M or the panel turns it off and on.
  const soundscape = createSoundscape();
  soundscape.setEnabled(settings.sound);
  const listen = () => soundscape.start(undefined, pendulums.length);
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, listen, { capture: true });
  panel = createSettingsPanel(settings, {
    sound: on => soundscape.setEnabled(on),
    bake: startBake,
    sunMoved,
    sunView: fitSun,
    changed: apply
  }, performanceInfo, displayOutput);
  resize();
  window.addEventListener('resize', resize);

  function advance(dt) {
    if (!settings.paused) simTime += dt;
    viewer.update(dt, !settings.paused);
    for (const p of pendulums) p.update(simTime);
  }
  // The sun dragged round (or dimmed): lit live at once (its direction,
  // light, sky, shadow map and the map of the windows, at most once a
  // frame), baked once it has been still for BAKE_DELAY.
  let aiming = false, bakeTimer = 0;
  function sunMoved() {
    aiming = true;
    clearTimeout(bakeTimer);
    bakeTimer = setTimeout(startBake, BAKE_DELAY);
  }
  function render() {
    if (aiming) { aiming = false; sky.aim(); updateGlass(); fitSun(); }
    if (bake.state === 'baking') {
      bake.step();
      // (Not on the step that finishes it: onDone has hidden the status.)
      if (bake.state === 'baking') showStatus(`Baking the light · ${bake.phase ? `${bake.phase} · ` : ''}${Math.floor(bake.progress * 100)}%`, bake.progress);
    }
    post.render();
    if (shadowFrames > 0) shadowFrames--;
    metrics.frames++;
  }

  window.addEventListener('keydown', e => {
    if (/INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName) || e.metaKey || e.ctrlKey) return;
    if (e.code === 'Space') { e.preventDefault(); settings.paused = !settings.paused; }
    if (e.code === 'KeyR') viewer.reset();
    if (e.code === 'KeyH') document.body.classList.toggle('ui-hidden');
    if (e.code === 'KeyM') { settings.sound = !settings.sound; soundscape.setEnabled(settings.sound); }
  });
  document.addEventListener('visibilitychange', () => { last = 0; samples = []; if (document.hidden) soundscape.suspend(); else soundscape.resume(); });
  renderer.onDeviceLost = info => showStatus(`Graphics device lost: ${info.message}. Reload to restart.`);

  advance(0);
  scene.updateMatrixWorld(true);
  startBake();
  await nextFrame();

  // The tour's clock beside its key: where it is in the loop, m:ss.
  const tourClock = document.querySelector('#tour-time');
  let shownSecond = -1;
  function showTourTime() {
    const second = Math.floor(viewer.tourTime);
    if (!tourClock || second === shownSecond) return;
    shownSecond = second;
    tourClock.textContent = `${Math.floor(second / 60)}:${String(second % 60).padStart(2, '0')}`;
  }

  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden || manual) { last = 0; return; }
    const raw = last ? (now - last) / 1000 : 1 / 60, dt = Math.min(raw, .1); last = now;
    advance(dt); render(); showTourTime();
    soundscape.update(camera, simTime, pendulum.state.period / 2, balls);
    if (raw > 0) samples.push(raw * 1000);
    if (now - windowStart > 2000 && samples.length > 10) {
      const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
      metrics.frameMs = mean; metrics.fps = 1000 / mean;
      metrics.history.push({ time: simTime, fps: metrics.fps, ratio: renderer.getPixelRatio() }); if (metrics.history.length > 300) metrics.history.shift();
      performanceInfo.fps = `${metrics.fps.toFixed(1)} at ${renderer.getPixelRatio().toFixed(2)}×`;
      samples = []; windowStart = now;
    }
  }
  requestAnimationFrame(frame);

  const api = window.cathedral = {
    renderer, scene, camera, settings, post, pendulum, pendulums, soundscape, furnishings, viewer, materials, parts, bake, probe, captureProbe, mirror, metrics, displayOutput, advance, render, resize, apply, sky, tint, setReflectionMode,
    get reflectionFilter() { return reflectionFilter; },
    get time() { return simTime; }, set time(value) { simTime = value; },
    get manual() { return manual; }, set manual(value) { manual = !!value; last = 0; },
    gui: panel.gui,
    inspect() { return { fps: metrics.fps, frameMs: metrics.frameMs, viewport: [innerWidth, innerHeight], pixelRatio: renderer.getPixelRatio(), triangles, bake: bake.state, progress: bake.progress, adapter: renderer.backend.device.adapterInfo }; }
  };
  return api;
}

// Irradiance on a grey surface, unlit otherwise: its radiance, E · albedo / π.
function bakedLightMaterial(node, side) {
  const material = new MeshBasicNodeMaterial({ side });
  material.name = 'Baked light';
  material.colorNode = node.mul(BAKED_GREY / Math.PI);
  // A basic material still mixes in scene.environment.
  material.setupEnvironment = () => null;
  return material;
}
