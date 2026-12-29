import { Color, Mesh, MeshBasicNodeMaterial, NoToneMapping, PerspectiveCamera, RenderPipeline, Scene, SphereGeometry, Vector2, Vector3 } from 'three/webgpu';
import { pass, renderOutput, screenUV, uniform, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { createDisplayOutput, createDisplayRenderer } from './display-output.js';
import { hdrGain, response } from './display-transform.js';
import { createLight } from './light.js';
import { createPath, COLORS } from './path.js';
import { cast, HALF, HEIGHT, LIGHT } from './room.js';
import { createRoom } from './concrete.js';
import { createSettings, createSettingsPanel } from './settings.js';
import { createSoundscape } from './soundscape.js';

const params = new URLSearchParams(location.search);
// ?seed= gives the same flight every time.
function seeded(seed) { return () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; }; }

export async function startExperiment() {
  const canvas = document.querySelector('canvas'), status = document.querySelector('#status');
  if (!navigator.gpu) throw new Error('This experiment needs a WebGPU-capable browser.');
  const renderer = await createDisplayRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  const displayOutput = createDisplayOutput(renderer);
  window.addEventListener('pagehide', () => displayOutput.dispose(), { once: true });
  renderer.toneMapping = NoToneMapping;
  renderer.setClearColor(new Color(0, 0, 0), 1);
  if (params.has('clean')) document.body.classList.add('ui-hidden');
  const settings = createSettings();
  const scene = new Scene(), camera = new PerspectiveCamera(60, 1, .05, 60);

  const path = createPath({ random: params.has('seed') ? seeded(Number(params.get('seed')) || 1) : Math.random, speed: settings.speed, decay: settings.decay });
  const light = createLight(renderer, path);
  const room = createRoom(light);
  scene.add(room.group);
  const glow = uniform(new Color()), white = new Color(1, 1, 1);
  const lamp = new Mesh(new SphereGeometry(LIGHT, 32, 16), new MeshBasicNodeMaterial());
  lamp.material.colorNode = vec4(glow, 1); lamp.name = 'Light';
  scene.add(lamp);

  // ---- The picture: the room (4 samples a pixel), glare, the response ----
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  const beauty = pass(scene, camera, { samples: 4 }), picture = beauty.getTextureNode('output');
  const glare = bloom(picture, .08, .7, 0), exposure = uniform(1), headroom = uniform(1);
  const lit = picture.rgb.add(glare.rgb).mul(exposure).mul(screenUV.sub(.5).length().smoothstep(.3, 1).mul(.35).oneMinus()).toVar();
  pipeline.outputNode = renderOutput(vec4(response(lit, 1.15, 1.45).mul(hdrGain(lit, headroom)), 1));

  // ---- The view: from one end of the room, drifting; drag to look round ----
  const view = { x: 0, y: 0, toX: 0, toY: 0, clock: 0 };
  function look(dt) {
    if (settings.drift && !pointer) view.clock += dt;
    const ease = 1 - Math.exp(-dt / .15);
    view.x += (view.toX - view.x) * ease; view.y += (view.toY - view.y) * ease;
    const turn = view.x + .16 * Math.sin(view.clock * .11), rise = view.y + .03 * Math.sin(view.clock * .083);
    const portrait = camera.aspect < 1;
    camera.position.set(Math.sin(turn) * 7, 2.1 + rise * 5, Math.min(HALF[2] - .5, 1 + Math.cos(turn) * 7.6));
    camera.lookAt(0, portrait ? 3 : 2.75, -3);
    camera.updateMatrixWorld();
  }
  function resize() {
    renderer.setPixelRatio(params.has('dpr') ? Number(params.get('dpr')) : Math.min(devicePixelRatio, settings.resolution));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.fov = camera.aspect > 1.4 ? 56 : camera.aspect > 1 ? 62 : 74;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);

  // ---- Controls: drag looks round, a click sends the light there ----
  const soundscape = createSoundscape();
  let pointer = null;
  const spot = new Vector2(), ray = new Vector3();
  canvas.addEventListener('pointerdown', event => {
    if (pointer || event.button) return;
    soundscape.start();
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: 0 };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (pointer?.id !== event.pointerId) return;
    const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
    pointer.x = event.clientX; pointer.y = event.clientY; pointer.moved += Math.hypot(dx, dy);
    if (pointer.moved < 6) return;
    view.toX = Math.max(-.5, Math.min(.5, view.toX - dx * .0022));
    view.toY = Math.max(-.3, Math.min(.75, view.toY + dy * .0022));
  });
  function release(event) {
    if (pointer?.id !== event.pointerId) return;
    const { moved } = pointer;
    pointer = null;
    if (event.type === 'pointerup' && moved < 6) send(event.clientX, event.clientY);
  }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  function send(x, y) {
    spot.set(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2);
    ray.set(spot.x, spot.y, .5).unproject(camera).sub(camera.position).normalize();
    const eye = camera.position.toArray(), d = ray.toArray(), { distance } = cast(eye, d);
    path.send(eye.map((v, i) => v + d[i] * distance));
  }
  const actions = { sound: () => { soundscape.setEnabled(settings.sound); if (settings.sound) soundscape.start(); }, resolution: resize };
  window.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    if (event.code === 'KeyM') { settings.sound = !settings.sound; actions.sound(); }
    else if (event.code === 'KeyH') document.body.classList.toggle('ui-hidden');
  });
  document.addEventListener('visibilitychange', () => document.hidden ? soundscape.suspend() : soundscape.resume());

  const performanceInfo = { fps: '' };
  createSettingsPanel(settings, actions, performanceInfo, displayOutput);

  // ---- Each frame ----
  function advance(dt) {
    path.speed = settings.speed;
    for (const hit of path.advance(dt)) soundscape.strike(hit, camera, settings.lightSpeed);
    lamp.position.set(...path.position);
    const leg = path.legs[0], bright = 9 * (1 + .1 * settings.flash * leg.flash * Math.exp(-(path.time - leg.start) / path.decay));
    glow.value.setRGB(...COLORS[leg.color]).lerp(white, .3).multiplyScalar(bright);
    look(dt);
    light.steady.value = settings.steady; light.update(dt, settings);
  }
  function render() {
    exposure.value = 2 ** settings.exposure; headroom.value = displayOutput.headroom;
    glare.strength.value = settings.glare; room.haze.value = settings.haze; room.gloss.value = settings.reflections;
    pipeline.render();
  }
  resize();
  let last = 0, count = 0, since = performance.now();
  const api = window.echo = { renderer, scene, camera, settings, path, light, advance, render, send, driven: params.has('driven'), ready: false };
  function frame(now) {
    if (!api.driven) requestAnimationFrame(frame);
    if (document.hidden) { last = 0; return; }
    const dt = last ? Math.min((now - last) / 1000, .05) : 1 / 60;
    last = now;
    advance(dt); render();
    count++;
    if (now - since > 2000) { performanceInfo.fps = (count * 1000 / (now - since)).toFixed(1); count = 0; since = now; }
    if (!api.ready) { api.ready = true; status.hidden = true; }
  }
  requestAnimationFrame(frame);
}
