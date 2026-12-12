import { WebGPURenderer, NoToneMapping, RenderTarget, FloatType, MeshBasicNodeMaterial, DoubleSide, Color } from 'three/webgpu';
import { WebGPUPathTracer } from 'three-gpu-pathtracer/webgpu';
import { createReferenceScene } from './reflection-reference-scene.js';

const status = document.querySelector('#status');
const tick = () => new Promise(requestAnimationFrame);
const params = new URLSearchParams(location.search);
const renderer = new WebGPURenderer({ canvas: document.querySelector('canvas'), antialias: false });
await renderer.init();
renderer.setPixelRatio(1);
const width = +(params.get('width') || 960), height = +(params.get('height') || 640);
renderer.setSize(width, height, false);
renderer.toneMapping = NoToneMapping;
const study = await createReferenceScene(renderer, { width, height, roughness: +(params.get('roughness') || .15) });
const { scene, camera } = study;
const tracer = new WebGPUPathTracer(renderer);
Object.assign(tracer, {
  dynamicLowRes: false, renderDelay: 0, fadeDuration: 0, minSamples: 1,
  renderScale: 1, adaptiveFrameBudget: false, frameBudget: width * height * 2,
  filterGlossyFactor: 0, clampDirect: 0, clampIndirect: 0,
  maxBounces: 2, multipleImportanceSampling: false, maxSamples: 512
});
const linearTarget = new RenderTarget(width, height, { type: FloatType, depthBuffer: true });
const maskTarget = new RenderTarget(width, height, { depthBuffer: true });
const capture = document.createElement('canvas'); capture.width = width; capture.height = height;
const ctx = capture.getContext('2d', { willReadFrequently: true });
let initialized = false, method = 'pathtraced', manual = params.has('manual'), moving = false, time = 0;

async function mode(value, options = {}) {
  method = value; study.setMode(value, options);
  if (value === 'pathtraced') {
    if (!initialized) {
      status.textContent = 'Building the path-tracing acceleration structure…';
      await tracer.setScene(scene, camera); initialized = true;
    } else { tracer.updateMaterials(); tracer.updateCamera(); }
  }
  document.querySelector('#method').value = value;
}
function place(t) {
  time = t; study.place(t);
  if (initialized) tracer.updateCamera();
}
function render() {
  if (method === 'pathtraced') tracer.renderSample();
  else renderer.render(scene, camera);
}
function image(linearPixels = null) {
  if (linearPixels) {
    // Encode the exact measured frame, without advancing temporal history.
    // The comparison uses NoToneMapping and the same linear-to-sRGB display.
    const pixels = ctx.createImageData(width, height);
    for (let i = 0; i < linearPixels.length; i += 4) {
      for (let k = 0; k < 3; k++) {
        const v = Math.max(0, Math.min(1, linearPixels[i + k]));
        pixels.data[i + k] = 255 * (v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055);
      }
      pixels.data[i + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    return capture.toDataURL('image/png');
  }
  if (method === 'pathtraced') tracer.renderTo(null, { output: 'accumulated' });
  else renderer.render(scene, camera);
  ctx.drawImage(renderer.domElement, 0, 0);
  return capture.toDataURL('image/png');
}
async function linear() {
  if (method === 'pathtraced') tracer.renderTo(linearTarget, { output: 'accumulated' });
  else {
    renderer.setRenderTarget(linearTarget); renderer.render(scene, camera); renderer.setRenderTarget(null);
  }
  return renderer.readRenderTargetPixelsAsync(linearTarget, 0, 0, width, height);
}
async function floorMask() {
  const saved = [], black = new MeshBasicNodeMaterial({ color: 0, side: DoubleSide });
  const white = new MeshBasicNodeMaterial({ color: 0xffffff, side: DoubleSide });
  scene.traverse(o => { if (o.isMesh) { saved.push([o, o.material]); o.material = o === study.floor ? white : black; } });
  const background = scene.background; scene.background = new Color(0);
  try {
    renderer.setRenderTarget(maskTarget); renderer.render(scene, camera); renderer.setRenderTarget(null);
    const rgba = await renderer.readRenderTargetPixelsAsync(maskTarget, 0, 0, width, height);
    return Uint8Array.from({ length: width * height }, (_, i) => rgba[i * 4] > 128 ? 1 : 0);
  } finally { saved.forEach(([o, m]) => o.material = m); scene.background = background; black.dispose(); white.dispose(); }
}
const api = window.reflectionReference = {
  renderer, study, tracer, mode, place, render, image, linear, floorMask, tick,
  width, height, get method() { return method; }, get time() { return time; },
  get manual() { return manual; }, set manual(v) { manual = !!v; },
  async roughness(value) { study.setRoughness(value); await mode(method); },
  async warmup(frames = 64) { for (let i = 0; i < frames; i++) { await tick(); render(); } },
  async counts() { return tracer.getSampleCountsAsync(); },
  async step(frames = 8) { for (let i = 0; i < frames; i++) { await tick(); render(); } return this.counts(); },
  info: { width, height, ...study.info, pathTracer: '0.0.30', bvh: '0.10.0', three: '51054acfac921668a5224013627cecffdfc76ecd',
    maxBounces: 2, multipleImportanceSampling: false, denoiser: false, glossyFilter: 0, radianceClamps: [0, 0] }
};
renderer.backend.device.addEventListener('uncapturederror', e => { console.error(e.error.message); api.error = e.error.message; });
await mode('pathtraced');
api.ready = true;
status.textContent = 'Ready';
document.querySelector('#method').onchange = async e => { moving = false; await mode(e.target.value); };
document.querySelector('#roughness').onchange = e => api.roughness(+e.target.value);
for (const [id, t] of [['left', 0], ['centre', 1], ['right', 2]]) document.querySelector(`#${id}`).onclick = () => { moving = false; place(t); };
document.querySelector('#motion').onclick = () => { moving = !moving; };
let last = performance.now(), countAt = 0;
async function frame(now) {
  if (!manual) {
    if (moving) place(time + Math.min((now - last) / 1000, .1));
    render();
    if (now - countAt > 1000) {
      countAt = now;
      status.textContent = method === 'pathtraced' ? `${Math.floor((await api.counts()).min)} samples per pixel · ${moving ? 'moving; accumulation resets' : 'accumulating at fixed camera'}` : `${method} · ${moving ? 'side-to-side motion' : 'fixed camera'}`;
    }
  }
  last = now; requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
