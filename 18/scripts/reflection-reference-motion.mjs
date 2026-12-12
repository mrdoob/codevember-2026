// Open reflection-reference.html?manual in the isolated CDP browser first.
// Render one four-second camera cycle, then repeat it twice for comparison.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { connect } from './reflection-cdp.mjs';

const directory = fileURLToPath(new URL('../exports/reflection-study/pathtraced/', import.meta.url));
const framesDirectory = `${directory}motion/`;
const targetSamples = Number(process.env.MOTION_SAMPLES || 256);
if (!Number.isInteger(targetSamples) || targetSamples < 1) throw new Error('MOTION_SAMPLES must be a positive integer');
const frameCount = 48, fps = 12, simulationFps = 60;
const crop = { x: 240, y: 320, width: 480, height: 320 };
const fullSize = [960, 640], roughness = .15;
const methods = [
  ['pathtraced', `Path traced | ${targetSamples} spp`],
  ['pyramid', 'Gaussian pyramid'],
  ['temporal', 'Reflection temporal filter']
];
const ffmpeg = promisify(execFile);
await mkdir(framesDirectory, { recursive: true });
const save = (method, index, data) => writeFile(
  `${framesDirectory}${method}-${String(index).padStart(4, '0')}.png`,
  Buffer.from(data.split(',')[1], 'base64')
);
const trajectoryHash = trajectory => createHash('sha256').update(JSON.stringify(trajectory)).digest('hex');
const assertPose = (actual, expected, frame) => {
  if (actual.length !== expected.length || actual.some((v, i) => Math.abs(v - expected[i]) > 1e-12)) {
    throw new Error(`Camera pose differs at frame ${frame}`);
  }
};
const c = await connect();
let metadata;
const checkpoint = () => writeFile(`${directory}comparison-motion.json`, JSON.stringify(metadata, null, 2) + '\n');
try {
  await c.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  await c.call('Emulation.setDeviceMetricsOverride', { width: 960, height: 800, deviceScaleFactor: 1, mobile: false });
  const deadline = Date.now() + 180000;
  while (!await c.evaluate('window.reflectionReference?.ready')) {
    if (Date.now() > deadline) throw new Error('Reference page did not initialize');
    await delay(500);
  }
  const firstEvent = c.events.length;
  const info = await c.evaluate(`(async()=>{
    window.r=reflectionReference;r.manual=true;
    if(r.width!==960||r.height!==640)throw new Error('Start the reference page at 960x640');
    if(r.error)throw new Error(r.error);
    window.motionCapture=document.createElement('canvas');motionCapture.width=480;motionCapture.height=352;
    window.motionContext=motionCapture.getContext('2d',{willReadFrequently:true});
    window.motionLabels=${JSON.stringify(Object.fromEntries(methods))};
    window.motionCapturePNG=(x=0,y=0)=>{
      motionContext.drawImage(r.renderer.domElement,x,y,480,320,0,32,480,320);
      const data=motionContext.getImageData(0,32,480,320).data;
      let sum=0;for(let i=0;i<data.length;i+=4)sum+=data[i]+data[i+1]+data[i+2];
      if(sum<1000)throw new Error('Blank motion capture');
      motionContext.fillStyle='#111';motionContext.fillRect(0,0,480,32);
      motionContext.fillStyle='white';motionContext.font='16px system-ui';
      motionContext.fillText(motionLabels[r.method],10,22);
      return motionCapture.toDataURL('image/png');
    };
    r.renderer.backend.device.lost.then(info=>{r.motionGPUError=info.message||'WebGPU device lost'});
    await r.mode('pathtraced');await r.roughness(${roughness});
    r.renderer.setSize(480,320,false);
    r.tracer.maxSamples=${targetSamples};
    const {Vector3}=await import('three/webgpu');
    const full=r.study.camera.clone();full.clearViewOffset();full.updateProjectionMatrix();
    const cropped=full.clone();cropped.setViewOffset(960,640,240,320,480,320);
    let cropRayError=0;
    for(const x of [0,239,479])for(const y of [0,159,319]){
      const a=new Vector3((x+240+.5)/960*2-1,1-(y+320+.5)/640*2,.5).unproject(full).sub(full.position).normalize();
      const b=new Vector3((x+.5)/480*2-1,1-(y+.5)/320*2,.5).unproject(cropped).sub(cropped.position).normalize();
      cropRayError=Math.max(cropRayError,a.distanceTo(b));
    }
    if(cropRayError>1e-10)throw new Error('Cropped reference uses different camera rays');
    return {...r.info,cropRayError};
  })()`);
  metadata = {
    ...info, roughness, framesPerCycle: frameCount, fps, simulationFps,
    secondsPerCycle: frameCount / fps, repetitions: 2, seconds: 8,
    renderSize: fullSize, pathTracerRenderSize: [480, 320], crop,
    outputSize: [1440, 352], tileSize: [480, 352], titleBarHeight: 32, pathTracerSamplesPerPixel: targetSamples,
    pathTracerCamera: '960x640 projection cropped with setViewOffset(960,640,240,320,480,320); no resolution downsampling',
    temporalHistory: '32 stationary warmup frames, followed by 240 continuous frames at 60 Hz; every fifth frame captured',
    playback: '12 fps, no interpolation; each path-traced pose independently accumulated',
    limitations: 'Controlled emissive cathedral and uniform black dielectric floor; finite-sample single-reflection reference, not production lighting or full GI',
    methods: [], complete: false
  };
  await checkpoint();

  const expectedTrajectory = [], pathFrames = [], pathStart = Date.now();
  for (let i = 0; i < frameCount; i++) {
    const time = i / fps;
    const pose = await c.evaluate(`(()=>{
      r.place(${time});
      const camera=r.study.camera;
      camera.clearViewOffset();camera.updateProjectionMatrix();
      const pose=[...camera.position.toArray(),...camera.quaternion.toArray()];
      camera.setViewOffset(960,640,240,320,480,320);
      r.tracer.updateCamera();
      return pose;
    })()`);
    expectedTrajectory.push(pose);
    const started = Date.now();
    let counts = { min: 0 };
    while (counts.min < targetSamples) {
      counts = await c.evaluate(`(async()=>{
        if(r.error||r.motionGPUError)throw new Error(r.error||r.motionGPUError);
        const device=r.renderer.backend.device;device.pushErrorScope('validation');
        let counts;
        try{counts=await r.step(8)}finally{
          const error=await device.popErrorScope();if(error)throw new Error(error.message);
        }
        if(r.error||r.motionGPUError)throw new Error(r.error||r.motionGPUError);
        return counts;
      })()`, 120000);
      if (Date.now() - started > 600000) throw new Error(`Path-traced frame ${i} exceeded ten minutes`);
    }
    const image = await c.evaluate(`(async()=>{
      const device=r.renderer.backend.device;device.pushErrorScope('validation');
      let image;
      try{
        if(r.renderer.domElement.width!==480||r.renderer.domElement.height!==320)throw new Error('Path-tracer drawing buffer changed');
        r.tracer.renderTo(null,{output:'accumulated'});
        image=motionCapturePNG();
      }finally{const error=await device.popErrorScope();if(error)throw new Error(error.message)}
      if(r.error||r.motionGPUError)throw new Error(r.error||r.motionGPUError);
      return image;
    })()`);
    await save('pathtraced', i, image);
    pathFrames.push({ index: i, time, counts, seconds: (Date.now() - started) / 1000 });
    metadata.pathTracedFrames = pathFrames;
    await checkpoint();
    if ((i + 1) % 8 === 0) console.log(`pathtraced: ${i + 1}/${frameCount} frames at ${targetSamples} spp, ${Math.round((Date.now() - pathStart) / 1000)} s`);
  }
  metadata.methods.push({ mode: 'pathtraced', label: methods[0][1], frames: frameCount, trajectoryHash: trajectoryHash(expectedTrajectory), validationErrors: 0 });
  metadata.trajectory = expectedTrajectory;
  await checkpoint();

  for (const [method, label] of methods.slice(1)) {
    await c.evaluate(`(async()=>{
      r.renderer.setSize(960,640,false);
      r.study.camera.clearViewOffset();r.study.camera.updateProjectionMatrix();
      await r.mode('${method}');r.place(0);
      const device=r.renderer.backend.device;device.pushErrorScope('validation');
      try{await r.warmup(32)}finally{const error=await device.popErrorScope();if(error)throw new Error(error.message)}
      if(r.error||r.motionGPUError)throw new Error(r.error||r.motionGPUError);
    })()`);
    const trajectory = [];
    for (let first = 0; first < frameCount; first += 8) {
      const result = await c.evaluate(`(async()=>{
        const images=[],trajectory=[],device=r.renderer.backend.device;
        device.pushErrorScope('validation');
        try{
          for(let frame=${first * 5};frame<${(first + 8) * 5};frame++){
            r.place(frame/60);await r.tick();r.render();
            if(frame%5===0){
              if(r.renderer.domElement.width!==960||r.renderer.domElement.height!==640)throw new Error('Raster drawing buffer changed');
              images.push(motionCapturePNG(240,320));
              trajectory.push([...r.study.camera.position.toArray(),...r.study.camera.quaternion.toArray()]);
            }
            if(r.error||r.motionGPUError)throw new Error(r.error||r.motionGPUError);
          }
        }finally{const error=await device.popErrorScope();if(error)throw new Error(error.message)}
        return {images,trajectory};
      })()`, 120000);
      for (let j = 0; j < result.images.length; j++) {
        assertPose(result.trajectory[j], expectedTrajectory[first + j], first + j);
        trajectory.push(result.trajectory[j]);
        await save(method, first + j, result.images[j]);
      }
      console.log(`${method}: ${first + result.images.length}/${frameCount} frames, matched camera poses`);
    }
    metadata.methods.push({ mode: method, label, frames: trajectory.length, trajectoryHash: trajectoryHash(trajectory), validationErrors: 0 });
    await checkpoint();
  }
  metadata.browserErrors = c.events.slice(firstEvent).filter(e => e.method === 'Runtime.exceptionThrown' || e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error');

  const inputs = methods.flatMap(([method]) => ['-framerate', String(fps), '-i', `${framesDirectory}${method}-%04d.png`]);
  const filters = '[0:v][1:v][2:v]hstack=inputs=3,loop=loop=1:size=48:start=0,setpts=N/(12*TB)[out]';
  const output = `${directory}comparison-motion.mp4`;
  await ffmpeg('ffmpeg', ['-y', '-v', 'error', ...inputs, '-filter_complex', filters, '-map', '[out]', '-frames:v', String(frameCount * 2), '-r', String(fps), '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output]);
  await ffmpeg('ffmpeg', ['-y', '-v', 'error', '-i', output, '-ss', '1', '-frames:v', '1', `${directory}comparison-motion.png`]);
  metadata.complete = true;
  await checkpoint();
  console.log(`Saved ${output}: 48 matched poses, two four-second cycles at 12 fps`);
} finally {
  c.close();
}
