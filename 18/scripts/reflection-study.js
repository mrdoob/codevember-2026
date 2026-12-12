// Browser-side, matched-input comparison. Run with reflection-study.mjs.
import { Color, GPUTimer, MeshBasicNodeMaterial, RenderTarget, DoubleSide, Vector3 } from 'three/webgpu';
import { tourPose } from '../viewer.js';

const tick = () => new Promise(requestAnimationFrame);
const percentile = (a, q) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))];
export const clips = [
  { name: 'windows', start: 88, duration: 3 },
  { name: 'grazing', start: 59, duration: 3 },
  { name: 'contacts', start: 21, duration: 3 }
];

export function createStudy({ motion = 'tour', anchorTime = 90, lateralAmplitude = .65, lateralPeriod = 4, lookHeight = null, frozenPendulumTime = 90 } = {}) {
  if (!['tour', 'lateral'].includes(motion)) throw new Error('Unknown study camera motion');
  const app = window.cathedral;
  if (app?.bake.state !== 'done') throw new Error('Wait for the light bake');
  const { renderer, camera, scene, settings } = app;
  const anchor = tourPose(anchorTime);
  // Low tour views look up at the pendulum. A fixed target-height override
  // can keep enough floor in frame for the lateral reflection comparison.
  if (lookHeight !== null) anchor.look.y = lookHeight;
  const right = anchor.look.clone().sub(anchor.position).setY(0).normalize().cross(new Vector3(0, 1, 0));
  const studyClips = motion === 'lateral' ? [{ name: 'lateral', start: anchorTime, duration: lateralPeriod * 2 }] : clips;
  app.manual = true; settings.paused = true; app.viewer.update = () => {};
  // CDP viewport changes dispatch resize asynchronously. The study owns the
  // drawing-buffer size; a late app resize must not change the reference.
  window.removeEventListener('resize', app.resize);
  app.displayOutput.setMode('sdr'); document.body.classList.add('ui-hidden');
  const timer = new GPUTimer(renderer);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const maskTarget = new RenderTarget(1, 1, { depthBuffer: true });
  const black = new MeshBasicNodeMaterial({ color: 0, side: DoubleSide });
  const white = new MeshBasicNodeMaterial({ color: 0xffffff, side: DoubleSide });
  let width = 960, height = 640;
  const references = new Map();
  // Give both AO graphs and the stochastic SSR denoiser repeatable phases.
  const phases = [app.post.gtao, app.post.ssrAO, app.post.stochasticSSR.denoise].map(node => {
    const phase = { node, frame: 0, original: node.updateBefore };
    phase.update = frame => phase.original.call(node, Object.assign(Object.create(frame), {
      frameId: phase.frame++,
      // The denoiser explicitly schedules its upstream reprojection pass.
      // Keep that scheduling on the real NodeFrame; only noise uses our phase.
      updateBeforeNode: upstream => frame.updateBeforeNode(upstream)
    }));
    node.updateBefore = phase.update;
    return phase;
  });
  function size(w, h) {
    width = w; height = h;
    renderer.setPixelRatio(1); renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.fov = 45; camera.updateProjectionMatrix();
    canvas.width = w; canvas.height = h; maskTarget.setSize(w, h);
  }
  function place(t, moving = false) {
    if (motion === 'lateral') {
      // A fixed horizontal rail and world-space target expose parallax/history
      // errors. Start at rest at the left endpoint after stationary warmup.
      const offset = -lateralAmplitude * Math.cos((t - anchorTime) * Math.PI * 2 / lateralPeriod);
      camera.position.copy(anchor.position).addScaledVector(right, offset);
      camera.lookAt(anchor.look);
    } else {
      const pose = tourPose(t);
      camera.position.copy(pose.position); camera.lookAt(pose.look);
    }
    app.time = moving ? t : frozenPendulumTime; app.advance(0); camera.updateMatrixWorld();
  }
  async function mode(name, options = {}) {
    app.setReflectionMode(name, options);
    app.reflectionFilter?.reset?.();
  }
  function pixels() {
    if (renderer.domElement.width !== width || renderer.domElement.height !== height) throw new Error('Drawing buffer changed during comparison');
    context.drawImage(renderer.domElement, 0, 0, width, height);
    const rgba = context.getImageData(0, 0, width, height).data;
    const luma = new Float32Array(width * height);
    for (let i = 0; i < luma.length; i++) luma[i] = (.2126 * rgba[i * 4] + .7152 * rgba[i * 4 + 1] + .0722 * rgba[i * 4 + 2]) / 255;
    return luma;
  }
  async function floorMask() {
    const materials = [], background = scene.background, target = renderer.getRenderTarget();
    scene.traverse(mesh => {
      if (!mesh.isMesh) return;
      materials.push([mesh, mesh.material]);
      mesh.material = mesh.name === 'Floor' ? white : black;
    });
    try {
      scene.background = new Color(0);
      renderer.setRenderTarget(maskTarget); renderer.render(scene, camera);
      const rgba = await renderer.readRenderTargetPixelsAsync(maskTarget, 0, 0, width, height);
      const mask = new Uint8Array(width * height);
      for (let i = 0; i < mask.length; i++) mask[i] = rgba[i * 4] > 128 ? 1 : 0;
      return mask;
    } finally {
      for (const [mesh, material] of materials) mesh.material = material;
      scene.background = background; renderer.setRenderTarget(target);
    }
  }
  async function warmup(t, frames = 16) {
    place(t);
    if (settings.ao) {
      // Benchmark only: pinned TRAA has no reset API. Prime velocity history,
      // then restart its jitter/size history and the AO sampling phase alike.
      await tick(); app.render();
      const traa = app.post.activeTraa;
      traa.clearViewOffset(); traa._jitterIndex = 0;
      traa.setSize(1, 1);
    }
    app.post.activeReflection?.reset?.();
    for (const phase of phases) phase.frame = 0;
    for (let i = 0; i < frames; i++) { await tick(); app.render(); }
    await renderer.backend.device.queue.onSubmittedWorkDone();
  }
  async function timing(name, { scale = 1, ao = false, frames = 90, options = {} } = {}) {
    size(960, 640); settings.ao = ao; settings.reflectionScale = scale; app.apply();
    await mode(name, options); await warmup(studyClips[0].start, 24);
    const gpu = [], cpu = [];
    for (let i = 0; i < frames; i++) {
      const clip = studyClips[Math.floor(i * studyClips.length / frames)];
      place(clip.start + (i % (frames / studyClips.length)) / 60);
      await tick();
      timer.begin(); const start = performance.now(); app.render(); cpu.push(performance.now() - start);
      const measured = await timer.end();
      if (measured) gpu.push(measured.delta);
    }
    return { name, scale, ao, frames, options, gpuMedian: percentile(gpu, .5), gpuP95: percentile(gpu, .95), cpuMedian: percentile(cpu, .5), gpu };
  }
  async function reference(clipName, { frames = 90, options = {}, ao = false, width: w = 480, height: h = 320 } = {}) {
    const clip = studyClips.find(c => c.name === clipName);
    size(w, h); settings.ao = ao; settings.reflectionScale = 1; app.apply();
    await mode('reference', options); await warmup(clip.start, 32);
    const samples = []; references.clear();
    for (let i = 0; i < frames; i++) {
      place(clip.start + i / 60);
      await tick(); app.render(); const image = pixels();
      const mask = await floorMask();
      samples.push({ image, mask });
    }
    references.set(clipName, { samples, options, ao, width: w, height: h });
    return { clipName, frames, cameraFramesPerSecond: 60, floorPixels: samples[0].mask.reduce((a, b) => a + b, 0) };
  }
  async function quality(name, clipName, { options = {}, saveImage = true } = {}) {
    const clip = studyClips.find(c => c.name === clipName), reference = references.get(clipName);
    if (!reference) throw new Error('Render reference first');
    const frames = reference.samples.length;
    size(reference.width, reference.height); settings.ao = reference.ao; settings.reflectionScale = 1; app.apply();
    await mode(name, options); await warmup(clip.start, 32);
    let squared = 0, absolute = 0, temporal = 0, count = 0, pairs = 0, bias = 0, previous, previousMask, image;
    for (let i = 0; i < frames; i++) {
      place(clip.start + i / 60);
      await tick(); app.render(); const current = pixels(), { image: expected, mask } = reference.samples[i];
      const error = new Float32Array(current.length);
      for (let p = 0; p < current.length; p++) {
        if (!mask[p]) continue;
        const d = current[p] - expected[p]; error[p] = d;
        squared += d * d; absolute += Math.abs(d); bias += d; count++;
        if (previous && previousMask[p]) { temporal += (d - previous[p]) ** 2; pairs++; }
      }
      previous = error; previousMask = mask;
      if (saveImage && i === Math.floor(frames / 2)) image = canvas.toDataURL('image/png');
    }
    return { name, clipName, options, referenceOptions: reference.options, frames, rmse: Math.sqrt(squared / count), mae: absolute / count,
      residualChangeRms: Math.sqrt(temporal / pairs), meanBias: bias / count, image };
  }
  async function still(name, t = 90, options = {}) {
    size(960, 640); settings.ao = true; settings.reflectionScale = 1; app.apply();
    await mode(name, options); await warmup(t, 48);
    await tick(); app.render(); pixels();
    return canvas.toDataURL('image/png');
  }
  size(width, height);
  return { timing, reference, quality, still, warmup, place, size, mode, app, canvas, pixels, clips: studyClips,
    info: { width, height, cameraMotion: { motion, anchorTime, lateralAmplitude, lateralPeriod, lookHeight, anchorPosition: anchor.position.toArray(), lookTarget: anchor.look.toArray(), fixedLookTarget: motion === 'lateral', frozenPendulumTime },
      adapter: Object.fromEntries(['vendor', 'architecture', 'device', 'description'].map(k => [k, renderer.backend.device.adapterInfo[k]])), browser: navigator.userAgent },
    dispose() {
      for (const phase of phases) if (phase.node.updateBefore === phase.update) phase.node.updateBefore = phase.original;
      black.dispose(); white.dispose(); maskTarget.dispose();
    } };
}
