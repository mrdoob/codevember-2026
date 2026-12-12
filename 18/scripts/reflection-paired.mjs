// node scripts/reflection-paired.mjs [physical|legacy] [CDP port]
// Run alone in the isolated study browser; do not overlap another GPU study.
// Every pose measures all three warmed materials on separate animation frames.
// Method order rotates per pose, balancing first/middle/last positions.
// Shared TRAA history is intentional: this measures cost, not image quality.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { connect } from './reflection-cdp.mjs';

const label = process.argv[2] || 'physical', port = Number(process.argv[3] || 9228);
if (!['physical', 'legacy'].includes(label)) throw new Error('Use physical or legacy');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid CDP port');
const options = label === 'physical' ? { depthStrength: 1, distribution: 'ggx' } : {};
const variants = [
  { name: 'baseline', mode: 'baseline', options: {} },
  { name: 'fixed32', mode: 'fixed', options: { ...options, samples: 32 } },
  { name: 'fixed64', mode: 'fixed', options: { ...options, samples: 64 } }
];
const directory = fileURLToPath(new URL('../exports/reflection-study/', import.meta.url));
await mkdir(directory, { recursive: true });
const file = directory + `paired-${label}.json`, client = await connect(port);
const poses = [];
let info, configuration;

const percentile = (values, q) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * q, lower = Math.floor(index), upper = Math.ceil(index);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
};
const distribution = values => ({
  count: values.length, median: percentile(values, .5), p25: percentile(values, .25),
  p75: percentile(values, .75), p95: percentile(values, .95)
});
function summarize() {
  return variants.map(variant => {
    const measured = poses.map(pose => pose.measurements.find(m => m.name === variant.name));
    const ratios = poses.map((pose, i) => measured[i].gpuMs / pose.measurements.find(m => m.name === 'baseline').gpuMs);
    const differences = poses.map((pose, i) => measured[i].gpuMs - pose.measurements.find(m => m.name === 'baseline').gpuMs);
    return {
      ...variant, gpuMs: distribution(measured.map(m => m.gpuMs)),
      cpuSubmitMs: distribution(measured.map(m => m.cpuMs)),
      pairedRatioToBaseline: distribution(ratios), pairedDeltaMs: distribution(differences)
    };
  });
}
async function save(status, error) {
  await writeFile(file, JSON.stringify({ status, error, info, configuration, summary: summarize(), poses }, null, 2));
}

try {
  await client.call('Page.bringToFront');
  await client.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  await client.call('Emulation.setDeviceMetricsOverride', { width: 960, height: 640, deviceScaleFactor: 1, mobile: false });
  const preparation = await client.evaluate(`(async () => {
    if (window.reflectionPairedProgress?.status === 'running') throw new Error('A paired reflection study is already running');
    if (!window.study || !['mode','place','size','warmup'].every(key => typeof study[key] === 'function')) throw new Error('Initialize window.study with createStudy() first');
    if (study.app.bake.state !== 'done') throw new Error('Wait for the light bake');
    const app = study.app, renderer = app.renderer;
    if (!renderer.backend.hasTimestamp) throw new Error('GPU timestamp queries are unavailable');
    window.reflectionPairedProgress = { status:'running', clip:null, pose:0 };
    const { GPUTimer } = await import('three/webgpu');
    window.reflectionPairedTimer = new GPUTimer(renderer);
    study.size(960,640); app.manual = true; app.settings.paused = true;
    app.settings.ao = true; app.settings.reflectionScale = 1; app.apply();
    app.displayOutput.setMode('sdr');
    // A fresh animation frame lets any pending viewport resize event complete.
    await new Promise(requestAnimationFrame);
    study.size(960,640);
    return {
      info: {...study.info, browser:navigator.userAgent, timestampSupport:renderer.backend.hasTimestamp},
      configuration: {width:960,height:640,pixelRatio:1,fov:45,ao:true,reflectionScale:1,
        reflectionSamples:app.mirror.getRenderTarget(app.mirror.getVirtualCamera(app.camera)).samples,
        posesPerClip:30,warmupFramesPerMethodPerClip:5,clips:study.clips,
        method:'Three.js GPUTimer per frame, three methods paired at each pose, cyclic method order',
        limitations:'Shared TRAA history; timing only. GPU contention can still vary within a three-frame pair.'}
    };
  })()`);
  ({ info, configuration } = preparation);
  configuration.variants = variants;
  await save('running');
  for (let clipIndex = 0; clipIndex < configuration.clips.length; clipIndex++) {
    const result = await client.evaluate(`(async () => {
      const variants = ${JSON.stringify(variants)}, clipIndex = ${clipIndex};
      const clip = study.clips[clipIndex], app = study.app, renderer = app.renderer;
      const tick = () => new Promise(requestAnimationFrame);
      const device = renderer.backend.device, result = [];
      reflectionPairedProgress.clip = clip.name;
      device.pushErrorScope('validation');
      let failure;
      try {
        for (const variant of variants) {
          await study.mode(variant.mode,variant.options);
          await study.warmup(clip.start,5);
        }
        for (let poseIndex=0;poseIndex<30;poseIndex++) {
          const t=clip.start+poseIndex/29*clip.duration;
          const order=variants.map((_,i)=>variants[(i+poseIndex+clipIndex)%variants.length]);
          const measurements=[];
          for (const variant of order) {
            await study.mode(variant.mode,variant.options);
            study.place(t,false); // identical camera and frozen pendulums
            await tick();
            if (renderer.domElement.width!==960 || renderer.domElement.height!==640) throw new Error('Drawing buffer changed during paired timing');
            reflectionPairedTimer.begin();
            const start=performance.now();app.render();const cpuMs=performance.now()-start;
            const timing=await reflectionPairedTimer.end();
            if (!timing || !Number.isFinite(timing.delta) || timing.delta<=0) throw new Error('Invalid GPU timestamp measurement');
            measurements.push({name:variant.name,gpuMs:timing.delta,cpuMs});
          }
          result.push({clip:clip.name,poseIndex,t,order:order.map(v=>v.name),measurements});
          reflectionPairedProgress.pose=poseIndex+1;
        }
      } catch(error) { failure=error; }
      const validation=await device.popErrorScope();
      if (validation) throw new Error(validation.message);
      if (failure) throw failure;
      return result;
    })()`, 240000);
    poses.push(...result);
    await save('running');
    console.log(JSON.stringify({ clip: configuration.clips[clipIndex].name, poses: poses.length, summary: summarize() }));
  }
  await client.evaluate(`reflectionPairedProgress.status='complete'`);
  await save('complete');
  console.log(`Saved ${file}`);
} catch (error) {
  await save('failed', error.message);
  await client.evaluate(`if(window.reflectionPairedProgress)reflectionPairedProgress.status='failed'`).catch(() => {});
  throw error;
} finally {
  const errors = client.events.filter(event => event.method === 'Runtime.exceptionThrown' || event.method === 'Runtime.consoleAPICalled' && event.params.type === 'error');
  await writeFile(directory + `paired-${label}-errors.json`, JSON.stringify(errors, null, 2));
  client.close();
}
