import { DoubleSide, Group, Mesh, NoToneMapping, PCFShadowMap, PerspectiveCamera, Scene, Vector3 } from 'three/webgpu';
import { Fn, positionWorld } from 'three/tsl';
import { createDisplayOutput, createDisplayRenderer } from './display-output.js';
import { buildBakeProxy, buildCanyon, buildStones, extent, refineFloor, wornSlot } from './canyon-geometry.js';
import { ROCK, createSandstone, createSand, createStone, look } from './materials.js';
import { addTrack, createBall, shade, sunlight, track } from './ball.js';
import { createBake } from './bake.js';
import { createSight } from './sight.js';
import { createSky } from './sky.js';
import { createPostProcessing } from './post-processing.js';
import { createSettings, createSettingsPanel } from './settings.js';
import { createViewer, facing, walkView } from './viewer.js';
import { createSoundscape } from './soundscape.js';
import { createStreams } from './streams.js';
import { BEAMS } from './canyon.js';

const nextFrame = () => new Promise(requestAnimationFrame);
const params = new URLSearchParams(location.search);

export async function startExperiment() {
  const canvas = document.querySelector('canvas'), status = document.querySelector('#status');
  const statusText = status.querySelector('.text'), statusLine = status.querySelector('.line');
  const showStatus = (text, progress = null) => {
    status.hidden = false;
    statusText.textContent = text;
    if (progress !== null) statusLine.style.setProperty('--progress', progress);
  };
  if (!navigator.gpu) throw new Error('This experiment needs a WebGPU-capable browser.');
  const renderer = await createDisplayRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  const displayOutput = createDisplayOutput(renderer);
  window.addEventListener('pagehide', () => displayOutput.dispose(), { once: true });
  renderer.toneMapping = NoToneMapping;

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const settings = createSettings(reducedMotion);
  const scene = new Scene();
  // A wide lens, as the photographers use in there.
  const camera = new PerspectiveCamera(52, innerWidth / innerHeight, .05, 400);

  showStatus('Carving the canyon…', .05);
  await nextFrame();
  // The floods run over the slot's walls (erosion.js). ?erode=0 leaves
  // the slot as canyon.js has it; ?erode=3 runs three times the floods, and
  // &rate=.5 halves what each one wears.
  const floods = +(params.get('erode') ?? 1);
  let eroded = null;
  if (floods > 0) {
    const { erodeCanyon } = await import('./erosion.js');
    eroded = await erodeCanyon(renderer, { length: floods, rate: +(params.get('rate') ?? 1), onProgress: done => showStatus('Eroding the canyon…', .05 + .1 * done) });
    console.log('erosion', JSON.stringify({ ...eroded.timing, steps: eroded.steps, cells: eroded.cells, mean: eroded.mean, most: eroded.most }));
  }
  const canyon = buildCanyon({ eroded });
  const rock = createSandstone(), sand = createSand({ track }), pebble = createStone();
  addTrack(canyon.floor, canyon.columns);
  const group = new Group();
  group.name = 'Canyon';
  const add = (geometry, material) => {
    const mesh = new Mesh(geometry, material);
    mesh.name = geometry.name;
    mesh.userData.span = geometry.userData.span;
    mesh.matrixAutoUpdate = false;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const walls = canyon.walls.map(geometry => add(geometry, rock));
  const floor = add(canyon.floor, sand);
  const stones = buildStones({ eroded }).map(geometry => add(geometry, pebble));
    scene.add(group);
  const triangles = [...walls, floor].reduce((sum, mesh) => sum + mesh.geometry.index.count / 3, 0);

  // Daylight (sky.js): the sky behind the crack, the sun lit live with a
  // shadow map over the whole canyon.
  const sky = createSky(renderer);
  await sky.update();
  scene.background = sky.texture;
  scene.backgroundIntensity = sky.scale;
  const sun = sky.sun;
  scene.add(sun, sun.target);
  // Soft-edged: the sun's disc is half a degree across, so a shadow cast
  // from a rim 20 m up has a penumbra of 10 cm or more.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  sun.castShadow = true;
  Object.assign(sun.shadow, { bias: -.0004, normalBias: .02, radius: 4, autoUpdate: false });
  // (Its own layers, the view's and those of what the view leaves out (sight.js,
  // 2): left on the default, three gives it those of whichever camera's render
  // draws it, and drawn by the ball's (ball.js, 1) it held no canyon at all.)
  sun.shadow.camera.layers.enable(2);
  // One map for the whole canyon, 59 m across as the sun sees it, drawn once:
  // the sun and the rock hold still. (Following the walk, 34 m either way, it
  // left whatever was farther off unshadowed: down a long view the far walls
  // and the sand stood in full sun under 30 m of rock, white.)
  function fitShadow() {
    const toSun = sky.toSun, sunX = new Vector3(0, 1, 0).cross(toSun).normalize(), sunY = new Vector3().crossVectors(toSun, sunX);
    const [x, y, along] = extent([sunX, sunY, toSun], 2.5), half = Math.max(x[1] - x[0], y[1] - y[0]) / 2;
    sun.target.position.set(0, 0, 0).addScaledVector(sunX, (x[0] + x[1]) / 2).addScaledVector(sunY, (y[0] + y[1]) / 2).addScaledVector(toSun, along[0]);
    sun.position.copy(sun.target.position).addScaledVector(toSun, along[1] - along[0] + 5);
    sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
    Object.assign(sun.shadow.camera, { left: -half, right: half, bottom: -half, top: half, near: 1, far: along[1] - along[0] + 10 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.mapSize.setScalar(settings.shadowSize);
    sun.shadow.needsUpdate = true;
  }

  // The bounce light (bake.js), traced at the coarse canyon's vertices over
  // the first two seconds and refined over the next half minute as the walk
  // goes; the materials read it as their light map.
  const sight = params.get('sight') === '0' ? null : await createSight(renderer, { walls, floor, rest: stones });
  const proxy = buildBakeProxy({ eroded });
  const bake = createBake(renderer, { proxy, edges: canyon.edges, sky, rock: ROCK.mean, sand: ROCK.sand });
  const lightUp = material => {
    const { normal, relief } = material.userData, light = bake.turned(normal, look.turn).mul(shade(positionWorld, normal));
    material.lightMapNode = relief ? light.mul(relief) : light;
    material.receivedShadowNode = Fn(([shadow]) => shadow.mul(sunlight(positionWorld)));
    material.shadowSide = DoubleSide;
    return material;
  };
  for (const material of [rock, sand, pebble]) lightUp(material);
  sand.emissiveNode = bake.node.mul(sand.userData.glint);

  const performanceInfo = { fps: '—', triangles: Math.round(triangles).toLocaleString(), bake: '—' };
  // The sand streams read the sun's shadow map, made by the first render, from
  // where the walk starts.
  const room = wornSlot(eroded), start = +(params.get('t') ?? 0), first = walkView(start);
  camera.position.copy(first.position);
  camera.lookAt(facing(first.yaw, first.pitch, new Vector3()).add(first.position));
  fitShadow();
  renderer.render(scene, camera);
  const post = createPostProcessing(renderer, scene, camera, { settings, displayOutput });
  // Sand falling from the lips of the crack and the overhangs (streams.js),
  // catching the sun where it falls through a beam.
  const streams = createStreams(sun, settings, room);
  scene.add(streams.mesh);
  // What the ball reflects, in materials like the canyon's own.
  const finer = refineFloor(canyon.floor), mirroredRock = lightUp(createSandstone()), mirroredStone = lightUp(createStone());
  addTrack(finer.geometry, finer.columns);
  // (Its columns and rows read out first: an arrow that read `proxy` would keep
  // the whole of it alive, with every closure of this function.)
  const proxyColumns = proxy.columns - 1, proxyRows = proxy.rows.wall;
  const ball = createBall(renderer, scene, { sun, sky, settings, canyon: {
    walls: proxy.walls.map(geometry => ({ geometry, material: mirroredRock, columns: proxyColumns, rows: proxyRows })),
    floor: { ...finer, material: lightUp(createSand({ track })) },
    stones: stones.map(({ geometry }) => ({ geometry, material: mirroredStone }))
  }, room });
  // The walk, which rolls it, and whoever takes over (viewer.js).
  const viewer = createViewer(camera, canvas, { ball, reducedMotion, start, room });
  let simTime = 0, last = 0, manual = false, samples = [], windowStart = performance.now();
  const metrics = { fps: 0, frameMs: 0 };

  // Resolution: a fixed pixel ratio (settings.resolution, or &dpr= in the
  // address), no more than the display's own nor the GPU's largest texture.
  const pixelRatio = () => Math.min(+(params.get('dpr') ?? settings.resolution), devicePixelRatio, renderer.backend.device.limits.maxTextureDimension2D / Math.max(innerWidth, innerHeight));
  function resize() {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(innerWidth, innerHeight);
    samples = []; windowStart = performance.now();
  }
  function apply() {
    sun.intensity = sky.illuminance * settings.sun;
    bake.setStrength(settings.bounce);
    scene.backgroundIntensity = sky.scale * settings.sky;
    look.bands.value = settings.bands; look.turn.value = settings.turn; look.relief.value = settings.relief; look.laminae.value = settings.laminae; look.ribs.value = settings.ribs;
    post.apply();
  }
  // Sound (soundscape.js): built on the first click, tap or key press, as
  // browsers require; M or the panel turns it off and on.
  const soundscape = createSoundscape();
  soundscape.follow(ball);
  soundscape.setEnabled(settings.sound);
  const listen = () => soundscape.start(undefined, BEAMS);
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, listen, { capture: true });
  const panel = createSettingsPanel(settings, { sound: on => soundscape.setEnabled(on), shadow: fitShadow, resolution: resize, changed: apply }, performanceInfo, displayOutput);
  resize();
  window.addEventListener('resize', resize);
  apply();

  // How many pieces of the light's refinement a frame takes: more while every
  // frame meets the display, fewer as soon as a couple in half a second do not.
  const pace = { pieces: 2, hold: 0, period: Infinity, recent: [], add(ms) {
    this.recent.push(ms);
    if (this.recent.length < 30) return;
    const sorted = this.recent.sort((a, b) => a - b);
    this.period = Math.min(this.period, Math.max(4, sorted[15]));
    const late = sorted.filter(v => v > this.period * 1.5).length;
    if (late > 1) { this.pieces = Math.max(1, this.pieces - 1); this.hold = 16; } else if (this.hold-- <= 0 && this.pieces < 5) { this.pieces++; this.hold = 4; }
    this.recent = [];
  } };
  // The walk waits at its start while the light is traced, so the opening
  // view is the one that fills with light.
  function advance(dt) {
    if (!settings.paused) simTime += dt;
    viewer.update(dt, !settings.paused && bake.state !== 'baking');
  }
  // (`dt`: how long the frame lasts, for the exposure to adapt by; by the clock if
  // not given.)
  function render(dt) {
    streams.update(simTime);
    ball.update(simTime);
    if (bake.state === 'baking') {
      bake.step();
      if (bake.state === 'baking') showStatus(`Tracing the light · ${Math.floor(bake.progress * 100)}%`, bake.progress);
      else { status.hidden = true; performanceInfo.bake = `${bake.seconds.toFixed(1)} s, ${bake.samples} rays a point, refining`; }
    } else if (bake.state === 'refining') {
      bake.step(pace.pieces);
      if (bake.state === 'done') performanceInfo.bake = `${bake.seconds.toFixed(1)} s; ${bake.samples} rays a point by ${bake.refineSeconds.toFixed(0)} s`;
    }
    sight?.look(viewer.where);
    if (bake.state !== 'baking') ball.reflect(camera);
    post.render(dt);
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
  sun.shadow.needsUpdate = true;
  ball.update(0);
  ball.reflect(camera, true);
  showStatus('Tracing the light…', 0);
  await nextFrame();
  bake.start();
  // The walk's clock beside its key: where it is in the loop, m:ss.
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
    soundscape.update(camera, simTime);
    if (raw > 0) { samples.push(raw * 1000); if (bake.state === 'refining') pace.add(raw * 1000); }
    if (now - windowStart > 2000 && samples.length > 10) {
      const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
      metrics.frameMs = mean; metrics.fps = 1000 / mean;
      performanceInfo.fps = `${metrics.fps.toFixed(1)} at ${renderer.getPixelRatio().toFixed(2)}×`;
      samples = []; windowStart = now;
    }
  }
  requestAnimationFrame(frame);

  const api = window.canyon = {
    renderer, scene, camera, settings, post, viewer, pace, sky, sun, walls, floor, stones, sight, ball, bake, streams, soundscape, metrics, displayOutput, advance, render, resize, apply, fitShadow,
    get time() { return simTime; }, set time(value) { simTime = value; },
    get manual() { return manual; }, set manual(value) { manual = !!value; last = 0; },
    gui: panel.gui, ready: true,
    inspect() { return { fps: metrics.fps, frameMs: metrics.frameMs, viewport: [innerWidth, innerHeight], pixelRatio: renderer.getPixelRatio(), triangles, adapter: renderer.backend.device.adapterInfo }; }
  };
  return api;
}
