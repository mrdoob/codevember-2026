// node scripts/reflection-video.mjs [lateral|tour|locations|start]
// Lateral mode shows unscaled floor crops from a 960x640 production render.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { connect } from './reflection-cdp.mjs';

const selection = process.argv[2] || 'lateral';
if (!['lateral', 'tour', 'locations', 'start'].includes(selection)) throw new Error('Use lateral, tour, locations or start');
const lateral = selection !== 'tour', motion = lateral ? 'lateral' : 'tour', frameCount = lateral ? 480 : 90;
const fps = lateral ? 60 : 30, stepsPerFrame = lateral ? 1 : 2;
const jobs = selection === 'locations' ? [
  { id: 'chairs', label: 'Chair contacts', start: 208 },
  { id: 'crossing', label: 'Low crossing', start: 60, lookHeight: .52 },
  { id: 'south-aisle', label: 'South choir aisle', start: 170 }
] : selection === 'start' ? [{ id: 'tour-start', label: 'Tour start', start: 0, frozenPendulumTime: 0 }]
  : [{ id: motion, label: '', start: lateral ? 90 : 88 }];
const modes = [
  ['baseline', 'Original: 16 random taps'], ['fixed', 'Fixed 64 taps + depth'],
  ['pyramid', 'Gaussian pyramid'], ['temporal', 'Reflection temporal filter'],
  ['ssr-stochastic', 'Stochastic SSR + denoising'], ['ssr', 'Screen-space reflections']
];
const c = await connect();
try {
  await c.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  await c.call('Emulation.setDeviceMetricsOverride', { width: 960, height: 640, deviceScaleFactor: 1, mobile: false });
  const deadline = Date.now() + 120000;
  while (!await c.evaluate(`window.cathedral?.bake.state==='done'`)) {
    if (Date.now() > deadline) throw new Error('Light bake did not finish');
    await delay(1000);
  }
  for (const job of jobs) {
    const { start } = job;
    const output = job.label ? `comparison-${job.id}` : lateral ? 'comparison-lateral' : 'comparison';
    const directory = fileURLToPath(new URL(`../exports/reflection-study/video-${job.id}/`, import.meta.url));
    await mkdir(directory, { recursive: true });
    const settings = { motion, anchorTime: start, lookHeight: job.lookHeight ?? null, frozenPendulumTime: job.frozenPendulumTime ?? 90 };
    const info = await c.evaluate(`(async()=>{window.study?.dispose();window.study=(await import('./scripts/reflection-study.js')).createStudy(${JSON.stringify(settings)});return study.info;})()`);
    const trajectoryCheck = await c.evaluate(`(()=>{const points=[0,2,4].map(t=>{study.place(${start}+t);return study.app.camera.position.clone()});return {travel:points[0].distanceTo(points[1]),loopError:points[0].distanceTo(points[2])}})()`);
    if (lateral && (Math.abs(trajectoryCheck.travel - 1.3) > 1e-9 || trajectoryCheck.loopError > 1e-9)) throw new Error('Lateral rail changed');
    const metadata = { ...info, location: job.label, frames: frameCount, fps, simulationFps: 60, seconds: frameCount / fps,
      renderSize: lateral ? [960, 640] : [480, 320], crop: lateral ? { x: 240, y: 320, width: 480, height: 320 } : null,
      tileSize: [480, 320], ao: true, trajectoryCheck, methods: [] };
    let expectedTrajectory;
    for (const [mode, label] of modes) {
      const options = ['baseline', 'ssr-stochastic', 'ssr'].includes(mode) ? {} : { depthStrength: 1, distribution: 'ggx', ...(mode === 'fixed' ? { samples: 64 } : {}) };
      const result = await c.evaluate(`(async()=>{
        const device=study.app.renderer.backend.device;device.pushErrorScope('validation');
        study.size(${lateral ? 960 : 480},${lateral ? 640 : 320});study.app.settings.ao=true;study.app.settings.reflectionScale=1;study.app.apply();
        await study.mode(${JSON.stringify(mode)},${JSON.stringify(options)});await study.warmup(${start},32);
        const images=[],trajectory=[],capture=document.createElement('canvas');capture.width=480;capture.height=320;
        let contextImage;
        const ctx=capture.getContext('2d');
        for(let i=0;i<${frameCount};i++){
          for(let j=0;j<${stepsPerFrame};j++){
            study.place(${start}+(i*${stepsPerFrame}+j)/60);
            await new Promise(requestAnimationFrame);study.app.render();
          }
          if(study.app.renderer.domElement.width!==${lateral ? 960 : 480}||study.app.renderer.domElement.height!==${lateral ? 640 : 320})throw new Error('Drawing buffer changed');
          trajectory.push([...study.app.camera.position.toArray(),...study.app.camera.quaternion.toArray()]);
          if(i===0){study.pixels();contextImage=study.canvas.toDataURL('image/png')}
          ctx.drawImage(study.app.renderer.domElement,${lateral ? 240 : 0},${lateral ? 320 : 0},480,320,0,0,480,320);
          if(i%60===0){const data=ctx.getImageData(0,0,480,320).data;let sum=0;for(let p=0;p<data.length;p+=4)sum+=data[p]+data[p+1]+data[p+2];if(sum<1000)throw new Error('Blank captured frame')}
          ctx.fillStyle='rgba(0,0,0,.75)';ctx.fillRect(0,0,480,28);
          ctx.fillStyle='white';ctx.font='14px system-ui';ctx.fillText(${JSON.stringify(label)},10,19);
          ${job.label ? `ctx.fillStyle='rgba(0,0,0,.75)';ctx.fillRect(0,296,480,24);ctx.fillStyle='white';ctx.font='12px system-ui';ctx.fillText(${JSON.stringify(job.label + ' | 1.3 m side-to-side | 60 fps')},10,313);` : ''}
          images.push(capture.toDataURL('image/png'));
        }
        const error=await device.popErrorScope();if(error)throw new Error(error.message);
        return {images,trajectory,contextImage};
      })()`, 240000);
      const { images } = result;
      const trajectoryHash = createHash('sha256').update(JSON.stringify(result.trajectory)).digest('hex');
      if (expectedTrajectory && trajectoryHash !== expectedTrajectory) throw new Error('Methods used different camera trajectories');
      expectedTrajectory = trajectoryHash;
      for (let i = 0; i < images.length; i++) await writeFile(`${directory}${mode}-${String(i).padStart(4, '0')}.png`, Buffer.from(images[i].split(',')[1], 'base64'));
      await writeFile(`${directory}${mode}-context.png`, Buffer.from(result.contextImage.split(',')[1], 'base64'));
      metadata.methods.push({ mode, label, options, frames: images.length, trajectoryHash, validationErrors: 0 });
      await writeFile(directory + '../' + output + '.json', JSON.stringify(metadata, null, 2));
      console.log(`${job.id}/${mode}: ${images.length} frames, matched trajectory, no WebGPU validation errors`);
    }
    const inputs = modes.flatMap(([mode]) => ['-framerate', String(fps), '-i', `${directory}${mode}-%04d.png`]);
    const stack = '[0:v][1:v][2:v]hstack=inputs=3[top];[3:v][4:v][5:v]hstack=inputs=3[bottom];[top][bottom]vstack=inputs=2[out]';
    await promisify(execFile)('ffmpeg', ['-y', '-v', 'error', ...inputs, '-filter_complex', stack, '-map', '[out]', '-frames:v', String(frameCount), '-c:v', 'libx264', '-crf', lateral ? '12' : '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', directory + '../' + output + '.mp4']);
    await promisify(execFile)('ffmpeg', ['-y', '-v', 'error', '-i', directory + '../' + output + '.mp4', '-ss', '1.5', '-frames:v', '1', directory + '../' + output + '.png']);
    console.log(`Saved ${output}.mp4 and ${output}.png`);
  }
} finally { c.close(); }
