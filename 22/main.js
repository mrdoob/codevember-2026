import { Color, Mesh, MeshBasicNodeMaterial, NoToneMapping, PerspectiveCamera, RenderPipeline, Scene, SphereGeometry, Vector3 } from 'three/webgpu';
import { pass, renderOutput, screenUV, uniform, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { createDisplayOutput, createDisplayRenderer } from './display-output.js';
import { hdrGain, response } from './display-transform.js';
import { createLight } from './light.js';
import { createPath } from './path.js';
import { LIGHT, clearance } from './room.js';
import { createCistern } from './cistern.js';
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
  const scene = new Scene(), camera = new PerspectiveCamera(60, 1, .05, 80);

  const path = createPath({ random: params.has('seed') ? seeded(Number(params.get('seed')) || 1) : Math.random, gravity: settings.gravity });
  const light = createLight(path);
  const cistern = createCistern(light);
  scene.add(cistern.group);
  const glow = uniform(new Color());
  const lamp = new Mesh(new SphereGeometry(LIGHT, 32, 16), new MeshBasicNodeMaterial());
  lamp.material.colorNode = vec4(glow, 1); lamp.name = 'Light';
  scene.add(lamp);

  // ---- The picture: the cistern (4 samples a pixel), glare, the response ----
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  const beauty = pass(scene, camera, { samples: 4 }), picture = beauty.getTextureNode('output');
  const glare = bloom(picture, .08, .8, 0), exposure = uniform(1), headroom = uniform(1);
  const lit = picture.rgb.add(glare.rgb).mul(exposure).mul(screenUV.sub(.5).length().smoothstep(.3, 1).mul(.35).oneMinus()).toVar();
  pipeline.outputNode = renderOutput(vec4(response(lit, 1.15, 1.45).mul(hdrGain(lit, headroom)), 1));

  // ---- The view: low over the water, down the middle aisle, after the
  // light; drag to look round ----
  const view = { x: 0, y: 0, toX: 0, toY: 0, clock: 0, z: path.position[2], aim: new Vector3(0, 1.4, path.position[2]) };
  const goal = new Vector3(), ray = new Vector3();
  function look(dt) {
    view.clock += dt;
    const ease = 1 - Math.exp(-dt / .15), [x, y, z] = path.position;
    view.x += (view.toX - view.x) * ease; view.y += (view.toY - view.y) * ease;
    view.z += (z - view.z) * (1 - Math.exp(-dt / 2.2));
    view.aim.lerp(goal.set(x * .4, 1.55 + y * .12, z), 1 - Math.exp(-dt / 1.6));
    const portrait = camera.aspect < 1, back = portrait ? 7.6 : 6.6;
    camera.position.set(.85 * Math.sin(view.clock * .13), 1.25 + .25 * Math.sin(view.clock * .17), view.z + back);
    ray.copy(view.aim).sub(camera.position);
    if (portrait) ray.y += .35;
    // (Turned by the drag, about the camera.)
    const level = Math.hypot(ray.x, ray.z), yaw = Math.atan2(ray.x, -ray.z) + view.x, pitch = Math.atan2(ray.y, level) + view.y;
    camera.lookAt(goal.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).add(camera.position));
    camera.updateMatrixWorld();
    cistern.follow(camera);
  }
  function resize() {
    renderer.setPixelRatio(params.has('dpr') ? Number(params.get('dpr')) : Math.min(devicePixelRatio, settings.resolution));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.fov = camera.aspect > 1.4 ? 58 : camera.aspect > 1 ? 64 : 76;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);

  // ---- Controls: drag looks round, a click on the water sends the light
  // there ----
  const soundscape = createSoundscape();
  let pointer = null;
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
    view.toX = Math.max(-1.1, Math.min(1.1, view.toX - dx * .0025));
    view.toY = Math.max(-.45, Math.min(.7, view.toY + dy * .0025));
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
    ray.set(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2, .5).unproject(camera).sub(camera.position).normalize();
    // Where that meets the water, or as far that way as the light should go.
    const eye = camera.position, level = Math.hypot(ray.x, ray.z), far = Math.min(11, ray.y < 0 ? eye.y / -ray.y * level : 11) / level;
    let to = [Math.max(-5.4, Math.min(5.4, eye.x + ray.x * far)), eye.z + ray.z * far];
    // (Not into a column: beside it.)
    for (let i = 0; i < 12 && clearance(to, to) < .45; i++) to = [to[0] - Math.sign(to[0]) * .12, to[1]];
    path.send(to);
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
    path.gravity = settings.gravity;
    for (const touch of path.advance(dt)) soundscape.strike(touch, camera, settings.lightSpeed);
    lamp.position.set(...path.position);
    const h = path.hops[0], struck = Math.exp(-(path.time - h.start + h.age) / .12);
    glow.value.setRGB(1, .62, .32).multiplyScalar(7 + 40 * struck);
    look(dt);
    light.update(settings);
  }
  function render() {
    exposure.value = 2 ** settings.exposure; headroom.value = displayOutput.headroom;
    glare.strength.value = settings.glare; cistern.haze.value = settings.haze;
    pipeline.render();
  }
  resize();
  let last = 0, count = 0, since = performance.now();
  const api = window.echo = { renderer, scene, camera, settings, path, light, view, advance, render, send, driven: params.has('driven'), ready: false };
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
